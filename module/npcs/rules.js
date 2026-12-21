export const DIE_SIDES = Object.freeze([4, 6, 8, 10, 12]);
export const BASIC_ACTIONS = Object.freeze(["Attack", "Boost", "Hinder", "Defend", "Overcome"]);
export const VALID_NPC_ITEMS = Object.freeze({
    villain: ["power", "quality", "villainStatus", "ability", "mod", "villainApproach", "villainArchetype"],
    lieutenant: ["power", "quality", "ability"],
    singleMinion: ["power", "quality", "ability"],
    sidekick: ["power", "ability", "minionForm"],
    summon: ["power", "quality", "ability", "minionForm"],
    minionGroup: ["power", "quality", "ability"]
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
export function villainHealthRanges(max) {
    const cap = integer(max, "Maximum health");
    const thresholds = cap >= 100 ? [75, 25] : HEALTH_THRESHOLDS[cap];
    if (!thresholds) return [];
    const [greenMin, redMax] = thresholds;
    return [
        { zone: "Green", min: greenMin, max: cap },
        { zone: "Yellow", min: redMax + 1, max: greenMin - 1 },
        { zone: "Red", min: 1, max: redMax }
    ];
}

export function villainHealthZone(hp, max) {
    const health = integer(hp, "Health");
    const ranges = villainHealthRanges(max);
    if (health === 0) return "Out";
    return ranges.find(range => health >= range.min && health <= range.max)?.zone ?? null;
}

// Both entry modes update the same Health record used by actors and tokens.
export function villainHealthEdit(wounds, field, value) {
    const amount = integer(value, "Health or damage");
    const { max, value: current } = wounds;
    if (field === "maximum") return { max: amount, value: max === 0 ? amount : Math.min(current, amount) };
    if (field === "damage") return { max, value: Math.max(0, max - amount) };
    if (field === "current") return { max, value: Math.min(max, amount) };
    throw new RangeError("Unknown health field.");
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


// Core rulebook p. 17: reverse the lieutenant outcomes for failed and successful saves.
// A minion that passes a save on d4 remains at d4, regardless of damage.
export function minionSave(die, damage, save) {
    const sides = dieSides(die);
    const amount = integer(damage, "Damage");
    if (!amount) return { outcome: "no-damage", changes: {} };
    if (save == null) return { outcome: "roll-save", changes: {} };
    if (integer(save, "Save", -9999) < amount) {
        return { outcome: "knocked-out", changes: { knockedOut: true } };
    }
    if (sides === 4) return { outcome: "saved", changes: {} };
    return { outcome: "degraded", changes: lowerLieutenantDie(die) };
}

// Minion-Maker's standard creation chart (p. 87). A specific ability can supply
// a fixed die instead; the sheet keeps that editable rather than forcing the chart.
export function summonDieFromEffect(value) {
    const result = integer(value, "Creation result", -9999);
    return result <= 0 ? "d4" : result <= 3 ? "d6" : result <= 7 ? "d8" : result <= 11 ? "d10" : "d12";
}

export function minionAllowedActions(commandedAction) {
    if (commandedAction === "" || commandedAction == null) return [...BASIC_ACTIONS];
    return BASIC_ACTIONS.includes(commandedAction) ? [commandedAction] : [];
}


export const GROUP_ROLL_LIMIT = 100;
export const GROUP_CAPACITY = 12;

export function groupSize(counts) {
    return Object.values(groupCounts(counts)).reduce((sum, count) => sum + count, 0);
}

export function groupOccupancy(counts, defeated = 0) {
    return groupSize(counts) + integer(defeated, "Knocked-out count");
}

export function assertGroupCapacity(previous, next, defeatedBefore = 0, defeatedAfter = defeatedBefore) {
    const size = groupOccupancy(next, defeatedAfter);
    // Preserve older oversized groups and allow corrective edits.
    if (size > GROUP_CAPACITY && size > groupOccupancy(previous, defeatedBefore)) {
        throw new RangeError("A minion group can hold at most " + GROUP_CAPACITY + " minions, including knocked-out members.");
    }
    return next;
}

export const GROUP_ENCOUNTER_MODES = Object.freeze(["H", "halfH",
    ...Array.from({length: GROUP_CAPACITY}, (_, i) => String(i + 1))]);

export function groupEncounterMode(system) {
    const fixed = Number(system.encounterCount);
    return system.encounterMode || (!system.encounterOnePerHero &&
        Number.isInteger(fixed) && fixed >= 1 && fixed <= GROUP_CAPACITY ? String(fixed) : "H");
}

export function groupCounts(counts = {}) {
    return Object.fromEntries(DIE_SIDES.map(sides => {
        const die = "d" + sides;
        return [die, integer(counts[die] ?? 0, die + " count")];
    }));
}

export function groupReinforce(counts, die, count, defeated = 0) {
    const key = "d" + dieSides(die);
    const next = groupCounts(counts);
    next[key] = integer(next[key] + integer(count, "Reinforcement count", 1), "Group size");
    return assertGroupCapacity(counts, next, defeated);
}

export function groupRequestedRolls(counts, die, count) {
    const key = "d" + dieSides(die);
    const quantity = integer(count, "Number to roll", 1);
    if (quantity > groupCounts(counts)[key]) throw new RangeError("There are not that many active minions in the selected die tier.");
    if (quantity > GROUP_ROLL_LIMIT) throw new RangeError("Roll at most " + GROUP_ROLL_LIMIT + " minions at a time.");
    return quantity;
}

// All saves are applied to members of the original bucket exactly once.
export function groupDamageSaves(counts, die, damage, saves) {
    const key = "d" + dieSides(die);
    const amount = integer(damage, "Damage", 1);
    const next = groupCounts(counts);
    groupRequestedRolls(next, die, saves.length);
    const results = { defeated: 0, downgraded: 0, unchanged: 0 };
    for (const save of saves) {
        const result = minionSave(die, amount, save);
        if (result.outcome === "roll-save") throw new TypeError("Every group member must have a save result.");
        if (result.changes.knockedOut) {
            next[key]--;
            results.defeated++;
        } else if (result.changes.die) {
            next[key]--;
            next[result.changes.die]++;
            results.downgraded++;
        } else results.unchanged++;
    }
    return { counts: next, ...results };
}

export function prototypePortraitUpdate(image) {
    if (typeof image !== "string" || !image.trim()) throw new TypeError("Choose a portrait first.");
    return { "prototypeToken.texture.src": image };
}
