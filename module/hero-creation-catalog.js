import { displaySource, normalizeSearch } from "./compendium-browser-index.js";

const LISTS = Object.freeze({
    backgrounds:"backgrounds", powerSources:"powerSources", archetypes:"archetypes", personality:"personalities",
    principles:"principles", ability:"abilities", power:"powers", quality:"qualities"
});
const FLAG_KEYS = [
    "source", "page", "category", "audience", "rollIndex", "referenceChartPage", "eligibility", "principleCategory",
    "assignmentDice", "nextStepDice", "archetypeDice", "personalityDice", "guidance", "abilityIds", "abilityId",
    "customQualityDie", "outOriginal", "powerSource", "custom", "heroCreation.sourceUuid"
];
const INDEX_FIELDS = [
    ...FLAG_KEYS.map(key=>`flags.scrpg.${key}`), "flags.core.sourceId", "_stats.compendiumSource",
    "system.aux", "system.type", "system.dieType", "system.statusDie", "system.out"
];
const HERO_ZONES = new Set(["green", "yellow", "red"]);
const DICE = new Set(["d4", "d6", "d8", "d10", "d12"]);
const DOCUMENT_UUID = /^(?:Item\.[\w-]+|Compendium\.[\w-]+\.[\w-]+\.(?:Item\.)?[\w-]+)$/u;
const clean = val => typeof val === "string" ? val.trim() : "";
const dice = val => DICE.has(val) ? val : null;
const dieList = val => Array.isArray(val) && val.length && val.every(d=>DICE.has(d)) ? [...val] : [];
const strings = val => Array.isArray(val) ? val.map(clean).filter(Boolean) : [];
const indexNumber = val => Number.isSafeInteger(val) && val>0 ? val : null;
const collator = new Intl.Collator(undefined,{sensitivity:"base",numeric:true});
const order = (a,b)=>collator.compare(a.name,b.name) || collator.compare(a.source,b.source) || a.uuid.localeCompare(b.uuid);
const uuidTail = uuid => uuid.split(".").at(-1);
const sourceKey = val => normalizeSearch(displaySource(val,""));
const packageName = packId => clean(packId).split(".")[0];

const NON_HERO_AUDIENCES = new Set(["villain","lieutenant","npc","minion","singleminion","miniongroup","summon","environment"]);
const CUSTOM_CREDITS = new Set(["custom","homebrew","world items","player created","gm created"]);
const CUSTOM_CATEGORIES = new Set(["custom","homebrew","custom hallmark","hallmark custom"]);

function heroAbilityAudience(item) {
    const parent=item?.parent ?? item?.actor;
    const audience=normalizedAudience(item?.flags?.scrpg?.audience);
    return item?.type==="ability" && (!parent || parent.type==="hero") && !NON_HERO_AUDIENCES.has(audience);
}
function normalizedAudience(value) {
    return normalizeSearch(value).replace(/ /g,"");
}
function sourceOrigin(item) {
    return clean(item?._stats?.compendiumSource) || clean(item?._source?._stats?.compendiumSource) ||
        clean(item?.flags?.core?.sourceId);
}

/** Classify native Hero homebrew without changing its ability zone or source document. */
export function isCustomHeroAbility(item, {packId, uuid}={}) {
    if (!heroAbilityAudience(item)) return false;
    const parent=item.parent ?? item.actor;
    const aux=clean(item.system?.aux).toLowerCase();
    if (!HERO_ZONES.has(aux) && !(parent?.type==="hero" && /^(?:green[1-3]|yellow[1-2]|red1)$/u.test(aux))) return false;
    const f=item.flags?.scrpg ?? {};
    const credit=normalizeSearch(f.source);
    const category=normalizeSearch(f.category);
    // A positive author marker survives copying an authored Item into a Hero.
    // Printed credits and source UUIDs block only ambiguous inferred Custom rows.
    if (f.custom===true) return true;
    if (credit && !CUSTOM_CREDITS.has(credit)) return false;
    if (CUSTOM_CATEGORIES.has(category) || CUSTOM_CREDITS.has(credit)) return true;
    const ref=clean(uuid ?? item.uuid);
    if (packId || item.pack || item.inCompendium || ref.startsWith("Compendium.") || sourceOrigin(item) ||
        clean(f.heroCreation?.sourceUuid) || indexNumber(f.page) || category) return false;
    return parent?.type==="hero" || /^Item\.[\w-]+$/u.test(ref);
}

