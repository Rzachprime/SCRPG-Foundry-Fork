import {createMemberCard, reconcileMemberCards} from "./npcs/group-member-cards.js";
import {DIE_SIDES, GROUP_CAPACITY, groupOccupancy, groupReinforce} from "./npcs/rules.js";

export const ENVIRONMENT_SPAWN_MODES = Object.freeze(["fixed","perHero"]);
const MAX_LINKS = 100;
const MAX_COUNT = 99;
const ratings = new Set(DIE_SIDES.map(sides=>"d"+sides));
const writes = new WeakSet();
const countIsValid = n => Number.isSafeInteger(n) && n>0 && n<=MAX_COUNT;
const failed = reason => ({ok:false,reason});

function baseWorldActor(actor,type,actors) {
    return Boolean(actor?.id && actor.documentName==="Actor" && actor.type===type &&
        actor.uuid===`Actor.${actor.id}` && !actor.parent && !actor.isEmbedded && !actor.isToken &&
        !actor.inCompendium && !actor.pack && actors?.get?.(actor.id)===actor);
}

const contextDefaults = () => ({
    user:globalThis.game?.user,actors:globalThis.game?.actors,
    actorClass:globalThis.foundry?.documents?.Actor?.implementation,
    randomID:globalThis.foundry?.utils?.randomID
});
function spawnContext(context) {
    return {...contextDefaults(),...context};
}

export function canTargetEnvironmentSpawnScene(scene,context) {
    const {user,actors}=spawnContext(context);
    return Boolean(user && baseWorldActor(scene,"scene",actors) &&
        scene.canUserModify?.(user,"update")===true);
}

export function canUseEnvironmentSpawnMinion(minion,context) {
    const {user,actors}=spawnContext(context);
    return Boolean(user && baseWorldActor(minion,"singleMinion",actors) &&
        minion.testUserPermission?.(user,"LIMITED")===true);
}

function linkedGroupCount(uuid,minionUuid,actors) {
    const id=uuid.match(/^Actor\.([\w-]+)$/)?.[1];
    const group=id && actors?.get?.(id);
    if (!baseWorldActor(group,"minionGroup",actors)) return 0;
    const {memberCards,counts,defeatedCount}=group.system ?? {};
    const provenance=group.flags?.scrpg?.sceneMinionControl?.sourceUuid===minionUuid;
    if (!provenance && !memberCards?.some?.(card=>card?.sourceUuid===minionUuid)) return 0;
    const occupied=groupOccupancy(counts,defeatedCount);
    const cards=reconcileMemberCards(memberCards,counts,defeatedCount);
    const matches=cards.filter(card=>card.sourceUuid===minionUuid).length;
    // Legacy Controls can have anonymous slots. A generated Control's
    // provenance identifies those slots, not explicitly named other Actors.
    return provenance ? matches+occupied-cards.filter(card=>card.sourceUuid).length : matches;
}

/**
 * Read-only preview. A single send links the individual Minion as before.
 * A multi-Minion send needs one fresh Minion Control, regardless of prior sends.
 */
export function planEnvironmentSpawn(scene,minion,options,context) {
    const {mode,count}=options ?? {};
    if (!canTargetEnvironmentSpawnScene(scene,context)) return failed("invalid-scene");
    if (!canUseEnvironmentSpawnMinion(minion,context)) return failed("invalid-minion");
    if (!ENVIRONMENT_SPAWN_MODES.includes(mode) || !countIsValid(count)) return failed("invalid-count");

    let amount=count;
    if (mode==="perHero") {
        const heroCount=scene.system?.heroCount;
        if (!Number.isSafeInteger(heroCount) || heroCount<0) return failed("invalid-hero-count");
        if (!heroCount) return failed("no-heroes");
        amount*=heroCount;
    }
    if (amount>GROUP_CAPACITY) return failed("group-limit");
    if (!countIsValid(amount)) return failed("count-limit");

    const source=scene.system?.encounterLinks;
    if (!Array.isArray(source) || source.length>MAX_LINKS) return failed("invalid-roster");
    const seen=new Set();
    const links=[];
    let matching;
    let onScene=0;
    const {actors}=spawnContext(context);
    for (const row of source) {
        if (typeof row?.uuid!=="string" || !row.uuid.trim() || seen.has(row.uuid) || !countIsValid(row.count)) {
            return failed("invalid-roster");
        }
        seen.add(row.uuid);
        const copy={uuid:row.uuid,count:row.count};
        links.push(copy);
        if (row.uuid===minion.uuid) {
            matching=copy;
            onScene+=row.count;
        } else {
            try {
                onScene+=row.count*linkedGroupCount(row.uuid,minion.uuid,actors);
            } catch {
                return failed("invalid-roster");
            }
        }
    }
    if (onScene+amount>GROUP_CAPACITY) return {...failed("scene-minion-limit"),onScene,amount};

    if (amount>1) {
        if (!ratings.has(minion.system?.dieType)) return failed("invalid-die");
        if (links.length>=MAX_LINKS) return failed("link-limit");
        return {ok:true,kind:"group",amount,links};
    }

    const previousCount=matching?.count ?? 0;
    const totalCount=previousCount+amount;
    if (!countIsValid(totalCount)) return failed("count-limit");
    if (matching) matching.count=totalCount;
    else {
        if (links.length>=MAX_LINKS) return failed("link-limit");
        links.push({uuid:minion.uuid,count:totalCount});
    }
    return {ok:true,kind:"individual",amount,previousCount,totalCount,changes:{"system.encounterLinks":links}};
}

