import {isPowerlessMode,powerlessPowerRows,powerlessTraitRating} from "./hero-powerless.js";

export const SPLIT_FORM_GROUPS = Object.freeze(["shared","civilian","heroic"]);
const DIVIDED = new Set(["dividedPsyche","splitForm"]);
const LEGAL_DIE = /^d(?:4|6|8|10|12)$/;
const NATIVE_NAMES = new Map([["divided psyche","dividedPsyche"],["split form","splitForm"]]);
const SLOT_KEYS = ["power","quality"];
const ROLEPLAYING = "personality-backstory-quality";

const normalized = value => typeof value==="string" ? value.trim().replace(/\s+/g," ").toLowerCase() : "";
const docId = item => item?.id ?? item?._id ?? null;
const itemsOf = actor => [...(actor?.items?.values?.() ?? actor?.items ?? [])];

function ownItems(actor) {
    const map = new Map();
    for (const item of itemsOf(actor)) {
        const id = docId(item);
        if (id && !map.has(id)) map.set(id,item);
    }
    return map;
}

/** Recognize only the explicit marker or the actual Green Inherent ability name. */
export function heroFormAbilityKind(item) {
    if (item?.type!=="ability" || normalized(item.system?.aux)!=="green" || normalized(item.system?.type)!=="i") return null;
    const flags = item.flags?.scrpg;
    if (flags?.audience === "villain" || flags?.audience === "lieutenant") return null;
    const marked = flags?.heroFormMechanic;
    if (DIVIDED.has(marked)) return marked;
    // Source categories, when present, distinguish unrelated same-name abilities.
    if (flags?.category && normalized(flags.category)!=="divided") return null;
    return NATIVE_NAMES.get(normalized(item.name)) ?? null;
}

export function heroFormMechanics(actor) {
    const system = actor?.system ?? {};
    const native = new Set([...ownItems(actor).values()].map(heroFormAbilityKind).filter(Boolean));
    const explicit = actor?.flags?.scrpg?.dividedMechanic;
    if (DIVIDED.has(explicit)) native.add(explicit);
    if (!native.size && system.dividedPsyche===true) native.add("dividedPsyche");
    const hasDivided = native.size>0 || system.divided===true;
    const modular = system.modular===true;
    const divided = hasDivided && !modular;
    const suppressedDivided = hasDivided && modular;
    const mode = normalized(system.mode) || "main";
    const form = divided ? (system.civilianMode===true ? "civilian" : "heroic") : null;
    const conflicts = [];
    if (divided && native.size>1) conflicts.push("multipleDividedMechanics");
    if (divided && system.civilianMode===true && system.poweredMode===true) conflicts.push("multipleActiveForms");
    const conflict = conflicts.length>0;
    const mechanic = conflict ? null : divided ? native.values().next().value ?? null
        : modular ? "modular" : "standard";
    const slotTypes = !mechanic ? [] : mechanic==="dividedPsyche"
        ? (form==="civilian" ? ["quality","quality"] : ["power","power"]) : [...SLOT_KEYS];
    const powerlessPowers=isPowerlessMode(actor) ? powerlessPowerRows(actor) : null;
    return {mechanic,form,mode,divided,powerlessPowers,suppressedDivided,conflict,conflicts,configured:Boolean(mechanic),slotTypes,
        separateStatus:divided && system.dividedStatus===true};
}

function isTrait(item) {
    return item?.type==="power" || item?.type==="quality";
}
function isRoleplayingQuality(item) {
    return item?.type==="quality" && item.flags?.scrpg?.heroCreation?.generated===ROLEPLAYING;
}

export function heroFormTraitGroup(item) {
    if (!isTrait(item)) return null;
    if (isRoleplayingQuality(item)) return "shared";
    const group = item.flags?.scrpg?.heroForm;
    return SPLIT_FORM_GROUPS.includes(group) ? group : "unassigned";
}

