import {bindAttackBuilder,effectBuilderModifiers,effectRowLabels,initialAttackModifierRows,validEffectDice} from "./combat-attack-builder.js";

export const DAMAGE_PARTS=Object.freeze([
    {key:"primary",label:"Primary",rank:"mid",primary:true,enabled:true},
    {key:"secondary",label:"Secondary",rank:"min",primary:false,enabled:false},
    {key:"tertiary",label:"Tertiary",rank:"max",primary:false,enabled:false}
]);
const slots=new Set(DAMAGE_PARTS.map(part=>part.key));
export const validDamagePart=part=>slots.has(part);
export const damagePartLabel=part=>DAMAGE_PARTS.find(option=>option.key===part)?.label ?? "";

const diceRanks=Object.freeze([
    {value:"max",label:"Max"},{value:"mid",label:"Mid"},{value:"min",label:"Min"}
]);
const damageAmount=value=>String(value ?? "").trim()==="" ? NaN : Number(value);
const validAmount=amount=>Number.isSafeInteger(amount) && amount>=0 && amount<=10000;
const slotChecked=value=>value===true || value==="on" || value==="true";

export function combatEffectDraftView(draft,kindNames,current) {
    if (!Array.isArray(draft?.kinds) || !validEffectDice(draft.ranked)) return null;
    const oneDie=draft.ranked.length===1;
    const allowed=[...new Set(draft.kinds)].filter(kind=>typeof kind==="string" && Object.hasOwn(kindNames,kind));
    if (!allowed.length) return null;
    const kind=allowed.includes(current?.kind) ? current.kind : allowed[0];
    const rowKinds=Object.entries(effectRowLabels).map(([value,label])=>({value,label,selected:value===allowed[0]}));
    const ranks=(oneDie ? [{value:"result",label:"Result"}] : diceRanks)
        .map((rank,index)=>({...rank,amount:draft.ranked[index],defaultRank:rank.value==="mid" || oneDie}));
    const required=new Set(draft.requiredModifierIds ?? []);
    const modifiers=effectBuilderModifiers(draft).map(mod=>({...mod,required:required.has(mod.id)}));
    const initialRows=initialAttackModifierRows(draft.modifiers,draft.selectedModifierIds,draft.borneExtraAttacks);
    const initialKinds=initialRows.map(()=>allowed[0]);
    const sceneMods=modifiers.filter(mod=>mod.action);
    if (sceneMods.length) {
        for (const kind of allowed) if (!initialKinds.includes(kind) && initialKinds.length<12) {
            initialKinds.push(kind);
            initialRows.push([]);
        }
        for (const mod of sceneMods) {
            const index=mod.action==="all" ? 0 : initialKinds.findIndex(kind=>(kind==="damage" ? "attack" : kind)===mod.action);
            if (index>=0) initialRows[index].push(mod.id);
        }
    }
    const selected = new Set(initialRows.flat());
    const selectedModifiers=modifiers.filter(modifier=>selected.has(modifier.id));
    const modifierTotal=selectedModifiers.reduce((sum,modifier)=>sum+modifier.value,0);
    const base=draft.ranked[oneDie ? 0 : 1];
    const adjustedMid=Math.max(0,base+modifierTotal);
    const compound=allowed.length>1;
    const modifierInput=compound ? base : adjustedMid;
    const defaultModifier=modifierInput>=12 ? 4 : modifierInput>=8 ? 3 : modifierInput>=4 ? 2 : modifierInput>0 ? 1 : 0;
    const initialDamage=kind==="damage" && current?.kind === kind ? current.amount : adjustedMid;
    const bounded = Number.isSafeInteger(draft.borneExtraAttacks) && draft.borneExtraAttacks>11;
    const builderOnly=Boolean(draft.commitId || oneDie || required.size || sceneMods.length);
    return {kind,kinds:allowed.map(value=>({value,label:kindNames[value],selected:value===kind})),
        ranks,rowKinds,initialEffectKind:allowed[0],builderOnly,tracked:Boolean(draft.commitId),attackMode:(builderOnly || !["damage","boost","hinder"].includes(kind) || compound || draft.attackBuilder || (selected.size && kind==="damage")) ? "builder" : "single",
        modifiers, selectedModifiers, modifierTotal, compound,hasSceneMods:sceneMods.length>0, initialModifierRows:JSON.stringify(initialRows), initialEffectKinds:JSON.stringify(initialKinds),
        attackCountTruncated:bounded,singleAmount:initialDamage,
        damageParts:oneDie ? [] : DAMAGE_PARTS.map(part=>({...part,
            amount:part.primary ? initialDamage : ranks.find(rank=>rank.value===part.rank).amount,
            ranks:ranks.map(rank=>({...rank,selected:rank.value===part.rank}))})),
        label:current?.label ?? draft.label ?? "",modifierAmount:kind!=="damage" ? current?.amount ?? defaultModifier : defaultModifier,
        persistent:current?.persistent===true,exclusive:current?.exclusive===true};
}

