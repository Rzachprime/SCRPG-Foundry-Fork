import {EFFECT_MIME,combatEffectFromMessage,readEffectDrop} from "./combat-cards.js";
import {initiativeActorUuid} from "./scene-initiative.js";

const storedKey="sceneMods";
const activeKey="activeSceneMods";
const idPattern=/^[A-Za-z0-9_-]{1,32}$/;
const scenePattern=/^Actor\.[A-Za-z0-9_-]{1,32}$/;
const tokenPattern=/^Scene\.([A-Za-z0-9_-]{1,32})\.Token\.[A-Za-z0-9_-]{1,32}(?:\.Actor\.[A-Za-z0-9_-]{1,32})?$/;
const maxRows=24, maxTargets=48, maxParticipants=144;
const labels=Object.freeze({all:"All Actions",attack:"Attack",boost:"Boost",hinder:"Hinder",defend:"Defend",overcome:"Overcome",recover:"Recover"});
const acceptedTypes=new Set(["hero","villain","lieutenant","singleMinion","minion","minionGroup","summon","sidekick","environment","challenge"]);
const currentMap=()=>globalThis.canvas?.scene;
const viewableRollMap=(actor,map)=>map?.id && (!actor?.isToken || actor.token?.parent?.id===map.id);
const editable=(sheet,session)=>Boolean(session?.user?.isGM && sheet?.isEditable && sheet.actor?.isOwner && sheet.actor.type==="scene"
    && !sheet.actor.pack && !sheet.actor.isToken && scenePattern.test(sheet.actor.uuid??""));
const canEditMap=(map,session)=>Boolean(map?.id && !map.pack && map.canUserModify?.(session?.user,"update"));
const synchronized=new WeakMap();
const bound=new WeakSet();
const num=value=>Number.isSafeInteger(value) && value!==0 && Math.abs(value)<=99;
const safeName=name=>String(name??"").trim().slice(0,90) || "Scene Mod";
const actionName=kind=>String(kind??"").trim().toLowerCase().replace(/^damage$/,"attack").replace(/^heal(?:ing)?$/,"recover");
const signed=value=>(value>0?"+":"")+value;

/** Use a world Actor or token ref, never copy an Actor from a compendium. */
export function sceneModTargetRef(uuid) {
    if (typeof uuid!=="string") return null;
    if (scenePattern.test(uuid)) return uuid;
    if (!tokenPattern.test(uuid)) return null;
    return uuid.split(".Actor.")[0];
}

function refs(values,max=maxTargets) {
    return Array.isArray(values) ? [...new Set(values.slice(0,max).map(sceneModTargetRef).filter(Boolean))] : [];
}

export function sceneModRows(values) {
    if (!Array.isArray(values)) return [];
    const rows=new Map();
    for (const row of values.slice(0,maxRows)) {
        if (!idPattern.test(row?.id??"") || rows.has(row.id) || !num(row.value)
            || !Object.hasOwn(labels,row.action) || !["everyone","targets"].includes(row.scope)) continue;
        rows.set(row.id,{id:row.id,name:safeName(row.name),value:row.value,enabled:row.enabled===true,
            scope:row.scope,action:row.action,targets:refs(row.targets)});
    }
    return [...rows.values()];
}

function activeMapMods(map) {
    const data=map?.getFlag?.("scrpg",activeKey);
    return scenePattern.test(data?.sourceUuid??"") ? data : null;
}

function mapHasActor(actor,map) {
    if (actor.isToken) return actor.token?.parent?.id===map.id && Boolean(map.tokens?.get(actor.token.id));
    for (const token of map.tokens?.values?.() ?? map.tokens ?? []) if (token.actorId===actor.id || token.actor?.id===actor.id) return true;
    return false;
}

/** Snapshot from the current Foundry map, never from a privately owned setup Actor. */
export function sceneModsForRoll(actor,actions,{map=currentMap()}={}) {
    const published=activeMapMods(map);
    if (!published || !acceptedTypes.has(actor?.type) || !viewableRollMap(actor,map)) return [];
    const identity=new Set([sceneModTargetRef(actor.uuid),sceneModTargetRef(actor.token?.uuid),
        sceneModTargetRef(actor.token?.actorId ? "Actor."+actor.token.actorId : null)].filter(Boolean));
    if (!identity.size) return [];
    const actionSet=new Set((Array.isArray(actions) ? actions : [actions]).map(actionName));
    const listed=refs(published.participants,maxParticipants).some(uuid=>identity.has(uuid));
    const isHere=listed || mapHasActor(actor,map);
    return sceneModRows(published.rows)
        .filter(row=>row.enabled && (row.action==="all" || actionSet.has(row.action))
            && (row.scope==="everyone" ? isHere : row.targets.some(ref=>identity.has(ref))))
        .map(({id,name,value,action})=>({id:"scene-"+id,name,value,action}));
}