export function environmentMinionControlData(scene,minion,amount,randomID) {
    const die=minion.system.dieType;
    const name=(minion.name || "Minion")+" - Minion Control";
    const portrait=minion.img;
    const tokenArt=minion.prototypeToken?.texture?.src || portrait;
    return {name,type:"minionGroup",img:portrait,ownership:{default:0},
        prototypeToken:{name,texture:{src:tokenArt}},
        flags:{scrpg:{sceneMinionControl:{sceneUuid:scene.uuid,sourceUuid:minion.uuid}}},
        system:{dieType:die,commandedAction:minion.system.commandedAction || "",
            encounterMode:String(amount),encounterCount:amount,defeatedCount:0,
            counts:groupReinforce({},die,amount),
            memberCards:Array.from({length:amount},()=>createMemberCard(minion,randomID()))}};
}

function appliedRow(updated,scene,uuid,count) {
    const rows=updated?.system?.encounterLinks;
    return updated?.id===scene.id && Array.isArray(rows) &&
        rows.filter(row=>row.uuid===uuid && row.count===count).length===1;
}

async function spawnMinionControl(scene,minion,options,plan,context) {
    const {actorClass,user,randomID}=spawnContext(context);
    if (!user?.isGM || !actorClass?.canUserCreate?.(user) || typeof randomID!=="function") {
        return {...failed("cannot-create-group"),applied:false};
    }
    const group=await actorClass.create(environmentMinionControlData(scene,minion,plan.amount,randomID));
    if (!group?.uuid) return {...failed("group-not-created"),applied:false};
    // Actor creation awaits the server; unrelated edits can have arrived meanwhile.
    // Never delete a successfully created Actor after an uncertain Scene write.
    const fresh=planEnvironmentSpawn(scene,minion,options,context);
    const shared={groupUuid:group.uuid,groupName:group.name,amount:plan.amount};
    if (!fresh.ok || fresh.kind!=="group" || fresh.amount!==plan.amount) {
        const failure=fresh.reason==="scene-minion-limit" ? fresh : failed("group-not-linked");
        return {...failure,...shared,applied:false};
    }
    try {
        const updated=await scene.update({"system.encounterLinks":[...fresh.links,{uuid:group.uuid,count:1}]});
        if (!appliedRow(updated,scene,group.uuid,1)) return {...failed("group-link-unverified"),...shared,applied:false};
    } catch {
        return {...failed("group-link-unverified"),...shared,applied:false};
    }
    return {ok:true,kind:"group",applied:true,...shared};
}

/**
 * Suppress overlapping writes to the same Scene on this client. Foundry's
 * update API does not provide a cross-client compare-and-swap operation.
 */
export async function spawnEnvironmentMinion(scene,minion,options,context) {
    if (!canTargetEnvironmentSpawnScene(scene,context)) return {...failed("invalid-scene"),applied:false};
    if (writes.has(scene)) return {...failed("busy"),applied:false};
    writes.add(scene);
    try {
        const plan=planEnvironmentSpawn(scene,minion,options,context);
        if (!plan.ok) return {...plan,applied:false};
        if (plan.kind==="group") return await spawnMinionControl(scene,minion,options,plan,context);
        const updated=await scene.update(plan.changes);
        if (!appliedRow(updated,scene,minion.uuid,plan.totalCount)) return {...failed("update-unverified"),applied:false};
        return {...plan,applied:true};
    } finally {
        writes.delete(scene);
    }
}