/** Overview of saved Split Form assignments, not a second copy of the Hero's roster. */
export function heroFormTraitGroups(actor) {
    const g = {shared:[],civilian:[],heroic:[],unassigned:[],roleplaying:[]};
    for (const item of ownItems(actor).values()) {
        if (!isTrait(item)) continue;
        g[heroFormTraitGroup(item)].push(item);
        if (isRoleplayingQuality(item)) g.roleplaying.push(item);
    }
    const sharedPowers = g.shared.filter(item=>item.type==="power").length;
    const sharedQualities = g.shared.filter(item=>item.type==="quality" && !isRoleplayingQuality(item)).length;
    return {...g,sharedPowers,sharedQualities,
        splitReady:sharedPowers===2 && sharedQualities===2 && g.unassigned.length===0};
}

function registered(actor,item) {
    const id=typeof item==="string" ? item : docId(item);
    const owned=ownItems(actor).get(id);
    return typeof item==="string" || owned===item ? owned : null;
}

export function canAssignHeroFormTrait(actor,item,group) {
    if (heroFormMechanics(actor).mechanic!=="splitForm" || (group!==null && !SPLIT_FORM_GROUPS.includes(group))) return false;
    const owned = registered(actor,item);
    if (!isTrait(owned) || isRoleplayingQuality(owned)) return false;
    if (group!=="shared" || heroFormTraitGroup(owned)==="shared") return true;
    const {sharedPowers,sharedQualities}=heroFormTraitGroups(actor);
    return (owned.type==="power" ? sharedPowers : sharedQualities)<2;
}

function activeInForm(item,state) {
    if (!isTrait(item) || !state.configured) return false;
    if (state.powerlessPowers && item.type==="power") return state.powerlessPowers.length===2 && state.powerlessPowers.some(row=>row.id===docId(item));
    if (state.mechanic==="dividedPsyche") return item.type===state.slotTypes[0];
    if (state.mechanic==="splitForm") {
        const group=heroFormTraitGroup(item);
        return group==="shared" || group===state.form;
    }
    return item.type==="quality" || (normalized(item.system?.aux) || "main")===state.mode;
}

export function heroFormTraitActive(actor,item) {
    return activeInForm(registered(actor,item),heroFormMechanics(actor));
}

/** Candidates retain native Item IDs; both slots may show the same list but cannot select the same Item. */
export function heroFormRollTraits(actor) {
    const state=heroFormMechanics(actor);
    const traits=[...ownItems(actor).values()].filter(isTrait);
    const active=traits.filter(item=>activeInForm(item,state));
    const inactive=traits.filter(item=>!activeInForm(item,state));
    const slots=state.slotTypes.map((type,index)=>({
        key:SLOT_KEYS[index],type,traits:active.filter(item=>item.type===type && LEGAL_DIE.test(powerlessTraitRating(actor,item)))
    }));
    return {...state,slots,active,inactive,splitReady:state.mechanic==="splitForm" ? heroFormTraitGroups(actor).splitReady : null};
}

/** Grade the two picked real Items (or IDs); never substitute an unavailable trait or roll it twice. */
export function heroFormSlotSelection(actor,selections) {
    const roster=heroFormRollTraits(actor);
    const chosen = roster.slots.map(({key,traits},index)=>{
        const value = selections?.[key] ?? selections?.[index===0 ? "first" : "second"];
        const id = typeof value==="string" ? value : docId(value);
        return traits.find(item=>docId(item)===id && (typeof value==="string" || value===item)) ?? null;
    });
    const duplicate=chosen.length===2 && chosen[0] && chosen[1] && docId(chosen[0])===docId(chosen[1]);
    return {valid:roster.configured && chosen.length===2 && chosen.every(Boolean) && !duplicate,
        items:chosen,duplicate:Boolean(duplicate),conflict:roster.conflict};
}

/** Explicit bindings outside the active form are blocked, stale IDs can be rebound. */
export function heroFormAbilityAvailability(actor,ability) {
    const state=heroFormMechanics(actor), owned=ownItems(actor);
    const inactiveIds=new Set(), staleIds=new Set();
    for (const binding of ability?.system?.traitBindings ?? []) {
        if (!binding?.itemId) continue;
        const trait=owned.get(binding.itemId);
        if (!isTrait(trait)) staleIds.add(binding.itemId);
        else if (!activeInForm(trait,state)) inactiveIds.add(binding.itemId);
    }
    return {available:state.configured && inactiveIds.size===0,inactiveIds:[...inactiveIds],staleIds:[...staleIds]};
}
