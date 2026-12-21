import {effectCommitFromFields,effectRankKeys,effectsFromFields} from "./combat-attack-builder.js";
import {commitEffectCard,effectCommitCard,effectModifierSnapshot,hasCommittedEffect,resolveEffectActor} from "./combat-effect-commit.js";
import {sceneStatusUpdate} from "./scene.js";
import {activeCompactDamageActor,npcDamageState,queueNpcDamage} from "./npcs/damage-inbox.js";
import {bindCombatEffectEditor,combatEffectDraftView,damagePartLabel,damagePartsFromFields,validDamagePart} from "./combat-effect-parts.js";

export const EFFECT_MIME = "application/x-scrpg-combat-effect";
const kinds = Object.freeze({damage:"Damage",boost:"Boost",hinder:"Hinder",defend:"Defend",overcome:"Overcome",recover:"Recover"});
const applyKinds = new Set(["damage","boost","hinder","recover"]);
const modifierKinds = new Set(["boost","hinder"]);
const actorTypes = ["hero","villain"];
const pending = new Set();
const boundSheets = new WeakSet();
const receiptLimit = 200;

export function basicCombatEffect(action, rankedDice, selectedMods = []) {
    const kind = ({Attack:"damage",Boost:"boost",Hinder:"hinder"})[action];
    const mid = rankedDice[1]?.total;
    if (!kind || !Number.isInteger(mid)) return null;
    const total = mid + selectedMods.reduce((sum, item) => sum + (Number(item.system.value) || 0), 0);
    if (total <= 0) return null;
    const amount = kind === "damage" ? total : total >= 12 ? 4 : total >= 8 ? 3 : total >= 4 ? 2 : 1;
    return validateCombatEffect({kind,amount,label:"Basic " + action});
}

export function effectKindsForAbility(ability) {
    if (ability?.type !== "ability" || ability.system.type !== "A") return [];
    const icons = ability.system.icon ?? {};
    return [["attack","damage"],["boost","boost"],["hinder","hinder"],["defend","defend"],["overcome","overcome"],["recover","recover"]]
        .filter(([icon])=>icons[icon]===true).map(([,kind])=>kind);
}

export function validateCombatEffect(value) {
    if (!value || !Object.hasOwn(kinds,value.kind)) return null;
    const amount = Number(value.amount);
    const limit = modifierKinds.has(value.kind) ? 99 : 10000;
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > limit) return null;
    const label = String(value.label ?? "").trim().slice(0,100) || kinds[value.kind];
    return {kind:value.kind,amount,label,persistent:modifierKinds.has(value.kind) && value.persistent===true,
        exclusive:modifierKinds.has(value.kind) && value.exclusive===true};
}

const validOrigin=value=>typeof value==="string" && /^[\w-]{1,80}$/.test(value);
function originFor(message) {
    const source=message.getFlag("scrpg","combatEffectRoll");
    return validOrigin(source) ? source : message.id;
}

function validAttackNumber(number) { return Number.isInteger(number) && number >= 1 && number <= 12; }

export function readEffectDrop(transport, messages) {
    const payload = transport?.getData(EFFECT_MIME);
    if (validOrigin(payload)) return {message:messages.get(payload),number:null};
    try {
        const {messageId,number} = JSON.parse(payload);
        if (validOrigin(messageId) && validAttackNumber(number)) return {message:messages.get(messageId),number};
    } catch { /* not an effect drop */ }
    return {};
}

export function combatEffectFromMessage(message, number = null) {
    if (number == null) return validateCombatEffect(message?.getFlag("scrpg","combatEffect"));
    if (!validAttackNumber(number)) return null;
    const entries = message?.getFlag("scrpg","combatAttackRows");
    const entry = Array.isArray(entries) && entries.find(row=>row?.number === number);
    return entry ? validateCombatEffect(entry.effect) : null;
}

