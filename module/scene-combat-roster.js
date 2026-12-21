import {initiativeActorUuid,initiativeEntry,resolveInitiativeDocument} from "./scene-initiative.js";

const hiddenPortrait="icons/svg/mystery-man.svg";
const worldActorRef=/^Actor\.([\w-]+)$/;
const mapTokenRef=/^(Scene\.([\w-]+)\.Token\.[\w-]+)(?:\.Actor\.[\w-]+)?$/;
const values=collection=>Array.from(collection?.values?.() ?? collection ?? []);
const rowId=row=>row.id ?? row._id;
const isWorldActor=actor=>actor?.documentName==="Actor" && !actor.isToken && !actor.pack && worldActorRef.test(actor.uuid);
const actorRef=actor=>isWorldActor(actor) ? actor.uuid : "";
const tokenRef=token=>token?.documentName==="Token" ? (mapTokenRef.exec(token.uuid)?.[1] ?? "") : "";
const normalizedRef=ref=>worldActorRef.test(ref) ? ref : (mapTokenRef.exec(ref)?.[1] ?? "");
const onMap=(ref,combat)=>Boolean(combat?.scene?.id && mapTokenRef.exec(ref)?.[2]===combat.scene.id);
const worldRefForToken=token=>token?.actorId ? "Actor."+token.actorId : "";

function sceneRows(scene) {
    return values(scene?.items).filter(item=>item.type==="initiativeActor")
        .map(item=>({item,ref:normalizedRef(initiativeActorUuid(item))})).filter(row=>row.ref);
}

/** Native linked and unlinked tokens keep their exact identities; tokenless Combatants are world Actor docs. */
export function combatantInitiativeRef(combatant) {
    const exact=tokenRef(combatant?.token);
    if (exact) return exact;
    if (combatant?.tokenId) {
        // A delete hook can run after the Token document is gone.
        const sceneId=combatant.sceneId ?? combatant.parent?.scene?.id;
        if (!sceneId) return "";
        return mapTokenRef.exec("Scene."+sceneId+".Token."+combatant.tokenId)?.[1] ?? "";
    }
    return actorRef(combatant?.actor);
}

function nativeEntry(combatant,combat) {
    const ref=combatantInitiativeRef(combatant);
    if (!ref) return null;
    const token=combatant.token;
    if (combatant.tokenId && !token) return null;
    const actor=combatant.actor;
    if (token && (actor?.documentName!=="Actor" || actor.pack || !token.actorId || !onMap(ref,combat))) return null;
    return {ref,token,actor,base:token ? worldRefForToken(token) : ref,
        hidden:Boolean(combatant.hidden || token?.hidden)};
}

function addition({actor,token,hidden}) {
    const data=initiativeEntry(actor,token);
    return hidden ? {...data,name:"Hidden participant",img:hiddenPortrait} : data;
}

/** Import with token identities first so generic Actor rows cannot create phantom duplicates. */
export function planCombatantImport(scene,combat,{includeScene=true}={}) {
    const rows=sceneRows(scene);
    const refs=new Set(rows.map(row=>row.ref));
    const native=values(combat?.combatants).map(doc=>nativeEntry(doc,combat)).filter(Boolean);
    const additions=[],updates=[];
    const tokenActors=new Set(native.filter(row=>row.token).map(row=>row.base));
    const self=actorRef(scene);
    for (const entry of native.filter(row=>row.token)) {
        if (refs.has(entry.ref)) continue;
        const generic=entry.base!==self && rows.find(row=>row.ref===entry.base && refs.has(row.ref));
        if (generic) {
            updates.push({_id:rowId(generic.item),"system.actorUuid":entry.ref,
                ...(entry.hidden ? {name:"Hidden participant",img:hiddenPortrait} : {})});
            refs.delete(entry.base);
        } else additions.push(addition(entry));
        refs.add(entry.ref);
    }
    for (const entry of native.filter(row=>!row.token)) {
        if (refs.has(entry.ref) || (entry.ref!==self && tokenActors.has(entry.ref))) continue;
        additions.push(addition(entry));
        refs.add(entry.ref);
    }
    if (includeScene && self && !refs.has(self)) additions.push(initiativeEntry(scene));
    return {additions,updates};
}

async function resolveSceneRow(scene,combat,row,resolve,user) {
    const document=await resolveInitiativeDocument(row.ref,value=>value===scene.uuid ? scene : resolve(value),user);
    const {actor,token}=document ?? {};
    if (!actor) return null;
    if (token) {
        const ref=tokenRef(token);
        if (ref!==row.ref || !onMap(ref,combat) || !token.actorId || !token.id) return null;
        return {...row,base:worldRefForToken(token),payload:{
            tokenId:token.id,sceneId:combat.scene.id,actorId:token.actorId,hidden:Boolean(token.hidden)
        }};
    }
    if (actorRef(actor)!==row.ref) return null;
    return {...row,base:row.ref,payload:{actorId:actor.id ?? worldActorRef.exec(row.ref)[1]}};
}

/** Plan missing Combatants and the numeric native turn. Never delete native documents. */
export async function planSceneParticipantProjection(scene,combat,resolve,user) {
    const rows=(await Promise.all(sceneRows(scene).map(row=>resolveSceneRow(scene,combat,row,resolve,user)))).filter(Boolean);
    const nativeEntries=values(combat?.combatants).map(doc=>nativeEntry(doc,combat)).filter(Boolean);
    const nativeRefs=new Set(nativeEntries.map(row=>row.ref));
    const tokenActors=new Set([...nativeEntries.filter(row=>row.token).map(row=>row.base),
        ...rows.filter(row=>row.payload.tokenId).map(row=>row.base)]);
    const additions=[];
    for (const row of rows) {
        if (nativeRefs.has(row.ref)) continue;
        if (!row.payload.tokenId && row.ref!==scene.uuid && tokenActors.has(row.ref)) continue;
        additions.push(row.payload);
        nativeRefs.add(row.ref);
    }
    const active=rows.find(({item})=>rowId(item)===scene.system?.activeInitiativeId && !item.system?.acted);
    const turns=Array.isArray(combat?.turns) ? combat.turns : [];
    const choices=turns.map(doc=>nativeEntry(doc,combat));
    let turn=active ? choices.findIndex(row=>row?.ref===active.ref) : -1;
    if (active && turn<0 && !active.payload.tokenId) {
        const tokenTurns=choices.flatMap((row,index)=>row?.token && row.base===active.ref ? [index] : []);
        if (tokenTurns.length===1) [turn]=tokenTurns;
    }
    return {additions,turn:turn>=0 ? turn : null};
}