/** Publish only live roll inputs (not planning notes or Actor names). */
function operationalMods(actor) {
    const rows=sceneModRows(actor.getFlag("scrpg",storedKey)).filter(row=>row.enabled)
        .map(row=>({...row,targets:row.scope==="targets" ? row.targets : []}));
    const participants=refs(Array.from(actor.items?.values?.() ?? actor.items ?? []).filter(item=>item.type==="initiativeActor").map(initiativeActorUuid),maxParticipants);
    return {sourceUuid:actor.uuid,rows,participants};
}

export async function syncSceneModsToMaps(sheet,session=globalThis.game) {
    if (!editable(sheet,session)) return;
    const actor=sheet.actor;
    const updates=[];
    for (const map of session.scenes?.values?.() ?? session.scenes ?? []) {
        if (activeMapMods(map)?.sourceUuid===actor.uuid && canEditMap(map,session)) updates.push(map.setFlag("scrpg",activeKey,operationalMods(actor)));
    }
    await Promise.all(updates);
}

export async function sceneModsView(sheet,{session=globalThis.game,map=currentMap(),resolve=globalThis.fromUuid}={}) {
    if (!editable(sheet,session)) return null;
    const state=activeMapMods(map);
    const active=state?.sourceUuid===sheet.actor.uuid;
    const rows=await Promise.all(sceneModRows(sheet.actor.getFlag("scrpg",storedKey)).map(async row=>({
        ...row,signed:signed(row.value),everyone:row.scope==="everyone",canRemove:true,
        actions:Object.entries(labels).map(([id,label])=>({id,label,selected:id===row.action})),
        targets:await Promise.all(row.targets.map(async uuid=>{
            let target;
            try {target=await resolve?.(uuid);}
            catch { /* Removed or inaccessible */ }
            return {uuid,name:target?.name ?? "Unavailable character"};
        }))
    })));
    return {editable:true,mapName:map?.name??"",active,canActivate:canEditMap(map,session)&&!state,
        canDeactivate:canEditMap(map,session)&&active,rows};
}

function queue(sheet,work) {
    const actor=sheet.actor;
    const next=(synchronized.get(actor) ?? Promise.resolve()).catch(()=>{}).then(work);
    synchronized.set(actor,next);
    return next.finally(()=>{if(synchronized.get(actor)===next)synchronized.delete(actor);});
}

async function updateConfigured(sheet,session,change) {
    return queue(sheet,async()=>{
        if (!editable(sheet,session)) return false;
        const rows=sceneModRows(sheet.actor.getFlag("scrpg",storedKey));
        if (!await change(rows)) return false;
        if (!editable(sheet,session)) return false;
        await sheet.actor.setFlag("scrpg",storedKey,rows);
        await syncSceneModsToMaps(sheet,session);
        return true;
    });
}

async function toggleMap(sheet,enable,map,session) {
    if (!editable(sheet,session) || !canEditMap(map,session)) return false;
    return queue(sheet,async()=>{
        if (!editable(sheet,session) || !canEditMap(map,session)) return false;
        const state=activeMapMods(map);
        if (enable) {
            if (state && state.sourceUuid!==sheet.actor.uuid) throw Error("Stop the other Scene's Mods on this map first.");
            await map.setFlag("scrpg",activeKey,operationalMods(sheet.actor));
        } else {
            if (state?.sourceUuid!==sheet.actor.uuid) return false;
            await map.unsetFlag("scrpg",activeKey);
        }
        return true;
    });
}

function editRow(row,field,input) {
    if(!row) return false;
    if(field==="name") row.name=safeName(input.value);
    else if(field==="value") {
        const value=Number(input.value);
        if(!num(value)) throw Error("Enter a whole Scene Mod from -99 to -1 or +1 to +99.");
        row.value=value;
    } else if(field==="enabled") row.enabled=input.checked===true;
    else if(field==="scope" && ["everyone","targets"].includes(input.value)) row.scope=input.value;
    else if(field==="action" && Object.hasOwn(labels,input.value)) row.action=input.value;
    else return false;
    return true;
}

