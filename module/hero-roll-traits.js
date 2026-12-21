const slots = ["first","second"];
const role = {first:"power",second:"quality"};
export const HERO_ROLL_PICKS = "flags.scrpg.heroRollPicks";
export const HERO_DIE = /^d(?:4|6|8|10|12)$/;
const idOf = item => item?.id ?? item?._id;
const itemsOf = actor => Array.from(actor.items?.values?.() ?? actor.items ?? []);

export function heroRollSlotTypes(actor) {
    const {dividedPsyche,civilianMode,poweredMode}=actor.system;
    return {
        first:dividedPsyche && civilianMode ? "quality" : "power",
        second:dividedPsyche && poweredMode ? "power" : "quality"
    };
}

function eligible(actor, slot, item, mode) {
    return item?.type===heroRollSlotTypes(actor)[slot] && HERO_DIE.test(item.system?.dieType) &&
        (item.type!=="power" || (item.system.aux || "main")===mode);
}

/** Older saves can resolve a unique live Item selection, never a cached name/die. */
export function selectedHeroRollTrait(actor, slot, mode=actor.system.mode || "main") {
    if (actor.type!=="hero" || !slots.includes(slot)) return null;
    const saved=actor.flags?.scrpg?.heroRollPicks;
    const options=itemsOf(actor).filter(item=>idOf(item) && eligible(actor,slot,item,mode));
    if (saved && Object.hasOwn(saved,slot)) return options.find(item=>idOf(item)===saved[slot]) ?? null;
    const marked=options.filter(item=>item.system.selected===role[slot]);
    return marked.length===1 ? marked[0] : null;
}

export function heroRollPicks(actor) {
    return Object.fromEntries(slots.map(slot=>[slot,idOf(selectedHeroRollTrait(actor,slot)) ?? ""]));
}

/** Toggling one slot never clears another Item; a trait cannot fill both slots. */
export function changeHeroRollPick(actor, slot, id) {
    if (actor.type!=="hero" || !slots.includes(slot)) return null;
    const item=itemsOf(actor).find(item=>idOf(item)===id);
    if (!id || !eligible(actor,slot,item,actor.system.mode || "main")) return null;
    const picks=heroRollPicks(actor);
    const other=slots.find(key=>key!==slot);
    const selected=picks[slot]!==id;
    picks[slot]=selected ? id : "";
    if (selected && picks[other]===id) picks[other]="";
    return picks;
}

export function standardHeroRollPool(actor) {
    const picked=slots.map(slot=>selectedHeroRollTrait(actor,slot));
    const allDice=[...picked.map(item=>item?.system.dieType),actor.system.thirdDie];
    if (!picked.every(Boolean) || new Set(picked.map(idOf)).size!==2 || !allDice.every(die=>HERO_DIE.test(die))) return null;
    return {formula:"{"+allDice.join(",")+"}",names:[...picked.map(item=>item.name),actor.system.thirdDieName]};
}
