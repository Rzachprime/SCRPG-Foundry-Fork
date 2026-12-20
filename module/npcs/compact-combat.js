import {EFFECT_MIME,combatDamageCard,readEffectDrop,secondaryEffectPart,validateCombatEffect} from "../combat-cards.js";
import {activeCompactDamageActor,clearNpcDamage,compactDamageActorTypes,npcDamageState,queueNpcDamage,setNpcDamageOption} from "./damage-inbox.js";

const CHIP_MIME="application/x-scrpg-npc-chip";
const FLAG="npcCombatChips";
const TRAYS=Object.freeze({pool:"Available Boosts / Hinders",action:"Action",save:"Save Adjustment",damage:"Damage Adjustment"});
const MAX_CHIPS=24;
const scopeKey = value => value==="self" || /^member-[a-zA-Z0-9_-]{1,40}$/.test(value ?? "") ? value : null;
const chipId = value => /^[a-zA-Z0-9_-]{1,80}$/.test(value ?? "");
const bound = new WeakSet();
const scratch = new WeakMap();

export function cleanNpcChip(input) {
    if (!chipId(input?.id) || !Object.hasOwn(TRAYS,input?.tray)) return null;
    const value=Number(input.value);
    if (!Number.isSafeInteger(value) || value===0 || Math.abs(value)>99) return null;
    return {id:input.id,tray:input.tray,value,persistent:input.persistent===true,
        label:String(input.label ?? "").trim().slice(0,100) || (value>0 ? "Boost" : "Hinder")};
}

export function npcChips(actor, scope = "self") {
    if (!scopeKey(scope)) return [];
    const entries=actor.getFlag?.("scrpg",FLAG)?.[scope];
    if (!Array.isArray(entries)) return [];
    return [...new Map(entries.map(cleanNpcChip).filter(Boolean).map(chip=>[chip.id,chip])).values()].slice(0,MAX_CHIPS);
}

export const npcChipTotal = (chips,tray) => chips.filter(chip=>chip.tray===tray).reduce((sum,chip)=>sum+chip.value,0);

export function npcChipPatch(scope,chips) {
    return scopeKey(scope) ? {[`flags.scrpg.${FLAG}.${scope}`]:chips} : {};
}

export function spentNpcChipPatch(actor, scope, chips, trays) {
    const spent=new Set(chips.filter(chip=>trays.includes(chip.tray)&&!chip.persistent).map(chip=>chip.id));
    return spent.size ? npcChipPatch(scope,npcChips(actor,scope).filter(chip=>!spent.has(chip.id))) : {};
}

export function adjustedNpcSave(chips,incoming,legacySave = 0) {
    const raw=Number(incoming);
    const legacy=Number(legacySave ?? 0);
    if (String(incoming ?? "").trim()==="" || !Number.isSafeInteger(raw) || raw<0 || raw>10000) {
        throw Error("Enter incoming damage as a whole number from 0 to 10000.");
    }
    if (!Number.isSafeInteger(legacy) || Math.abs(legacy)>999) throw Error("Invalid saved or manual save modifier.");
    const damageMod=npcChipTotal(chips,"damage");
    const saveMod=npcChipTotal(chips,"save") + legacy;
    return {raw,damage:raw ? Math.max(0,raw-damageMod) : 0,damageMod,saveMod};
}

export function npcCombatView(actor, actions, scope="self", sheet) {
    const chips=npcChips(actor,scope);
    const damage=npcDamageState(actor,scope);
    const fields=scratch.get(sheet)?.get(scope);
    return {
        autoSaveDamage:damage.auto,pendingDamage:damage.pending,
        actionIcons:actions.map(name=>({name,key:name.toLowerCase()})),
        chipTrays:Object.entries(TRAYS).map(([id,label])=>({id,label,total:npcChipTotal(chips,id),
            chips:chips.filter(chip=>chip.tray===id).map(chip=>({...chip,positive:chip.value>0,signed:chip.value>0 ? "+"+chip.value : String(chip.value)}))})),
        scratch: damage.pending && fields?.damageKey!==damage.pending.key ? damage.pending.amount : fields?.damage ?? 0,
        scratchTwice:damage.twice,
        scratchModifier:scratch.get(sheet)?.get(scope)?.modifier ?? 0
    };
}