export function damagePartsFromFields(fields) {
    if (fields?.attackMode==="single") {
        const ranks=diceRanks.filter(rank=>slotChecked(fields["single"+rank.label])).map(rank=>rank.value);
        const amount=damageAmount(fields.singleAmount);
        return ranks.length && validAmount(amount) ? [{part:null,ranks,amount,kind:"damage"}] : null;
    }
    if (fields?.attackMode!=="multiple") return null;
    const included=DAMAGE_PARTS.filter(part=>part.primary || slotChecked(fields?.[part.key+"Enabled"]));
    const parts=[];
    for (const {key} of included) {
        const rank=fields?.[key+"Rank"];
        const amount=damageAmount(fields?.[key+"Amount"]);
        if (!diceRanks.some(option=>option.value===rank) || !validAmount(amount)) return null;
        parts.push({part:key,ranks:[rank],amount,kind:"damage"});
    }
    return parts;
}

const bound=new WeakSet();
export function bindCombatEffectEditor(element) {
    const root=element?.querySelector(".scrpg-combat-effect-editor");
    if (!root || bound.has(root)) return;
    bound.add(root);
    const choice=root.querySelector("[data-effect-kind]");
    const kindField=root.querySelector("[data-effect-kind-field]");
    const damage=root.querySelector("[data-effect-damage]");
    const modifier=root.querySelector("[data-effect-modifier]");
    const mode=root.querySelector("[data-effect-attack-mode]");
    const single=root.querySelector("[data-effect-single]");
    const multiple=root.querySelector("[data-effect-multiple]");
    const builder=root.querySelector("[data-effect-builder]");
    bindAttackBuilder(root);
    const singleAmount=single.querySelector("[data-effect-single-amount]");
    function setSection(section,active) {
        section.hidden=!active;
        section.querySelectorAll("input,select").forEach(field=>{field.disabled=!active;});
    }
    function sync() {
        const damageKind=choice.value==="damage";
        const manualAllowed=!mode.hasAttribute("data-effect-builder-only") && (damageKind || choice.value==="boost" || choice.value==="hinder");
        for (const option of mode.options) option.disabled=option.value==="single" ? !manualAllowed : option.value==="multiple" && (!damageKind || !manualAllowed);
        if (!manualAllowed || (!damageKind && mode.value==="multiple")) mode.value="builder";
        const building=mode.value==="builder";
        if (kindField) kindField.hidden=building;
        const isDamage=!building && choice.value==="damage";
        const separated=isDamage && mode.value==="multiple";
        setSection(damage,isDamage);
        setSection(modifier,!building && !isDamage);
        setSection(single,isDamage && mode.value==="single");
        if (builder) setSection(builder,building);
        setSection(multiple,separated);
        for (const part of multiple.querySelectorAll("[data-effect-part]")) {
            const check=part.querySelector("[data-effect-enable]");
            const active=separated && (!check || check.checked);
            const controls=part.querySelector("[data-effect-part-fields]");
            controls.hidden=!active;
            controls.querySelectorAll("input,select").forEach(field=>{field.disabled=!active;});
        }
    }
    root.addEventListener("change",event=>{
        const field=event.target;
        if (field===choice || field===mode || field.matches("[data-effect-enable]")) sync();
        if (field.matches("[data-effect-single-rank]")) {
            const selected=Array.from(single.querySelectorAll("[data-effect-single-rank]:checked"));
            singleAmount.value=selected.length ? Math.max(0,selected.reduce((sum,die)=>sum+Number(die.dataset.effectValue),0)+Number(single.dataset.modifierTotal ?? 0)) : "";
        }
        if (field.matches("[data-effect-rank]") && field.checked) {
            const amount=field.closest("[data-effect-part]").querySelector("[data-effect-part-amount]");
            amount.value=Math.max(0,Number(field.dataset.effectValue)+Number(field.closest("[data-effect-part]").dataset.modifierTotal ?? 0));
        }
    });
    sync();
}