export function secondaryEffectPart(message,effect,number = null) {
    if (validAttackNumber(number)) return number === 1 ? "" : number === 2 ? "secondary" : number === 3 ? "tertiary" : "attack-"+number;
    const auto=message.getFlag("scrpg","calculatedAbilityPart");
    const part=auto ?? (effect.kind==="damage" ? message.getFlag("scrpg","combatDamagePart")?.part : null);
    return validDamagePart(part) && part!=="primary" ? part : "";
}

export function combatDamageCard(message,number = null) {
    if (!message?.isContentVisible || !/^[\w-]{1,80}$/.test(message.id ?? "")) return null;
    const effect=combatEffectFromMessage(message,number);
    if (effect?.kind!=="damage") return null;
    const origin=originFor(message);
    const part=secondaryEffectPart(message,effect,number);
    return {key:part ? origin.slice(0,79-part.length)+"-"+part : origin,amount:effect.amount,label:effect.label};
}

export async function applyTargetChatEffect(actor,message,number = null) {
    if (actorTypes.includes(actor?.type)) return applyChatEffect(actor,message,number);
    const allowed=()=>activeCompactDamageActor(actor) && actor.sheet?.isEditable && typeof actor.sheet.resolveDroppedNpcDamage==="function";
    if (!allowed()) return {reason:"not-owner"};
    const card=combatDamageCard(message,number);
    if (!card) return {reason:"unavailable"};
    const result=await queueNpcDamage(actor,"self",card,allowed);
    if (!result.queued) return result;
    const {twice}=npcDamageState(actor);
    const done=await actor.sheet.resolveDroppedNpcDamage(result.queued.amount,twice,"self",0,result.queued.key);
    return done ? {kind:"npcSave",amount:result.queued.amount} : {reason:"staged"};
}

export async function applyChatEffect(actor, message, number = null) {
    if (!actor?.isOwner || !actorTypes.includes(actor.type)) return {reason:"not-owner"};
    if (!message?.id || !message.isContentVisible) return {reason:"unavailable"};
    const effect = combatEffectFromMessage(message,number);
    if (!effect || !applyKinds.has(effect.kind)) return {reason:"unavailable"};
    const receipts = actor.getFlag("scrpg","appliedCombatEffects") ?? [];
    const part=secondaryEffectPart(message,effect,number);
    const key=originFor(message)+":"+effect.kind+(part ? ":"+part : "");
    if (receipts.includes(key) || actor.items.some(item=>item.getFlag("scrpg","combatEffectSource")===key)) {
        return {reason:"already"};
    }
    const lock = actor.uuid;
    if (pending.has(lock)) return {reason:"busy"};
    pending.add(lock);
    try {
        if (effect.kind === "damage" || effect.kind === "recover") {
            const oldHealth = actor.system.wounds?.value;
            if (!Number.isFinite(oldHealth) || oldHealth <= 0) return {reason:"out"};
            const recover = effect.kind === "recover";
            const maximum = actor.system.wounds.max;
            if (recover && (!Number.isFinite(maximum) || maximum<=0)) return {reason:"unavailable"};
            if (recover && oldHealth>=maximum) return {reason:"full-health"};
            const value = recover ? Math.min(maximum,oldHealth+effect.amount) : Math.max(0,oldHealth-effect.amount);
            const changes = {"system.wounds.value":value,
                "flags.scrpg.appliedCombatEffects":[...receipts.slice(1-receiptLimit),key]};
            if (actor.type === "hero" && actor.system.health && actor.system.statusDie) {
                const zone = ["green","yellow","red"].includes(actor.system.scene) ? actor.system.scene : "green";
                Object.assign(changes,sceneStatusUpdate({...actor.system,wounds:{...actor.system.wounds,value}},zone));
            }
            await actor.update(changes);
            return {kind:effect.kind,amount:Math.abs(oldHealth-value),health:value};
        }
        const value = effect.kind === "boost" ? effect.amount : -effect.amount;
        await actor.createEmbeddedDocuments("Item",[{type:"mod",name:effect.label,
            system:{value,named:true,selected:false,persistent:effect.persistent,exclusive:effect.exclusive},
            flags:{scrpg:{combatEffectSource:key}}}]);
        // The created modifier itself records receipt even if writing the actor
        // receipt fails. Keep the actor receipt after the modifier is spent.
        await actor.update({"flags.scrpg.appliedCombatEffects":[...receipts.slice(1-receiptLimit),key]});
        return {kind:effect.kind,amount:effect.amount};
    } finally { pending.delete(lock); }
}

