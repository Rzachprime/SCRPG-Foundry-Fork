import {bindOutTraits} from "../hero-out.js";
import {
    distinctHeroCreationOptions, heroCreationOffers, heroCreationPrinciples, heroCreationProfile, heroCreationRollTable, heroCreationTraits, loadHeroCreationCatalog, resolveHeroCreationItem
} from "../hero-creation-catalog.js";
import { applyHeroCreationOption, appendHeroCreationAbilities } from "../hero-creation-apply.js";
import {isRedWizardAbility,ownedRedAbility,redAbilityRows} from "../hero-creation-red.js";
import {normalizeSearch} from "../compendium-browser-index.js";

const TABS = Object.freeze([
    {id:"backgrounds", title:"Backgrounds", field:"background", label:"Background", incoming:"Background"},
    {id:"powerSources", title:"Power Sources", field:"powerSource", label:"Power Source", incoming:"Power Source"},
    {id:"archetypes", title:"Archetypes", field:"archetype", label:"Archetype", incoming:"Archetype"},
    {id:"personalities", title:"Personalities", field:"personality", label:"Personality", incoming:"Personality"},
    {id:"red", title:"Red Abilities"}
]);
const BY_TYPE = {backgrounds:"backgrounds",powerSources:"powerSources",archetypes:"archetypes",personality:"personalities"};
const ALIASES = {"power-sources":"powerSources", redAbilities:"red"};
const NEXT = {backgrounds:"powerSources",powerSources:"archetypes",archetypes:"personalities"};
const DIE_TYPES = Object.freeze(["d4","d6","d8","d10","d12"]);
const WINDOW_TEMPLATE = "systems/scrpg/templates/apps/hero-creation.hbs";
const PRINCIPLE_TEMPLATE = "systems/scrpg/templates/apps/hero-creation-principle.hbs";
const ASSIGNMENT_DICE_TEMPLATE = "systems/scrpg/templates/chat/hero-creation-dice.hbs";
const ASSIGNMENT_STEPS = Object.freeze({
    powerSources:{label:"Power Source",flag:"powerSourceAssignmentDice",prior:"backgrounds"},
    archetypes:{label:"Archetype",flag:"archetypeAssignmentDice",prior:"powerSources"}
});
const PROCEDURAL_NOTES = {
    backgrounds:"Choose manually or roll two d10s. The total is previewed first; either die is also a valid choice.",
    powerSources:"Use the dice from the chosen Background. Check the source’s guidance for which traits and abilities to add.",
    archetypes:"Use the dice from the chosen Power Source. Follow the guidance for any required traits or special choices.",
    personalities:"Apply a Personality to set the Hero’s Status dice, Out ability, and backstory Quality. Check the effect on any existing choices.",
    red:"Choose from the category associated with the trait you intend to use. The builder does not enforce eligibility or the number of selections."
};

