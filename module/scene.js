import {sceneTrackerBands} from "./scene-tracker.js";
// Update documents directly, independent of whether the Actors sidebar is open.
export async function SceneReset(actor) {
    return actor.update({
        "system.redSpace.current": 0,
        "system.yellowSpace.current": 0,
        "system.greenSpace.current": 0
    });
}

// The worse of the scene and personal thresholds supplies the status die.
export function sceneStatusUpdate(system, zone) {
    const health = system.wounds.value;
    const personal = health <= system.health.redHigh ? "red"
        : health <= system.health.yellowHigh ? "yellow" : "green";
    const order = ["green", "yellow", "red"];
    const effective = order[Math.max(order.indexOf(zone), order.indexOf(personal))];
    const split = system.dividedStatus && system.civilianMode;
    const key = split ? "civilian" + effective[0].toUpperCase() + effective.slice(1) : effective;
    return {
        "system.scene": zone,
        "system.thirdDieName": effective,
        "system.thirdDie": system.statusDie[key]
    };
}

async function setScene(zone) {
    for (const actor of game.actors) {
        if (actor.type !== "hero" || !actor.isOwner) continue;
        await actor.update(sceneStatusUpdate(actor.system, zone));
    }
}

export function SetGreen() { return setScene("green"); }
export function SetYellow() { return setScene("yellow"); }
export function SetRed() { return setScene("red"); }

export function SceneStatus(gc = 0, yc = 0, rc = 0, gt = 0, yt = 0, rt = 0) {
    const band = (current,remaining) => ({current,setting:Number(current)+Number(remaining)});
    return postSceneTracker({greenSpace:band(gc,gt),yellowSpace:band(yc,yt),redSpace:band(rc,rt)});
}

export async function postSceneTracker(system) {
    const chatData = {bands:sceneTrackerBands(system)};
    const messageTemplate = "systems/scrpg/templates/chat/scenestatus.hbs";

    let render = await foundry.applications.handlebars.renderTemplate(messageTemplate, chatData)

    let messageData = {
        speaker: foundry.documents.ChatMessage.getSpeaker(),
        content: render,
    };

    return foundry.documents.ChatMessage.create(messageData);

}
