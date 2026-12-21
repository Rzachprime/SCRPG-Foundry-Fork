import {initiativeActorUuid,initiativeEntry,initiativeParticipant,readInitiativeParticipant} from "./scene-initiative.js";
import {sceneStatusUpdate} from "./scene.js";

const mapFlag = "trackerMapUuid";
const mapUuid = /^Scene\.[\w-]+$/;
const worldActorUuid = /^Actor\.[\w-]+$/;
const tokenRef = uuid => /^(Scene\.[\w-]+\.Token\.[\w-]+)(?:\.Actor\.[\w-]+)?$/.exec(uuid)?.[1];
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
        canImport:Boolean(canManage && linked.map && map?.uuid===linked.uuid),
        canUnlink:Boolean(canManage && linked.uuid)
    };
}

export async function setSceneTrackerMap(sheet,link,{session=globalThis.game,map=globalThis.canvas?.scene}={}) {
    if (!manageable(sheet,session?.user)) return;
    const scene=sheet.actor;
    if (!link) return scene.unsetFlag("scrpg",mapFlag);
    if (!validMap(map,session)) return;
    const changes=mapInitiativeChanges(scene,map,session.user);
    // Promote matching manual entries in place so the current turn and acted
    // history survive; any extra copies receive their own Token UUID.
    if (changes.updates.length) await scene.updateEmbeddedDocuments("Item",changes.updates);
    if (changes.additions.length) await scene.createEmbeddedDocuments("Item",changes.additions);
    if (scene.getFlag("scrpg",mapFlag)!==map.uuid) await scene.setFlag("scrpg",mapFlag,map.uuid);
    return {added:changes.additions.length};
}

function mapInitiativeChanges(scene,map,user) {
    const current=Array.from(rowsOf(scene.items)).filter(item=>item.type==="initiativeActor");
    const refs=new Set(current.map(initiativeActorUuid));
    const tokens=new Set([...refs].map(tokenRef).filter(Boolean));
    const manual=new Map(current.filter(item=>worldActorUuid.test(initiativeActorUuid(item)))
        .map(item=>[initiativeActorUuid(item),item]));
    const additions=refs.has(scene.uuid) ? [] : [initiativeEntry(scene)];
    const updates=[];
    for (const token of rowsOf(map.tokens)) {
        if (token.hidden || tokens.has(token.uuid) || !tokenRef(token.uuid)
            || !initiativeParticipant(token.actor,user)) continue;
        const baseUuid="Actor."+token.actorId;
        if (baseUuid===scene.uuid) continue;
        const existing=manual.get(baseUuid);
        const next=initiativeEntry(token.actor,token);
        if (existing) {
            updates.push({_id:existing.id,name:next.name,img:next.img,"system.actorUuid":token.uuid});
            manual.delete(baseUuid);
        } else additions.push(next);
        tokens.add(token.uuid);
    }
    return {updates,additions};
}

function writableHero(actor,user) {
    return actor?.documentName === "Actor" && actor.type === "hero" && !actor.pack && actor.isOwner
        && (actor.canUserModify?.(user,"update") ?? true);
}

function matchedTokens(map,heroes) {
    const worlds=new Set(heroes.filter(({ref})=>worldActorUuid.test(ref)).map(({ref})=>ref));
    const exact=new Set(heroes.map(({ref})=>tokenRef(ref)).filter(Boolean));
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
    const heroes=(await Promise.all(entries.map(async entry=>({
        ref:initiativeActorUuid(entry),actor:await readInitiativeParticipant(entry,resolve,session?.user)
    })))).filter(({actor})=>writableHero(actor,session?.user));
    const candidates=map ? matchedTokens(map,heroes) : heroes.map(({actor})=>actor);
    const unique=new Map(candidates.filter(actor=>writableHero(actor,session?.user))
        .map(actor=>[actor.isToken ? actor.token?.uuid : actor.uuid,actor]).filter(([id])=>id));
    const results=await Promise.allSettled([...unique.values()].map(async actor=>
        actor.update(sceneStatusUpdate(actor.system,zone))));
    const failed=results.filter(result=>result.status==="rejected").length;
    return {updated:results.length-failed,failed};
}
