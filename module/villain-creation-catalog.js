
import { displaySource, normalizeSearch } from "./compendium-browser-index.js";

const clean = value => typeof value === "string" ? value.trim() : "";
export const VILLAIN_DICE = Object.freeze(["d4","d6","d8","d10","d12"]);
export const observesVillainDocument = (doc,user=game.user) =>
    doc?.visible===true && (!doc.testUserPermission || doc.testUserPermission(user,"OBSERVER"));

export function villainCreationKind(item) {
    if (["villainApproach", "villainArchetype"].includes(item?.type)) return item.type;
    if (item?.type !== "ability") return null;
    const flags = item.flags?.scrpg ?? {};
    if (flags.audience && flags.audience !== "villain") return null;
    if (item.system?.aux !== "villain" && flags.audience !== "villain" && !flags.villainGroup) return null;
    return ({upgrade:"Upgrade",mastery:"Mastery"})[normalizeSearch(flags.villainGroup)] ?? "Ability";
}

export function villainCreationRow(doc, uuid=doc?.uuid, packLabel="World Items") {
    const kind = villainCreationKind(doc);
    if (!kind || !uuid || !clean(doc.name)) return null;
    const f = doc.flags?.scrpg ?? {};
    const page = Number.isSafeInteger(f.page) && f.page>0 ? f.page : null;
    const originalSource = displaySource(f.source,"");
    const category = clean(f.category);
    const source = originalSource || packLabel;
    const reference = source + (page ? " · p. "+page : "");
    const origin = clean(doc._stats?.compendiumSource) || clean(doc.flags?.core?.sourceId);
    return {uuid, name:doc.name, kind, category, source, originalSource, page, reference, origin,
        pack:uuid.startsWith("Compendium.")};
}

export function distinctVillainEntries(rows, preferred) {
    const ordered = [...rows].sort((a,b) => Number(b.uuid===preferred)-Number(a.uuid===preferred)
        || Number(b.pack)-Number(a.pack) || a.uuid.localeCompare(b.uuid));
    const ids = new Set();
    const printed = new Set();
    return ordered.filter(row => {
        const id = row.origin || row.uuid;
        const key = row.originalSource && row.page ? [
            row.kind, normalizeSearch(row.name), normalizeSearch(row.originalSource), row.page, normalizeSearch(row.category)
        ].join("|") : "";
        if (ids.has(id) || (key && printed.has(key))) return false;
        ids.add(id);
        if (key) printed.add(key);
        return true;
    }).sort((a,b) => a.name.localeCompare(b.name) || a.reference.localeCompare(b.reference));
}

const FIELDS = ["flags.scrpg.source","flags.scrpg.page","flags.scrpg.category","flags.scrpg.audience",
    "flags.scrpg.villainGroup","flags.core.sourceId","_stats.compendiumSource","system.aux"];

export async function villainCreationCatalog() {
    const entries = [];
    for (const pack of game.packs ?? []) {
        if (!observesVillainDocument(pack) || pack.documentName !== "Item") continue;
        let index;
        try {index=await pack.getIndex({fields:FIELDS});}
        catch {continue;}
        if (!observesVillainDocument(pack)) continue;
        for (const item of index) {
            const row=villainCreationRow(item,pack.getUuid?.(item._id) ??
                ["Compendium",pack.collection,"Item",item._id].join("."),pack.metadata.label);
            if (row) entries.push(row);
        }
    }
    for (const item of game.items ?? []) {
        if (!observesVillainDocument(item)) continue;
        const row=villainCreationRow(item);
        if (row) entries.push(row);
    }
    return entries;
}

export function villainAbilitiesFor(rows, profile, prefix) {
    if (!profile) return [];
    const category=normalizeSearch(prefix+" "+profile.name);
    return rows.filter(row=>row.kind==="Ability" && normalizeSearch(row.category)===category
        && (!profile.originalSource || row.originalSource===profile.originalSource));
}
