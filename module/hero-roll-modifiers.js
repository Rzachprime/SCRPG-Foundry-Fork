// Core Rulebook pp. 22, 26–27: applied penalties are compulsory; bonuses can be deferred.
const signOf = item => Math.sign(Number(item.system?.value));
const eligible = item => item.type === "mod" && signOf(item) && (item.id ?? item._id);

export function heroAddAllModifierUpdates(items, sign) {
    const matching = items.filter(item => eligible(item) && signOf(item) === sign);
    const exclusive = matching.filter(item => item.system.exclusive);
    // Select an uncontested exclusive only; otherwise retain the chosen one or wait for a choice.
    return matching.filter(item => !item.system.selected && (!item.system.exclusive || exclusive.length === 1))
        .map(item => ({_id:item.id ?? item._id,"system.selected":true}));
}

export function heroRollModifiers(items, {manualPenalties = false} = {}) {
    const all = items.filter(eligible);
    const selected = new Set(all.filter(item => item.system.selected && !item.system.exclusive));
    for (const sign of [1,-1]) {
        const exclusive = all.filter(item => item.system.exclusive && signOf(item) === sign);
        const chosen = exclusive.filter(item => item.system.selected);
        if (chosen.length > 1 || (sign < 0 && !manualPenalties && exclusive.length > 1 && !chosen.length)) {
            return {requiresChoice:sign};
        }
        if (chosen.length) selected.add(chosen[0]);
        else if (sign < 0 && !manualPenalties && exclusive.length === 1) selected.add(exclusive[0]);
    }
    if (!manualPenalties) for (const item of all) {
        if (signOf(item) < 0 && !item.system.exclusive) selected.add(item);
    }
    return {selected:all.filter(item => selected.has(item)).map(item => ({id:item.id ?? item._id,name:item.name,
        system:{value:item.system.value, named:item.system.named, persistent:item.system.persistent, exclusive:item.system.exclusive}}))};
}

export async function spendHeroRollModifiers(actor, selected) {
    const disposable = selected.filter(item => !item.system.persistent).map(item => item.id);
    const retained = selected.filter(item => item.system.persistent).map(item => ({_id:item.id,"system.selected":false}));
    if (disposable.length) await actor.deleteEmbeddedDocuments("Item", disposable);
    if (retained.length) await actor.updateEmbeddedDocuments("Item", retained);
}

export function borneOfConflictExtraAttacks(item, modifiers) {
    if (item?.name?.trim().toLowerCase() !== "borne of conflict") return null;
    const text = (item.system?.gameText ?? "").replace(/<[^>]*>/g," ").replace(/\s+/g," ").toLowerCase();
    if (!text.includes("one extra target for each bonus") || !text.includes("different bonus to each attack")) return null;
    // The printed count is based on bonuses the Hero has, not just bonuses selected to spend.
    return modifiers.filter(modifier => modifier.value > 0).length;
}
export function needsManualPenaltyReview(ability) {
    const text = (ability?.system?.gameText ?? "").replace(/<[^>]*>/g," ");
    return /\b(?:ignore|ignoring|ignores|remove|without)\b[^.!?]{0,45}\bpenalt(?:y|ies)\b/i.test(text);
}
