import { displaySource, normalizeSearch } from "./compendium-browser-index.js";
import { villainCreationKind } from "./villain-creation-catalog.js";
import { CORE_UPGRADE_HEALTH } from "./villain-creation-steps.js";

const clean = value => typeof value === "string" ? value.trim() : "";
export const isUpgradeHealth = value => Number.isSafeInteger(value) && value >= 0 && value <= 9999;

export function villainUpgradeHealth(item) {
    if (villainCreationKind(item) !== "Upgrade") return null;
    const flags = item.flags?.scrpg ?? {};
    const category = normalizeSearch(flags.category);
    const source = displaySource(flags.source, "");
    const core = source === "Core Rulebook" && Object.hasOwn(CORE_UPGRADE_HEALTH, category);
    const value = isUpgradeHealth(flags.upgradeHealth) ? flags.upgradeHealth
        : core ? CORE_UPGRADE_HEALTH[category] : null;
    // Group by the actual upgrade, not the separate abilities it can grant.
    // A custom Item without a package is independent unless copied from the same source.
    const pkg = clean(flags.upgradePackage) || (core ? category : "");
    const origin = clean(flags.upgradeOrigin) || clean(item._stats?.compendiumSource) || clean(item.flags?.core?.sourceId);
    const key = pkg ? "package:" + JSON.stringify([normalizeSearch(source),normalizeSearch(pkg)])
        : origin ? "origin:" + origin : "item:" + (item.uuid ?? item.id ?? item._id ?? item.name);
    return { key, value, name: item.name, packageName: pkg ? clean(flags.upgradePackage) || flags.category : item.name };
}

export function villainUpgradeHealthSummary(items) {
    const groups = new Map();
    for (const item of items ?? []) {
        const entry = villainUpgradeHealth(item);
        if (!entry) continue;
        if (!groups.has(entry.key)) groups.set(entry.key,{name:entry.packageName,values:new Set()});
        if (entry.value !== null) groups.get(entry.key).values.add(entry.value);
    }
    const rows = [...groups.values()].map(({name,values})=>({name,health:values.size===1 ? [...values][0] : null,
        conflict:values.size>1}));
    const tracked = rows.filter(row=>row.health !== null);
    return {tracked:tracked.length,total:tracked.reduce((sum,row)=>sum+row.health,0),
        untracked:rows.filter(row=>row.health===null).map(row=>row.name+(row.conflict ? " (conflicting values)" : "")),
        detail:tracked.map(row=>row.name+" +"+row.health).join(", ")};
}

export function villainHealthExtra(actor, summary) {
    const extra = actor.flags?.scrpg?.villainHealthExtra;
    if (isUpgradeHealth(extra)) return extra;
    // Only carry a legacy manual total forward when no automatic entries already cover it.
    const legacy = actor.system?.villainBuild?.upgradeHealth;
    return !summary.tracked && isUpgradeHealth(legacy) ? legacy : 0;
}
