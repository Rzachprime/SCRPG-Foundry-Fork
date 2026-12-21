import {attachPrivatePlanningNotes} from "./twist-logs.js";
import {canUseEnvironmentSpawnMinion,spawnEnvironmentMinion} from "./environment-spawns.js";
import {openEnvironmentMinionPanel} from "./environment-minion-panel.js";
import {GROUP_CAPACITY} from "./npcs/rules.js";
import {environmentThemeName} from "./sheets/environment-sheet.js";

const envSelected=new WeakMap();
const live=new Set();
const busy=new WeakSet();
const rulesPath="flags.scrpg.environmentMinionTemplates";
const twistPath="flags.scrpg.environmentSpawn";
const sceneStatusPath="encounterLinks";
const spawnErrors={
    "invalid-scene":"Choose an editable linked Scene.", "invalid-minion":"Link a readable world Minion.",
    "invalid-count":"Enter a count from 1 to 99.", "invalid-hero-count":"Set a valid Hero count on the Scene.",
    "no-heroes":"The linked Scene has zero Heroes; no Minions were added.", "count-limit":"A Scene roster row can hold at most 99 Minions.",
    "invalid-roster":"Check the linked Scene roster for invalid or duplicate rows.", "link-limit":"The linked Scene roster is full.",
    "group-limit":"A Minion Control holds up to "+GROUP_CAPACITY+" Minions. Send a smaller batch.",
    "invalid-die":"Set the source Minion’s die rating before sending a group.",
    "cannot-create-group":"The GM needs permission to create a Minion Control Actor.",
    "group-not-created":"The Minion Control could not be created.",
    "busy":"A spawn is already being added to this Scene.", "update-unverified":"Check the Scene roster before trying again."
};
const linkCap=24;
const liveWorld=actor=>Boolean(actor?.id && actor.uuid && !actor.pack && !actor.parent && !actor.isToken);
const allowed=sheet=>game.user.isGM && sheet.isEditable && sheet.actor?.isOwner &&
    sheet.actor.type==="environment" && liveWorld(sheet.actor);
const canUseMinion=actor=>canUseEnvironmentSpawnMinion(actor);
const label=(tag,text="",attrs={})=>{
    const el=document.createElement(tag);
    el.textContent=text;
    for (const [name,value] of Object.entries(attrs)) el.setAttribute(name,value);
    return el;
};
const button=(name,fn)=>{
    const el=label("button",name,{type:"button"});
    el.addEventListener("click",()=>void fn());
    return el;
};
const warn=error=>ui.notifications.warn(error?.message ?? error);
const actors=()=>Array.from(game.actors ?? []);
const selector=()=>foundry.applications.api.DialogV2;
const canCreate=()=>foundry.documents.Actor.implementation.canUserCreate(game.user);

export function linkedEnvironmentScenes(environment,sources,user) {
    if (!user?.isGM || environment?.type!=="environment" || !liveWorld(environment)) return [];
    return Array.from(sources ?? []).filter(scene=>liveWorld(scene) && scene.type==="scene" &&
        scene.canUserModify?.(user,"update") && Array.from(scene.system?.[sceneStatusPath] ?? []).some(link=>link.uuid===environment.uuid))
        .sort((a,b)=>String(a.name).localeCompare(b.name));
}

export function environmentSpawnRecipe(input) {
    const count=Number(input?.count);
    const minion=String(input?.minion ?? "");
    return /^Actor\.[\w-]+$/.test(minion) && ["fixed","perHero"].includes(input?.mode) &&
        Number.isInteger(count) && count>=1 && count<=99 ? {minion,mode:input.mode,count} : null;
}

function selectField(name,title,entries,current) {
    const group=label("label",title);
    const field=label("select","",{name});
    entries.forEach(([value,text])=>{
        const opt=label("option",text,{value});
        if (value===current) opt.setAttribute("selected","");
        field.append(opt);
    });
    group.append(field);
    return group;
}

function minionTemplates(actor) {
    const uuids=new Set(Array.isArray(actor.flags?.scrpg?.environmentMinionTemplates)
        ? actor.flags.scrpg.environmentMinionTemplates.filter(uuid=>typeof uuid==="string").slice(0,linkCap) : []);
    return actors().filter(doc=>uuids.has(doc.uuid) && canUseMinion(doc));
}

