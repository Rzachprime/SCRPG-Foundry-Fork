import {applyHeroMechanic,validateHeroMechanicSources} from "./sheets/hero-form-controls.js";
import {heroCreationProfile,isCustomHeroAbility} from "./hero-creation-catalog.js";
import { sceneStatusUpdate } from "./scene.js";

const SOURCE_FIELDS = Object.freeze({backgrounds:"background",powerSources:"powerSource",archetypes:"archetype",personality:"personality"});
const STATUS_ZONES = ["green","yellow","red"];
const PRINCIPLE_SLOTS = Object.freeze({"1":"firstPrinciple","2":"secondPrinciple",first:"firstPrinciple",second:"secondPrinciple"});
const DIE = /^d(?:4|6|8|10|12)$/;
const GENERATED = "personality-backstory-quality";
const pending = new WeakSet();

function editableWorldHero(actor) {
    return actor?.type === "hero" && actor.isOwner && actor.id && !actor.isToken && !actor.parent && !actor.pack && !actor.inCompendium &&
        (typeof globalThis.game?.actors?.get !== "function" || game.actors.get(actor.id) === actor);
}

function assertHero(actor) {
    if (!editableWorldHero(actor)) throw new Error("Choose an owned world Hero to apply character creation options.");
}

function assertReadable(source) {
    if (!source || (source.documentName && source.documentName !== "Item") ||
        (typeof source.testUserPermission === "function" && !source.testUserPermission(game.user,"OBSERVER"))) {
        throw new Error("The selected reference Item is not available.");
    }
}

const itemName = source => typeof source?.name === "string" ? source.name.trim() : "";
const fieldText = value => typeof value === "string" ? value : "";

/** Compute only the selected identity's fields, and explicit Personality rules if complete. */
export function planHeroCreationOption(system, source, {principleSlot} = {}) {
    const name = itemName(source);
    if (!name) throw new Error("This character creation option is missing a name.");
    if (source.type === "principles") {
        const slotKey = String(principleSlot ?? "");
        if (!Object.hasOwn(PRINCIPLE_SLOTS,slotKey)) throw new Error("Choose the first or second Principle slot.");
        const slot = PRINCIPLE_SLOTS[slotKey];
        const update = {[`system.${slot}.name`]:name};
        for (const key of ["roleplaying","minorTwist","majorTwist"]) update[`system.${slot}.${key}`] = fieldText(source.system?.[key]);
        return {update,slot};
    }
    if (!Object.hasOwn(SOURCE_FIELDS,source.type)) throw new Error("Choose a Background, Power Source, Archetype, Personality or Principle.");
    const update = {[`system.${SOURCE_FIELDS[source.type]}`]:name};
    if (source.type !== "personality") return {update};
    const dice = Object.fromEntries(STATUS_ZONES.map(zone=>[zone,fieldText(source.system?.statusDie?.[zone]).trim().toLowerCase()]));
    const qualityDie = fieldText(source.flags?.scrpg?.customQualityDie).trim().toLowerCase();
    const out = fieldText(source.system?.out);
    if (!Object.values(dice).every(die=>DIE.test(die)) || !DIE.test(qualityDie) || !out.trim()) {
        throw new Error("This Personality reference needs all three Status dice, the Out ability and the printed Backstory Quality die before it can be applied.");
    }
    for (const [zone,die] of Object.entries(dice)) update[`system.statusDie.${zone}`] = die;
    update["system.out"] = out;
    // Refresh the current roll status through the same logic as the sheet, retaining civilian dice.
    if (STATUS_ZONES.includes(system?.scene) && system.wounds && system.health) {
        Object.assign(update, sceneStatusUpdate({...system,statusDie:{...system.statusDie,...dice}},system.scene));
    }
    return {update,qualityDie};
}

function generatedQuality(actor) {
    return Array.from(actor.items ?? []).find(item=>item.type === "quality" && item.flags?.scrpg?.heroCreation?.generated === GENERATED);
}

