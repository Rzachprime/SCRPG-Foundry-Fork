export const DIE_SIDES = Object.freeze([4, 6, 8, 10, 12]);
export const BASIC_ACTIONS = Object.freeze(["Attack", "Boost", "Hinder", "Defend", "Overcome"]);
export const VALID_NPC_ITEMS = Object.freeze({
    villain: ["power", "quality", "villainStatus", "ability", "mod", "villainApproach", "villainArchetype"],
    lieutenant: ["ability"]
});

export function dieSides(die) {
    const sides = Number(String(die ?? "").replace(/^d/i, ""));
    if (!DIE_SIDES.includes(sides)) throw new RangeError("Choose d4, d6, d8, d10 or d12.");
    return sides;
}

function integer(value, field, min = 0) {
    const n = Number(value);
    if (String(value ?? "").trim() === "" || !Number.isSafeInteger(n) || n < min) {
        throw new RangeError(field + " must be a whole number of at least " + min + ".");
    }
    return n;
}

// Core rulebook p. 239. Do not infer a zone threshold for an unlisted maximum.
const HEALTH_THRESHOLDS = {
    10: [10, 4], 15: [11, 5], 20: [16, 7], 25: [20, 9], 30: [23, 11],
    35: [27, 12], 40: [30, 14], 45: [32, 15], 50: [35, 15], 55: [38, 16],
    60: [41, 16], 65: [45, 17], 70: [50, 17], 75: [50, 19], 80: [55, 20],
    85: [60, 21], 90: [66, 22], 95: [70, 24]
};
export function villainHealth({ approachHealth, archetypeHealth, heroCount, upgradeHealth }) {
    return integer(approachHealth, "Approach health") + integer(archetypeHealth, "Archetype modifier", -9999)
        + 5 * integer(heroCount, "Heroes") + integer(upgradeHealth, "Upgrade health");
}
export function villainHealthZone(hp, max) {
    const health = integer(hp, "Health");
    const cap = integer(max, "Maximum health");
    if (health === 0) return "Out";
    const thresholds = cap >= 100 ? [75, 25] : HEALTH_THRESHOLDS[cap];
    if (!thresholds) return null;
    return health >= thresholds[0] ? "Green" : health <= thresholds[1] ? "Red" : "Yellow";
}

export function lowerLieutenantDie(die) {
    const idx = DIE_SIDES.indexOf(dieSides(die));
    return idx === 0 ? { knockedOut: true } : { die: "d" + DIE_SIDES[idx - 1], knockedOut: false };
}

// pp. 17, 156: use final damage after reductions. Roll only when required.
export function lieutenantSave(die, damage, save) {
    const sides = dieSides(die);
    const amount = integer(damage, "Damage");
    if (!amount) return { outcome: "no-damage", changes: {} };
    if (amount >= 2 * sides) return { outcome: "immediate-knockout", changes: { knockedOut: true } };
    if (save == null) return { outcome: "roll-save", changes: {} };
    const n = integer(save, "Save", -9999);
    if (n >= amount) return { outcome: "saved", changes: {} };
    const changes = lowerLieutenantDie(die);
    return { outcome: changes.knockedOut ? "knocked-out" : "degraded", changes };
}

export function villainRollFormula(power, quality, status) {
    return "{" + [power, quality, status].map(die => "d" + dieSides(die)).join(",") + "}";
}

export function summarizeRoll(dice) {
    const [max, mid, min] = [...dice].map(die => Number(die.total)).sort((a, b) => b - a);
    return { max, mid, min };
}