const byId = id => TABS.find(tab => tab.id === id);
const normalizedTab = (source, tab) => BY_TYPE[source?.type] ?? byId(ALIASES[tab] ?? tab)?.id ?? "backgrounds";
const string = value => typeof value === "string" ? value : "";
const diceList = dice => Array.isArray(dice) ? dice.filter(die => DIE_TYPES.includes(die)) : [];
function nextDiceFor(profile) {
    if (diceList(profile?.nextStepDice).length) return profile.nextStepDice;
    if (diceList(profile?.archetypeDice).length) return profile.archetypeDice;
    // Verified Core archetype entries all use two d10s for the Personality step.
    return profile?.type==="archetypes" && profile.sourceKey==="core rulebook" ? ["d10","d10"] : [];
}
const dieRows = dice => diceList(dice).map(die => ({die,label:die.toUpperCase()}));
const BACKGROUND_QUALITIES = /^(?:any )?(?:Mental|Physical|Information|Social)(?: or (?:Mental|Physical|Information|Social))*$/i;
function backgroundChoices(eligibility) {
    return string(eligibility).split(/,\s*/u).flatMap(entry => {
        if (!entry) return [];
        if (BACKGROUND_QUALITIES.test(entry)) {
            return entry.replace(/^any /i,"").split(/ or /i).map(category=>({label:category+" Quality"}));
        }
        const required=/\s*\(required\)$/i.test(entry);
        return [{label:entry.replace(/\s*\(required\)$/i,""),required}];
    });
}
function coreBackgroundResults(tables,values) {
    const table=tables.find(group=>group.type==="backgrounds" && group.page===48
        && group.rows.some(row=>row.sourceKey==="core rulebook"));
    return values.flatMap(value=>{
        const matches=(table?.rows ?? []).filter(row=>row.rollIndex===value && row.sourceKey==="core rulebook");
        return matches.length===1 ? [{value,name:matches[0].name,uuid:matches[0].uuid}] : [];
    });
}
function traitRows(catalog,profile) {
    const recommendations=heroCreationTraits(catalog,profile);
    const list = (rows, suggested, traitType) => {
        const nameKey=row=>normalizeSearch(row.name);
        const recommended=new Set(suggested.map(nameKey));
        const byName=new Map();
        for(const row of rows) {
            const key=nameKey(row);
            const previous=byName.get(key);
            const score=value=>Number(Boolean(value.packId))*2+Number(Boolean(value.category));
            if (key && (!previous || score(row)>score(previous))) byName.set(key,row);
        }
        return [...byName.values()].map(row=>({...row,traitType,suggested:recommendations.guided && recommended.has(nameKey(row))}))
            .sort((a,b)=>Number(b.suggested)-Number(a.suggested));
    };
    return {power:list(catalog.powers ?? [],recommendations.powers,"power"),
        quality:list(catalog.qualities ?? [],recommendations.qualities,"quality")};
}
const escape = s => foundry.utils.escapeHTML(String(s));

export function heroCreationDragData(kind, value) {
    if (kind === "die" && DIE_TYPES.includes(value)) return {type:"scrpgHeroDie",die:value};
    if (kind === "item" && value?.uuid) return {type:"Item",uuid:value.uuid};
    if (kind === "trait" && value?.name && ["power","quality"].includes(value.traitType)) {
        return value.uuid ? {type:"Item",uuid:value.uuid} : {type:"scrpgHeroTrait",name:value.name,traitType:value.traitType};
    }
    return null;
}

const boundDiceCards = new WeakSet();

export function bindHeroCreationDiceCard(message, html) {
    if (!message.isContentVisible) return;
    const dice = Object.values(ASSIGNMENT_STEPS)
        .map(({flag})=>diceList(message.getFlag("scrpg",flag))).find(pool=>pool.length);
    if (!dice) return;
    const card = html?.querySelector?.(".scrpg-power-dice-card");
    if (!card || boundDiceCards.has(card)) return;
    boundDiceCards.add(card);
    for (const die of card.querySelectorAll("[data-power-source-die-index]")) die.draggable=true;
    card.addEventListener("dragstart",event=>{
        const die=event.target.closest("[data-power-source-die-index]");
        if (!die || !event.dataTransfer) return;
        const value=heroCreationDragData("die",dice[Number(die.dataset.powerSourceDieIndex)]);
        if (!value) return;
        event.dataTransfer.effectAllowed="copy";
        event.dataTransfer.setData("text/plain",JSON.stringify(value));
    });
}

function eligibleRead(actor, user) {
    return actor?.type === "hero" && actor.isOwner && !actor.pack && !actor.isToken && actor.canUserModify(user,"update");
}

function canReadItem(item, user) {
    return Boolean(item?.testUserPermission(user,"LIMITED"));
}

function distinctRows(rows) {
    return [...new Map(rows.filter(row=>row.uuid).map(row=>[row.uuid,row])).values()];
}

function sourceRef(row) {
    return [row.source,row.page ? "page "+row.page : ""].filter(Boolean).join(" ");
}

function sourceRender(profile) {
    if (!profile) return null;
    const status = profile.statusDie;
    const choices=profile.type==="backgrounds" ? backgroundChoices(profile.eligibility) : [];
    return {...profile, ref:sourceRef(profile), assignment:dieRows(profile.assignmentDice),
        choices, requiredChoices:choices.filter(row=>row.required).map(row=>row.label).join(", "),
        coreBackground:profile.type==="backgrounds" && profile.sourceKey==="core rulebook",
        nextDice:dieRows(nextDiceFor(profile)),
        status:status && Object.entries(status).filter(([,die])=>DIE_TYPES.includes(die))
            .map(([zone,die])=>({zone,die})),
        outDisplay:profile.outOriginal || string(profile.out).replace(/<[^>]*>/g," ").trim()
    };
}

