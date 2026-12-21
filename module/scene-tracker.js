import {sceneClockZone} from "./doomsday-initiative.js";

export const SCENE_ZONES = Object.freeze(["green","yellow","red"]);
export const SCENE_SPACE_LIMIT = 10;
export const SCENE_PRESETS = Object.freeze({standard:[2,4,2],prolonged:[3,5,3],epic:[1,3,4]});
const bounded = (value,max) => Math.max(0,Math.min(max,Math.trunc(Number(value) || 0)));
const validSpace = (value,min=0) => Number.isInteger(value) && value >= min && value <= SCENE_SPACE_LIMIT;

export function sceneTrackerBands(system) {
    return SCENE_ZONES.map(zone=>{
        const band = system?.[zone+"Space"];
        const setting = bounded(band?.setting,SCENE_SPACE_LIMIT);
        const current = bounded(band?.current,setting);
        return {
            zone,label:"SCRPG.scene."+zone,setting,current,
            spaces:Array.from({length:setting},(_,i)=>({number:i+1,marked:i<current})),
            options:Array.from({length:SCENE_SPACE_LIMIT+1},(_,number)=>({number,selected:number===setting}))
        };
    });
}

function plan(bands,settings,currents) {
    const system = Object.fromEntries(bands.map(({zone},i)=>[zone+"Space",{setting:settings[i],current:currents[i]}]));
    const patch = Object.fromEntries(SCENE_ZONES.map((zone,i)=>["system."+zone+"Space.current",currents[i]]));
    bands.forEach(({zone,setting},i)=>{
        if (setting!==settings[i]) patch["system."+zone+"Space.setting"]=settings[i];
    });
    return {system,patch,zone:sceneClockZone(system)};
}

/** Click a position, filling earlier bands and clearing later ones; re-click that position to reset. */
export function sceneTrackerSelection(system,zone,number) {
    const index=SCENE_ZONES.indexOf(zone);
    const bands=sceneTrackerBands(system);
    if (index<0 || !validSpace(number,1) || number>bands[index].setting) return null;
    const settings=bands.map(({setting})=>setting);
    const selected=settings.map((setting,i)=>i<index ? setting : i===index ? number : 0);
    const repeated=bands.every(({current},i)=>current===selected[i]);
    return plan(bands,settings,repeated ? [0,0,0] : selected);
}

export function sceneTrackerSettings(system,{zone,number,preset}={}) {
    const bands=sceneTrackerBands(system);
    let settings;
    if (Object.hasOwn(SCENE_PRESETS,preset)) settings=SCENE_PRESETS[preset];
    else {
        if (!SCENE_ZONES.includes(zone) || !validSpace(number)) return null;
        settings=bands.map(band=>band.zone===zone ? number : band.setting);
    }
    return plan(bands,settings,[0,0,0]);
}
