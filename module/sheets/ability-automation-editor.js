import {abilityAutomationPlan} from "../ability-automation.js";
import {parseAbilityEffects} from "../ability-effects.js";

const modes={auto:"Infer from Ability text (default)",manual:"Manual (no automation)",custom:"Custom setup"};
const dice={pool:"Power + Quality + Status pool",status:"Status die",power:"Power die",quality:"Quality die",
    d4:"Fixed d4",d6:"Fixed d6",d8:"Fixed d8",d10:"Fixed d10",d12:"Fixed d12"};
const effects={damage:"Damage",boost:"Boost",hinder:"Hinder"};
const ranks={min:"Min",mid:"Mid",max:"Max"};
const rankModes={fixed:"Same results each time",choose:"Choose at roll time"};
const choiceValues=["min","mid","max","min+mid","min+max","mid+max","min+mid+max"];
const cleanRanks=value=>Object.keys(ranks).filter(rank=>Array.isArray(value) && value.includes(rank));
const choiceKey=value=>cleanRanks(value).join("+");
const rankText=value=>value.map(rank=>ranks[rank]).join(" + ");
const options=(labels,selected)=>Object.entries(labels).map(([value,label])=>({value,label,selected:value===selected}));

export function normalizeAbilityAutomation(value) {
    const mode=Object.hasOwn(modes,value?.mode) ? value.mode : "auto";
    const die=Object.hasOwn(dice,value?.die) ? value.die : "pool";
    const source=Array.isArray(value?.effects) ? value.effects.slice(0,3) : [];
    const normalized=source.filter(effect=>effect && Object.hasOwn(effects,effect.kind)).map(effect=>{
        if (die==="pool" && Array.isArray(effect.choices)) {
            const choices=[...new Set(effect.choices.map(choiceKey).filter(Boolean))].slice(0,3);
            if (choices.length>=2) return {kind:effect.kind,ranks:[],choices:choices.map(key=>key.split("+"))};
        }
        return {kind:effect.kind,ranks:die==="pool" ? cleanRanks(effect.ranks) : []};
    });
    return {mode,die,effects:normalized};
}

export function abilityInferencePreview(item) {
    if (item.system?.type !== "A") return {
        explanation:"Only Action Abilities use automatic rolls. Resolve Reactions and Inherent Abilities as written."
    };
    // Inspect what Auto would do, even when the author has chosen Manual or Custom.
    const plan=abilityAutomationPlan({type:item.type,system:item.system},parseAbilityEffects);
    if (!plan) return {
        explanation:"The saved game text does not match a supported automatic roll. Read the Ability and resolve it manually, or design a Custom setup."
    };
    return {
        diceLabel:plan.die==="pool" ? "Three dice: "+dice.pool : "One die: "+dice[plan.die],
        effects:plan.effects.map(effect=>({
            label:effects[effect.kind],
            result:effect.choices?.length ? "Choose "+effect.choices.map(rankText).join(" or ") :
                plan.die==="pool" ? rankText(effect.ranks) : "Result of that die"
        })),
        seed:normalizeAbilityAutomation({...plan,mode:"custom"})
    };
}

export function abilityAutomationEditorView(sheet) {
    const saved=normalizeAbilityAutomation(sheet.item.flags?.scrpg?.abilityAutomation);
    const slots=Array.from({length:3},(_,index)=>{
        const effect=saved.effects[index];
        const selected=effect?.ranks.length ? effect.ranks : ["mid"];
        const keys=(effect?.choices ?? []).map(choiceKey);
        return {number:index+1, enabled:Boolean(effect), effects:options(effects,effect?.kind ?? "damage"),
            choose:Boolean(keys.length), rankModes:options(rankModes,keys.length ? "choose" : "fixed"),
            ranks:Object.entries(ranks).map(([value,label])=>({value,label,selected:selected.includes(value)})),
            choices:choiceValues.map(value=>({value,label:rankText(value.split("+")),selected:keys.includes(value)}))};
    });
    return {editable:sheet.isEditable && sheet.item.isOwner, ...saved,
        modes:options(modes,saved.mode), dice:options(dice,saved.die), slots, inference:abilityInferencePreview(sheet.item)};
}

