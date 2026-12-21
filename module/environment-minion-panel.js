import {GROUP_CAPACITY} from "./npcs/rules.js";

const openPanels=new WeakMap();

function node(tag,text="",attrs={}) {
    const el=document.createElement(tag);
    el.textContent=text;
    for(const [key,value] of Object.entries(attrs))el.setAttribute(key,value);
    return el;
}

function fillSelect(field,options,placeholder,preferred) {
    const prior=preferred ?? field.value;
    field.replaceChildren(node("option",placeholder,{value:""}),
        ...options.map(option=>node("option",option.name,{value:option.uuid})));
    field.value=options.some(option=>option.uuid===prior) ? prior : "";
}

function labeled(title,field) {
    const group=node("label",title);
    group.append(field);
    return group;
}

function panelMarkup(theme) {
    const scope=node("div","",{class:"SCRPG"});
    const frame=node("div","",{class:"scrpg-plan-sheet scrpg-environment-plan scrpg-env-minion-layout",
        "data-environment-theme":theme});
    const config=node("section","",{class:"scrpg-env-panel"});
    config.append(node("h3","Spawn Recipe"),
        labeled("Minion",node("select","",{"data-key":"minion"})));
    const row=node("div","",{class:"scrpg-env-minion-fields"});
    const mode=node("select","",{"data-key":"mode"});
    mode.append(node("option","Fixed count",{value:"fixed"}),node("option","Per Hero",{value:"perHero"}));
    row.append(labeled("Quantity",mode),labeled("Count",node("input","",{
        type:"number",min:"1",max:String(GROUP_CAPACITY),step:"1",value:"1","data-key":"count"
    })));
    config.append(row);
    const recipeActions=node("div","",{class:"scrpg-env-minion-actions"});
    recipeActions.append(node("button","Save",{type:"button","data-minion-cmd":"save"}),
        node("button","Clear Recipe",{type:"button","data-minion-cmd":"clear",
            title:"Remove the saved recipe without changing the Scene roster"}));
    config.append(recipeActions);
    const destination=node("section","",{class:"scrpg-env-panel"});
    destination.append(node("h3","Add to Scene"),
        labeled("Linked Scene",node("select","",{"data-key":"scene"})),
        node("p","One Minion links directly. A group of 2 to 12 becomes one Minion Control. No tokens are placed on the map."));
    const spawnActions=node("div","",{class:"scrpg-env-minion-actions"});
    spawnActions.append(node("button","Add Minions",{type:"button","data-minion-cmd":"add"}));
    destination.append(spawnActions,node("p","",{class:"scrpg-env-minion-status","aria-live":"polite","data-minion-status":""}));
    frame.append(config,destination);
    scope.append(frame);
    return scope.outerHTML;
}

function sameRecipe(a,b) {
    return Boolean(a && b && a.minion===b.minion && a.mode===b.mode && a.count===b.count);
}

function bindPanel(root,actions) {
    const field=key=>root.querySelector("[data-key='"+key+"']");
    const minion=field("minion"), mode=field("mode"), count=field("count"), scene=field("scene");
    const status=root.querySelector("[data-minion-status]");
    const buttons=Object.fromEntries([...root.querySelectorAll("[data-minion-cmd]")].map(el=>[el.dataset.minionCmd,el]));
    let busy=false;
    const draft=()=>Number(count.value)<=GROUP_CAPACITY ? actions.validate({minion:minion.value,mode:mode.value,count:count.value}) : null;
    const eligible=recipe=>Boolean(recipe && actions.options().some(doc=>doc.uuid===recipe.minion));
    const sceneIsLinked=()=>actions.scenes().some(doc=>doc.uuid===scene.value);
    const sync=()=>{
        const saved=actions.getRecipe(), pending=draft(), writable=actions.canEdit() && !busy;
        const templateAvailable=actions.options().length>0;
        for(const el of [minion,mode,count])el.disabled=!writable || !templateAvailable;
        scene.disabled=!writable || !actions.scenes().length;
        buttons.save.disabled=!writable || !eligible(pending) || sameRecipe(saved,pending);
        buttons.clear.disabled=!writable || !saved;
        buttons.add.disabled=!writable || !eligible(saved) || !sameRecipe(saved,pending) || !sceneIsLinked();
    };
    const resetRecipe=()=>{
        const saved=actions.getRecipe();
        fillSelect(minion,actions.options(),"Choose a Minion from GM Notes",saved?.minion ?? "");
        mode.value=saved?.mode ?? "fixed";
        count.value=String(saved?.count ?? 1);
    };
    const guarded=operation=>async()=>{
        if(busy || !actions.canEdit())return;
        busy=true;
        sync();
        try {status.textContent=await operation() ?? "";}
        catch(error){status.textContent=error.message;}
        finally {busy=false;sync();}
    };
    resetRecipe();
    const linked=actions.scenes();
    const preferred=actions.selectedScene();
    fillSelect(scene,linked,"Choose a linked Scene",preferred || (linked.length===1 ? linked[0].uuid : ""));
    if(!actions.options().length)status.textContent="Link an individual Minion in the Environment’s GM Notes first.";
    for(const el of [minion,mode,count,scene]) {
        el.addEventListener("input",sync);
        el.addEventListener("change",sync);
    }
    scene.addEventListener("change",()=>{if(sceneIsLinked())actions.selectScene?.(scene.value);});
    buttons.save.addEventListener("click",guarded(async()=>{
        const recipe=draft();
        if(!eligible(recipe))throw Error("Choose an available Minion and enter a count from 1 to "+GROUP_CAPACITY+".");
        await actions.setRecipe(recipe);
        return "Recipe saved.";
    }));
    buttons.clear.addEventListener("click",guarded(async()=>{
        await actions.setRecipe(null);
        resetRecipe();
        return "Recipe cleared. The Scene roster was not changed.";
    }));
    buttons.add.addEventListener("click",guarded(async()=>{
        const recipe=actions.getRecipe();
        if(!eligible(recipe)||!sameRecipe(recipe,draft()))throw Error("Save the recipe before adding Minions.");
        if(!sceneIsLinked()) {
            fillSelect(scene,actions.scenes(),"Choose a linked Scene");
            throw Error("Choose a linked Scene.");
        }
        return actions.spawn(recipe,scene.value);
    }));
    sync();
}

export async function openEnvironmentMinionPanel(twist,actions) {
    if(!actions.canEdit())return;
    if(openPanels.has(twist))return openPanels.get(twist)?.bringToFront?.();
    openPanels.set(twist,null);
    try {
        await foundry.applications.api.DialogV2.wait({
            classes:["scrpg-env-minion-window"],
            window:{title:"Minion Control: "+actions.title,resizable:true},
            position:{width:425},
            content:panelMarkup(actions.theme),
            rejectClose:false,
            buttons:[{action:"close",label:"Close",default:true}],
            render:(_event,dialog)=>{
                openPanels.set(twist,dialog);
                bindPanel(dialog.element.querySelector(".scrpg-env-minion-layout"),actions);
            }
        });
    } catch(error){ui.notifications.warn(error.message);}
    finally{openPanels.delete(twist);}
}
