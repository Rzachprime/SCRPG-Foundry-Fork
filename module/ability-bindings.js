import {POWERLESS_NOTICE,powerlessAbilityAllowed,powerlessTraitRating} from "./hero-powerless.js";
import {selectedHeroRollTrait} from "./hero-roll-traits.js";
import {abilityChoiceFields,settleAbilityEffects} from "./ability-automation.js";
const tags = {
    "power": ["power","power"],
    "quality": ["quality","quality"],
    "power/quality": ["power-or-quality","either"],
    "psychic power": ["psychic-power","power"],
    "self control power": ["self-control-power","power"],
    "signature vehicle": ["signature-vehicle","power"],
    "signature weaponry": ["signature-weaponry","power"],
    "a power gained from your archetype": ["archetype-power","power"],
    "a quality gained from your archetype": ["archetype-quality","quality"],
    "mental quality": ["mental-quality","quality"],
    "any physical or mental quality": ["physical-or-mental-quality","quality"]
};
export const TRAIT_BINDING_KEYS = Object.freeze(Object.values(tags).map(([key])=>key));
const diePattern = /^d(?:4|6|8|10|12)$/;
const bindingActors = new Set(["hero","villain"]);
const itemTypeNames = {power:"Power",quality:"Quality",either:"Power or Quality"};
const safeText = text => String(text ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);

export function traitBindingTag(label) {
    const normalized = label.trim().toLowerCase().replace(/\s+/g," ").replace(/\s*\/\s*/g,"/");
    if (!Object.hasOwn(tags,normalized)) return null;
    const [key,kind] = tags[normalized];
    return {key,kind,label:label.trim()};
}