function describe(effect) {
    if (effect.kind==="damage") return effect.amount+" Damage";
    if (effect.kind==="recover") return effect.amount+" Health recovered";
    const sign=effect.kind==="boost" ? "+" : effect.kind==="hinder" ? "-" : "";
    return kinds[effect.kind]+" "+sign+effect.amount;
}

export async function produceEffect(message,draft) {
    const canPost=()=>message.isContentVisible && (message.isAuthor || game.user.isGM);
    if (!canPost()) return;
    if (hasCommittedEffect(message,draft)) return ui.notifications.info("This roll already posted its effects.");
    const actor=draft.commitId ? await resolveEffectActor(draft.actorUuid) : null;
    if (draft.commitId && !actor) return ui.notifications.warn("You no longer control the character that rolled this effect.");
    if (actor && effectCommitCard(message,draft)) {
        const card=effectCommitCard(message,draft);
        if (!card.getFlag("scrpg","pendingEffectCommit")) return ui.notifications.info("This roll already posted its effects.");
        if (!await foundry.applications.api.DialogV2.confirm({window:{title:"Finish posting combat effect"},rejectClose:false,
            content:"<p>Resume the original effect with its confirmed assignments? This will not create another card.</p>",
            yes:{label:"Finish Posting"}}) || !canPost()) return;
        return commitEffectCard({message,draft,actor});
    }
    const snapshot=actor && effectModifierSnapshot(actor,draft);
    if (snapshot?.requiresChoice) return ui.notifications.warn(snapshot.requiresChoice<0 ?
        "Choose one exclusive Hinder on the sheet, then reopen Post Effect." :
        "Choose only one exclusive Boost on the sheet, then reopen Post Effect.");
    const activeDraft=snapshot ? {...draft,...snapshot} : draft;
    const data=combatEffectDraftView(activeDraft,kinds,validateCombatEffect(message.getFlag("scrpg","combatEffect")));
    if (!data) return;
    const content=await foundry.applications.handlebars.renderTemplate("systems/scrpg/templates/chat/combat-effect-editor.hbs",data);
    const result=await foundry.applications.api.DialogV2.input({
        window:{title:"Post a combat effect",positioned:true,resizable:true},content,modal:false,rejectClose:false,
        position:{width:530},ok:{label:"Calculate & Post"},render:(_event,dialog)=>bindCombatEffectEditor(dialog.element)
    });
    if (!result || !canPost() || !data.kinds.some(option=>option.value===result.kind)) return;
    if (data.builderOnly && result.attackMode!=="builder") return ui.notifications.warn("Use Effect Builder for this roll.");
    const label=String(result.label || draft.label || kinds[result.kind]).trim().slice(0,100) || kinds[result.kind];
    const origin=originFor(message);
    if (result.attackMode === "builder") {
        const enforceAssignments=actor || activeDraft.requiredModifierIds?.length;
        const parsed=enforceAssignments ? effectCommitFromFields(result,activeDraft) : {rows:effectsFromFields(result,activeDraft)};
        if (parsed.reason==="missing-hinders") {
            const missing=new Set(parsed.missing);
            const names=(snapshot?.modifiers ?? activeDraft.modifiers).filter(mod=>missing.has(mod.id)).map(mod=>mod.name);
            return ui.notifications.warn("Assign each required Hinder before posting: "+names.join(", ")+".");
        }
        const effects=parsed.rows;
        if (!effects) return ui.notifications.warn("Choose an action, at least one die, and valid adjustments for every effect.");
        const rows = effects.map(({number,ranks,kind,amount,persistent,exclusive}) => {
            const suffix = " #"+number;
            return {number,ranks,dice:attackDiceParts(ranks,draft.rankedFaces),
                effect:{kind,amount,label:label.slice(0,100-suffix.length)+suffix,
                    ...(persistent ? {persistent:true} : {}),...(exclusive ? {exclusive:true} : {})}};
        });
        const heading = document.createElement("p");
        heading.textContent = label;
        if (actor) return commitEffectCard({message,draft,actor,snapshot,rows,
            modifierIds:parsed.modifierIds,content:heading.outerHTML});
        return foundry.documents.ChatMessage.create({content:heading.outerHTML,speaker:message.speaker,
            whisper:[...(message.whisper ?? [])],blind:message.blind,
            flags:{scrpg:{combatEffectRoll:origin,combatAttackRows:rows}}});
    }
    const docs=[];
    function card(effect,part) {
        const line=document.createElement("p");
        line.textContent=effect.label;
        if (part) {
            const detail=document.createElement("small");
            detail.textContent=(part.part ? damagePartLabel(part.part)+": " : "")+part.ranks.map(rank=>rank[0].toUpperCase()+rank.slice(1)).join(" + ");
            line.append(document.createElement("br"),detail);
        }
        docs.push({content:line.outerHTML,speaker:message.speaker,whisper:[...message.whisper],blind:message.blind,
            flags:{scrpg:{combatEffect:effect,combatEffectRoll:origin,...(part ? {combatDamagePart:part} : {})}}});
    }
    if (result.kind==="damage") {
        const parts=damagePartsFromFields(result);
        if (!parts?.length) return ui.notifications.warn("Choose dice and a valid final amount for each enabled attack.");
        for (const {part,ranks,amount} of parts) {
            if (amount) card(validateCombatEffect({kind:"damage",amount,label}),{part,ranks});
        }
        if (!docs.length) return ui.notifications.info("All selected attacks were reduced to zero. No damage cards were posted.");
    } else {
        const effect=validateCombatEffect({...result,label});
        if (!effect) return ui.notifications.warn("Enter a valid final amount.");
        card(effect);
    }
    return docs.length===1 ? foundry.documents.ChatMessage.create(docs[0]) : foundry.documents.ChatMessage.createDocuments(docs);
}

