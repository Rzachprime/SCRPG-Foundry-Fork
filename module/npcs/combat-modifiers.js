export const NPC_COMBAT_MODIFIER_LIMIT = 999;
export const NPC_COMBAT_MODIFIER_DEFAULTS = Object.freeze({
    bonus: 0, penalty: 0, persistentBonus: 0, persistentPenalty: 0
});

export function normalizeNpcCombatModifier(field, value) {
    if (!Object.hasOwn(NPC_COMBAT_MODIFIER_DEFAULTS, field)) throw new RangeError("Unknown combat modifier.");
    const n = typeof value === "string" ? Number(value.trim()) : value;
    if (!Number.isInteger(n) || n < 0 || n > NPC_COMBAT_MODIFIER_LIMIT) {
        throw new RangeError("Enter a whole modifier magnitude from 0 to " + NPC_COMBAT_MODIFIER_LIMIT + ".");
    }
    return n || 0;
}

export function npcCombatModifiers(value) {
    return Object.fromEntries(Object.keys(NPC_COMBAT_MODIFIER_DEFAULTS)
        .map(field => [field, normalizeNpcCombatModifier(field, value?.[field] ?? 0)]));
}

export function npcCombatModifierTotal(value) {
    const {bonus, penalty, persistentBonus, persistentPenalty} = npcCombatModifiers(value);
    return bonus + persistentBonus - penalty - persistentPenalty;
}

export function consumeNpcCombatModifiers(value) {
    return {...npcCombatModifiers(value), bonus: 0, penalty: 0};
}
