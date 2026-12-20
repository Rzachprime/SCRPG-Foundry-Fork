import {SIDEKICK_REWARD_COSTS, SIDEKICK_ACTIONS, sidekickCard, sidekickCreateData, sidekickEligible, sidekickStatePatch} from "./hero-sidekicks.js";

const pending=new WeakSet();
const linkedActor=(hero,id) => {
    const actor=game.actors.get(id);
    return sidekickEligible(hero,actor,game.user) ? actor : null;
};
const canEdit=sheet=>sheet.isEditable && sheet.actor.isOwner && !sheet.actor.isToken && !sheet.actor.pack;
const canCreate=sheet=>canEdit(sheet) && Boolean(foundry.documents?.Actor?.implementation?.canUserCreate?.(game.user));
const warn=error=>ui.notifications.warn(error.message ?? error);

export function heroSidekickData(sheet) {
    const editable=canEdit(sheet);
    if (sheet.actor.isToken || sheet.actor.pack) return {sidekicks:[],canCreateSidekick:false,showSidekicks:false};
    return {showSidekicks:true,canCreateSidekick:canCreate(sheet),
        sidekicks:Array.from(game.actors ?? []).filter(actor=>sidekickEligible(sheet.actor,actor,game.user))
            .map(actor=>sidekickCard(actor,editable,game.user)).sort((a,b)=>a.name.localeCompare(b.name))};
}

export function bindHeroSidekicks(sheet,html) {
    if (sheet.actor.type!=="hero") return;
    html.find("[data-sidekick-command]").on("click",event=>{
        event.preventDefault();
        const control=event.currentTarget;
        void sidekickCommand(sheet,control).catch(warn).finally(()=>{
            if (control.dataset.sidekickCommand==="create") sheet.render(false);
        });
    });
    html.find("[data-sidekick-field]").on("change",event=>{
        event.preventDefault();
        void toggleSidekickField(sheet,event.currentTarget).catch(warn).finally(()=>sheet.render(false));
    });
}

async function toggleSidekickField(sheet,control) {
    const actor=linkedActor(sheet.actor,control.closest("[data-sidekick-id]")?.dataset.sidekickId);
    if (!canEdit(sheet) || !actor?.isOwner) return;
    if (control.dataset.sidekickField==="knockedOut" && !control.checked && game.user.isGM) {
        const agreed=await foundry.applications.api.DialogV2.confirm({window:{title:"Restore Sidekick for the new issue?"},
            content:"<p>This clears Knocked Out and restores the starting die. The Sidekick remains inactive until activated.</p>",rejectClose:false});
        if (!agreed || !canEdit(sheet) || !actor.isOwner) return;
    }
    const patch=sidekickStatePatch(actor.system,control.dataset.sidekickField,control.checked,game.user.isGM);
    if (patch) await actor.update(patch);
}

async function sidekickCommand(sheet,control) {
    const hero=sheet.actor;
    const {sidekickCommand,sidekickAction,sidekickAbility}=control.dataset;
    if (sidekickCommand==="create") return createSidekick(sheet);
    const actor=linkedActor(hero,control.closest("[data-sidekick-id]")?.dataset.sidekickId);
    if (!actor) return warn("This Sidekick is unavailable.");
    if (sidekickCommand==="open") return actor.sheet.render(actor.sheet.isV2 ? {force:true} : true);
    if (!canEdit(sheet) || !actor.isOwner || !actor.system.active || actor.system.knockedOut) return;
    if (sidekickCommand==="roll" && SIDEKICK_ACTIONS.includes(sidekickAction)) return actor.sheet.rollSidekickAction(sidekickAction);
    if (sidekickCommand==="ability") return actor.sheet.rollSidekickAbility(sidekickAbility);
}

async function createSidekick(sheet) {
    const hero=sheet.actor;
    if (!canCreate(sheet)) return warn("Ask the GM to create the Sidekick from this Hero sheet.");
    if (pending.has(hero)) return;
    pending.add(hero);
    try {
        const fields=await foundry.applications.api.DialogV2.input({window:{title:"Create Sidekick"},rejectClose:false,
            content:'<p>Use with GM approval. The costs below are from Core Rulebook p. 248. Adjust Unspent Hero Points separately; this dialog does not spend them.</p>'+
                '<label>Name <input name="name" maxlength="100" placeholder="Sidekick"></label>'+
                '<label>Starting Die <select name="die">'+Object.entries(SIDEKICK_REWARD_COSTS)
                    .map(([die,cost])=>'<option value="'+die+'"'+(die==="d6"?" selected":"")+'>'+die+' ('+cost+' Hero Points)</option>').join("")+'</select></label>'+
                '<label>Description <textarea name="description" rows="3" maxlength="6000"></textarea></label>'+
                '<label>Appearance <textarea name="appearance" rows="2" maxlength="3000"></textarea></label>',
            ok:{label:"Create Sidekick"}});
        if (!fields || !canCreate(sheet)) return;
        const data=sidekickCreateData(hero,fields,game.users);
        if (!data) return warn("Choose a valid starting die.");
        // Foundry may not give non-GM users folder creation. They can reuse a GM-created Sidekicks folder.
        const folder=game.folders.find(f=>f.type==="Actor" && f.name==="Sidekicks" && !f.folder && !f.pack);
        const base=data.name;
        let number=2;
        while (game.actors.some(candidate=>candidate.type==="sidekick" && candidate.system.heroUuid===hero.uuid && candidate.name===data.name)) {
            data.name=base.replace(" ("+hero.name+")"," "+number++ +" ("+hero.name+")");
        }
        if (folder) data.folder=folder.id;
        else if (!foundry.documents.Folder.implementation.canUserCreate(game.user)) {
            return warn("Ask the GM to create the first Sidekick from this Hero sheet so the Sidekicks folder can be created.");
        }
        const actor=await foundry.documents.Actor.implementation.create(data);
        if (actor) actor.sheet.render(actor.sheet.isV2 ? {force:true} : true);
    } finally { pending.delete(hero); }
}