export async function postCalculatedAbilityEffects(message,effects,abilityName) {
    if (!message?.id || !Array.isArray(effects) || !effects.length) return;
    const origin=originFor(message);
    const docs=[];
    for (const {kind,amount,part,ranks} of effects) {
        const action=({damage:"Attack",boost:"Boost",hinder:"Hinder"})[kind];
        const label=abilityName+" - "+action;
        const effect=validateCombatEffect({kind,amount,label});
        if (!effect || !validDamagePart(part)) continue;
        const title=document.createElement("p");
        title.textContent=label;
        const detail=document.createElement("small");
        const names=ranks.map(rank=>rank[0].toUpperCase()+rank.slice(1)).join(" + ");
        detail.textContent=names || "One die result";
        title.append(document.createElement("br"),detail);
        docs.push({content:title.outerHTML,speaker:message.speaker,whisper:[...(message.whisper ?? [])],blind:message.blind,
            flags:{scrpg:{combatEffect:effect,combatEffectRoll:origin,calculatedAbilityPart:part}}});
    }
    if (docs.length===1) return foundry.documents.ChatMessage.create(docs[0]);
    if (docs.length) return foundry.documents.ChatMessage.createDocuments(docs);
}

export function targetEffectActors(tokens, gm = false, kind = "") {
    return [...new Map([...tokens].filter(token=>gm || !token.document?.hidden)
        .map(token=>token.actor).filter(actor=>actor?.isOwner && (actorTypes.includes(actor.type) || kind==="damage" && activeCompactDamageActor(actor)))
        .map(actor=>[actor.uuid,actor])).values()];
}

