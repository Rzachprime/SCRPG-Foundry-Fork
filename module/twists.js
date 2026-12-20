export const TWIST_CATEGORIES = Object.freeze({
    environment: "Environment",
    scene: "Scene",
    challenge: "Challenge",
    story: "Story Complication"
});

export const TWIST_SEVERITIES = Object.freeze({minor: "Minor", major: "Major"});

/** The standard Foundry Actor payload also used by compendium/sidebar drag. */
export function writeTwistDrag(event, actor) {
    if (!event.dataTransfer || actor?.type !== "twist" || actor.isToken) return false;
    const data = actor.toDragData();
    if (data.type !== "Actor" || !data.uuid) return false;
    event.dataTransfer.setData("text/plain", JSON.stringify(data));
    event.dataTransfer.effectAllowed = "copyLink";
    return true;
}
