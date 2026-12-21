import {canActivateFoundryScene} from "./linked-foundry-scenes.js";
import {CHALLENGE_TYPES,effectiveChallengeType} from "./challenge-resolution.js";
import {isDoomsdayDevice} from "./doomsday-initiative.js";
import {groupOccupancy} from "./npcs/rules.js";
import {rosterInitiativeActorUuids} from "./scene-initiative.js";
export const DIFFICULTY = Object.freeze(["easy","moderate","difficult"]);

// Core Rulebook p. 186. These are recommendations, not mandatory encounter budgets.
const quickReference = Object.freeze({
    easy: {successes:"1–2, or 1 with an added complication", minionDie:"d6", lieutenantDie:"d8",
        villain:"None", environment:"None", guidance:"Mostly Easy elements, with no Difficult elements."},
    moderate: {successes:"3–4, or 1–2 with an added complication", minionDie:"d8", lieutenantDie:"d10",
        villain:"Minor villain", environment:"Standard", guidance:"Mostly Moderate elements."},
    difficult: {successes:"5+, or 3–4 with an added complication", minionDie:"d10", lieutenantDie:"d12",
        villain:"Major villain", environment:"Hostile", guidance:"Mostly Difficult elements, with no Easy elements."}
});

export function planningDifficulty(value) {
    return DIFFICULTY.includes(value) ? value : "easy";
}

export function sceneQuickReference(difficulty, heroCount) {
    const heroes=Number(heroCount);
    const count=Number.isSafeInteger(heroes) && heroes>=0 ? heroes : 0;
    return {...quickReference[planningDifficulty(difficulty)], heroCount:count, lieutenantCount:Math.ceil(count/2)};
}

const sceneOrder=["Challenges","Minions","Lieutenants","Villains","Environments"];
const adventureOrder=["Scene Actors","Foundry Scenes","Challenges","Heroes","Villains","Minions","Lieutenants","Environments","Journal Notes"];
const actorGroups=new Map([
    ["scene","Scene Actors"],["challenge","Challenges"],["hero","Heroes"],["villain","Villains"],
    ["singleMinion","Minions"],["minion","Minions"],["minionGroup","Minions"],["lieutenant","Lieutenants"],["environment","Environments"]
]);
const creatable=new Map([
    ["Challenges","challenge"],["Minions","singleMinion"],["Lieutenants","lieutenant"],["Villains","villain"],
    ["Environments","environment"],["Scene Actors","scene"],["Heroes","hero"]
]);

export function encounterGroup(ownerType, target) {
    if (!target?.uuid || target.isToken) return null;
    const label=target.documentName==="Actor" ? actorGroups.get(target.type)
        : target.documentName==="Scene" ? "Foundry Scenes"
        : ["JournalEntry","JournalEntryPage"].includes(target.documentName) ? "Journal Notes" : null;
    const order=ownerType==="scene" ? sceneOrder : ownerType==="adventure" ? adventureOrder : [];
    return order.includes(label) ? label : null;
}

export function planningLinks(links) {
    return Array.from(links ?? []).map(({uuid,count})=>({uuid,count}));
}

export function canAddRosterInitiative(scene,target,user) {
    if (scene.type!=="scene" || !scene.isOwner || !user?.isGM || !target?.testUserPermission(user,"LIMITED")) return false;
    const group=encounterGroup("scene",target);
    // An Environment takes its turn with the Scene, not as a second roster turn.
    return ["Minions","Lieutenants","Villains"].includes(group) || isDoomsdayDevice(target,user);
}

export async function encounterGroups(actor, resolve, user) {
    const order=actor.type==="scene" ? sceneOrder : adventureOrder;
    const inInitiative=actor.type==="scene" && actor.isOwner && user?.isGM
        ? await rosterInitiativeActorUuids(actor,resolve,user) : new Set();
    const rows=await Promise.all(planningLinks(actor.system.encounterLinks).map(async row=>{
        let target;
        try { target=await resolve(row.uuid); } catch { /* A linked entity was deleted or is unavailable. */ }
        const label=encounterGroup(actor.type,target);
        const canOpen=label && target.testUserPermission(user,"LIMITED");
        const isSceneMinionControl=Boolean(canOpen && target.type==="minionGroup" && target.flags?.scrpg?.sceneMinionControl);
        return {...row,group:canOpen ? label : "Unavailable",name:canOpen ? target.name : "Missing or unavailable link",canOpen,
            canAddInitiative:Boolean(canOpen && canAddRosterInitiative(actor,target,user)),
            inInitiative:inInitiative.has(row.uuid),
            isSceneMinionControl, minionControlSize:isSceneMinionControl
                ? groupOccupancy(target.system?.counts,target.system?.defeatedCount) : null,
            challengeTypeLabel:canOpen && label==="Challenges" ? CHALLENGE_TYPES[effectiveChallengeType(target.system ?? {})] : "",
            foundryScene:canOpen && label==="Foundry Scenes",
            activatable:Boolean(canOpen && user.isGM && actor.type==="adventure" && canActivateFoundryScene(target)),
            active:Boolean(target?.documentName==="Scene" && target.active)};
    }));
    return [...order,...(rows.some(row=>row.group==="Unavailable") ? ["Unavailable"] : [])]
        .map(title=>({title,createType:creatable.get(title),
            counted:actor.type==="scene" && ["Minions","Lieutenants","Villains"].includes(title),entries:rows.filter(r=>r.group===title)}));
}

export function addEncounterLink(actorType, links, target, section) {
    const group=encounterGroup(actorType,target);
    if (!group || (section && section!==group)) return null;
    const next=planningLinks(links);
    if (next.some(r=>r.uuid===target.uuid) || next.length>=100) return null;
    next.push({uuid:target.uuid,count:1});
    return next;
}

export function sceneTurnTransition(items, activeId, nextId) {
    const entries=items.filter(item=>item.type==="initiativeActor");
    const next=entries.find(item=>item.id===nextId);
    if (!next || next.system.acted || next.id===activeId) return null;
    const previous=entries.find(item=>item.id===activeId && !item.system.acted);
    return {activeId:next.id,done:previous?.id ?? null};
}
