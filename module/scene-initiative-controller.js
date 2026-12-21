import {isChallengeResolved} from "./challenge-resolution.js";
import {doomsdayTurnPatch,isDoomsdayDevice,sceneClockZone} from "./doomsday-initiative.js";
import {sceneTurnTransition} from "./encounter-planning.js";
import {initiativeActorUuid,initiativeEntry,readInitiativeParticipant,resolveInitiativeDocument} from "./scene-initiative.js";
import {syncSceneModsToMaps} from "./scene-mods.js";
import {updateSceneParticipantStatus} from "./scene-participant-status.js";

const activeWrites=new WeakMap();

/** Serialize competing inputs from the Scene sheet and native tracker on this client. */
export async function withSceneInitiativeWrite(scene,operation,{wait=false}={}) {
    while (activeWrites.has(scene)) {
        if (!wait) return false;
        await activeWrites.get(scene);
    }
    let finish;
    activeWrites.set(scene,new Promise(resolve=>{finish=resolve;}));
    try { return await operation(); }
    finally { activeWrites.delete(scene);finish(); }
}

const defaultConfirm=()=>foundry.applications.api.DialogV2.confirm({
    window:{title:"Remove participant?"},
    content:"<p>Remove this entry from Initiative? The Actor will not be deleted.</p>",
    rejectClose:false
});

export function createSceneInitiativeController(scene,{
    session=globalThis.game,resolve=globalThis.fromUuid,
    canEdit=()=>Boolean(session?.user?.isGM),
    warn=message=>globalThis.ui?.notifications.warn(message),
    confirmRemoval=defaultConfirm,
    syncMods=()=>syncSceneModsToMaps({actor:scene,isEditable:canEdit()},session),
    syncStatus=zone=>updateSceneParticipantStatus(scene,zone,{session,resolve})
}={}) {
    const editable=()=>scene?.type==="scene" && scene.isOwner && canEdit();
    const actorFor=ref=>ref===scene.uuid ? scene : resolve(ref);
    const entry=id=>{
        const item=scene.items.get(id);
        return item?.type==="initiativeActor" ? item : null;
    };
    const withEdit=operation=>editable() ? withSceneInitiativeWrite(scene,operation) : Promise.resolve(false);
    const clearActive=id=>scene.system.activeInitiativeId===id ? scene.update({
        "system.activeInitiativeId":"","system.initiativeStarted":true
    }) : undefined;
    const syncRelatedMods=async verb=>{
        try {await syncMods();}
        catch(error){warn("Participant "+verb+", but Scene Mods could not sync: "+(error.message??error));}
    };
    async function syncParticipantStatus(zone) {
        const result=await syncStatus(zone);
        if (result?.failed) warn("The Scene Tracker changed, but some Hero Status updates could not be saved.");
        return result;
    }
    function add(uuid,{exactToken=false}={}) {
        if (typeof uuid!=="string" || !uuid) return Promise.resolve(false);
        return withEdit(async()=>{
            const document=await resolveInitiativeDocument(uuid,actorFor,session?.user);
            if (!document?.actor) throw Error("Drop an Actor you can see onto Initiative.");
            if (!editable()) return false;
            const participant=initiativeEntry(document.actor,exactToken ? document.token : null);
            const ref=initiativeActorUuid(participant);
            if (scene.items.some(item=>item.type==="initiativeActor" && initiativeActorUuid(item)===ref)) {
                throw Error("This Actor is already on the Initiative tracker.");
            }
            const entries=await scene.createEmbeddedDocuments("Item",[participant]);
            await syncRelatedMods("added");
            return entries;
        });
    }
    function setActed(id,acted) {
        return withEdit(async()=>{
            const item=entry(id);
            if (!item || item.system.acted===acted) return;
            await item.update({"system.acted":acted});
            await clearActive(id);
        });
    }
    async function remove(id,confirm=false) {
        if (!editable()) return;
        const item=entry(id);
        if (!item || (confirm && !await confirmRemoval(item))) return;
        return withEdit(async()=>{
            if (entry(id)!==item) return;
            await scene.deleteEmbeddedDocuments("Item",[id]);
            await clearActive(id);
            await syncRelatedMods("removed");
        });
    }
    function reset() {
        return withEdit(async()=>{
            const updates=scene.items.filter(item=>item.type==="initiativeActor")
                .map(item=>({_id:item.id,"system.acted":false}));
            if (updates.length) await scene.updateEmbeddedDocuments("Item",updates);
            return scene.update({"system.activeInitiativeId":"","system.advancedDoomsdayIds":[],"system.initiativeStarted":false});
        });
    }
    function handoff(id) {
        return withEdit(async()=>{
            const plan=sceneTurnTransition(scene.items,scene.system.activeInitiativeId,id);
            if (!plan) return;
            const previousZone=sceneClockZone(scene.system);
            const next=entry(plan.activeId);
            const target=await readInitiativeParticipant(next,actorFor,session?.user);
            if (!editable()) return false;
            const advance=isDoomsdayDevice(target,session?.user)
                ? doomsdayTurnPatch(scene.system,next,isChallengeResolved(target.system)) : null;
            if (plan.done) await scene.updateEmbeddedDocuments("Item",[{_id:plan.done,"system.acted":true}]);
            await scene.update({"system.activeInitiativeId":plan.activeId,"system.initiativeStarted":true,...advance});
            if (advance) {
                const currentZone=sceneClockZone(scene.system);
                if (currentZone!==previousZone) await syncParticipantStatus(currentZone);
            }
        });
    }
    async function open(id) {
        if (!editable()) return;
        const item=entry(id);
        if (!item) return;
        const actor=await readInitiativeParticipant(item,actorFor,session?.user);
        if (actor?.sheet) return actor.sheet.render(actor.sheet.isV2 ? {force:true} : true);
    }
    function command(name,id) {
        if (name==="add-scene") return add(scene.uuid);
        if (name==="active") return handoff(id);
        if (name==="done" || name==="return") return setActed(id,name==="done");
        if (name==="remove") return remove(id);
        if (name==="reset") return reset();
        if (name==="open") return open(id);
    }
    const use=control=>command(control.dataset.sceneInitiativeCommand,
        control.closest("[data-scene-initiative-id]")?.dataset.sceneInitiativeId);
    return {command,use,add,setActed,remove,reset,handoff,open,syncStatus:syncParticipantStatus};
}