function reportEffect(result, actor) {
    if (result.kind==="npcSave") return ui.notifications.info("Damage save resolved for "+actor.name+".");
    if (result.kind) {
        const suffix=["damage","recover"].includes(result.kind) ? " ("+result.health+" Health left)" : "";
        return ui.notifications.info(describe(result)+" applied to "+actor.name+suffix+".");
    }
    const warnings={already:"This damage part or effect was already applied to this character.",out:"This character has no Health left.", "full-health":"This character is already at full Health.",
        busy:"Another effect is being applied. Try again.","pending-damage":"Resolve or clear the target\u2019s pending damage first.",
        staged:"Damage is queued. Open the target\u2019s Combat page to resolve it.",unavailable:"This effect is unavailable.", "not-owner":"You do not control this character."};
    return ui.notifications.warn(warnings[result.reason]);
}

async function applyToTargets(message,effect,number) {
    const targets=targetEffectActors(game.user.targets ?? [],game.user.isGM,effect.kind);
    if (!targets.length) return ui.notifications.warn(effect.kind==="damage" ? "Target an eligible token you control first." : "Target a Hero or Villain token you control first.");
    const summary=document.createElement("p");
    summary.textContent="Apply "+describe(effect)+" to "+targets.map(actor=>actor.name).join(", ")+"?";
    if (!await foundry.applications.api.DialogV2.confirm({window:{title:"Apply combat effect"},content:summary.outerHTML,
        yes:{label:"Apply"}})) return;
    for (const actor of targets) reportEffect(await applyTargetChatEffect(actor,message,number),actor);
}

const displayDieFaces = [4,6,8,10,12];
export function attackDiceParts(ranks,faces) {
    const keys=effectRankKeys(faces);
    return Array.isArray(ranks) ? ranks.filter(rank=>keys.includes(rank)).map(rank=>{
        const value=Array.isArray(faces) ? faces[keys.indexOf(rank)] : null;
        return {rank,faces:displayDieFaces.includes(value) ? value : null};
    }) : [];
}
function appendAttackDice(container, ranks, dice) {
    if (!Array.isArray(ranks)) return;
    const keys=effectRankKeys(ranks.includes("result") ? [0] : []);
    const parts=attackDiceParts(ranks,keys.map(rank=>Array.isArray(dice) ? dice.find(entry=>entry?.rank===rank)?.faces : null));
    parts.forEach(({rank,faces},index)=>{
        if (index) container.append(" + ");
        const label=document.createElement("span");
        label.className="scrpg-chat-attack-rank";
        label.append(rank[0].toUpperCase()+rank.slice(1));
        if (faces) {
            const icon=document.createElement("span");
            icon.className="scrpg-polymath-die scrpg-inline-die";
            icon.dataset.die="d"+faces;
            icon.textContent="d"+faces;
            label.append(" ",icon);
        }
        container.append(label);
    });

}

