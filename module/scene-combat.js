import {withSceneInitiativeWrite} from "./scene-initiative-controller.js";
import {initiativeActorUuid, readSceneInitiative} from "./scene-initiative.js";
import {combatantInitiativeRef, planCombatantImport, planSceneParticipantProjection} from "./scene-combat-roster.js";
import {syncSceneModsToMaps} from "./scene-mods.js";

const SCENE_FLAG = "sceneSheetUuid";
// Foundry mutates each database operation (including setting its parent).
const projectionOptions = () => ({scrpgCombatProjection:true});
const actorRef = /^Actor\.([\w-]+)$/;
const values = collection => [...(collection?.values?.() ?? collection ?? [])];
const warnings = message => globalThis.ui?.notifications.warn(message);
const queue = new WeakMap();
const advancingRounds = new WeakSet();

function enqueue(combat, operation) {
    const job = (queue.get(combat) ?? Promise.resolve()).catch(()=>{}).then(operation);
    queue.set(combat,job);
    return job;
}

const linkedRef = combat => combat?.getFlag?.("scrpg",SCENE_FLAG);
export const hasSceneCombatLink = combat => Boolean(linkedRef(combat));
const currentMap = session => session?.scenes?.current;

function encounterMap(combat,session) {
    if (combat.scene) return combat.scene;
    if (combat.round > 0) return null;
    const maps = new Set(values(combat.combatants).map(c=>c.sceneId).filter(Boolean));
    if (maps.size > 1) return null;
    if (maps.size === 1) return session.scenes?.get([...maps][0]) ?? null;
    return currentMap(session) ?? null;
}

export function sceneCombatCandidates(combat,session=globalThis.game) {
    const map = combat && encounterMap(combat,session);
    if (map?.documentName !== "Scene" || map.pack || session?.scenes?.get(map.id)!==map) return [];
    return values(session.actors).filter(actor=>actor.type==="scene" && !actor.isToken && !actor.pack &&
        actor.getFlag?.("scrpg","trackerMapUuid")===map.uuid);
}

export function linkedCombatScene(combat,session=globalThis.game) {
    const id = actorRef.exec(linkedRef(combat) ?? "")?.[1];
    if (!id) return null;
    const actor = session?.actors?.get(id);
    return sceneCombatCandidates(combat,session).includes(actor) ? actor : null;
}

export function sceneCombatForScene(scene,session=globalThis.game) {
    return values(session?.combats).find(c=>c.round>0 && linkedCombatScene(c,session)===scene) ?? null;
}

export function prepareSceneCombatUpdate(combat,changes,options,userId,{
    session=globalThis.game, warn=warnings
}={}) {
    if (options?.scrpgCombatProjection || !session?.user || userId!==session.user.id) return;
    if (combat.round>0 && hasSceneCombatLink(combat)) {
        if (["round","turn","scene"].some(key=>Object.hasOwn(changes,key))) {
            warn("Use the linked Scene Sheet’s Initiative controls to change turns or rounds. End this encounter before unlinking its map.");
            return false;
        }
        return;
    }
    if (!session.user.isGM || combat.round>0 || !(Number(changes.round)>0)) return;
    const candidates=sceneCombatCandidates(combat,session);
    const selected=hasSceneCombatLink(combat) ? linkedCombatScene(combat,session) : candidates.length===1 ? candidates[0] : null;
    if (!selected) {
        if (candidates.length>1 || hasSceneCombatLink(combat)) {
            warn("Choose a linked Scene Sheet in Combat Encounters before starting.");
            return false;
        }
        return;
    }
    if (!selected.isOwner || sceneCombatForScene(selected,session)) {
        warn("That Scene Sheet already has a running encounter or you cannot edit it.");
        return false;
    }
    const map=encounterMap(combat,session);
    changes.scene=map.id;
    changes.turn=null;
    changes.flags ??= {};
    changes.flags.scrpg ??= {};
    changes.flags.scrpg[SCENE_FLAG]=selected.uuid;
}

export async function selectSceneCombatSheet(combat,uuid,session=globalThis.game) {
    if (!session?.user?.isGM || combat.round>0 || !combat.canUserModify(session.user,"update")) return;
    const scene=sceneCombatCandidates(combat,session).find(candidate=>candidate.uuid===uuid && candidate.isOwner);
    if (!scene) return;
    return combat.update({scene:encounterMap(combat,session).id,["flags.scrpg."+SCENE_FLAG]:scene.uuid},projectionOptions());
}

export async function advanceLinkedSceneRound(scene,reset,session=globalThis.game) {
    const combat=sceneCombatForScene(scene,session);
    if (!combat) return reset();
    if (!session?.user?.isGM || !combat.canUserModify(session.user,"update") || advancingRounds.has(combat)) return;
    advancingRounds.add(combat);
    try {
        return await enqueue(combat,async()=>{
            if (sceneCombatForScene(scene,session)!==combat) return;
            const result=await reset();
            if (!result || sceneCombatForScene(scene,session)!==combat) return result;
            await combat.update({round:combat.round+1,turn:null},projectionOptions());
            return result;
        });
    } finally {advancingRounds.delete(combat);}
}

const normalize = ref => ref?.match(/^(Scene\.[\w-]+\.Token\.[\w-]+)(?:\.Actor\.[\w-]+)?$/)?.[1] ?? ref;
export async function readCombatSceneInitiative(scene,resolve,user,session=globalThis.game) {
    const combat=sceneCombatForScene(scene,session);
    if (!combat || user?.isGM) return readSceneInitiative(scene,resolve,user);
    const hidden=new Set(values(combat.combatants)
        .filter(c=>c.hidden && !c.visible).map(combatantInitiativeRef).filter(Boolean));
    return readSceneInitiative(scene,resolve,user,{include:ref=>!hidden.has(normalize(ref))});
}

