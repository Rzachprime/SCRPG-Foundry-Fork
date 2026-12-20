import { dieSides, minionAllowedActions } from "./rules.js";
import { worldMinionId } from "./summon-links.js";

// Copy only the fields the Hero's roster can run. An Individual Minion
// remains an independent world Actor, like a template dropped onto a roster.
export function heroMinionItemFromDrop(data, source) {
    if (source?.type !== "singleMinion" || !worldMinionId(data, source)) return null;
    const actions = minionAllowedActions(source.system?.commandedAction);
    if (!actions.length) throw new Error("Set a valid basic action on the Individual Minion first.");
    const img = source.prototypeToken?.texture?.src || source.img;
    return {
        type: "heroMinion",
        name: source.name,
        ...(img ? {img} : {}),
        system: {
            dieType: "d" + dieSides(source.system?.dieType),
            action: actions.length === 1 ? actions[0].toLowerCase() : "all"
        }
    };
}