async function spawnDialog(title,options,initial) {
    if (!options.length) {warn("Add a world Minion template on the Environment's GM Notes tab first.");return;}
    const content=label("div");
    content.append(selectField("minion","Minion",options.map(doc=>[doc.uuid,doc.name]),initial?.minion),
        selectField("mode","Quantity", [["fixed","Fixed count"],["perHero","Per Hero"]],initial?.mode),
        label("label","Count"));
    content.lastElementChild.append(label("input","",{name:"count",type:"number",min:"1",max:String(GROUP_CAPACITY),step:"1",value:String(initial?.count ?? 1),required:""}));
    const input=await selector().input({window:{title},content:content.outerHTML,ok:{label:title},rejectClose:false});
    if (!input) return;
    const recipe=environmentSpawnRecipe(input);
    if (!recipe || recipe.count>GROUP_CAPACITY || !options.some(doc=>doc.uuid===recipe.minion)) throw Error("Choose an available Minion and enter a count from 1 to "+GROUP_CAPACITY+".");
    return recipe;
}

async function saveTemplate(sheet,minion) {
    if (!allowed(sheet) || !canUseMinion(minion)) throw Error("Use an individual world Minion. Import compendium entries before linking them.");
    const old=sheet.actor.flags?.scrpg?.environmentMinionTemplates ?? [];
    if (old.includes(minion.uuid)) return;
    if (old.length>=linkCap) throw Error("This Environment's Minion template list is full.");
    return sheet.actor.update({[rulesPath]:[...old,minion.uuid]});
}

function dropData(event) {
    return foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
}

