import {advanceLinkedSceneRound,hasSceneCombatLink,linkedCombatScene,readCombatSceneInitiative,
    registerSceneCombatSync,sceneCombatCandidates,selectSceneCombatSheet} from "./scene-combat.js";
import {createSceneInitiativeController,withSceneInitiativeWrite} from "./scene-initiative-controller.js";
import {sceneTrackerBands,sceneTrackerSelection} from "./scene-tracker.js";
import {postSceneTracker} from "./scene.js";

const TEMPLATE="systems/scrpg/templates/scene-combat-tracker.hbs";
const pendingViews=new WeakMap();
const warn=error=>globalThis.ui?.notifications.warn(error.message??error);
const fromUuid=uuid=>globalThis.fromUuid(uuid);

export function sceneCombatView(combat,session=globalThis.game) {
    const user=session?.user;
    if (!combat || !user) return null;
    const started=combat.round>0;
    const hasLink=hasSceneCombatLink(combat);
    const candidates=user.isGM && !started ? sceneCombatCandidates(combat,session) : [];
    if (!hasLink && !candidates.length) return null;
    const linked=linkedCombatScene(combat,session);
    const scene=linked ?? (!started && candidates.length===1 ? candidates[0] : null);
    const viewable=scene && (user.isGM || scene.testUserPermission?.(user,"LIMITED"));
    return {
        scene:viewable ? scene : null,
        sceneName:viewable ? scene.name : null,
        canOpen:Boolean(scene && (user.isGM || scene.testUserPermission?.(user,"OBSERVER"))),
        editable:Boolean(started && hasLink && user.isGM && scene?.isOwner && combat.canUserModify(user,"update")),
        started,
        hasLink,
        choices:candidates.length>1 ? candidates.map(actor=>({uuid:actor.uuid,name:actor.name,
            selected:actor===linked,disabled:!actor.isOwner})) : [],
        unavailable:hasLink && !viewable
    };
}

async function selectClockSpace(scene,zone,step,canEdit,controller) {
    return withSceneInitiativeWrite(scene,async()=>{
        if (!canEdit()) return;
        const plan=sceneTrackerSelection(scene.system,zone,step);
        if (!plan) return;
        await scene.update(plan.patch);
        await controller.syncStatus(plan.zone);
        await postSceneTracker(plan.system);
    });
}

function bindTrackerEvents(section,app,combat,view) {
    const scene=view.scene;
    const canEdit=()=>view.editable && app.viewed===combat && linkedCombatScene(combat)===scene &&
        game.user.isGM && scene?.isOwner && combat.round>0 && combat.canUserModify(game.user,"update");
    const controller=scene && createSceneInitiativeController(scene,{canEdit,warn});
    section.addEventListener("change", event=>{
        if (app.viewed!==combat || !event.target.matches("[data-scrpg-combat-choose-scene]")) return;
        void selectSceneCombatSheet(combat,event.target.value).catch(warn);
    });
    section.addEventListener("click",event=>{
        const button=event.target.closest("button");
        if (!button || !section.contains(button) || app.viewed!==combat) return;
        if (button.dataset.scrpgCombatOpen!==undefined && view.canOpen) {
            return scene.sheet?.render(scene.sheet.isV2 ? {force:true} : true);
        }
        if (!canEdit()) return;
        const run=async()=>{
            if (button.matches(".set-scene")) {
                return selectClockSpace(scene,button.dataset.color,Number(button.dataset.num),canEdit,controller);
            }
            if (!button.matches("[data-scene-initiative-command]")) return;
            if (button.dataset.sceneInitiativeCommand==="reset") {
                return advanceLinkedSceneRound(scene,()=>controller.reset());
            }
            return controller.use(button);
        };
        void run().catch(warn);
    });
    const dropZone=section.querySelector("[data-scene-initiative-drop]");
    dropZone?.addEventListener("dragover",event=>{if(canEdit()) event.preventDefault();});
    dropZone?.addEventListener("drop",event=>{
        if (!canEdit()) return;
        const data=foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
        if (!["Actor","Token"].includes(data.type) || typeof data.uuid!=="string") return;
        event.preventDefault();
        event.stopPropagation();
        if (data.uuid.startsWith("Scene.") && !data.uuid.startsWith(combat.scene?.uuid+".Token.")) {
            return warn("Drop tokens from this encounter’s map.");
        }
        void controller.add(data.uuid,{exactToken:true}).catch(warn);
    });
}

export async function mountSceneCombatTracker(app,html,{
    session=globalThis.game, resolve=fromUuid, render=pathRender
}={}) {
    const native=html?.querySelector("ol.combat-tracker");
    if (!native) return;
    const combat=app.viewed;
    const version=(pendingViews.get(app) ?? 0)+1;
    pendingViews.set(app,version);
    const view=sceneCombatView(combat,session);
    if (!view) {
        html.querySelector("[data-scrpg-scene-combat]")?.remove();
        html.classList.remove("scrpg-has-scene-combat","scrpg-scene-combat-started");
        return;
    }
    const {scene}=view;
    const initiative=scene ? await readCombatSceneInitiative(scene,resolve,session.user,session) : null;
    const markup=await render(TEMPLATE,{...view,initiative,scene:undefined,
        sceneTracker:scene ? sceneTrackerBands(scene.system) : null});
    if (pendingViews.get(app)!==version || app.viewed!==combat || !native.isConnected) return;
    const previous=html.querySelector("[data-scrpg-scene-combat]");
    const scroll=previous?.scrollTop ?? 0;
    const fragment=html.ownerDocument.createElement("template");
    fragment.innerHTML=markup;
    const section=fragment.content.firstElementChild;
    if (!section) return;
    bindTrackerEvents(section,app,combat,view);
    if (previous) previous.replaceWith(section);
    else native.before(section);
    section.scrollTop=scroll;
    html.classList.add("scrpg-has-scene-combat");
    html.classList.toggle("scrpg-scene-combat-started",view.started && view.hasLink);
}

function pathRender(template,view) {
    return foundry.applications.handlebars.renderTemplate(template,view);
}

export function registerSceneCombatTracker(hooks=globalThis.Hooks) {
    const mount=(app,html)=>void mountSceneCombatTracker(app,html).catch(warn);
    let queued=false;
    const refresh=()=>{
        if (queued || !globalThis.ui?.combat) return;
        queued=true;
        requestAnimationFrame(()=>{
            queued=false;
            const sidebar=ui.combat;
            for (const app of [sidebar,sidebar.popout]) if (app?.rendered && app.element) mount(app,app.element);
        });
    };
    hooks.on("renderCombatTracker",mount);
    registerSceneCombatSync({hooks,refresh});
}
