export const ENVIRONMENT_SPAWN_MODES = Object.freeze(["fixed","perHero"]);
const MAX_LINKS = 100;
const MAX_COUNT = 99;
const writes = new WeakSet();
const countIsValid = n => Number.isSafeInteger(n) && n>0 && n<=MAX_COUNT;
const failed = reason => ({ok:false,reason});

function baseWorldActor(actor,type,actors) {
    return Boolean(actor?.id && actor.documentName==="Actor" && actor.type===type &&
        actor.uuid===`Actor.${actor.id}` && !actor.parent && !actor.isEmbedded && !actor.isToken &&
        !actor.inCompendium && !actor.pack && actors?.get?.(actor.id)===actor);
}

const contextDefaults = () => ({user:globalThis.game?.user,actors:globalThis.game?.actors});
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

/**
 * Read-only preview. A spawn is a count on a Scene Actor's roster, not an
 * Actor clone, token, or combatant. A full roster can still increment an
 * existing row if that row has room.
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
    if (!countIsValid(amount)) return failed("count-limit");

    const source=scene.system?.encounterLinks;
    if (!Array.isArray(source) || source.length>MAX_LINKS) return failed("invalid-roster");
    const seen=new Set();
    const links=[];
    let matching;
    for (const row of source) {
        if (typeof row?.uuid!=="string" || !row.uuid.trim() || seen.has(row.uuid) || !countIsValid(row.count)) {
            return failed("invalid-roster");
        }
        seen.add(row.uuid);
        const copy={uuid:row.uuid,count:row.count};
        links.push(copy);
        if (row.uuid===minion.uuid) matching=copy;
    }

    const previousCount=matching?.count ?? 0;
    const totalCount=previousCount+amount;
    if (!countIsValid(totalCount)) return failed("count-limit");
    if (matching) matching.count=totalCount;
    else {
        if (links.length>=MAX_LINKS) return failed("link-limit");
        links.push({uuid:minion.uuid,count:totalCount});
    }
    return {ok:true,amount,previousCount,totalCount,changes:{"system.encounterLinks":links}};
}

/**
 * Rebuild from the current roster before the single document write. Suppress a
 * second click on this client while a write to the same Scene is in flight.
 * Foundry's normal document update API does not give this helper a cross-client
 * compare-and-swap operation. Do not automatically retry an uncertain write.
 */
export async function spawnEnvironmentMinion(scene,minion,options,context) {
    if (!canTargetEnvironmentSpawnScene(scene,context)) return {...failed("invalid-scene"),applied:false};
    if (writes.has(scene)) return {...failed("busy"),applied:false};
    writes.add(scene);
    try {
        const plan=planEnvironmentSpawn(scene,minion,options,context);
        if (!plan.ok) return {...plan,applied:false};
        const updated=await scene.update(plan.changes);
        const rows=updated?.system?.encounterLinks;
        if (updated?.id!==scene.id || !Array.isArray(rows) ||
            rows.filter(row=>row.uuid===minion.uuid && row.count===plan.totalCount).length!==1) {
            return {...failed("update-unverified"),applied:false};
        }
        return {...plan,applied:true};
    } finally {
        writes.delete(scene);
    }
}
