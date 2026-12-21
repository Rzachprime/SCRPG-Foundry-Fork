import {activateLinkedFoundryScene} from "../linked-foundry-scenes.js";
import {addEncounterLink,canAddRosterInitiative,encounterGroups,planningLinks} from "../encounter-planning.js";
import {rosterInitiativeActorUuids} from "../scene-initiative.js";
import {createPrivateCampaignJournal} from "./SCRPGCampaignJournalSheet.js";
import {withChallengeSheet} from "./challenge-sheet.js";

const warn = error => ui.notifications.warn(error.message ?? error);
const dialog = () => foundry.applications.api.DialogV2;
const render = doc => doc.sheet?.render(doc.sheet.isV2 ? {force:true} : true);
const bound = new WeakSet();

export async function planningRoster(actor) {
    return encounterGroups(actor,fromUuid,game.user);
}

async function modifyLinks(sheet, change) {
    if (!sheet.isEditable || !sheet.actor.isOwner || sheet._encounterBusy) return;
    sheet._encounterBusy=true;
    try {
        const next=await change(planningLinks(sheet.actor.system.encounterLinks));
        if (next) return await sheet.actor.update({"system.encounterLinks":next});
    } finally { sheet._encounterBusy=false; }
}

export function bindEncounterRoster(sheet,html) {
    const root=html?.[0] ?? html;
    if (!root?.addEventListener || bound.has(root)) return;
    bound.add(root);
    root.addEventListener("click",event=>{
        const control=event.target.closest("[data-encounter-command]");
        if (!control) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        void useRosterControl(sheet,control).catch(warn);
    },true);
    if (!sheet.isEditable) return;
    root.addEventListener("change",event=>{
        const field=event.target.closest("[data-encounter-count]");
        if (!field) return;
        event.stopImmediatePropagation();
        void modifyLinks(sheet,links=>{
            const row=links.find(row=>row.uuid===field.dataset.encounterCount);
            const count=Number(field.value);
            if (!row || !Number.isInteger(count) || count<1 || count>99) throw Error("Counts must be from 1 to 99.");
            row.count=count;
            return links;
        }).catch(warn);
    },true);
    root.addEventListener("dragover",event=>{
        if (event.target.closest("[data-encounter-drop]")) event.preventDefault();
    },true);
    root.addEventListener("drop",event=>{
        const drop=event.target.closest("[data-encounter-drop]");
        if (!drop) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const data=foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
        if (!data?.uuid) return warn("Drop a compatible Actor, map, or journal document.");
        void modifyLinks(sheet,async links=>{
            const target=await fromUuid(data.uuid);
            if (!target?.testUserPermission(game.user,"LIMITED")) return warn("This document cannot be linked.");
            const next=addEncounterLink(sheet.actor.type,links,target,drop.dataset.encounterDrop);
            if (!next) {warn("Wrong section, already linked, or section limit reached.");return;}
            return next;
        }).catch(warn);
    },true);
}

async function useRosterControl(sheet,control) {
    const {encounterCommand,uuid,actorType}=control.dataset;
    if (encounterCommand==="open") {
        const target=await fromUuid(uuid);
        if (!target?.testUserPermission(game.user,"LIMITED")) return warn("This link is unavailable.");
        if (target.documentName==="Scene") return target.view();
        if (target.documentName==="JournalEntryPage") return target.parent.sheet.render({force:true,pageId:target.id});
        return render(target);
    }
    if (encounterCommand==="initiative") return addRosterParticipant(sheet,uuid);
    if (encounterCommand==="activate") return activateLinkedFoundryScene(uuid,control,()=>
        sheet.actor.type==="adventure" && planningLinks(sheet.actor.system.encounterLinks).some(link=>link.uuid===uuid));
    if (encounterCommand==="remove") return modifyLinks(sheet,links=>links.filter(row=>row.uuid!==uuid));
    if (encounterCommand==="create" && game.user.isGM) {
        const group=control.closest("[data-encounter-drop]")?.dataset.encounterDrop;
        return modifyLinks(sheet,async links=>{
            if (links.length>=100) {warn("This roster is full.");return;}
            const result=await dialog().input({window:{title:"Name the new Actor"},
                content:'<label>Name<input type="text" name="name" maxlength="180" required /></label>',
                ok:{label:"Create and link"}});
            const name=result?.name?.trim();
            if (!name) return;
            const actor=await foundry.documents.Actor.implementation.create({name,type:actorType});
            if (!actor) return;
            const next=addEncounterLink(sheet.actor.type,links,actor,group);
            if (!next) {warn("Actor created, but it could not be linked to this section.");return;}
            return next;
        });
    }
}

async function addRosterParticipant(sheet,uuid) {
    if (!sheet.canEditSceneInitiative || !game.user.isGM || sheet._addingRosterInitiative) return;
    const linked=()=>planningLinks(sheet.actor.system.encounterLinks).some(link=>link.uuid===uuid);
    if (!linked()) return;
    sheet._addingRosterInitiative=true;
    try {
        const target=await fromUuid(uuid);
        if (!canAddRosterInitiative(sheet.actor,target,game.user)) return;
        const existing=await rosterInitiativeActorUuids(sheet.actor,fromUuid,game.user);
        if (linked() && !existing.has(uuid)) await sheet.addSceneParticipant(uuid);
    } finally {sheet._addingRosterInitiative=false;}
}

class PlanningSheetBase extends foundry.appv1.sheets.ActorSheet {
    static get defaultOptions() {
        return foundry.utils.mergeObject(super.defaultOptions,{
            classes:["scrpg-planning","sheet","actor"],width:780,height:730,submitOnChange:true,closeOnSubmit:false
        });
    }
    get template() { return "systems/scrpg/templates/sheets/" + this.actor.type + "-planner.hbs"; }
    async getData(options) {
        const data=await super.getData(options);
        const system=this.actor.system;
        return {...data,plan:system,editable:this.isEditable,gm:game.user.isGM,

            roster:this.actor.type==="adventure" ? await planningRoster(this.actor) : []};
    }
    activateListeners(html) {
        super.activateListeners(html);
        bindEncounterRoster(this,html);
        html.find("[data-adventure-pages]").on("click",()=>{
            void this.openAdventurePages().catch(warn);
        });

    }
    async openAdventurePages() {
        if (this.actor.type!=="adventure" || !game.user.isGM || !this.actor.isOwner || this._openingAdventure) return;
        this._openingAdventure=true;
        try {
            const uuid=this.actor.system.journalUuid;
            const journal=uuid ? await fromUuid(uuid) : null;
            if (journal) return render(journal);
            if (uuid && !await dialog().confirm({window:{title:"Adventure journal missing"},
                content:"<p>Create a new private journal for the adventure? The old link will be replaced.</p>"})) return;
            const created=await createPrivateCampaignJournal(this.actor.name);
            if (!created) return;
            await this.actor.update({"system.journalUuid":created.uuid});
            return render(created);
        } finally { this._openingAdventure=false; }
    }
}

export class SCRPGPlanningSheet extends withChallengeSheet(PlanningSheetBase) {}
