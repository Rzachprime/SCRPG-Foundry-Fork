const zones = ["green","yellow","red"];

function counts(system, zone) {
    const band = system[zone+"Space"];
    return {current:Number(band?.current) || 0, setting:Number(band?.setting) || 0};
}

export function sceneClockZone(system) {
    return zones.find(zone => {
        const {current, setting} = counts(system, zone);
        return current < setting;
    }) ?? "red";
}

export function isDoomsdayDevice(actor, user) {
    return Boolean(actor?.documentName==="Actor" && actor.type==="challenge" && !actor.isToken &&
        !actor.pack && actor.system.challengeType==="doomsday" && actor.testUserPermission(user,"LIMITED"));
}

export function doomsdayInitiativeEntry(actor) {
    return {type:"initiativeActor",name:actor.name,img:actor.img,
        system:{challengeUuid:actor.uuid,acted:false}};
}

// A selected device advances the scene's clock, never its own resolution timer.
// Remember the advance through a manual Return/Done toggle until the round resets.
export function doomsdayTurnPatch(system, entry, resolved) {
    const advanced = Array.from(system.advancedDoomsdayIds ?? []);
    if (resolved || advanced.includes(entry.id)) return null;
    const zone = zones.find(zone => {
        const {current, setting} = counts(system, zone);
        return current < setting;
    });
    if (!zone) return null;
    const {current, setting} = counts(system, zone);
    return {
        "system.advancedDoomsdayIds":[...advanced,entry.id],
        ["system."+zone+"Space.current"]:Math.min(current+1,setting)
    };
}