/** Narrow metadata only; retrieve the full native Item on request, not during indexing. */
export function heroCreationProfile(item, {uuid,packId,title}={}) {
    if (!item || !Object.hasOwn(LISTS,item.type)) return null;
    const {system={},flags={}} = item;
    const f = flags.scrpg ?? {};
    const id = clean(item.id) || clean(item._id);
    uuid = clean(uuid ?? item.uuid);
    packId = clean(packId ?? item.pack);
    const name = clean(item.name);
    if (!id || !name || !DOCUMENT_UUID.test(uuid) || uuidTail(uuid)!==id) return null;
    const zone = clean(system.aux).toLowerCase();
    if (item.type==="ability" && (!HERO_ZONES.has(zone) || !heroAbilityAudience(item))) return null;
    const custom=isCustomHeroAbility(item,{uuid,packId});
    const origin = sourceOrigin(item);
    const originUuid = DOCUMENT_UUID.test(origin) && origin.startsWith("Compendium.") ? origin : null;
    const ref = clean(f.abilityId);
    const abilityIds = [...new Set(strings(f.abilityIds))];
    return {
        id,uuid,name,type:item.type,source:displaySource(f.source,title ?? (packId || "World Items")),
        sourceKey:sourceKey(f.source),page:indexNumber(f.page),category:custom ? "Hallmark" : clean(f.category),custom,packId:packId || null,
        originUuid,originId:originUuid ? uuidTail(originUuid) : null,
        rollIndex:indexNumber(f.rollIndex),referenceChartPage:indexNumber(f.referenceChartPage),
        eligibility:clean(f.eligibility),principleCategory:clean(f.principleCategory),
        assignmentDice:dieList(f.assignmentDice),
        nextStepDice:dieList(f.nextStepDice ?? f.archetypeDice ?? f.personalityDice),
        archetypeDice:dieList(f.archetypeDice),personalityDice:dieList(f.personalityDice),
        guidance:strings(f.guidance),abilityIds,abilityId:ref || null,
        customQualityDie:dice(f.customQualityDie),
        statusDie:item.type==="personality" ? Object.fromEntries([...HERO_ZONES].map(k=>[k,dice(system.statusDie?.[k])])) : null,
        out:item.type==="personality" && typeof system.out==="string" ? system.out : "",
        outOriginal:item.type==="personality" ? clean(f.outOriginal) : "",
        traitDie:["power","quality"].includes(item.type) ? dice(system.dieType) : null,
        zone:item.type==="ability" ? zone : null,actionType:item.type==="ability" ? clean(system.type) : "",
        powerSource:clean(f.powerSource)
    };
}

const readPack = (pack,user) => pack?.documentName==="Item" && pack.visible===true &&
    (!pack.testUserPermission || pack.testUserPermission(user,"OBSERVER"));
const readItem = (item,user) => item?.documentName==="Item" && !item.parent &&
    item.testUserPermission?.(user,"OBSERVER")===true;
const values = collection => collection?.values?.() ?? collection ?? [];