function dropModifier(event,row,session) {
    const {message,number}=readEffectDrop(event.dataTransfer,session.messages);
    if (!message?.isContentVisible || message.blind || message.whisper?.length) {
        throw Error("Drop a public Boost or Hinder card, or enter the Scene Mod by hand.");
    }
    const effect=combatEffectFromMessage(message,number);
    if (!modifierAction(effect?.kind) || !num(effect.amount) || !row) throw Error("Drop a Boost or Hinder onto a Scene Mod.");
    row.name=safeName(effect.label);
    row.value=effect.kind==="boost" ? effect.amount : -effect.amount;
    return true;
}

const modifierAction=kind=>kind==="boost" || kind==="hinder";

async function dropTarget(data,row,session) {
    if (!row) return false;
    const input=sceneModTargetRef(data?.uuid);
    const doc=input ? await fromUuid(input) : null;
    const target=doc?.documentName==="Token" ? doc.actor : doc;
    const allowed=target?.documentName==="Actor" && !target.pack && acceptedTypes.has(target.type)
        && target.testUserPermission?.(session.user,"LIMITED");
    if (!allowed) throw Error("Drop a character from the Actors sidebar or a token from the map.");
    if (row.targets.includes(input)) return false;
    if (row.targets.length>=maxTargets) throw Error("This Mod has reached its character limit.");
    row.scope="targets";
    row.targets.push(input);
    return true;
}

export function bindSceneMods(sheet,html,{session=globalThis.game}={}) {
    const root=html?.[0]??html;
    if (!editable(sheet,session) || !root?.addEventListener || bound.has(root)) return;
    bound.add(root);
    const run=promise=>void Promise.resolve(promise).then(changed=>{if(changed)sheet.render(false);})
        .catch(error=>{ui.notifications.warn(error.message??String(error));sheet.render(false);});
    const rowId=target=>target.closest("[data-scene-mod-row]")?.dataset.sceneModRow;
    root.addEventListener("click",event=>{
        const button=event.target.closest("[data-scene-mods-command]");
        if (!button) return;
        event.preventDefault();
        const command=button.dataset.sceneModsCommand;
        if (command==="activate" || command==="deactivate") return run(toggleMap(sheet,command==="activate",currentMap(),session));
        run(updateConfigured(sheet,session,rows=>{
            if(command==="add") {
                if(rows.length>=maxRows) throw Error("This Scene has reached its Mod limit.");
                rows.push({id:foundry.utils.randomID(),name:"New Scene Mod",value:1,scope:"targets",action:"all",enabled:true,targets:[]});
                return true;
            }
            const index=rows.findIndex(row=>row.id===rowId(button));
            if(index<0) return false;
            if(command==="remove"){rows.splice(index,1);return true;}
            const uuid=button.dataset.sceneModTarget;
            if(command!=="unlink" || !rows[index].targets.includes(uuid)) return false;
            rows[index].targets=rows[index].targets.filter(ref=>ref!==uuid);
            return true;
        }));
    });
    root.addEventListener("change",event=>{
        const input=event.target.closest("[data-scene-mod-field]");
        if (input) {
            event.stopImmediatePropagation();
            run(updateConfigured(sheet,session,rows=>editRow(rows.find(row=>row.id===rowId(input)),input.dataset.sceneModField,input)));
        }
    },true);
    root.addEventListener("dragover",event=>{
        if (event.target.closest("[data-scene-mod-drop],[data-scene-mod-effect-drop]")) event.preventDefault();
    },true);
    root.addEventListener("drop",event=>{
        const chip=event.target.closest("[data-scene-mod-effect-drop]") && Array.from(event.dataTransfer?.types??[]).includes(EFFECT_MIME);
        const targets=event.target.closest("[data-scene-mod-drop]");
        if (!targets && !chip) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        // Capture the native drag data before the write queue yields back to the browser.
        const id=rowId(event.target);
        if (chip) {
            const payload=event.dataTransfer.getData(EFFECT_MIME);
            const captured={dataTransfer:{getData:()=>payload}};
            return run(updateConfigured(sheet,session,rows=>dropModifier(captured,rows.find(row=>row.id===id),session)));
        }
        const data=foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
        run(updateConfigured(sheet,session,rows=>dropTarget(data,rows.find(row=>row.id===id),session)));
    },true);
}