function renderEffect(message, html) {
    if (!message.isContentVisible || !html?.querySelector) return;
    const draft=message.getFlag("scrpg","combatEffectDraft");
    const effect=validateCombatEffect(message.getFlag("scrpg","combatEffect"));
    const stored = message.getFlag("scrpg","combatAttackRows");
    const rows = Array.isArray(stored) ? stored.slice(0,12).flatMap(entry=>{
        const rowEffect = combatEffectFromMessage(message,entry?.number);
        if (!validAttackNumber(entry?.number)) return [];
        if (rowEffect) return [{...entry,effect:rowEffect}];
        const empty=entry.effect;
        return empty?.amount===0 && Object.hasOwn(kinds,empty.kind)
            ? [{...entry,effect:{kind:empty.kind,label:String(empty.label??"").slice(0,100)},noEffect:true}] : [];
    }) : [];
    if (!effect && !draft && !rows.length) return;
    const inside=html.querySelector(".message-content") ?? html;
    if (inside.querySelector(".scrpg-combat-effect")) return;
    const controls=document.createElement("div");
    controls.className="scrpg-combat-effect SCRPG scrpg-comic-effects";
    for (const {effect:rowEffect,number,ranks,dice,noEffect} of [...(effect ? [{effect}] : []),...rows]) {
        const group = document.createElement("div");
        group.className = "scrpg-chat-effect-row";
        group.dataset.comicKind = noEffect ? "none" : rowEffect.kind;
        const banner = document.createElement("div");
        banner.className = "scrpg-comic-banner";
        banner.textContent = rowEffect?.label ?? "Attack #"+number;
        group.append(banner);
        const actionable = !noEffect && applyKinds.has(rowEffect.kind);
        const chip=document.createElement(actionable ? "button" : "div");
        chip.className="scrpg-comic-effect-details"+(actionable ? " scrpg-comic-effect-chip" : "");
        if (number) appendAttackDice(chip,ranks,dice);
        const value=document.createElement("span");
        value.className=noEffect ? "scrpg-comic-no-effect" : "scrpg-comic-effect-value";
        value.textContent=noEffect ? "No effect" : rowEffect.kind==="boost" ? "+"+rowEffect.amount
            : rowEffect.kind==="hinder" ? "-"+rowEffect.amount : String(rowEffect.amount);
        const detail=document.createElement("span");
        detail.textContent=kinds[rowEffect.kind]+(rowEffect.persistent ? " | Persistent" : "")+(rowEffect.exclusive ? " | Exclusive" : "");
        chip.append(value,detail);
        group.append(chip);
        if (actionable) {
            chip.type="button";
            chip.draggable=true;
            chip.dataset.effectKind=rowEffect.kind;
            chip.setAttribute("aria-label",rowEffect.label+": "+describe(rowEffect));
            chip.title="Drag onto a character or supported NPC sheet";
            chip.addEventListener("dragstart",event=>{
                if (!event.dataTransfer) return;
                event.dataTransfer.effectAllowed="copy";
                event.dataTransfer.setData(EFFECT_MIME,number ? JSON.stringify({messageId:message.id,number}) : message.id);
            });
            const apply=document.createElement("button");
            apply.type="button";
            apply.className="scrpg-comic-apply";
            apply.textContent="Apply to Targets";
            if (number) apply.setAttribute("aria-label","Apply "+rowEffect.label+" to targets");
            apply.addEventListener("click",()=>void applyToTargets(message,rowEffect,number).catch(error=>ui.notifications.warn(error.message)));
            group.append(apply);
        }
        controls.append(group);
    }
    const committed=draft && effectCommitCard(message,draft);
    const unfinished=committed?.getFlag("scrpg","pendingEffectCommit");
    if (draft && !hasCommittedEffect(message,draft) && (!committed || unfinished) && (message.isAuthor || game.user.isGM)) {
        const button=document.createElement("button");
        button.type="button";
        button.className="scrpg-comic-post";
        button.textContent=unfinished ? "Finish Posting Effect" : effect ? "Post Adjusted Effect" : "Post Effect";
        button.addEventListener("click",()=>void produceEffect(message,draft).catch(error=>ui.notifications.warn(error.message)));
        controls.append(button);
    }
    const hint=document.createElement("small");
    hint.textContent=rows.length ? "Drop applicable effects on a sheet you control. Resolve Defend and Overcome at the table." : effect ? "Drop on a sheet you control. For a reaction, post an adjusted effect before dropping." :
        "Use the ability text to determine what to post.";
    controls.append(hint);
    inside.append(controls);
}

export function bindCombatEffectDrop(sheet, html) {
    const root=html?.[0] ?? html;
    if (!root?.addEventListener || !sheet.isEditable || !actorTypes.includes(sheet.actor?.type) || boundSheets.has(root)) return;
    boundSheets.add(root);
    const supported=event=>Array.from(event.dataTransfer?.types ?? []).includes(EFFECT_MIME);
    root.addEventListener("dragover",event=>{
        if (!supported(event)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect="copy";
    },true);
    root.addEventListener("drop",event=>{
        if (!supported(event)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!sheet.isEditable) return;
        const {message,number}=readEffectDrop(event.dataTransfer,game.messages);
        void applyChatEffect(sheet.actor,message,number).then(result=>reportEffect(result,sheet.actor))
            .catch(error=>ui.notifications.warn(error.message));
    },true);
}

export function registerCombatCards() {
    Hooks.on("renderChatMessageHTML",renderEffect);
}
