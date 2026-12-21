import {isDoomsdayDevice} from "./doomsday-initiative.js";

export function initiativeActorUuid(entry) {
    return entry?.system.actorUuid || entry?.system.challengeUuid || "";
}

export function initiativeParticipant(actor,user) {
    return Boolean(actor?.uuid && actor.documentName==="Actor" && actor.testUserPermission(user,"LIMITED"));
}

export function initiativeEntry(actor,token) {
    return {type:"initiativeActor",name:token?.name || actor.name,img:token?.texture?.src || actor.img,
        system:{actorUuid:token?.uuid ?? actor.uuid,acted:false}};
}

async function resolveInitiativeDocument(uuid,resolve,user) {
    if (!uuid) return null;
    try {
        const doc=await resolve(uuid);
        const token=doc?.documentName==="Token" ? doc : doc?.isToken ? doc.token : null;
        if (token?.hidden && !user?.isGM) return {hidden:true};
        const actor=token?.actor ?? doc;
        return initiativeParticipant(actor,user) ? {actor,token} : null;
    } catch { return null; }
}

export async function resolveInitiativeActor(uuid,resolve,user) {
    return (await resolveInitiativeDocument(uuid,resolve,user))?.actor ?? null;
}

export function readInitiativeParticipant(entry,resolve,user) {
    return resolveInitiativeActor(initiativeActorUuid(entry),resolve,user);
}

export async function readSceneInitiative(scene,resolve,user) {
    const sceneSystem=scene.system;
    const activeId=sceneSystem.activeInitiativeId;
    const entries=(await Promise.all(scene.items.filter(item=>item.type==="initiativeActor").map(async item=>{
        const uuid=initiativeActorUuid(item);
        const document=await resolveInitiativeDocument(uuid,resolve,user);
        if (document?.hidden) return null;
        const {actor,token}=document ?? {};
        return {id:item.id,acted:item.system.acted,name:token?.name || actor?.name || (uuid ? "Actor unavailable" : item.name),
            active:item.id===activeId && !item.system.acted,entryExists:Boolean(actor || !uuid),
            canOpen:Boolean(actor && actor.uuid!==scene.uuid),isScene:actor?.uuid===scene.uuid,isDoomsday:isDoomsdayDevice(actor,user)};
    }))).filter(Boolean);
    return {
        available:entries.filter(row=>!row.acted), done:entries.filter(row=>row.acted),
        started:Boolean(activeId || sceneSystem.initiativeStarted || entries.some(row=>row.acted)),
        active:entries.find(entry=>entry.active)?.name
    };
}