/** Use Foundry visibility plus permissions; failed visible indexes do not block manual creation. */
export async function loadHeroCreationCatalog(packs=globalThis.game?.packs, worldItems=globalThis.game?.items, user=globalThis.game?.user) {
    const catalog = Object.fromEntries(Object.values(LISTS).map(list=>[list,[]]));
    catalog.warnings=[];
    catalog.failedPacks=0;
    const byUuid = new Set();
    const add = row => {
        if (!row || byUuid.has(row.uuid)) return;
        byUuid.add(row.uuid);
        catalog[LISTS[row.type]].push(row);
    };
    for (const item of values(worldItems)) {
        if (readItem(item,user) && !item.pack) add(heroCreationProfile(item));
    }
    const visible = Array.from(values(packs)).filter(pack=>readPack(pack,user));
    let next = 0;
    async function worker() {
        while (next < visible.length) {
            const pack = visible[next++];
            if (!readPack(pack,user)) continue;
            try {
                const records = await pack.getIndex({fields:INDEX_FIELDS});
                if (!readPack(pack,user)) continue;
                for (const item of values(records)) {
                    const id = clean(item._id ?? item.id);
                    if (!Object.hasOwn(LISTS,item.type) || !id) continue;
                    add(heroCreationProfile(item,{
                        uuid:pack.getUuid(id),packId:pack.collection,title:pack.title
                    }));
                }
            } catch {
                if (!readPack(pack,user)) continue;
                catalog.failedPacks++;
                catalog.warnings.push(`Unable to read ${pack.title || pack.collection}.`);
            }
        }
    }
    await Promise.all(Array.from({length:Math.min(visible.length,6)},worker));
    for (const list of Object.values(LISTS)) catalog[list].sort(order);
    catalog.warnings.sort(collator.compare);
    catalog.redGroups = grouped(catalog.abilities.filter(row=>row.zone==="red" || row.custom));
    return catalog;
}

// Collapse mirror and imported copies of a printed entry, not unrelated homebrew with the same name.
export function distinctHeroCreationOptions(rows,preferredUuid) {
    const byUuid=new Map(rows.map(row=>[row.uuid,row]));
    const choices=new Map();
    const pages=new Map();
    const score=row=>(row.uuid===preferredUuid ? 4 : row.packId ? 2 : 0)+(row.page ? 1 : 0);
    const entries=rows.map(row=>{
        const original=row.custom ? null : byUuid.get(row.originUuid);
        const sameName=original?.type===row.type && normalizeSearch(original.name)===normalizeSearch(row.name);
        const ref=sameName ? original : row;
        const printed=!row.custom && ref.sourceKey ? JSON.stringify([ref.type,normalizeSearch(ref.name),ref.sourceKey,
            ref.type==="ability" ? normalizeSearch(ref.category) : ""]) : null;
        if (printed && ref.page) {
            const group=pages.get(printed) ?? new Set();
            group.add(ref.page);
            pages.set(printed,group);
        }
        return {row,ref,printed};
    });
    for (const {row,ref,printed} of entries) {
        const candidates=pages.get(printed);
        const page=ref.page ?? (candidates?.size===1 ? candidates.values().next().value : null);
        const id=printed ? JSON.stringify([printed,page]) : ref.uuid;
        const seen=choices.get(id);
        if (!seen || score(row)>score(seen)) choices.set(id,row);
    }
    return [...choices.values()];
}

function grouped(rows) {
    const groups = new Map();
    for (const row of rows) {
        const key = row.category || "Uncategorized";
        if (!groups.has(key)) groups.set(key,[]);
        groups.get(key).push(row);
    }
    return [...groups].sort(([a],[b])=>collator.compare(a,b)).map(([category,entries])=>({category,entries}));
}

/** Recheck permissions and identity, including a pack hidden after the index loaded. */
export async function resolveHeroCreationItem(row, resolver=globalThis.fromUuid, user=globalThis.game?.user) {
    if (!row || !DOCUMENT_UUID.test(row.uuid ?? "") || !Object.hasOwn(LISTS,row.type) || typeof resolver!=="function") return null;
    const pack = row.packId && globalThis.game?.packs?.get?.(row.packId);
    if (pack && !readPack(pack,user)) return null;
    try {
        const item = await resolver(row.uuid);
        if (pack && !readPack(pack,user)) return null;
        return readItem(item,user) && item.uuid===row.uuid && item.type===row.type && heroCreationProfile(item) ? item : null;
    } catch { return null; }
}

