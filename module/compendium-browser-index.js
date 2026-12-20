const DOCUMENT_TYPES = new Set(["Actor", "Item"]);
const COMMON_FIELDS = ["img", "flags.scrpg.source", "flags.scrpg.page", "flags.scrpg.section"];
const ITEM_FIELDS = [...COMMON_FIELDS, "flags.scrpg.villainGroup", "system.aux", "system.type", "system.icon"];
const ACTOR_TYPES = {
    hero: "Hero", villain: "Villain", scene: "Scene", challenge: "Challenge", twist: "Twist", adventure: "Adventure",
    environment: "Environment", minion: "Minion", lieutenant: "Lieutenant", singleMinion: "Minion",
    minionGroup: "Minion Group", summon: "Summon"
};
const ITEM_TYPES = {
    power: "Power", quality: "Quality", ability: "Ability", villainStatus: "Villain Status",
    environmentTwist: "Environment Twist", heroMinion: "Hero Minion", minionForm: "Minion Form",
    mod: "Modifier", principles: "Principle", backgrounds: "Background", powerSources: "Power Source",
    archetypes: "Hero Archetype", personality: "Personality", initiativeActor: "Initiative Entry",
    villainApproach: "Villain Approach", villainArchetype: "Villain Archetype"
};
const ZONES = {green: "Green", yellow: "Yellow", red: "Red", out: "Out"};
const ACTIONS = {A: "Action", I: "Inherent", R: "Reaction"};
const BASIC_ACTIONS = {attack: "Attack", defend: "Defend", boost: "Boost", hinder: "Hinder", overcome: "Overcome", recover: "Recover"};
const collator = new Intl.Collator(undefined, {numeric: true, sensitivity: "base"});
const cleanText = value => typeof value === "string" ? value.trim() : "";
const compare = (a, b) => collator.compare(a, b);

export function isBrowsablePack(pack) {
    return pack?.visible === true && DOCUMENT_TYPES.has(pack.documentName);
}

export function normalizeSearch(value) {
    return cleanText(value).normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase()
        .replace(/[’']/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function displaySource(source, fallback) {
    const value = cleanText(source);
    if (!value) return fallback;
    if (/^sentinel comics.*core rulebook$/i.test(value) || /^core rulebook$/i.test(value)) return "Core Rulebook";
    if (/the guise book/i.test(value)) return "The Guise Book";
    if (/terror[ _]forms/i.test(value)) return "Terror Forms";
    return value.replace(/^Issues[\\/]/i, "").replace(/^Sentinel Comics RPG\s*[-:]\s*/i, "")
        .replace(/\.pdf$/i, "").replaceAll("_", " ")
        .replace(/\s*\(OEF[^)]*\)/i, "")
        .replace(/,\s*\d{4} \d{2} \d{2},\s*high res$/i, "").trim();
}

export function supplementFolderPath(pack) {
    const ancestry = [];
    const visited = new Set();
    for (let folder = pack.folder; folder && !visited.has(folder); folder = folder.folder) {
        visited.add(folder);
        const name = cleanText(folder.name);
        if (name) ancestry.unshift(name);
    }
    const section = ancestry.findIndex(name => /^(?:supplements|supplemental material)$/i.test(name));
    return section >= 0 && section < ancestry.length - 1 ? ancestry.slice(section + 1).join(" / ") : "";
}

export function createBrowserEntry(pack, record, packageTitle, supplement = supplementFolderPath(pack)) {
    if (!record?._id || !record.name || !record.type) return null;
    const flag = record.flags?.scrpg ?? {};
    const system = record.system ?? {};
    const packName = pack.title || pack.collection;
    const source = displaySource(flag.source, packageTitle || packName);
    const zoneValue = record.type === "ability" ? cleanText(system.aux).replace(/[12]$/, "") : "";
    const zone = ZONES[zoneValue] ?? "";
    const action = record.type === "ability" ? ACTIONS[system.type] ?? "" : "";
    const basicActions = record.type === "ability" ? Object.keys(BASIC_ACTIONS)
        .filter(key => system.icon?.[key] === true).map(key => BASIC_ACTIONS[key]) : [];
    const villainKind = cleanText(flag.villainGroup);
    let kind = (pack.documentName === "Actor" ? ACTOR_TYPES : ITEM_TYPES)[record.type] ?? record.type;
    if (record.type === "ability" && zoneValue === "villain") {
        kind = villainKind === "Upgrade" ? "Villain Upgrade" : villainKind === "Mastery" ? "Villain Mastery" : "Villain Ability";
    }
    const page = (typeof flag.page === "number" && Number.isFinite(flag.page)) || typeof flag.page === "string"
        ? String(flag.page).trim() : "";
    const img = cleanText(record.img);
    const thumbnail = /^(?:icons|systems|modules|worlds)\/(?!\/)[^?#\\]+$/i.test(img) && !img.split("/").includes("..") ? img : "";
    return {
        id: record._id, uuid: pack.getUuid(record._id), documentType: pack.documentName, thumbnail,
        packId: pack.collection, packName, name: record.name, kind, source, page, zone, action, basicActions, supplement,
        search: normalizeSearch([record.name, kind, source, flag.source, flag.section, packName, supplement && "Supplements " + supplement, zone, action, ...basicActions].join(" "))
    };
}

export async function buildBrowserIndex(packs, packageTitle = () => "", concurrency = 8) {
    const visiblePacks = Array.from(packs).filter(isBrowsablePack);
    const entries = [];
    let failed = 0;
    let next = 0;
    async function loadNext() {
        while (next < visiblePacks.length) {
            const pack = visiblePacks[next++];
            if (!isBrowsablePack(pack)) continue;
            try {
                const index = await pack.getIndex({fields: pack.documentName === "Item" ? ITEM_FIELDS : COMMON_FIELDS});
                if (!isBrowsablePack(pack)) continue;
                const supplement = supplementFolderPath(pack);
                for (const record of index.values()) {
                    const entry = createBrowserEntry(pack, record, packageTitle(pack), supplement);
                    if (entry) entries.push(entry);
                }
            } catch (error) {
                failed += 1;
                console.warn("SCRPG | Unable to load a compendium index", error);
            }
        }
    }
    await Promise.all(Array.from({length: Math.min(concurrency, visiblePacks.length)}, loadNext));
    entries.sort((a, b) => compare(a.name, b.name) || compare(a.source, b.source) || compare(a.uuid, b.uuid));
    return {entries, failed};
}

export function filterBrowserEntries(entries, {query = "", kind = "", source = "", supplement = "", zone = "", action = "", basicActions = ""} = {}) {
    const terms = normalizeSearch(query).split(" ").filter(Boolean);
    return entries.filter(entry => (!kind || entry.kind === kind)
        && (!source || entry.source === source)
        && (!supplement || entry.supplement === supplement)
        && (!zone || entry.zone === zone)
        && (!action || entry.action === action)
        && (!basicActions || entry.basicActions.includes(basicActions))
        && terms.every(term => entry.search.includes(term)));
}

export function browserOptions(entries, field) {
    return [...new Set(entries.flatMap(entry => entry[field]).filter(Boolean))].sort(compare);
}

export function browserDragData(entry) {
    return {type: entry.documentType, uuid: entry.uuid};
}