export function bindEnvironmentSceneSetup(sheet,html) {
    if (!allowed(sheet)) return;
    const root=html?.[0] ?? html;
    const setup=root?.querySelector?.("[data-environment-scene-setup]");
    if (!setup || setup.dataset.bound) return;
    setup.dataset.bound="true";
    const privateNotes=root.querySelector("[data-environment-private-notes]");
    if (privateNotes) attachPrivatePlanningNotes(sheet,privateNotes);
    const env=sheet.actor;
    const state=label("p","",{role:"status","aria-live":"polite"});
    const header=label("h2","Scene and Minions");
    const sceneLabel=label("label","Linked Scene");
    const scenes=label("select","",{"aria-label":"Linked Scene"});
    sceneLabel.append(scenes);
    const help=label("p");
    const actions=label("div","",{class:"scrpg-env-setup-actions"});
    const drop=label("div","Drop an individual Minion Actor here to reuse it in this Environment.",{class:"scrpg-env-spawn-drop"});
    const templates=label("ul","",{class:"scrpg-env-template-list"});
    setup.append(header,sceneLabel,help,actions,drop,templates,state);
    function destinations() {return linkedEnvironmentScenes(env,actors(),game.user);}
    function refresh() {
        const linked=destinations();
        const selected=envSelected.get(sheet);
        const value=linked.some(doc=>doc.uuid===selected) ? selected : linked.length===1 ? linked[0].uuid : "";
        const prompt=linked.length ? "Choose a linked Scene" : "No linked Scene";
        scenes.replaceChildren(label("option",prompt,{value:""}),...linked.map(doc=>label("option",doc.name,{value:doc.uuid})));
        scenes.value=value;
        scenes.disabled=!linked.length;
        help.textContent=linked.length ? "Add Minions to the chosen Scene's roster. No map tokens are placed."
            : "Drop this Environment into a Scene Actor's Environments section to link it.";
    }
    scenes.addEventListener("change",event=>{event.stopPropagation();envSelected.set(sheet,scenes.value);});
    function run(fn) {
        return async()=>{
            if (!allowed(sheet) || busy.has(env)) return;
            busy.add(env);
            try {await fn();}
            catch(error){state.textContent=error.message;warn(error);}
            finally{busy.delete(env);}
        };
    }
    async function spawn(recipe,sceneUuid=scenes.value) {
        const scene=destinations().find(doc=>doc.uuid===sceneUuid);
        if (!scene) throw Error("Choose a linked Scene on the GM Notes tab before adding Minions.");
        const minion=minionTemplates(env).find(doc=>doc.uuid===recipe.minion);
        const result=await spawnEnvironmentMinion(scene,minion,recipe);
        if (result.reason==="scene-minion-limit") {
            const message=scene.name+" already has "+result.onScene+" of "+minion.name+
                ". Adding "+result.amount+" would exceed the limit of "+GROUP_CAPACITY+" per Minion type.";
            throw Error(message+(result.groupUuid ? " The new Minion Control was not linked." : ""));
        }
        if (!result.applied) throw Error(spawnErrors[result.reason] ?? "No Minions were added.");
        const summary="Added "+result.amount+" × "+minion.name+" to "+scene.name+".";
        state.textContent=summary;
        ui.notifications.info(summary);
        return summary;
    }
    function rebuildTemplates() {
        const rows=minionTemplates(env);
        templates.replaceChildren();
        if (!rows.length) templates.append(label("li","No Minion templates yet."));
        else rows.forEach(minion=>{
            const row=label("li");
            row.append(label("span",minion.name),
                button("Add to Scene…",run(async()=>{
                    const recipe=await spawnDialog("Add to Scene",[minion]);
                    if (recipe && allowed(sheet)) await spawn(recipe);
                })),
                button("Unlink",run(async()=>{
                    await env.update({[rulesPath]:(env.flags?.scrpg?.environmentMinionTemplates ?? []).filter(uuid=>uuid!==minion.uuid)});
                    rebuildTemplates();
                })));
            templates.append(row);
        });
    }
    if (canCreate()) actions.append(button("+ New Minion",run(async()=>{
        const result=await selector().input({window:{title:"New Environment Minion"},
            content:'<label>Minion name<input name="name" required maxlength="180"></label>',ok:{label:"Create Minion"},rejectClose:false});
        const name=String(result?.name ?? "").trim().slice(0,180);
        if (!name || !allowed(sheet) || !canCreate()) return;
        if ((env.flags?.scrpg?.environmentMinionTemplates?.length ?? 0)>=linkCap) throw Error("This Environment's Minion template list is full.");
        const minion=await foundry.documents.Actor.implementation.create({name,type:"singleMinion",ownership:{default:0}});
        if (minion) await saveTemplate(sheet,minion);
        rebuildTemplates();
    })));
    drop.addEventListener("dragover",event=>{event.preventDefault();event.stopPropagation();});
    drop.addEventListener("drop",event=>{
        event.preventDefault();
        event.stopImmediatePropagation();
        const data=dropData(event);
        if (data?.type!=="Actor" || !data.uuid) return warn("Drop an individual Minion Actor.");
        void run(async()=>{await saveTemplate(sheet,await fromUuid(data.uuid));rebuildTemplates();})();
    },true);
    attachPrivatePlanningNotes(sheet,setup,undefined,{slot:"guidelines",title:"Minion Spawn Guidelines"});
    for (const mount of root.querySelectorAll("[data-environment-twist-spawn]")) {
        const twist=env.items.get(mount.dataset.environmentTwistSpawn);
        if (twist?.type!=="environmentTwist") continue;
        const control=button("Minions",()=>openEnvironmentMinionPanel(twist,{
            title:twist.name || "Environment Twist",
            theme:environmentThemeName(env.flags?.scrpg?.environmentTheme),
            options:()=>minionTemplates(env),
            scenes:destinations,
            selectedScene:()=>envSelected.get(sheet) ?? scenes.value,
            selectScene:uuid=>{envSelected.set(sheet,uuid);refresh();},
            getRecipe:()=>environmentSpawnRecipe(twist.flags?.scrpg?.environmentSpawn),
            validate:environmentSpawnRecipe,
            canEdit:()=>allowed(sheet) && env.items.get(twist.id)===twist,
            setRecipe:recipe=>twist.update(recipe ? {[twistPath]:recipe} : {"flags.scrpg.-=environmentSpawn":null}),
            spawn
        }));
        control.title="Minion Control";
        control.setAttribute("aria-label","Minion Control for "+(twist.name || "Environment Twist"));
        mount.append(control);
    }
    refresh();
    rebuildTemplates();
    live.add({setup,refresh});
}

export function registerEnvironmentSceneSetup() {
    Hooks.on("renderActorSheet",bindEnvironmentSceneSetup);
    const refreshScenes=actor=>{
        if (actor.type!=="scene" || !game.user.isGM) return;
        for (const entry of live) {
            if (entry.setup.isConnected) entry.refresh();
            else live.delete(entry);
        }
    };
    for (const hook of ["createActor","updateActor","deleteActor"]) Hooks.on(hook,refreshScenes);
    Hooks.on("closeActorSheet",(_sheet,html)=>{
        const root=html?.[0] ?? html;
        for (const entry of live) if (!entry.setup.isConnected || root?.contains?.(entry.setup)) live.delete(entry);
    });
}