function availableGeneratedId(actor) {
    // Keep a repeatable embedded ID where possible so two clients cannot create the same generated trait concurrently.
    const occupied = new Set(Array.from(actor.items ?? [],item=>item.id ?? item._id));
    for (let i=1;i<=99;i++) {
        const candidate = `ScrpgBackstory${String(i).padStart(2,"0")}`;
        if (!occupied.has(candidate)) return candidate;
    }
    throw new Error("No available Backstory Quality item ID.");
}

async function upsertBackstoryQuality(actor, die) {
    const quality = generatedQuality(actor);
    if (quality) {
        // Do not rename or replace the player's customization or trait binding IDs.
        if (quality.system?.dieType !== die) await actor.updateEmbeddedDocuments("Item",[{_id: quality.id, "system.dieType": die}]);
        return quality.id;
    }
    const [created] = await actor.createEmbeddedDocuments("Item",[{
        _id:availableGeneratedId(actor),name:"Backstory Quality",type:"quality",system:{dieType:die},
        flags:{scrpg:{heroCreation:{generated:GENERATED}}}
    }],{keepId:true});
    if (!created?.id) throw new Error("Foundry did not return the created Quality.");
    return created.id;
}

/** Apply a single explicitly selected source to its Hero sheet fields. Never replaces a roster. */
export async function applyHeroCreationOption(actor, source, options = {}) {
    assertHero(actor); assertReadable(source);
    if (pending.has(actor)) throw new Error("A character creation change is already being applied to this Hero.");
    const plan = planHeroCreationOption(actor.system,source,options);
    pending.add(actor);
    try {
        if (source.type==="powerSources") {
            const profile=heroCreationProfile(source);
            if (profile) {
                const {uuid,name,nextStepDice}=profile;
                plan.update["flags.scrpg.creationPowerSource"]={uuid,name,nextStepDice};
            }
        }
        await actor.update(plan.update);
        if (!plan.qualityDie) return {status:"applied",slot:plan.slot ?? null};
        try {
            assertHero(actor);
            const qualityId=await upsertBackstoryQuality(actor,plan.qualityDie);
            return {status:"applied",qualityId};
        } catch (cause) {
            throw new Error("The Personality fields were applied, but the generated Backstory Quality could not be saved. Reapply the Personality to repair it.",{cause});
        }
    } finally { pending.delete(actor); }
}

export function applyHeroCreationSource(actor, source) {
    return applyHeroCreationOption(actor,source);
}

export function applyHeroCreationPrinciple(actor, source, principleSlot) {
    if (source?.type !== "principles") throw new Error("Choose a Principle reference.");
    return applyHeroCreationOption(actor,source,{principleSlot});
}

export function heroCreationAbilitySource(source) {
    assertReadable(source);
    const data = typeof source.toObject === "function" ? source.toObject() : source;
    const name = itemName(data);
    if (data.type !== "ability" || !name) throw new Error("Every selected item must be a named Ability.");
    // Inline the native document's content, not its previous parent's identity or bindings.
    const flags = data.flags?.scrpg ? {scrpg:structuredClone(data.flags.scrpg)} : {};
    if (isCustomHeroAbility(source)) {
        flags.scrpg ??= {};
        flags.scrpg.custom = true;
    }
    if (/^(?:Item|Compendium)\.[\w.-]+$/.test(source.uuid ?? "")) {
        flags.scrpg ??= {};
        flags.scrpg.heroCreation = {...flags.scrpg.heroCreation,sourceUuid:source.uuid};
    }
    return {name,type:"ability",...(typeof data.img === "string" && data.img ? {img:data.img} : {}),
        system:{...structuredClone(data.system ?? {}),traitBindings:[]},flags};
}

/** Explicit batch choices only, with fresh embedded Item IDs even for duplicate names. */
export async function appendHeroCreationAbilities(actor, sources) {
    assertHero(actor);
    if (pending.has(actor)) throw new Error("A character creation change is already being applied to this Hero.");
    const entries = Array.from(sources ?? [],heroCreationAbilitySource);
    if (!entries.length) return [];
    const mechanic = validateHeroMechanicSources(actor,entries);
    pending.add(actor);
    try {
        const created = await actor.createEmbeddedDocuments("Item",entries);
        if (created?.length && mechanic) await applyHeroMechanic(actor,mechanic);
        return created;
    }
    finally { pending.delete(actor); }
}