function modifyChips(sheet,scope,fn) {
    const write=async()=>{
        if (!scope || !sheet.isEditable || !sheet.actor.isOwner ||
            (scope!=="self" && !sheet.rosterSlots?.().some(slot=>slot?.key===scope && slot.card))) return false;
        const next=await fn(npcChips(sheet.actor,scope));
        if (next) return sheet.actor.update(npcChipPatch(scope,next));
        return false;
    };
    return scope!=="self" && sheet.queueGroupWrite ? sheet.queueGroupWrite(write) : write();
}

function addChip(chips,input) {
    const chip=cleanNpcChip(input);
    if (!chip || chips.some(row=>row.id===chip.id)) return null;
    if (chips.length>=MAX_CHIPS) throw Error("Remove a Boost or Hinder before adding another (maximum 24 per NPC).");
    return [...chips,chip];
}

function controlScope(element) {
    return scopeKey(element.closest("[data-roster-member-key]")?.dataset.rosterMemberKey ?? "self");
}

async function makeChip(sheet,button,scope) {
    const panel=button.closest("[data-npc-combat]");
    const amount=Number(panel?.querySelector("[data-npc-chip-amount]")?.value);
    const persistent=panel?.querySelector("[data-npc-chip-persistent]")?.checked===true;
    if (!Number.isSafeInteger(amount) || amount<1 || amount>99) throw Error("Enter a Boost or Hinder value from 1 to 99.");
    const value=button.dataset.npcChipAction==="hinder" ? -amount : amount;
    return modifyChips(sheet,scope,chips=>addChip(chips,{id:foundry.utils.randomID(),tray:"pool",value,persistent}));
}

async function dropChip(sheet,zone,event,tray,scope) {
    if (!Object.hasOwn(TRAYS,tray)) return;
    const transport=event.dataTransfer;
    if (transport.types.includes(CHIP_MIME)) {
        let token;
        try { token=JSON.parse(transport.getData(CHIP_MIME)); } catch { return; }
        if (token?.actor!==sheet.actor.uuid || token?.scope!==scope || !chipId(token?.id)) return;
        const raw=token.id;
        return modifyChips(sheet,scope,chips=>{
            if (!chips.some(chip=>chip.id===raw && chip.tray!==tray)) return null;
            return chips.map(chip=>chip.id===raw ? {...chip,tray} : chip);
        });
    }
    const id=transport.getData(EFFECT_MIME);
    if (!chipId(id)) return;
    const message=game.messages.get(id);
    if (!message?.isContentVisible) return;
    const effect=validateCombatEffect(message.getFlag("scrpg","combatEffect"));
    if (!["boost","hinder"].includes(effect?.kind)) return;
    const origin=message.getFlag("scrpg","combatEffectRoll") || id;
    const effectId=chipId(origin) ? origin : id;
    const part=secondaryEffectPart(message,effect);
    return modifyChips(sheet,scope,chips=>addChip(chips,{id:"chat-"+effectId.slice(0,55)+"-"+effect.kind+(part ? "-"+part : ""),tray,
        value:effect.kind==="boost" ? effect.amount : -effect.amount,persistent:effect.persistent,label:effect.label}));
}

function rememberInput(sheet, input) {
    const scope=controlScope(input);
    if (!scope) return;
    const old=scratch.get(sheet) ?? new Map();
    const data=old.get(scope) ?? {};
    if (input.matches("[data-npc-combat-damage]")) {
        data.damage=input.value;
        data.damageKey=npcDamageState(sheet.actor,scope).pending?.key;
    }
    if (input.matches("[data-member-save-modifier]")) data.modifier=input.value;
    old.set(scope,data);
    scratch.set(sheet,old);
}

export function resetNpcDamageScratch(sheet,scope="self") {
    const data=scratch.get(sheet)?.get(scope);
    if (data) { delete data.damage;delete data.damageKey; }
}

function allowedDamage(sheet,scope) {
    return () => sheet.isEditable && sheet.actor.isOwner && (scope==="self" ? activeCompactDamageActor(sheet.actor) :
        Boolean(sheet.rosterSlots?.().some(slot=>slot?.key===scope && slot.card && !slot.knockedOut)));
}

async function dropDamage(sheet,scope,card,panel) {
    const allowed=allowedDamage(sheet,scope);
    const result=await queueNpcDamage(sheet.actor,scope,card,allowed);
    if (result.reason==="pending-damage") throw Error("Resolve or clear the current incoming damage before dropping another card.");
    if (!result.queued) return;
    const input=panel?.querySelector("[data-npc-combat-damage]");
    if (input) {input.value=String(result.queued.amount);rememberInput(sheet,input);}
    if (result.reason==="same-card" || !npcDamageState(sheet.actor,scope).auto || !allowed()) return;
    const twice=npcDamageState(sheet.actor,scope).twice;
    const modifier=panel?.querySelector("[data-member-save-modifier]")?.value ?? 0;
    if (await sheet.resolveDroppedNpcDamage?.(result.queued.amount,twice,scope,modifier,result.queued.key)) {
        resetNpcDamageScratch(sheet,scope);
        if (input?.isConnected) input.value="0";
    }
}

