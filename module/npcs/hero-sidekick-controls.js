import {SIDEKICK_REWARD_COSTS, SIDEKICK_ACTIONS, sidekickCard, sidekickCreateData, sidekickEligible, sidekickStatePatch} from "./hero-sidekicks.js";
import {attachCompanionForm, canAttachCompanionForm} from "./summon-forms.js";

const pending=new WeakSet();
const linking=new WeakSet();
const openSidekick=actor=>actor.sheet?.render(actor.sheet.isV2 ? {force:true} : true);
const linkedActor=(hero,id) => {
    if (!hero || !id) return null;
    const actor=game.actors.get(id);
    return sidekickEligible(hero,actor,game.user) ? actor : null;
};

function worldHero(sheet) {
    const shown=sheet.actor;
    if (shown?.type!=="hero" || shown.pack) return null;
    const hero=shown.isToken ? shown.token?.baseActor : shown;
    return hero?.type==="hero" && !hero.pack && !hero.isToken && game.actors?.get(hero.id)===hero
        && hero.testUserPermission(game.user,"OBSERVER") ? hero : null;
}

const canEdit=(sheet,hero=worldHero(sheet))=>Boolean(hero && sheet.isEditable && sheet.actor.isOwner
    && hero.isOwner && hero.canUserModify(game.user,"update"));
const canCreate=(sheet,hero)=>canEdit(sheet,hero) && Boolean(foundry.documents?.Actor?.implementation?.canUserCreate?.(game.user));
const warn=error=>ui.notifications.warn(error.message ?? error);

export function heroSidekickData(sheet) {
    const hero=worldHero(sheet);
    const editable=canEdit(sheet,hero);
    return {sidekickWorldAvailable:Boolean(hero),canLinkSidekick:editable,canCreateSidekick:canCreate(sheet,hero),
        sidekicks:Array.from(game.actors?.values() ?? []).filter(actor=>sidekickEligible(hero,actor,game.user))
            .map(actor=>({...sidekickCard(actor,editable,game.user),
                canAttachSidekickForm:editable && canAttachCompanionForm(actor,game.user)}))
            .sort((a,b)=>a.name.localeCompare(b.name))};
}

export async function linkDroppedSidekick(sheet,data) {
    const hero=worldHero(sheet);
    if (!canEdit(sheet,hero)) return false;
    const match=data?.type==="Actor" && typeof data.uuid==="string" && /^Actor\.([a-zA-Z0-9]{16})$/.exec(data.uuid);
    const actor=match ? game.actors.get(match[1]) : null;
    if (actor?.type!=="sidekick" || actor.isToken || actor.pack || actor.uuid!==data.uuid ||
        !actor.testUserPermission(game.user,"OBSERVER")) {
        warn("Drop a world Sidekick from the Actors directory. Import compendium Actors first.");
        return false;
    }
    if (actor.system.heroUuid===hero.uuid) {
        openSidekick(actor);
        return actor;
    }
    if (actor.system.heroUuid || !actor.isOwner || !actor.canUserModify(game.user,"update")) {
        warn("Only an editable Sidekick with no linked Hero can be linked here.");
        return false;
    }
    if (linking.has(actor)) return false;
    linking.add(actor);
    try {
        await actor.update({"system.heroUuid":hero.uuid});
        if (!sidekickEligible(hero,actor,game.user)) return false;
        sheet.render(false);
        openSidekick(actor);
        return actor;
    } catch (error) {
        warn(error);
        return false;
    } finally { linking.delete(actor); }
}

export async function assignLinkedSidekickForm(sheet,id,item) {
    const hero=worldHero(sheet);
    const actor=linkedActor(hero,id);
    if (!canEdit(sheet,hero) || !canAttachCompanionForm(actor,game.user)) {
        warn("Only an editable linked Sidekick accepts a Minion Form.");
        return false;
    }
    try {
        const result=await attachCompanionForm(actor,item,game.user,()=>canEdit(sheet,hero)
            && worldHero(sheet)===hero && linkedActor(hero,id)===actor);
        if (result) sheet.render(false);
        else warn("Drop a readable Minion Form onto an editable linked Sidekick.");
        return result;
    } catch (error) {
        warn(error);
        return false;
    }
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
    const hero=worldHero(sheet);
    const id=control.closest("[data-sidekick-id]")?.dataset.sidekickId;
    const actor=linkedActor(hero,id);
    const canUpdate=()=>canEdit(sheet,hero) && linkedActor(hero,id)===actor
        && actor?.isOwner && actor.canUserModify(game.user,"update");
    if (!canUpdate()) return;
    if (control.dataset.sidekickField==="knockedOut" && !control.checked && game.user.isGM) {
        const agreed=await foundry.applications.api.DialogV2.confirm({window:{title:"Restore Sidekick for the new issue?"},
            content:"<p>This clears Knocked Out and restores the starting die. The Sidekick remains inactive until activated.</p>",rejectClose:false});
        if (!agreed || !canUpdate()) return;
    }
    const patch=sidekickStatePatch(actor.system,control.dataset.sidekickField,control.checked,game.user.isGM);
    if (patch) await actor.update(patch);
}

async function sidekickCommand(sheet,control) {
    const hero=worldHero(sheet);
    const {sidekickCommand,sidekickAction,sidekickAbility}=control.dataset;
    if (sidekickCommand==="create") return createSidekick(sheet);
    const actor=linkedActor(hero,control.closest("[data-sidekick-id]")?.dataset.sidekickId);
    if (!actor) return warn("This Sidekick is unavailable.");
    if (sidekickCommand==="open") return openSidekick(actor);
    if (!canEdit(sheet,hero) || !actor.isOwner || !actor.system.active || actor.system.knockedOut) return;
    if (sidekickCommand==="roll" && SIDEKICK_ACTIONS.includes(sidekickAction)) return actor.sheet.rollSidekickAction(sidekickAction);
    if (sidekickCommand==="ability") return actor.sheet.rollSidekickAbility(sidekickAbility);
}

async function createSidekick(sheet) {
    const hero=worldHero(sheet);
    if (!canCreate(sheet,hero)) return warn("Ask the GM to create the Sidekick from this Hero sheet.");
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
        if (!fields || worldHero(sheet)!==hero || !canCreate(sheet,hero)) return;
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
        const actor=await foundry.documents.Actor.implementation.create(data);
        if (actor) openSidekick(actor);
    } finally { pending.delete(hero); }
}
