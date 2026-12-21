import {isDoomsdayDevice} from "./doomsday-initiative.js";

export function initiativeActorUuid(entry) {
    return entry?.system.actorUuid || entry?.system.challengeUuid || "";
}

export function initiativeParticipant(actor,user) {
    return Boolean(actor?.uuid && actor.documentName==="Actor" && actor.testUserPermission(user,"LIMITED"));
}

export function initiativeEntry(actor) {
    return {type:"initiativeActor",name:actor.name,img:actor.img,
        system:{actorUuid:actor.uuid,acted:false}};
}

export async function resolveInitiativeActor(uuid,resolve,user) {
    if (!uuid) return null;
    try {
        const doc=await resolve(uuid);
        const actor=doc?.documentName==="Token" ? doc.actor : doc;
        return initiativeParticipant(actor,user) ? actor : null;
    } catch { return null; }
}

export function readInitiativeParticipant(entry,resolve,user) {
    return resolveInitiativeActor(initiativeActorUuid(entry),resolve,user);
}

export async function readSceneInitiative(scene,resolve,user) {
    const sceneSystem=scene.system;
    const activeId=sceneSystem.activeInitiativeId;
    const entries=await Promise.all(scene.items.filter(item=>item.type==="initiativeActor").map(async item=>{
        const actor=await readInitiativeParticipant(item,resolve,user);
        const uuid=initiativeActorUuid(item);
        return {id:item.id,acted:item.system.acted,name:actor?.name ?? (uuid ? "Actor unavailable" : item.name),
            active:item.id===activeId && !item.system.acted,entryExists:Boolean(actor || !uuid),
            canOpen:Boolean(actor && actor.uuid!==scene.uuid),isScene:actor?.uuid===scene.uuid,isDoomsday:isDoomsdayDevice(actor,user)};
    }));
    return {
        available:entries.filter(row=>!row.acted), done:entries.filter(row=>row.acted),
        started:Boolean(activeId || sceneSystem.initiativeStarted || entries.some(row=>row.acted)),
        active:entries.find(entry=>entry.active)?.name
    };
}