export function bindCompactNpcCombat(sheet, html) {
    const root=html?.[0] ?? html;
    if (!root?.addEventListener || bound.has(root) || !sheet.isEditable || !sheet.actor.isOwner) return;
    bound.add(root);
    const run = promise => void promise.catch(error=>ui.notifications.warn(error?.message ?? String(error)));
    root.addEventListener("change",event=>{
        const field=event.target.closest("[data-npc-field=autoSaveDamage],[data-npc-combat-twice]");
        if (field) {
            const scope=controlScope(field);
            if (scope) run(setNpcDamageOption(sheet.actor,scope,field.dataset.npcField ? "auto" : "twice",field.checked,allowedDamage(sheet,scope)));
            return;
        }
        const select=event.target.closest("select[data-npc-chip-move]");
        if (!select) return;
        const {value:tray}=select;
        if (!Object.hasOwn(TRAYS,tray)) return;
        run(modifyChips(sheet,controlScope(select),chips=>chips.map(chip=>
            chip.id===select.dataset.npcChipMove ? {...chip,tray} : chip)));
    });
    root.addEventListener("input",event=>{
        const input=event.target.closest("[data-npc-combat-damage], [data-member-save-modifier]");
        if (input) rememberInput(sheet,input);
    });
    root.addEventListener("click",event=>{
        const clear=event.target.closest("[data-npc-field=clearIncomingDamage]");
        if (clear?.dataset.npcField==="clearIncomingDamage") {
            event.preventDefault();
            const scope=controlScope(clear);
            if (scope) run(clearNpcDamage(sheet.actor,scope,allowedDamage(sheet,scope)).then(result=>{
                if (!result.cleared) return;
                resetNpcDamageScratch(sheet,scope);
                const input=clear.closest("[data-npc-combat]")?.querySelector("[data-npc-combat-damage]");
                if (input) input.value="0";
            }));
            return;
        }
        const button=event.target.closest("[data-npc-chip-action]");
        if (!button) return;
        event.preventDefault();
        const scope=controlScope(button);
        const action=button.dataset.npcChipAction;
        if (action==="remove") run(modifyChips(sheet,scope,chips=>chips.filter(chip=>chip.id!==button.dataset.npcChipId)));
        if (["boost","hinder"].includes(action)) run(makeChip(sheet,button,scope));
    });
    root.addEventListener("dragstart",event=>{
        const chip=event.target.closest("[data-npc-chip-id][draggable]");
        if (!chip || !event.dataTransfer) return;
        event.dataTransfer.effectAllowed="move";
        event.dataTransfer.setData(CHIP_MIME,JSON.stringify({
            actor:sheet.actor.uuid,scope:controlScope(chip),id:chip.dataset.npcChipId
        }));
    });
    const target=event=>{
        const types=event.dataTransfer?.types;
        const tray=event.target.closest("[data-npc-chip-tray]");
        const panel=event.target.closest("[data-npc-combat]");
        const canReceive=compactDamageActorTypes.includes(sheet.actor.type) || tray || panel;
        if (types?.includes(CHIP_MIME) && tray) return {zone:tray,panel,internal:true};
        if (types?.includes(EFFECT_MIME) && canReceive) return {zone:tray ?? panel ?? event.target,panel,tray};
        return null;
    };
    root.addEventListener("dragover",event=>{
        if (target(event)) event.preventDefault();
    });
    root.addEventListener("drop",event=>{
        const hit=target(event);
        if (!hit) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const scope=controlScope(hit.zone);
        if (!scope) return;
        if (hit.internal) return run(dropChip(sheet,hit.zone,event,hit.zone.dataset.npcChipTray,scope));
        const {message,number}=readEffectDrop(event.dataTransfer,game.messages);
        const card=combatDamageCard(message,number);
        if (card) return run(dropDamage(sheet,scope,card,hit.panel));
        return run(dropChip(sheet,hit.zone,event,hit.tray?.dataset.npcChipTray ?? "pool",scope));
    },true);
}
