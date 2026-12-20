import {DIE_SIDES, GROUP_CAPACITY, dieSides, groupCounts, groupOccupancy, minionSave} from "./rules.js";
import {npcCombatModifiers} from "./combat-modifiers.js";

const ratings = DIE_SIDES.map(sides => "d" + sides);
const asString = value => typeof value === "string" ? value.trim() : "";

export function createMemberCard(source, id) {
    return {
        id,
        sourceUuid: asString(source.uuid),
        name: asString(source.name),
        img: asString(source.prototypeToken?.texture?.src) || asString(source.img),
        die: "d" + dieSides(source.system?.dieType),
        knockedOut: false,
        combatModifiers: npcCombatModifiers()
    };
}

// The existing bucket counts are authoritative. New records can supply names/art,
// but an older group remains playable even if it has only anonymous counts.
export function reconcileMemberCards(cards, counts, defeated = 0) {
    const remaining = groupCounts(counts);
    defeated = groupOccupancy(remaining, defeated) - groupOccupancy(remaining, 0);
    const seen = new Set();
    const output = [];
    for (const entry of Array.isArray(cards) ? cards : []) {
        if (!entry || !ratings.includes(entry.die)) continue;
        const id = asString(entry.id);
        if (!id || seen.has(id)) continue;
        const knockedOut = entry.knockedOut === true;
        if (knockedOut ? defeated <= 0 : remaining[entry.die] <= 0) continue;
        seen.add(id);
        if (knockedOut) defeated--;
        else remaining[entry.die]--;
        output.push({id, sourceUuid: asString(entry.sourceUuid), name: asString(entry.name),
            img: asString(entry.img), die: entry.die, knockedOut, combatModifiers: npcCombatModifiers(entry.combatModifiers)});
    }
    return output;
}

// A bucket's visible named slots are first. Rolls for its remaining anonymous
// members still update the original rules buckets, without fabricating Actor links.
export function applyMemberCardSaves(cards, counts, defeated, die, damage, saves) {
    const original = "d" + dieSides(die);
    const view = reconcileMemberCards(cards, counts, defeated);
    let index = 0;
    return view.map(card => {
        if (card.knockedOut || card.die !== original || index >= saves.length) return card;
        const result = minionSave(original, damage, saves[index++]);
        if (result.changes.knockedOut) return {...card, knockedOut: true};
        if (result.changes.die) return {...card, die: result.changes.die};
        return card;
    });
}

export function memberCardSlots(cards, counts, defeated = 0, capacity = GROUP_CAPACITY) {
    const limits = groupCounts(counts);
    const total = groupOccupancy(limits, defeated);
    const knockedOutCount = total - groupOccupancy(limits, 0);
    const named = reconcileMemberCards(cards, limits, defeated);
    const slots = [];
    for (const die of ratings) {
        const available = capacity - slots.length;
        if (available <= 0) break;
        const annotated = named.filter(card => !card.knockedOut && card.die === die);
        const sliceLength = Math.min(available, limits[die]);
        for (let i = 0; i < sliceLength; i++) {
            const card = annotated[i];
            slots.push({value: die, label: card?.name || die, card});
        }
    }
    const annotatedKnockouts = named.filter(card => card.knockedOut);
    const left = Math.min(capacity - slots.length, knockedOutCount);
    for (let i = 0; i < left; i++) {
        const card = annotatedKnockouts[i];
        slots.push({label: card?.name || "Knocked out", card, knockedOut: true});
    }
    while (slots.length < capacity) slots.push(null);
    return slots;
}

/**
 * Change one roster slot, not an Actor. Linked records are looked up by their
 * stable card id; an anonymous slot can only consume surplus in its bucket.
 */
export function changeRosterSlot(cards, counts, defeated, slot, action, restoreDie = "d6") {
    if (!slot || !["toggle", "remove"].includes(action)) {
        throw new RangeError("Choose an occupied minion slot.");
    }
    const next = groupCounts(counts);
    const savedCards = reconcileMemberCards(cards, next, defeated);
    let knockedOutCount = groupOccupancy(next, defeated) - groupOccupancy(next, 0);
    const cardId = slot.card?.id;
    const index = cardId ? savedCards.findIndex(card => card.id === cardId) : -1;
    if (cardId && index === -1) throw new Error("That minion is no longer in the roster.");
    const card = savedCards[index];
    const wasKnockedOut = card ? card.knockedOut : slot.knockedOut === true;
    const die = card ? card.die : wasKnockedOut ? null : "d" + dieSides(slot.value);

    if (!card) {
        const named = savedCards.filter(entry => wasKnockedOut
            ? entry.knockedOut : !entry.knockedOut && entry.die === die).length;
        const bucket = wasKnockedOut ? knockedOutCount : next[die];
        if (bucket <= named) throw new Error("That anonymous minion is no longer in the roster.");
    }
    if (wasKnockedOut) knockedOutCount--;
    else next[die]--;

    if (action === "remove") {
        if (card) savedCards.splice(index, 1);
    } else {
        if (wasKnockedOut) next[die ?? ("d" + dieSides(restoreDie))]++;
        else knockedOutCount++;
        if (card) savedCards[index] = {...card, knockedOut: !wasKnockedOut};
    }
    return {cards: savedCards, counts: next, defeated: knockedOutCount};
}

function requireMemberCard(cards, cardId) {
    if (!cardId) throw new Error("Choose a linked minion.");
    const card = cards.find(entry => entry.id === cardId);
    if (!card) throw new Error("That minion is no longer in the roster.");
    return card;
}

export function changeRosterCombatModifiers(cards, counts, defeated, cardId, nextModifiers) {
    const view = reconcileMemberCards(cards, counts, defeated);
    requireMemberCard(view, cardId).combatModifiers = npcCombatModifiers(nextModifiers);
    return view;
}

export function applyRosterMemberSave(cards, counts, defeated, cardId, damage, save) {
    const next = groupCounts(counts);
    const view = reconcileMemberCards(cards, next, defeated);
    const card = requireMemberCard(view, cardId);
    if (card.knockedOut) throw new Error("This minion is not active.");
    const result = minionSave(card.die, damage, save);
    if (result.changes.knockedOut) {
        next[card.die]--;
        card.knockedOut = true;
        defeated = Number(defeated ?? 0) + 1;
    } else if (result.changes.die) {
        next[card.die]--;
        card.die = result.changes.die;
        next[card.die]++;
    }
    return {cards: view, counts: next, defeated: Number(defeated ?? 0), result};
}
