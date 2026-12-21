import {readInitiativeParticipant} from "./scene-initiative.js";
import {sceneStatusUpdate} from "./scene.js";

const mapFlag = "trackerMapUuid";
const mapUuid = /^Scene\.[\w-]+$/;
const worldActorUuid = /^Actor\.[\w-]+$/;
const rowsOf = collection => collection?.values?.() ?? collection ?? [];

function linkedMap(actor, session) {
    const uuid = actor.getFlag?.("scrpg", mapFlag) ?? "";
    const match = mapUuid.test(uuid) ? session?.scenes?.get(uuid.slice(6)) : null;
    const map = match?.documentName === "Scene" && !match.pack ? match : null;
    return {uuid,map};
}

const manageable = (sheet,user) => user?.isGM && sheet?.canEditSceneTracker
    && !sheet.actor.isToken && !sheet.actor.pack;
const validMap = (map,session) => map?.documentName === "Scene" && !map.pack && mapUuid.test(map.uuid ?? "")
    && session?.scenes?.get(map.id) === map;

export function sceneTrackerScope(sheet,{session=globalThis.game,map=globalThis.canvas?.scene}={}) {
    const linked=linkedMap(sheet.actor,session);
    const canManage=manageable(sheet,session?.user);
    return {
        linked:Boolean(linked.uuid), missing:Boolean(linked.uuid && !linked.map),
        mapName:session?.user?.isGM || linked.map?.visible ? linked.map?.name : "the linked map",
        canLink:Boolean(canManage && validMap(map,session) && map.uuid!==linked.uuid),
        canUnlink:Boolean(canManage && linked.uuid)
    };
}

export async function setSceneTrackerMap(sheet,link,{session=globalThis.game,map=globalThis.canvas?.scene}={}) {
    if (!manageable(sheet,session?.user)) return;
    if (link && validMap(map,session)) return sheet.actor.setFlag("scrpg",mapFlag,map.uuid);
    if (!link) return sheet.actor.unsetFlag("scrpg",mapFlag);
}

function writableHero(actor,user) {
    return actor?.documentName === "Actor" && actor.type === "hero" && !actor.pack && actor.isOwner
        && (actor.canUserModify?.(user,"update") ?? true);
}

function matchedTokens(map,heroes) {
    const worlds=new Set(heroes.filter(actor=>!actor.isToken).map(actor=>actor.uuid));
    const exact=new Set(heroes.filter(actor=>actor.isToken).map(actor=>actor.token?.uuid));
    return Array.from(rowsOf(map.tokens)).filter(token=>exact.has(token.uuid)
        || worlds.has("Actor."+token.actorId)).map(token=>token.actor);
}

export async function updateSceneParticipantStatus(scene,zone,{session=globalThis.game,resolve=globalThis.fromUuid}={}) {
    if (scene?.type!=="scene" || !scene.isOwner || scene.pack || !["green","yellow","red"].includes(zone)) {
        return {updated:0,failed:0};
    }
    const {uuid,map}=linkedMap(scene,session);
    // A removed map must not silently widen the scope to world Actors.
    if (uuid && !map) return {updated:0,failed:0};
    const entries=Array.from(rowsOf(scene.items)).filter(item=>item.type==="initiativeActor");
    const heroes=(await Promise.all(entries.map(entry=>readInitiativeParticipant(entry,resolve,session?.user))))
        .filter(actor=>writableHero(actor,session?.user) && (actor.isToken || worldActorUuid.test(actor.uuid ?? "")));
    const candidates=map ? matchedTokens(map,heroes) : heroes;
    const unique=new Map(candidates.filter(actor=>writableHero(actor,session?.user))
        .map(actor=>[actor.isToken ? actor.token?.uuid : actor.uuid,actor]).filter(([id])=>id));
    const results=await Promise.allSettled([...unique.values()].map(async actor=>
        actor.update(sceneStatusUpdate(actor.system,zone))));
    const failed=results.filter(result=>result.status==="rejected").length;
    return {updated:results.length-failed,failed};
}