export function readAbilityAutomationEditor(root) {
    const mode=root.querySelector("[data-ability-auto-mode]").value;
    const die=root.querySelector("[data-ability-auto-die]").value;
    if (!Object.hasOwn(modes,mode) || !Object.hasOwn(dice,die)) throw Error("Choose a valid roll setup and dice.");
    const chosen=[...root.querySelectorAll("[data-ability-auto-slot]")].slice(0,3)
        .filter(slot=>slot.querySelector("[data-ability-auto-enable]").checked)
        .map(slot=>{
            const kind=slot.querySelector("[data-ability-auto-kind]").value;
            if (!Object.hasOwn(effects,kind)) throw Error("Choose Damage, Boost, or Hinder for each included effect.");
            if (mode==="custom" && die==="pool" && slot.querySelector("[data-ability-auto-rank-mode]")?.value==="choose") {
                const options=[...slot.querySelectorAll("[data-ability-auto-choice]:checked")].map(input=>input.value);
                if (options.length<2 || options.length>3 || new Set(options).size!==options.length ||
                    !options.every(key=>choiceValues.includes(key))) throw Error("Choose two or three distinct roll-time options.");
                return {kind,ranks:[],choices:options.map(key=>key.split("+"))};
            }
            const selected=[...slot.querySelectorAll("[data-ability-auto-rank]:checked")].map(input=>input.value);
            if (mode==="custom" && die==="pool" && !selected.some(rank=>Object.hasOwn(ranks,rank))) {
                throw Error("Choose at least one roll result for each included effect.");
            }
            return {kind,ranks:selected};
        });
    return normalizeAbilityAutomation({mode,die,effects:chosen});
}

export function wireAbilityAutomationEditor(sheet,root) {
    if (!root) return;
    const editable=()=>sheet.isEditable && sheet.item.isOwner && sheet.item.type==="ability";
    if (!editable()) return;
    const save=root.querySelector("[data-ability-auto-save]");
    const status=root.querySelector("[data-ability-auto-status]");
    const mode=root.querySelector("[data-ability-auto-mode]");
    const die=root.querySelector("[data-ability-auto-die]");
    let busy=false;
    const sync=()=>{
        root.querySelector("[data-ability-auto-custom]").hidden=mode.value!=="custom";
        root.querySelector("[data-ability-auto-raw]").hidden=die.value==="pool";
        for (const slot of root.querySelectorAll("[data-ability-auto-slot]")) {
            slot.querySelector("[data-ability-auto-options]").hidden=!slot.querySelector("[data-ability-auto-enable]").checked;
            slot.querySelector("[data-ability-auto-ranks]").hidden=die.value!=="pool";
            const choose=slot.querySelector("[data-ability-auto-rank-mode]")?.value==="choose";
            const fixed=slot.querySelector("[data-ability-auto-fixed]");
            const choices=slot.querySelector("[data-ability-auto-choices]");
            if (fixed) fixed.hidden=choose;
            if (choices) choices.hidden=!choose;
        }
    };
    root.addEventListener("change",event=>{
        event.stopPropagation();
        sync();
        status.textContent="Unsaved changes";
    });
    root.querySelector("[data-ability-auto-seed]")?.addEventListener("click",()=>{
        if (busy || !editable()) return;
        const draft=abilityInferencePreview(sheet.item).seed;
        if (!draft) {
            status.textContent="The inference has changed or cannot be copied. Reopen Roll Setup to see the current preview.";
            return;
        }
        mode.value=draft.mode;
        die.value=draft.die;
        for (const [index,slot] of [...root.querySelectorAll("[data-ability-auto-slot]")].entries()) {
            const effect=draft.effects[index];
            slot.querySelector("[data-ability-auto-enable]").checked=Boolean(effect);
            slot.querySelector("[data-ability-auto-kind]").value=effect?.kind ?? "damage";
            for (const input of slot.querySelectorAll("[data-ability-auto-rank]")) {
                input.checked=(effect?.ranks ?? ["mid"]).includes(input.value);
            }
            const rankMode=slot.querySelector("[data-ability-auto-rank-mode]");
            if (rankMode) {
                const keys=(effect?.choices ?? []).map(choiceKey);
                rankMode.value=keys.length ? "choose" : "fixed";
                for (const input of slot.querySelectorAll("[data-ability-auto-choice]")) input.checked=keys.includes(input.value);
            }
        }
        sync();
        die.focus?.();
        status.textContent="Copied into Custom Setup. Review the choices and click Save Roll Setup to keep them.";
    });
    save.addEventListener("click",async ()=>{
        if (busy || !editable()) return;
        busy=true;
        save.disabled=true;
        try {
            const value=readAbilityAutomationEditor(root);
            await sheet.item.update({"flags.scrpg.abilityAutomation":value},{render:false});
            status.textContent="Roll setup saved";
        } catch(error) {
            status.textContent=error.message || "Roll setup could not be saved.";
        } finally {
            busy=false;
            save.disabled=false;
        }
    });
}
