const DIE_KEYS = ["firstDie", "secondDie", "thirdDie"];
const RATINGS = ["d4", "d6", "d8", "d10", "d12"];
const ZONES = ["green", "yellow", "red"];
const SEVERITIES = ["minor", "major"];
const THEMES = Object.freeze({standard:"Standard", fire:"Fire", ice:"Ice", stellar:"Stellar"});
export const environmentThemeName = value => typeof value==="string" && Object.hasOwn(THEMES,value) ? value : "standard";
export const ENVIRONMENT_ACTIONS = Object.freeze([
    {key:"attack",name:"Attack"}, {key:"defend",name:"Defend"}, {key:"overcome",name:"Overcome"},
    {key:"hinder",name:"Hinder"}, {key:"boost",name:"Boost"}, {key:"recover",name:"Recover"}
]);
export function environmentRollPool(actor, basicAction, twist) {
    if (actor.type !== "environment") throw Error("This roll needs an Environment Actor.");
    if (basicAction && !ENVIRONMENT_ACTIONS.some(action=>action.name===basicAction)) throw Error("Unknown basic action.");
    if (!DIE_KEYS.every(key=>RATINGS.includes(actor.system[key]))) throw Error("Choose all three Environment dice before rolling.");
    return {
        formula:"{" + DIE_KEYS.map(key=>actor.system[key]).join(",") + "}",
        names:DIE_KEYS.map((key,i)=>actor.system[key+"Name"] || "Die " + (i+1)),
        ...(basicAction ? {basicAction,flavor:escapeText(basicAction)} : {}),
        ...(twist ? {environmentTwist:twist} : {})
    };
}
const escapeText = value => value.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");

export async function prepareEnvironmentView(data, actor, user, enrich) {
    const enriched = (source,relativeTo) => enrich(source || "",{relativeTo,secrets:false});
    data.environmentGM=Boolean(user.isGM);
    data.environmentTheme=environmentThemeName(actor.flags?.scrpg?.environmentTheme);
    data.environmentThemes=Object.entries(THEMES).map(([id,label])=>({id,label,selected:id===data.environmentTheme}));
    data.environmentActions=ENVIRONMENT_ACTIONS;
    data.environmentDice=DIE_KEYS.map((key,i)=>({key,name:actor.system[key+"Name"],rating:actor.system[key],label:"Die "+(i+1)}));
    data.enrichedEnvironmentDescription=await enriched(actor.system.description,actor);
    data.enrichedEnvironmentNotes=await enriched(actor.flags?.scrpg?.environmentNotes,actor);
    const twists=await Promise.all(data.actor.environmentTwist.map(async twist=>({
        ...twist, rollEnvironmentDice:twist.flags?.scrpg?.rollEnvironmentDice===true,
        enrichedDescription:await enriched(twist.system.description,actor)
    })));
    data.environmentZones=ZONES.map(zone=>({
        title:zone, severities:SEVERITIES.map(suffix=>({
            label:"SCRPG.twist."+suffix+"Twist", type:zone+suffix, twists:twists.filter(twist=>twist.system.type===zone+suffix)
        }))
    }));
}

export function bindEnvironmentSheet(sheet, html, dice) {
    const root=html?.[0] ?? html;
    if (!sheet.isEditable || !sheet.actor.isOwner || !root?.addEventListener) return;
    let selected=sheet._environmentBasicAction;
    const sync=()=>root.querySelectorAll("[data-environment-action]").forEach(button=>
        button.setAttribute("aria-pressed",String(button.dataset.environmentAction===selected)));
    sync();
    root.addEventListener("change", event=>{
        const select=event.target;
        if (!select.matches?.("[data-environment-theme-choice]") || !sheet.isEditable || !sheet.actor.isOwner) return;
        const value=select.value;
        if (!Object.hasOwn(THEMES,value)) return;
        const prior=environmentThemeName(sheet.actor.flags?.scrpg?.environmentTheme);
        if (value===prior) return;
        select.disabled=true;
        void sheet.actor.update({"flags.scrpg.environmentTheme":value})
            .catch(error=>{select.value=prior;ui.notifications.warn(error.message);})
            .finally(()=>{select.disabled=false;});
    });
    root.addEventListener("click", event=>{
        const control=event.target.closest("[data-environment-action], [data-environment-roll], [data-environment-die], [data-environment-twist]");
        if (!control) return;
        event.preventDefault();
        if (!sheet.isEditable || !sheet.actor.isOwner || sheet._environmentBusy) return;
        const actor=sheet.actor;
        const {environmentAction,environmentDie,rating,environmentTwist}=control.dataset;
        if (environmentAction) {
            selected=selected===environmentAction ? undefined : environmentAction;
            sheet._environmentBasicAction=selected;
            sync();
            return;
        }
        const run=async()=>{
            if (environmentDie) {
                if (DIE_KEYS.includes(environmentDie) && RATINGS.includes(rating)) await actor.update({["system."+environmentDie]:rating});
                return;
            }
            if (environmentTwist) {
                const twist=actor.items.get(environmentTwist);
                if (twist?.type!=="environmentTwist") return;
                if (twist.flags?.scrpg?.rollEnvironmentDice!==true) return dice.ItemRoll(twist);
                const action = ENVIRONMENT_ACTIONS.find(option=>option.name===twist.flags.scrpg.environmentAction)?.name;
                return dice.TaskCheck(actor,{...environmentRollPool(actor,action,twist),effectLabel:twist.name});
            }
            return dice.TaskCheck(actor,environmentRollPool(actor,selected));
        };
        sheet._environmentBusy=true;
        void run().catch(error=>ui.notifications.warn(error.message)).finally(()=>{sheet._environmentBusy=false;});
    });
}