/** Read actual printed trait selectors; leave damage, action choices, and unknown tags alone. */
export function traitBindingTags(gameText) {
    const text = String(gameText ?? "").replace(/<!--[\s\S]*?-->/g,"")
        .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,"").replace(/<\/?(?:p|div|li|br)\b[^>]*>/gi,"\n")
        .replace(/<(?:"[^"]*"|'[^']*'|[^'">])*>/g,"")
        .replace(/&(?:nbsp|#160|#xa0);/gi," ").replace(/&(?:lbrack|#91|#x5b);/gi,"[").replace(/&(?:rbrack|#93|#x5d);/gi,"]");
    const found = new Map();
    for (const [,label] of text.matchAll(/\[([^\[\]\r\n]{1,100})\]/g)) {
        const tag = traitBindingTag(label);
        if (tag && !found.has(tag.key)) found.set(tag.key,tag);
    }
    return [...found.values()];
}

function traits(actor, kind) {
    return (actor.items?.filter(i => (i.type === kind || kind === "either" && (i.type === "power" || i.type === "quality"))
        && i.id && diePattern.test(i.system?.dieType)) ?? []);
}

function activeTraitId(actor, kind) {
    if (actor.type==="villain") return actor.system[kind+"RowId"];
    return selectedHeroRollTrait(actor,kind==="power" ? "first" : "second")?.id;
}

function findTrait(actor, kind, id) {
    if (!id) return null;
    return traits(actor,kind).find(i=>i.id===id) ?? null;
}

function existingTrait(actor, tag, bindings) {
    const matches = (bindings ?? []).filter(row=>row.key===tag.key);
    return matches.length===1 ? findTrait(actor,tag.kind,matches[0].itemId) : null;
}

export function describeAbilityBindings(actor, ability) {
    if (!bindingActors.has(actor?.type) || ability?.type!=="ability") return [];
    return traitBindingTags(ability.system?.gameText).map(tag=>({
        ...tag, trait:existingTrait(actor,tag,ability.system?.traitBindings)?.name ?? null
    }));
}

function traitLabel(item, options) {
    const mode = item.system.aux && item.system.aux!=="main" ? " · "+item.system.aux : "";
    const id = options.filter(row=>row.name===item.name && row.type===item.type).length>1 ? " · "+item.id : "";
    return `${item.name} (${itemTypeNames[item.type]} ${item.system.dieType}${mode}${id})`;
}

async function selections(title, text, fields, {required=false,ok="Save"}={}) {
    const content = `<p>${safeText(text)}</p>` + fields.map(({key,label,options,selected},index)=>`
        <div class="form-group"><label for="scrpg-bind-${index}">${safeText(label)}</label>
        <select id="scrpg-bind-${index}" name="${key}" ${required?'required':''}>
            <option value="">${required ? "Choose a trait" : "Leave unbound"}</option>
            ${options.map(i=>`<option value="${safeText(i.id)}" ${i.id===selected?'selected':''}>${safeText(i.label ?? traitLabel(i,options))}</option>`).join("")}
        </select></div>`).join("");
    return foundry.applications.api.DialogV2.input({window:{title},content,rejectClose:false,ok:{label:ok}});
}

/** On drop always discard bindings belonging to another actor, even if IDs happen to match locally. */
export async function prepareDroppedAbility(actor, source) {
    const system = {...source.system, traitBindings:[]};
    const tags = traitBindingTags(system.gameText);
    if (!tags.length) return {...source,system};
    const bindings = await chooseBindings(actor,tags,[],{title:"Bind Ability Traits",ok:"Add Ability"});
    return bindings && actor.isOwner ? {...source,system:{...system,traitBindings:bindings}} : null;
}

async function chooseBindings(actor, tags, existing, {title,ok,required=false,allow=null}) {
    const fields=tags.map(tag=>({...tag,label:"["+tag.label+"]",options:traits(actor,tag.kind).filter(i=>!allow || allow.has(i.id)),selected:existingTrait(actor,tag,existing)?.id}));
    if (required && fields.some(field=>!field.options.length)) {
        ui.notifications.warn("This character needs an eligible trait for "+fields.filter(f=>!f.options.length).map(f=>f.label).join(", ")+".");
        return null;
    }
    const result = await selections(title,
        required ? "Select a trait for each unbound or unavailable placeholder."
            : "Select traits that match the printed requirements. The printed ability text will not change.",
        fields,{required,ok});
    if (!result) return null;
    const bindings = [];
    for (const f of fields) {
        const id = result[f.key];
        if (!id && !required) continue;
        const trait = findTrait(actor,f.kind,id);
        if (!trait || allow && !allow.has(trait.id)) { ui.notifications.warn("That trait is no longer available."); return null; }
        bindings.push({key:f.key,itemId:trait.id});
    }
    return bindings;
}

export async function rebindOwnedAbility(actor, ability) {
    if (!canChange(actor,ability)) return null;
    const tags = traitBindingTags(ability.system.gameText);
    if (!tags.length) return null;
    const bindings = await chooseBindings(actor,tags,ability.system.traitBindings,{title:"Rebind Ability Traits",ok:"Save Bindings"});
    if (!bindings || !canChange(actor,ability) || !sameTags(tags,traitBindingTags(ability.system.gameText))) return null;
    return ability.update({"system.traitBindings":bindings});
}

function sameTags(a,b) {
    return a.map(x=>x.key).join("|")===b.map(x=>x.key).join("|");
}
function canChange(actor, ability) {
    return bindingActors.has(actor?.type) && actor.isOwner && ability?.type==="ability" && actor.items.get(ability.id)===ability && ability.isOwner!==false;
}

/**
 * Pick one Power and one Quality for a normal hero task roll. An explicit
 * placeholder takes precedence; the other slot can use the active selection.
 * No text interpretation or automatic ability effects are performed here.
 */
export async function boundAbilityPool(actor, ability, fallback = null, plan = null) {
    const tags = traitBindingTags(ability.system.gameText);
    if (!tags.length && !plan) return {};
    if (!canChange(actor,ability)) return null;
    const prior = ability.system.traitBindings ?? [];
    const missing = tags.filter(t=>!existingTrait(actor,t,prior));
    const repairs = missing.length ? await chooseBindings(actor,missing,prior,{title:"Complete Ability Bindings",ok:"Use Traits",required:true}) : [];
    if (!repairs || !canChange(actor,ability) || !sameTags(tags,traitBindingTags(ability.system.gameText))) return null;
    const combined = tags.map(tag=>repairs.find(b=>b.key===tag.key) ?? {key:tag.key,itemId:existingTrait(actor,tag,prior)?.id});
    if (combined.some(b=>!b.itemId)) return null;

    const choices = {};
    const unresolved = [];
    const kinds = ["power","quality"];
    for (const kind of kinds) {
        const explicit = [...new Set(combined.map(b=>findTrait(actor,kind,b.itemId)).filter(Boolean))];
        const options = explicit.length ? explicit : traits(actor,kind);
        const active = options.filter(i=>i.id===activeTraitId(actor,kind));
        if (options.length===1) choices[kind]=options[0].id;
        else if (!explicit.length && active.length===1) choices[kind]=active[0].id;
        else if (options.length) unresolved.push({key:kind,label:itemTypeNames[kind],options});
    }
    const rankFields=abilityChoiceFields(plan);
    let result={};
    if (unresolved.length || rankFields.length) {
        result = await selections("Complete Ability Roll", "Choose missing traits or effect dice. Current Status: "+(fallback?.[2]?.die ?? actor.system.thirdDie)+".",
            [...unresolved,...rankFields],{required:true,ok:"Roll"});
        if (!result) return null;
        for (const field of unresolved) {
            if (!field.options.some(i=>i.id===result[field.key])) return null;
            choices[field.key]=result[field.key];
        }
    }
    if (!canChange(actor,ability) || !sameTags(tags,traitBindingTags(ability.system.gameText))) return null;
    if (combined.some((b,index)=>!findTrait(actor,tags[index].kind,b.itemId))) {
        ui.notifications.warn("An ability-bound trait changed. Try the roll again."); return null;
    }
    const picked = kinds.map(kind=>findTrait(actor,kind,choices[kind]));
    if (picked.some((trait,index)=>choices[kinds[index]] && !trait)) {
        ui.notifications.warn("A trait changed. Try the roll again."); return null;
    }
    if (repairs.length) await ability.update({"system.traitBindings":combined});
    const {firstDie,secondDie,thirdDie,firstDieName,secondDieName,thirdDieName} = actor.system;
    const live=slot=>{
        const item=selectedHeroRollTrait(actor,slot);
        return {name:item?.name,die:item?.system.dieType};
    };
    const defaults=fallback ?? (actor.type==="hero"
        ? [live("first"),live("second"),{name:thirdDieName,die:thirdDie}]
        : [{name:firstDieName,die:firstDie},{name:secondDieName,die:secondDie},{name:thirdDieName,die:thirdDie}]);
    const resolved = defaults.map((role,index)=>({
        name:picked[index]?.name ?? role.name,
        die:picked[index]?.system.dieType ?? role.die
    }));
    const dice = resolved.map(role=>role.die);
    if (!dice.every(d=>diePattern.test(d))) {
        ui.notifications.warn("Set the current Status and any missing roll dice first.");
        return null;
    }
    return {formula:`{${dice.join(",")}}`,names:resolved.map(role=>role.name),...(plan ? {abilityPlan:settleAbilityEffects(plan,result)} : {})};
}


/** Alternate forms supply the allowed trait type(s), live IDs and Status, never mutate shared selections. */
export async function boundHeroFormPool(actor, ability, form, plan = null) {
    if (!powerlessAbilityAllowed(actor,ability)) { ui.notifications.warn(POWERLESS_NOTICE); return null; }
    if (!canChange(actor,ability) || !form?.roster.configured || form.slots.length!==2) {
        ui.notifications.warn("Set a valid active identity or mode before rolling."); return null;
    }
    const tags=traitBindingTags(ability.system.gameText);
    const prior=ability.system.traitBindings??[];
    const missing=tags.filter(tag=>!existingTrait(actor,tag,prior));
    const allowed=new Set(form.slots.flatMap(slot=>slot.traits.map(trait=>trait.id)));
    const bound=tags.map(tag=>existingTrait(actor,tag,prior)).filter(Boolean);
    if (bound.some(item=>!allowed.has(item.id))) {
        ui.notifications.warn("A trait required by this ability is unavailable in the current form.");
        return null;
    }
    const repairs=missing.length ? await chooseBindings(actor,missing,prior,{
        title:"Complete Ability Bindings",ok:"Use Traits",required:true,allow:allowed
    }) : [];
    if (!repairs || !canChange(actor,ability) || !sameTags(tags,traitBindingTags(ability.system.gameText))) return null;
    const combined=tags.map(tag=>repairs.find(binding=>binding.key===tag.key) ??
        {key:tag.key,itemId:existingTrait(actor,tag,prior)?.id});
    if (combined.some(binding=>!allowed.has(binding.itemId))) return null;

    const picks=[null,null];
    for (const id of new Set(combined.map(binding=>binding.itemId))) {
        const eligible=form.slots.map((slot,i)=>!picks[i] && slot.traits.some(item=>item.id===id) ? i : -1).filter(i=>i>=0);
        if (!eligible.length) {ui.notifications.warn("The required traits don't fit this form's two roll slots."); return null;}
        const preferred=eligible.find(i=>form.slots[i].selectedId===id);
        picks[preferred??eligible[0]]=id;
    }
    for (const [i,slot] of form.slots.entries()) {
        if (!picks[i] && !picks.includes(slot.selectedId) && slot.traits.some(item=>item.id===slot.selectedId)) picks[i]=slot.selectedId;
    }
    const unresolved=[];
    for (const [i,slot] of form.slots.entries()) {
        if (picks[i]) continue;
        const options=slot.traits.filter(item=>!picks.includes(item.id));
        if (!options.length) {ui.notifications.warn("This form needs two different available traits to roll."); return null;}
        if (options.length===1) picks[i]=options[0].id;
        else unresolved.push({i,key:"slot"+i,label:(slot.type==="power"?"Power":"Quality")+" "+(i+1),options});
    }
    const rankFields=abilityChoiceFields(plan);
    let result={};
    if (unresolved.length || rankFields.length) {
        result=await selections("Complete Ability Roll","Choose missing traits or effect dice. Current Status: "+actor.system.thirdDie+".",
            [...unresolved,...rankFields],{required:true,ok:"Roll"});
        if (!result) return null;
        for (const field of unresolved) {
            const id=result[field.key];
            if (picks.includes(id) || !field.options.some(item=>item.id===id)) {
                ui.notifications.warn("Choose a different trait for each die."); return null;
            }
            picks[field.i]=id;
        }
    }
    if (!canChange(actor,ability) || !sameTags(tags,traitBindingTags(ability.system.gameText)) || !form.stillCurrent(picks)) {
        ui.notifications.warn("The current form or its traits changed. Try the roll again."); return null;
    }
    const items=picks.map(id=>actor.items.get(id));
    const status={name:actor.system.thirdDieName,die:actor.system.thirdDie};
    const dice=[...items.map(item=>powerlessTraitRating(actor,item)),status.die];
    if (!dice.every(die=>diePattern.test(die))) {ui.notifications.warn("Set the current Status die before rolling."); return null;}
    if (repairs.length) await ability.update({"system.traitBindings":combined});
    return {formula:"{"+dice.join(",")+"}",names:[...items.map(item=>item.name),status.name],...(plan ? {abilityPlan:settleAbilityEffects(plan,result)} : {})};
}

/** Explicit one-die exceptions never add the other two pool dice. */
export async function singleAbilityPool(actor,ability,plan,currentForm,statusOverride) {
    if (!powerlessAbilityAllowed(actor,ability)) { ui.notifications.warn(POWERLESS_NOTICE); return null; }
    if (!canChange(actor,ability) || !plan || plan.die==="pool") return null;
    const dieSource=plan.die;
    const beginForm=currentForm?.();
    if (beginForm && (!beginForm.roster.configured || beginForm.roster.conflict)) {
        ui.notifications.warn("Set the Hero's current form before rolling."); return null;
    }
    if (dieSource==="status") {
        const die=statusOverride?.die ?? actor.system.thirdDie;
        if (!diePattern.test(die)) {ui.notifications.warn("Set the current Status die before rolling.");return null;}
        return {formula:die,names:[statusOverride?.name ?? (actor.system.thirdDieName || "Status")],abilityPlan:plan};
    }
    if (diePattern.test(dieSource)) return {formula:dieSource,names:[dieSource.toUpperCase()],abilityPlan:plan};
    const available=form=>form ? [...new Map(form.slots.flatMap(slot=>slot.traits).map(item=>[item.id,item])).values()]
        .filter(item=>item.type===dieSource) : traits(actor,dieSource);
    const active=available(beginForm);
    const tags=traitBindingTags(ability.system.gameText).filter(tag=>tag.kind===dieSource || tag.kind==="either");
    const bound=tags.map(tag=>existingTrait(actor,tag,ability.system.traitBindings)).filter(item=>item?.type===dieSource);
    if (bound.some(item=>!active.some(trait=>trait.id===item.id))) {
        ui.notifications.warn("The bound trait is unavailable in this form."); return null;
    }
    const options=bound.length ? [...new Map(bound.map(item=>[item.id,item])).values()] : active;
    if (!options.length && beginForm?.roster.powerlessPowers && dieSource==="power") { ui.notifications.warn("Configure both Powerless Mode Powers before rolling."); return null; }
    if (!options.length) return {formula:"d4",names:["Untrained "+itemTypeNames[dieSource]],abilityPlan:plan};
    let selected=options.length===1 ? options[0].id : null;
    if (!selected) {
        const result=await selections("Roll One Die","Only the chosen "+itemTypeNames[dieSource]+" die is rolled.",
            [{key:"trait",label:itemTypeNames[dieSource],options,selected:options.find(item=>item.id===activeTraitId(actor,dieSource) || beginForm?.slots.some(slot=>item.id===slot.selectedId))?.id}],
            {required:true,ok:"Roll"});
        selected=result?.trait;
    }
    if (!selected || !canChange(actor,ability) || !options.some(item=>item.id===selected)) return null;
    const latest=currentForm?.();
    if (latest?.roster.mechanic!==beginForm?.roster.mechanic || latest?.roster.form!==beginForm?.roster.form || latest?.roster.mode!==beginForm?.roster.mode) return null;
    const item=available(latest).find(candidate=>candidate.id===selected);
    const die=powerlessTraitRating(actor,item);
    return item && die ? {formula:die,names:[item.name],abilityPlan:plan} : null;
}