function rollFormula(dice) {
    return diceList(dice).map(die=>"1"+die).join(" + ");
}

function exactTableNames(groups, result) {
    return groups.flatMap(group=>(group.rows ?? []).filter(row=>Number(row.rollIndex)===result)
        .map(row=>`${row.name} (${[group.source,group.page && "p. "+group.page].filter(Boolean).join(", ")})`));
}

let Wizard;
const activeApp = new WeakMap();

export function openHeroCreationWizard(actor, options = {}) {
    if (!eligibleRead(actor,game.user)) {
        ui.notifications.warn("Open a Hero you own to use Hero Creation.");
        return null;
    }
    Wizard ??= buildWizard(foundry.applications.api);
    let app = activeApp.get(actor);
    if (app) app.focusSource(options);
    else {
        app = new Wizard({...options,actor});
        activeApp.set(actor,app);
    }
    return app.render({force:true});
}

function buildWizard({ ApplicationV2, HandlebarsApplicationMixin }) {
    return class HeroCreationWizard extends HandlebarsApplicationMixin(ApplicationV2) {
        static DEFAULT_OPTIONS = {
            classes:["scrpg-hero-creation"],
            window:{title:"Hero Creation",icon:"fa-solid fa-book-open",resizable:true},
            position:{width:940,height:730},
            actions:{
                heroCreationTab(event,target){return this.switchTab(target.dataset.creationTab);},
                source(event,target){return this.selectProfile(target.dataset.creationUuid);},
                apply(){return this.applyProfile();},
                trait(event,target){return this.addTrait(target.dataset.creationTraitKey);},
                principle(){return this.choosePrinciple();},
                abilities(){return this.addSelected();},
                previewRed(event,target){return this.previewRedAbility(target.dataset.creationUuid);},
                applyRed(event,target){return this.applyRedAbility(target.dataset.creationUuid);},
                removeRed(event,target){return this.removeRedAbility(target.dataset.creationUuid,target.dataset.creationOwnedId);},
                roll(event,target){return this.rollNext(target.dataset.creationRoll);},
                postAssignmentDice(event,target){return this.postAssignmentDice(target.dataset.creationDice==="incoming");},
                async refresh(){if(this.busy)return;this.catalog=null;return this.render();}
            }
        };

        static PARTS = {
            body:{template:WINDOW_TEMPLATE,scrollable:[".hero-create-source-list",".hero-create-detail"]}
        };

        constructor({actor,source,initialTab,fromUnlinkedToken,applySource,applyPrinciple,addAbilities,dependencies} = {}) {
            super({id:"scrpg-hero-creation-"+actor.id});
            this.actor=actor;
            this.deps={
                load:loadHeroCreationCatalog, resolve:resolveHeroCreationItem, profile:heroCreationProfile,
                offers:heroCreationOffers, principles:heroCreationPrinciples, rollTable:heroCreationRollTable,
                ...dependencies
            };
            this.operations = {
                source:applySource ?? (async (hero,item)=>{
                    const result=await applyHeroCreationOption(hero,item);
                    if (item.type==="personality") await bindOutTraits(hero);
                    return result;
                }),
                principle:applyPrinciple ?? ((hero,item,slot)=>applyHeroCreationOption(hero,item,{principleSlot:slot})),
                abilities:addAbilities ?? appendHeroCreationAbilities
            };
            this.selected=new Set();
            this.lastProfileByTab=new Map();
            this.focusSource({source,initialTab,fromUnlinkedToken},true);
        }

        focusSource({source,initialTab,fromUnlinkedToken=false} = {}, initial = false) {
            if (!initial && !source && !initialTab) return;
            this.fromUnlinkedToken=fromUnlinkedToken;
            const nextTab=normalizedTab(source,initialTab);
            if (nextTab!==this.tab) {
                this.selected.clear();
                if (this.tab && this.focusedUuid) this.lastProfileByTab.set(this.tab,this.focusedUuid);
            }
            this.tab=nextTab;
            if (source && BY_TYPE[source.type] && canReadItem(source,game.user)) {
                this.focusedDocument=source;
                this.focusedUuid=source.uuid;
            } else if (initialTab || initial) {
                this.focusedDocument=null;
                this.focusedUuid=this.lastProfileByTab.get(nextTab) ?? null;
            }
        }

        async _prepareContext(options) {
            const parent=await super._prepareContext(options);
            if (!eligibleRead(this.actor,game.user)) return {...parent,unavailable:true};
            this.catalog ??= await this.deps.load();
            const catalog=this.catalog;
            const tab=byId(this.tab);
            const optionsForTab=distinctHeroCreationOptions(catalog[this.tab] ?? [],this.focusedUuid);
            if (!this.focusedUuid && this.tab!=="red") {
                const applied=this.appliedProfile(this.tab);
                if (applied) this.focusedUuid=applied.uuid;
            }
            let profile=optionsForTab.find(row=>row.uuid===this.focusedUuid);
            if (!profile && this.focusedDocument?.uuid===this.focusedUuid && canReadItem(this.focusedDocument,game.user)) {
                profile=this.deps.profile(this.focusedDocument);
            }
            this.profile=profile;
            this.restoreOpenDetails = [...(this.element?.querySelectorAll?.("details[data-creation-disclosure][open]") ?? [])]
                .map(element=>element.dataset.creationDisclosure);
            const offers=profile ? this.deps.offers(catalog,profile) : {};
            const groups=(this.tab==="red" ? [] : [
                {category:"Green",entries:offers.green ?? []},
                {category:"Yellow",entries:offers.yellow ?? []},
                {category:"Red",entries:offers.red ?? []}
            ]).map(group=>({...group,entries:distinctHeroCreationOptions(group.entries)}));
            const visible=distinctRows(groups.flatMap(g=>g.entries));
            this.abilityRows=new Map(visible.map(row=>[row.uuid,row]));
            const selectedAbilities=[...this.selected].filter(uuid=>this.abilityRows.has(uuid));
            this.principles=profile?.principleCategory ? distinctHeroCreationOptions(this.deps.principles(catalog,profile)) : [];
            const traits=traitRows(catalog,profile);
            const visibleSourceRows=profile?.uuid && !optionsForTab.some(row=>row.uuid===profile.uuid) ?
                distinctHeroCreationOptions([profile,...optionsForTab],profile.uuid) : optionsForTab;
            this.dragRows=new Map([...visibleSourceRows,...visible,...traits.power,...traits.quality].map(row=>[row.uuid || row.id,row]));
            const roll=this.rollOptions(profile);
            const incoming=ASSIGNMENT_STEPS[this.tab];
            const assignment=this.incomingAssignment();
            const transfer=this.assignmentTransfer(profile);
            const redGroups=this.tab==="red" ? await this.prepareRedGroups(catalog) : [];
            const backgrounds=this.tab==="backgrounds";
            return {...parent, name:this.actor.name, fromUnlinkedToken:this.fromUnlinkedToken, tab:this.tab, tabs:TABS.map(item=>({...item,active:item.id===this.tab})),
                red:this.tab==="red", redGroups, personality:this.tab==="personalities", note:PROCEDURAL_NOTES[this.tab],
                options:visibleSourceRows.map(row=>({...row,active:row.uuid===this.focusedUuid,ref:sourceRef(row)})),
                profile:sourceRender(profile), hasProfile:Boolean(profile), current:tab.field ? this.actor.system[tab.field] : "",
                currentField:tab.label, eligiblePrinciples:this.principles.length,
                abilityGroups:groups.filter(g=>g.entries.length).map(group=>({...group,
                    entries:group.entries.map(row=>({...row,checked:this.selected.has(row.uuid)}))})),
                unresolved:Array.isArray(offers.unresolved) ? offers.unresolved.length : offers.unresolved,
                selectedCount:selectedAbilities.length, hasAbilityRows:visible.length>0,
                canAssign:this.tab!=="red" && this.tab!=="personalities",
                backgrounds, assignOtherDice:!backgrounds,
                backgroundRoll:backgrounds ? this.backgroundRoll : null,
                usePowers:this.tab==="powerSources" || this.tab==="archetypes",
                useQualities:this.tab!=="red" && this.tab!=="personalities",
                assignmentDice:dieRows(assignment?.dice),
                assignmentSource:assignment?.source,
                assignmentSourceStep:byId(incoming?.prior)?.label,
                assignmentTransfer:transfer && {...transfer,dice:dieRows(transfer.dice)},
                manualDice:dieRows(DIE_TYPES), traits, roll, problems:catalog.warnings ?? [], busy:this.busy,
                result:this.feedback};
        }

        appliedProfile(category) {
            const field=byId(category)?.field;
            const name=field && this.actor.system[field];
            if (!name) return null;
            const options=this.catalog?.[category] ?? [];
            const saved=category==="powerSources" ? this.actor.getFlag?.("scrpg","creationPowerSource") : null;
            if (saved?.name===name) return options.find(row=>row.uuid===saved.uuid && row.name===name) ?? saved;
            return distinctHeroCreationOptions(options).find(row=>row.name===name);
        }

        incomingAssignment() {
            const step=ASSIGNMENT_STEPS[this.tab];
            const prior=this.appliedProfile(step?.prior);
            return step && prior ? {...step,source:prior.name,dice:diceList(nextDiceFor(prior))} : null;
        }

        assignmentTransfer(profile) {
            const target=NEXT[this.tab];
            const step=ASSIGNMENT_STEPS[target];
            const dice=diceList(nextDiceFor(profile));
            return step && dice.length ? {...step,dice,source:profile.name,archetype:target==="archetypes"} : null;
        }

        rollOptions(profile, mode) {
            if (mode==="background" && this.tab==="backgrounds") return {formula:"2d10",target:this.tab,label:"Background"};
            const next=NEXT[this.tab];
            const pool=diceList(nextDiceFor(profile));
            if (next && next!=="powerSources" && pool.length) return {formula:rollFormula(pool), dice:dieRows(pool), target:next, label:byId(next).incoming};
            return null;
        }

        _onRender(context, options) {
            super._onRender(context,options);
            const root=this.element;
            if (!root?.addEventListener) return;
            const form=root.querySelector(".hero-create-wizard");
            if (this.openRedPreview) {
                this.openRedPreview=false;
                const preview=form?.querySelector("[data-creation-red-preview]");
                preview?.focus?.({preventScroll:true});
                preview?.scrollIntoView?.({block:"nearest"});
            }
            for (const detail of form?.querySelectorAll("details[data-creation-disclosure]") ?? []) {
                detail.open=this.restoreOpenDetails?.includes(detail.dataset.creationDisclosure) ?? false;
            }
            if (!form || form.dataset.bound) return;
            form.dataset.bound="true";
            form.addEventListener("dragstart",event=>{
                const source=event.target.closest("[data-creation-drag]");
                if (!source) return;
                const {creationDrag:kind,creationDragKey:key}=source.dataset;
                const data=heroCreationDragData(kind,kind==="die" ? key : this.dragRows.get(key));
                if (!data) return;
                event.dataTransfer.effectAllowed="copy";
                event.dataTransfer.setData("text/plain",JSON.stringify(data));
            });
            form.addEventListener("input",event=>{
                const search=event.target.closest("[data-creation-filter]");
                if (!search) return;
                const list=form.querySelector('[data-filter-list="'+search.dataset.creationFilter+'"]');
                const query=search.value.trim().toLocaleLowerCase();
                for (const row of list?.querySelectorAll("[data-filter-text]") ?? []) {
                    row.hidden=!row.dataset.filterText.toLocaleLowerCase().includes(query);
                }
            });
            form.addEventListener("change",event=>{
                const box=event.target.closest("[data-creation-ability]");
                if (!box || !this.abilityRows.has(box.value)) return;
                if (box.checked) this.selected.add(box.value);
                else this.selected.delete(box.value);
                const current=this.selectedCount();
                const count=form.querySelector("[data-creation-selection-count]");
                if (count) count.textContent=current;
                const button=form.querySelector('[data-action="abilities"]');
                if (button) button.disabled=!current || this.busy;
            });
        }

        selectedCount() {
            return [...this.selected].filter(uuid=>this.abilityRows.has(uuid)).length;
        }

        async switchTab(tab) {
            if (!byId(tab) || this.busy || tab===this.tab) return;
            this.focusSource({initialTab:tab,fromUnlinkedToken:this.fromUnlinkedToken});
            this.feedback=null;
            return this.render();
        }

        async selectProfile(uuid) {
            if (this.busy || !this.catalog?.[this.tab]?.some(row=>row.uuid===uuid)) return;
            if (uuid!==this.focusedUuid) this.selected.clear();
            this.focusedDocument=null;
            this.focusedUuid=uuid;
            this.feedback=null;
            return this.render();
        }

        async perform(action) {
            if (this.busy || !eligibleRead(this.actor,game.user)) return;
            this.busy=true;
            this.feedback=null;
            try { this.feedback=await action(); }
            catch(error) {
                this.feedback=error?.message ?? String(error);
                ui.notifications.warn(this.feedback);
            } finally {
                this.busy=false;
                if (this.rendered!==false) await this.render();
            }
        }

        async selectedDocument(profile) {
            const item = this.focusedDocument?.uuid===profile.uuid && canReadItem(this.focusedDocument,game.user)
                ? this.focusedDocument : await this.deps.resolve(profile);
            if (!item || !canReadItem(item,game.user) || BY_TYPE[item.type]!==this.tab) {
                throw Error("That creation option is no longer available. Refresh the library and try again.");
            }
            return item;
        }

        async applyProfile() {
            const profile=this.profile;
            if (!profile || !BY_TYPE[profile.type]) return;
            return this.perform(async()=>{
                const item=await this.selectedDocument(profile);
                if (this.tab==="personalities" && this.actor.system.personality &&
                    this.actor.system.personality!==item.name &&
                    !await foundry.applications.api.DialogV2.confirm({
                        window:{title:"Replace Personality?"},rejectClose:false,
                        content:"<p>Apply this Personality’s Status dice and Out ability over the current ones?</p>"
                    })) return "Personality unchanged.";
                const result=await this.operations.source(this.actor,item);
                if (result===false) throw Error("Could not apply this creation option.");
                return `${byId(this.tab).label} applied: ${item.name}.`;
            });
        }

        async choosePrinciple() {
            const choices=this.principles;
            const profile=this.profile;
            if (!choices?.length || !profile?.principleCategory) return;
            return this.perform(async()=>{
                const content=await foundry.applications.handlebars.renderTemplate(PRINCIPLE_TEMPLATE,{
                    category:profile.principleCategory, choices:choices.map(row=>({...row,ref:sourceRef(row)})),
                    defaultSecond:this.tab==="archetypes",title:this.actor.name
                });
                const result=await foundry.applications.api.DialogV2.input({
                    window:{title:"Choose a "+profile.principleCategory+" Principle"},rejectClose:false,content,
                    ok:{label:"Select"}
                });
                if (!result) return "No principle changed.";
                const choice=choices.find(row=>row.uuid===result.uuid);
                const slot=Number(result.slot);
                if (!choice || ![1,2].includes(slot)) throw Error("Select an eligible principle and slot.");
                const item=await this.deps.resolve(choice);
                if (!item || !canReadItem(item,game.user) || item.type!=="principles") throw Error("That principle is no longer available.");
                const patch=await this.operations.principle(this.actor,item,slot);
                if (patch===false) throw Error("Could not apply this principle.");
                return `Principle ${slot} set to ${item.name}.`;
            });
        }

        async addTrait(key) {
            const row=this.dragRows.get(key);
            if (!["power","quality"].includes(row?.traitType)) return;
            return this.perform(async()=>{
                let payload;
                if (row.uuid) {
                    const item=await this.deps.resolve(row);
                    if (!item || !canReadItem(item,game.user) || item.type!==row.traitType) throw Error("That trait is no longer available.");
                    payload=item.pack && game.items?.fromCompendium ?
                        game.items.fromCompendium(item,{clearFolder:true,clearOwnership:true}) : item.toObject();
                    delete payload._id;
                    delete payload.folder;
                    delete payload.ownership;
                    delete payload.sort;
                } else {
                    payload={name:row.name,type:row.traitType,system:{dieType:"d4"}};
                    if (row.traitType==="power") payload.system.aux="main";
                }
                const [created]=await this.actor.createEmbeddedDocuments("Item",[payload]);
                if (!created) throw Error("That trait was not added.");
                return `Added ${created.name}. Drag a die onto its rating on the Hero sheet.`;
            });
        }

        async prepareRedGroups(catalog) {
            const groups=redAbilityRows(this.actor,catalog);
            this.redRows=new Map(groups.flatMap(group=>group.entries.map(row=>[row.uuid,row])));
            const selected=this.redRows.get(this.focusedRedUuid);
            let detail=null;
            if (selected) {
                const source=await this.resolveRedSource(selected);
                if (source && eligibleRead(this.actor,game.user)) {
                    const description=await foundry.applications.ux.TextEditor.implementation.enrichHTML(source.system.gameText ?? "",
                        {relativeTo:source,secrets:false});
                    detail={...selected,ref:selected.custom ? "" : sourceRef(selected),description};
                }
            }
            return groups.map(group=>({...group,entries:group.entries.map(row=>({...row,active:row.uuid===this.focusedRedUuid})),
                detail:detail?.category===group.category ? detail : null}));
        }

        async resolveRedSource(row) {
            if (row.ownedOnly) return ownedRedAbility(this.actor,row.owned[0]?.id);
            const item=await this.deps.resolve(row);
            return canReadItem(item,game.user) && isRedWizardAbility(item) ? item : null;
        }

        async previewRedAbility(uuid) {
            if (this.tab!=="red" || this.busy || !this.redRows?.has(uuid)) return;
            this.focusedRedUuid=this.focusedRedUuid===uuid ? null : uuid;
            this.openRedPreview=Boolean(this.focusedRedUuid);
            return this.render();
        }

        async applyRedAbility(uuid) {
            if (this.tab!=="red" || this.focusedRedUuid!==uuid) return;
            const row=this.redRows?.get(uuid);
            if (!row || row.ownedOnly) return;
            return this.perform(async()=>{
                const item=await this.resolveRedSource(row);
                if (!item || !eligibleRead(this.actor,game.user)) throw Error("This Red Ability is no longer available.");
                const result=await this.operations.abilities(this.actor,[item]);
                if (!result?.length) throw Error("The Red Ability was not added.");
                return "Added "+item.name+" to the Hero sheet.";
            });
        }

        async removeRedAbility(uuid,id) {
            if (this.tab!=="red" || !this.redRows?.get(uuid)?.owned.some(row=>row.id===id)) return;
            return this.perform(async()=>{
                const item=ownedRedAbility(this.actor,id);
                if (!item) return "This ability is no longer on the Hero sheet.";
                if (!await foundry.applications.api.DialogV2.confirm({window:{title:"Remove Red Ability?"},rejectClose:false,
                    content:"<p>Remove "+escape(item.name)+" from this Hero sheet? The library entry will stay available.</p>",yes:{label:"Remove"}})) return;
                if (!eligibleRead(this.actor,game.user) || ownedRedAbility(this.actor,id)!==item) return;
                const removed=await this.actor.deleteEmbeddedDocuments("Item",[id]);
                if (!removed?.length) throw Error("The Red Ability could not be removed.");
                return "Removed "+item.name+" from this Hero sheet.";
            });
        }

        async addSelected() {
            if (this.tab==="red") return;
            const choices=[...this.selected].map(uuid=>this.abilityRows.get(uuid)).filter(Boolean);
            if (!choices.length) return;
            return this.perform(async()=>{
                const items=await Promise.all(choices.map(row=>this.deps.resolve(row)));
                if (items.some(item=>!item || !canReadItem(item,game.user) || item.type!=="ability")) {
                    throw Error("One or more selected abilities became unavailable; nothing was added.");
                }
                const created=await this.operations.abilities(this.actor,items);
                if (!Array.isArray(created)) throw Error("The selected abilities were not added.");
                this.selected.clear();
                return `Added ${created.length} ${created.length===1?"ability":"abilities"} to ${this.actor.name}.`;
            });
        }

        async postAssignmentDice(incoming) {
            const pool=incoming ? this.incomingAssignment() : this.assignmentTransfer(this.profile);
            if (!pool?.dice.length) return;
            return this.perform(async()=>{
                const {label,flag,source,dice}=pool;
                const content=await foundry.applications.handlebars.renderTemplate(ASSIGNMENT_DICE_TEMPLATE,{label,source,dice:dieRows(dice)});
                if (!eligibleRead(this.actor,game.user)) return;
                const message=await foundry.documents.ChatMessage.create({content,
                    speaker:foundry.documents.ChatMessage.getSpeaker({actor:this.actor}),
                    flags:{scrpg:{[flag]:dice}}});
                if (!message) throw Error("The assignment dice card could not be posted.");
                return label+" dice posted without rolling. Drag them onto a Power or Quality rating.";
            });
        }

        async rollNext(mode) {
            const opts=this.rollOptions(this.profile,mode);
            if (!opts) return;
            return this.perform(async()=>{
                const roll=await new foundry.dice.Roll(opts.formula).evaluate();
                const faceValues=roll.dice.flatMap(die=>die.results).filter(record=>record.active!==false).map(record=>record.result);
                if (mode==="background") return this.previewBackgroundRoll(roll,faceValues);
                const rows=distinctHeroCreationOptions(this.catalog[opts.target] ?? []);
                const archetype=opts.target==="archetypes";
                const tableRows=archetype ? rows.filter(row=>row.referenceChartPage===72 && row.sourceKey==="core rulebook") : rows;
                const matches=this.deps.rollTable(tableRows);
                const totalChoices=archetype ? [] : exactTableNames(matches,roll.total);
                const alternativeValues=[...new Set(faceValues.flatMap((n,i)=>[n,...faceValues.slice(i+1).map(right=>n+right)]))];
                const alternativeChoices=[...new Set(alternativeValues.flatMap(value=>exactTableNames(matches,value)
                    .map(name=>`${value}: ${name}`)))];
                const reference=alternativeChoices.length ? " Choices: "+alternativeChoices.join("; ")+"."
                    : totalChoices.length ? " Total matches "+totalChoices.join("; ")+"."
                        : archetype ? " Check one die or the sum of any two against the Core Rulebook Archetypes chart (p. 72)."
                            : " Use the printed table to interpret the dice.";
                await roll.toMessage({speaker:foundry.documents.ChatMessage.getSpeaker({actor:this.actor}),
                    flavor:escape(`Hero Creation: ${opts.label} (${opts.formula}).${reference}`)});
                return `${opts.label} dice posted to chat. No choice was applied.`;
            });
        }

        async previewBackgroundRoll(roll,faceValues) {
            const catalog=distinctHeroCreationOptions(this.catalog.backgrounds ?? []);
            const tables=this.deps.rollTable(catalog);
            const values=[...new Set([roll.total,...faceValues])];
            const choices=coreBackgroundResults(tables,values);
            const preview=choices.find(row=>row.value===roll.total);
            const options=choices.map(row=>`${row.value}: ${row.name}`).join("; ");
            const flavor=options ? `Background choices: ${options}.` : "Use the Core Rulebook Backgrounds table (p. 48).";
            await roll.toMessage({speaker:foundry.documents.ChatMessage.getSpeaker({actor:this.actor}),flavor:escape(flavor)});
            this.backgroundRoll={summary:`${faceValues.join(" + ")} = ${roll.total}`,choices};
            if (!preview) return "No visible Core Background matches the total. Nothing was applied.";
            this.selected.clear();
            this.focusedDocument=null;
            this.focusedUuid=preview.uuid;
            return `Previewing ${preview.name} from the total. Nothing was applied.`;
        }

        _onClose(options) {
            if (activeApp.get(this.actor)===this) activeApp.delete(this.actor);
            super._onClose(options);
        }
    };
}
