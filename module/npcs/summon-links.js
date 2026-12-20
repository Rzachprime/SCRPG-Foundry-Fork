export const LINKABLE_MINION_TYPES = Object.freeze(["summon", "singleMinion", "minionGroup", "minion"]);
export const SUMMON_LINK_FLAG = "summonLinks";

const worldId = value => typeof value === "string" && /^[a-zA-Z0-9]{16}$/.test(value);

export function normalizeSummonLinks(data) {
    const byId = new Map();
    if (Array.isArray(data)) {
        for (const link of data) {
            if (!worldId(link?.actorId) || byId.has(link.actorId)) continue;
            byId.set(link.actorId, { actorId: link.actorId,
                abilityId: worldId(link.abilityId) ? link.abilityId : "" });
        }
    }
    return [...byId.values()];
}

export function worldMinionId(drag, actor) {
    if (!actor || actor.isToken || !actor.visible
        || !LINKABLE_MINION_TYPES.includes(actor.type) || !worldId(actor.id)
        || drag?.type !== "Actor" || drag.uuid !== "Actor." + actor.id) return null;
    return actor.id;
}

export async function addSummonLink(hero, id, abilityId = "") {
    if (hero.type !== "hero" || !hero.isOwner || !worldId(id) || id === hero.id) return false;
    const links = normalizeSummonLinks(hero.getFlag("scrpg", SUMMON_LINK_FLAG));
    if (links.some(link => link.actorId === id)) return false;
    const source=worldId(abilityId) && hero.items.get(abilityId)?.type==="ability" ? abilityId : "";
    await hero.setFlag("scrpg", SUMMON_LINK_FLAG, [...links, { actorId: id, abilityId: source }]);
    return true;
}

export async function assignSummonAbility(hero, id, abilityId) {
    if (hero.type !== "hero" || !hero.isOwner || !worldId(id)) return false;
    if (abilityId && (!worldId(abilityId) || hero.items.get(abilityId)?.type !== "ability")) return false;
    const links = normalizeSummonLinks(hero.getFlag("scrpg", SUMMON_LINK_FLAG));
    const link = links.find(row => row.actorId === id);
    if (!link || link.abilityId === abilityId) return false;
    link.abilityId = abilityId;
    await hero.setFlag("scrpg", SUMMON_LINK_FLAG, links);
    return true;
}

export async function removeSummonLink(hero, id) {
    if (hero.type !== "hero" || !hero.isOwner || !worldId(id)) return false;
    const links = normalizeSummonLinks(hero.getFlag("scrpg", SUMMON_LINK_FLAG));
    const remaining = links.filter(row => row.actorId !== id);
    if (links.length === remaining.length) return false;
    await hero.setFlag("scrpg", SUMMON_LINK_FLAG, remaining);
    return true;
}