const initiativeItems = scene => values(scene.items).filter(item=>item.type==="initiativeActor");

function editableLink(combat,session) {
    const scene=combat?.round>0 && session?.combats?.get(combat.id)===combat
        ? linkedCombatScene(combat,session) : null;
    return scene?.isOwner && combat.canUserModify(session?.user,"update") ? scene : null;
}

async function syncNativeCombatants(combat,scene,session,resolve,{removeRef}={}) {
    if (editableLink(combat,session)!==scene) return;
    if (removeRef) {
        // Drop only the representation of the row explicitly removed on the Scene Sheet.
        const ids=values(combat.combatants).filter(c=>combatantInitiativeRef(c)===removeRef).map(c=>c.id);
        if (ids.length) await combat.deleteEmbeddedDocuments("Combatant",ids,projectionOptions());
    }
    const {additions,turn}=await planSceneParticipantProjection(scene,combat,resolve,session.user);
    if (editableLink(combat,session)!==scene) return;
    if (additions.length) {
        await combat.createEmbeddedDocuments("Combatant",additions,projectionOptions());
        const after=await planSceneParticipantProjection(scene,combat,resolve,session.user);
        if (combat.turn!==after.turn) await combat.update({turn:after.turn},projectionOptions());
    } else if (combat.turn!==turn) await combat.update({turn},projectionOptions());
}

async function importNativeCombatants(combat,scene,session,resolve,{removeRef,includeScene=false}={}) {
    const changed=await withSceneInitiativeWrite(scene,async()=>{
        if (editableLink(combat,session)!==scene) return false;
        const removed=removeRef && !values(combat.combatants).some(c=>combatantInitiativeRef(c)===removeRef)
            ? initiativeItems(scene).filter(item=>normalize(initiativeActorUuid(item))===removeRef) : [];
        const deleted=removed.map(item=>item.id);
        if (deleted.length) {
            await scene.deleteEmbeddedDocuments("Item",deleted,projectionOptions());
            if (deleted.includes(scene.system.activeInitiativeId)) {
                await scene.update({"system.activeInitiativeId":"","system.initiativeStarted":true},projectionOptions());
            }
        }
        const {additions,updates}=planCombatantImport(scene,combat,{includeScene});
        if (updates.length) await scene.updateEmbeddedDocuments("Item",updates,projectionOptions());
        if (additions.length) await scene.createEmbeddedDocuments("Item",additions,projectionOptions());
        if (deleted.length || updates.length || additions.length) {
            try {await syncSceneModsToMaps({actor:scene,isEditable:true},session);}
            catch (error) {warnings("Initiative synced, but Scene Mods could not sync: "+error.message);}
        }
        return true;
    },{wait:true});
    if (changed) await syncNativeCombatants(combat,scene,session,resolve);
}

export function registerSceneCombatSync({
    hooks=globalThis.Hooks, getSession=()=>globalThis.game, resolve=uuid=>globalThis.fromUuid(uuid),
    refresh=()=>{}, warn=warnings
}={}) {
    const localGM = (options, userId) => {
        const user = getSession()?.user;
        return user?.isGM && userId===user.id && !options?.scrpgCombatProjection;
    };
    const run = (combat, work) => enqueue(combat,work).catch(error=>{
        warn("Could not sync Combat Encounters with the Scene Sheet: "+(error.message??error));
    }).finally(refresh);
    hooks.on("preUpdateCombat",(combat,changes,options,userId)=>
        prepareSceneCombatUpdate(combat,changes,options,userId,{session:getSession(),warn}));
    hooks.on("updateCombat",(combat,changes,options,userId)=>{
        refresh();
        if (!localGM(options,userId) || !Object.hasOwn(changes,"round") || Number(changes.round)!==1) return;
        const session=getSession(), scene=editableLink(combat,session);
        if (scene) void run(combat,()=>importNativeCombatants(combat,scene,session,resolve,{includeScene:true}));
    });
    hooks.on("deleteCombat",refresh);
    for (const event of ["createCombatant","updateCombatant","deleteCombatant"]) {
        hooks.on(event,(combatant,data,options,userId)=>{
            // Foundry only passes changed data to the update hook.
            if (event!=="updateCombatant") [options,userId]=[data,options];
            const combat=combatant.parent;
            if (!hasSceneCombatLink(combat)) return;
            refresh();
            if (!localGM(options,userId)) return;
            const session=getSession(), scene=editableLink(combat,session);
            if (!scene) return;
            const removeRef=event==="deleteCombatant" ? combatantInitiativeRef(combatant) : null;
            void run(combat,()=>importNativeCombatants(combat,scene,session,resolve,{removeRef}));
        });
    }
    hooks.on("updateActor",(scene,changes,options,userId)=>{
        if (scene.type!=="scene") return;
        refresh();
        if (!localGM(options,userId)) return;
        const session=getSession(), combat=sceneCombatForScene(scene,session);
        if (combat && editableLink(combat,session)===scene) void run(combat,()=>syncNativeCombatants(combat,scene,session,resolve));
    });
    for (const event of ["createItem","updateItem","deleteItem"]) {
        hooks.on(event,(item,data,options,userId)=>{
            if (item.type!=="initiativeActor" || item.parent?.type!=="scene") return;
            if (event!=="updateItem") [options,userId]=[data,options];
            refresh();
            if (!localGM(options,userId)) return;
            const session=getSession(), scene=item.parent, combat=sceneCombatForScene(scene,session);
            if (combat && editableLink(combat,session)===scene) {
                const removeRef=event==="deleteItem" ? normalize(initiativeActorUuid(item)) : null;
                void run(combat,()=>syncNativeCombatants(combat,scene,session,resolve,{removeRef}));
            }
        });
    }
}