function byAbilityReference(abilities, profile, ref) {
    const candidates = abilities.filter(a=>
        a.uuid===ref || a.originUuid===ref || (a.id===ref || a.originId===ref)
        && (!profile.sourceKey || profile.sourceKey===a.sourceKey));
    if (candidates.length===1) return candidates[0];
    const exact = candidates.find(a=>a.uuid===ref);
    if (exact) return exact;
    const pkg = packageName(profile.packId ?? profile.originUuid?.split(".").slice(1,3).join("."));
    const samePackage = pkg ? candidates.filter(a=>packageName(a.packId)===pkg) : [];
    if (samePackage.length===1) return samePackage[0];
    const natives = candidates.filter(a=>Boolean(a.packId));
    // Collapse a pack row and its world import only when Foundry records that exact source UUID.
    if (natives.length===1 && candidates.every(a=>a===natives[0] || a.originUuid===natives[0].uuid)) return natives[0];
    return null;
}

/** Green/Yellow offers are linked by source profile, never by ability title alone. */
export function heroCreationOffers(catalog,profile) {
    const result = {green:[],yellow:[],red:[],unresolved:[]};
    if (!profile) return result;
    const abilities = catalog?.abilities ?? [];
    const seen = new Set();
    const add = ability => {
        if (ability && !seen.has(ability.uuid)) {
            seen.add(ability.uuid);
            result[ability.zone].push(ability);
        }
    };
    const refs = [...(profile.abilityIds ?? []), ...(profile.abilityId ? [profile.abilityId] : [])];
    for (const ref of refs) {
        const match=byAbilityReference(abilities,profile,ref);
        if (match) add(match);
        else result.unresolved.push(ref);
    }
    if (profile.type==="powerSources" && profile.sourceKey) {
        for (const a of abilities) {
            if (a.sourceKey===profile.sourceKey && a.powerSource &&
                normalizeSearch(a.powerSource)===normalizeSearch(profile.name)) add(a);
        }
    }
    for (const zone of HERO_ZONES) result[zone].sort(order);
    return result;
}

/** Match suggested names/categories by whole words; preserve the complete source blurb and never enforce suggestions. */
export function heroCreationTraits(catalog,profile) {
    const allPowers=catalog?.powers ?? [], allQualities=catalog?.qualities ?? [];
    const eligibility=clean(profile?.eligibility);
    if (!eligibility || normalizeSearch(eligibility)==="varies") return {guided:false,eligibility,powers:allPowers,qualities:allQualities};
    const text = ` ${normalizeSearch(eligibility.replace(/\bmaterial\b/gi,"Materials"))} `;
    const match = row => [row.name, normalizeSearch(row.category).replace(/ (?:powers?|qualit(?:y|ies))$/,"")]
        .some(value=>Boolean(value && text.includes(" "+normalizeSearch(value)+" ")));
    return {guided:true,eligibility,
        powers:profile.type==="backgrounds" ? [] : allPowers.filter(match),
        qualities:profile.type==="powerSources" ? [] : allQualities.filter(match)};
}

export function heroCreationPrinciples(catalog,profile) {
    const entries = catalog?.principles ?? [];
    const category = normalizeSearch(profile?.principleCategory);
    return category ? entries.filter(row=>normalizeSearch(row.category)===category) : entries;
}

/** A list can expose multiple distinct published tables. Do not guess rows, pools, or interpolate missing entries. */
export function heroCreationRollTable(entries, selectedProfile) {
    const tables = new Map();
    for (const row of entries ?? []) {
        if (!row.rollIndex || !row.referenceChartPage || !row.sourceKey) continue;
        if (selectedProfile?.type===row.type && selectedProfile.referenceChartPage && selectedProfile.sourceKey &&
            (selectedProfile.referenceChartPage!==row.referenceChartPage || selectedProfile.sourceKey!==row.sourceKey)) continue;
        const key = JSON.stringify([row.sourceKey,row.type,row.referenceChartPage]);
        if (!tables.has(key)) tables.set(key,{source:row.source,page:row.referenceChartPage,type:row.type,rows:[]});
        tables.get(key).rows.push(row);
    }
    return [...tables.values()].sort((a,b)=>collator.compare(a.source,b.source) || a.page-b.page)
        .map(table=>({...table,rows:table.rows.sort((a,b)=>a.rollIndex-b.rollIndex || order(a,b))}));
}
