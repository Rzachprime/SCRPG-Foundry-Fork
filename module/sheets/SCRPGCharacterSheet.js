import {heroAddAllModifierUpdates} from "../hero-roll-modifiers.js";
import {bindPowerlessControls,isPowerlessMode,POWERLESS_NOTICE,powerlessAbilityAllowed,powerlessSelectedPower,powerlessView,preserveDefaultPowerSelection} from "../hero-powerless.js";
import {createInherentBoost,inherentBoostSetup} from "../inherent-boost.js";
import {bindOutTraits,heroOutView,postHeroOut,replaceHeroOut,rollHeroOut} from "../hero-out.js";
import {bindEnvironmentSheet,prepareEnvironmentView} from "./environment-sheet.js";
import {isCustomHeroAbility} from "../hero-creation-catalog.js";
import { BASIC_ACTIONS } from "../npcs/rules.js";
import { planningRoster, bindEncounterRoster } from "./SCRPGEncounterSheets.js";
import { planningDifficulty, sceneQuickReference, sceneTurnTransition } from "../encounter-planning.js";
import { doomsdayTurnPatch, isDoomsdayDevice, sceneClockZone } from "../doomsday-initiative.js";
import { initiativeActorUuid, initiativeEntry, initiativeParticipant, readInitiativeParticipant, readSceneInitiative } from "../scene-initiative.js";
import { isChallengeResolved } from "../challenge-resolution.js";
import {parseAbilityEffects} from "../ability-effects.js";
import {abilityAutomationFingerprint,abilityAutomationPlan} from "../ability-automation.js";
import { boundAbilityPool, boundHeroFormPool, singleAbilityPool, describeAbilityBindings, prepareDroppedAbility, rebindOwnedAbility, traitBindingTags } from "../ability-bindings.js";
import { bindCombatEffectDrop, effectKindsForAbility } from "../combat-cards.js";
import * as dice from "../dice.js";
import * as status from "../status.js";
import * as scene from "../scene.js";
import { decorateAbilityText } from "./ability-text.js";
import { heroMinionItemFromDrop } from "../npcs/hero-minion-drop.js";
import { heroSidekickData, bindHeroSidekicks, linkDroppedSidekick, assignLinkedSidekickForm } from "../npcs/hero-sidekick-controls.js";
import { bindHeroCreationSheet, heroCreationWritable } from "../hero-creation-drag.js";
import { applyHeroMechanic, basicDividedPool, bindDividedControls, heroAuxFormView, heroCurrentFormPool,
    validateHeroMechanicSources } from "./hero-form-controls.js";
import { bindDividedAuxFilters } from "./divided-aux-ui.js";
import { openHeroCreationWizard } from "./SCRPGHeroCreationWizard.js";
import { attachSummonForm, canAttachForm } from "../npcs/summon-forms.js";
import { canCreateHeroSummon, createHeroSummon } from "../npcs/hero-summon-create.js";
import { LINKABLE_MINION_TYPES, SUMMON_LINK_FLAG, normalizeSummonLinks, worldMinionId,
    addSummonLink, assignSummonAbility, removeSummonLink } from "../npcs/summon-links.js";

/**
 * An Actor sheet for hero or villain type actors.
 */

export default class SCRPGCharacterSheet extends foundry.appv1.sheets.ActorSheet {
    constructor(actor, options = {}) {
        // New Beta windows use the three-panel spread when the viewport permits.
        // Respect the caller's width and leave all other layouts at Foundry's default.
        const viewportWidth = globalThis.innerWidth;
        const useWideBeta = actor.type === "hero" && !actor.limited && options.width == null
            && viewportWidth >= 960 && game.settings.get("scrpg", "heroSheetLayout") === "beta";
        super(actor, useWideBeta ? { ...options, width: Math.min(1135, viewportWidth - 24) } : options);
    }

    static get defaultOptions() {
        return foundry.utils.mergeObject(super.defaultOptions, {
            template: "systems/scrpg/templates/sheets/heroCharacter-sheet.hbs",
            classes: ["SCRPG", "sheet", "actor"],
            tabs: [{ navSelector: ".sheet-tabs", contentSelector: ".sheet-body", initial: "info" }]
        })
    }
    get template() {
        if (this.actor.type == "hero" || this.actor.type == "villain") {
            return "systems/scrpg/templates/sheets/heroCharacter-sheet.hbs";
        } else {
            return "systems/scrpg/templates/sheets/" + this.actor.type + "-sheet.hbs"
        }
    }


    async getData(options) {
        const data = super.getData(options);
        data.config = CONFIG.SCRPG;
        if (this.actor.type === "scene") {
            const system=this.actor.system;
            data.sceneDifficulty=planningDifficulty(system.difficulty);
            data.sceneGuide=sceneQuickReference(system.difficulty,system.heroCount);
            data.roster=await planningRoster(this.actor);
            data.initiative=await readSceneInitiative(this.actor,fromUuid,game.user);
            data.gm=game.user.isGM;
        }

        if (this.actor.type == "hero") {
            const legacyIcons = {Attack:"hand-rock",Boost:"angle-double-up",Hinder:"angle-double-down",Defend:"shield-alt",Overcome:"share"};
            data.heroBasicActions = BASIC_ACTIONS.map(name=>({name,key:name.toLowerCase(),legacyIcon:legacyIcons[name]}));
            const layout = game.settings.get("scrpg", "heroSheetLayout");
            data.heroSheetLayout = ["book", "beta", "classic"].includes(layout) ? layout : "book";
            data.heroPowerless=powerlessView(this);
            data.heroOut={...await heroOutView(this.actor),editable:this.isEditable && this.actor.isOwner};
            data.heroCanEditVital = this.isEditable && this.actor.isOwner;
            data.heroVital = this.actor.system.ascendingDamage
                ? Math.max(0, this.actor.system.wounds.max - this.actor.system.wounds.value)
                : this.actor.system.wounds.value;
            data.heroCollections = this._prepareHeroCollections();
            data.heroSheetStyled = data.heroSheetLayout !== "classic";
            data.canEditSummonLinks = this.isEditable && this.actor.isOwner;
            data.canCreateHeroSummon=canCreateHeroSummon(this);
            Object.assign(data,heroSidekickData(this),heroAuxFormView(this),{gm:Boolean(game.user?.isGM)});
            const linkAbilities = this.actor.items.filter(item => item.type === "ability");
            const types = { summon: "Summon", singleMinion: "Individual Minion",
                minionGroup: "Minion Group", minion: "Legacy Minion Roster" };
            data.summonLinks = normalizeSummonLinks(this.actor.getFlag("scrpg", SUMMON_LINK_FLAG)).map(link => {
                const candidate = game.actors.get(link.actorId);
                const npc = candidate?.visible && LINKABLE_MINION_TYPES.includes(candidate.type) ? candidate : null;
                const source = linkAbilities.find(item => item.id === link.abilityId);
                return { id: link.actorId, name: npc?.name ?? "Actor unavailable", img: npc?.img,
                    type: npc && types[npc.type], die: npc?.system?.dieType,
                    acceptsForm: data.canEditSummonLinks && canAttachForm(npc,game.user),
                    inactive: Boolean(npc?.system?.knockedOut || npc?.system?.dismissed),
                    openable: Boolean(npc), abilityName: source?.name, staleAbility: Boolean(link.abilityId && !source),
                    abilities: linkAbilities.map(item => ({ id: item.id, name: item.name, selected: item.id === link.abilityId }))
                };
            });
            data.enrichedModeDescriptionMain = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.modeDescription.main, { async: true });
            data.enrichedModeDescriptionGreen1 = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.modeDescription.green1, { async: true });
            data.enrichedModeDescriptionGreen2 = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.modeDescription.green2, { async: true });
            data.enrichedModeDescriptionYellow1 = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.modeDescription.yellow1, { async: true });
            data.enrichedModeDescriptionYellow2 = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.modeDescription.yellow2, { async: true });
            data.enrichedModeDescriptionRed1 = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.modeDescription.red1, { async: true });
            data.enrichedCostume = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.costume, { async: true });
            data.enrichedFirstPrincipleRoleplaying = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.firstPrinciple.roleplaying, { async: true });
            data.enrichedFirstPrincipleMinorTwist = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.firstPrinciple.minorTwist, { async: true });
            data.enrichedFirstPrincipleMajorTwist = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.firstPrinciple.majorTwist, { async: true });
            data.enrichedSecondPrincipleRoleplaying = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.secondPrinciple.roleplaying, { async: true });
            data.enrichedSecondPrincipleMinorTwist = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.secondPrinciple.minorTwist, { async: true });
            data.enrichedSecondPrincipleMajorTwist = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.secondPrinciple.majorTwist, { async: true });
        }

        //prepares items for actor
        if (this.actor.type == 'hero' || this.actor.type == 'villain') {
            this._prepareCharacterItems(data);
            if (data.heroSheetLayout === "book") this._prepareBookCombat(data);
        } else if (this.actor.type == 'environment') {
            this._prepareEnvironmentItems(data);
            await prepareEnvironmentView(data,this.actor,game.user,foundry.applications.ux.TextEditor.implementation.enrichHTML.bind(foundry.applications.ux.TextEditor.implementation));

        } else if (this.actor.type == 'minion') {
            this._prepareMinionItems(data);
        };
        return data;
    }

    //Prepares all items associated with the hero/villain sheets
    _prepareCharacterItems(sheetData) {
        const actorData = sheetData.actor;
        const abilities = [];
        const powers = [];
        const qualities = [];
        const heroMinions = [];
        const minionForms = [];
        const mods = [];
        const villainstatus = [];

        for (let i of sheetData.items) {
            i.img = i.img;
            if (i.type === "power") {
                powers.push(i);
            }
            if (i.type === "quality") {
                qualities.push(i)
            }
            if (i.type === "villainStatus") {
                villainstatus.push(i)
            }
            if (i.type === "heroMinion") {
                heroMinions.push(i)
            }
            if (i.type === "minionForm") {
                minionForms.push(i)
            }
            if (i.type === "mod") {
                mods.push(i)
            }
            else if (i.type === 'ability') {
                if (this.actor.type === "hero") {
                    i.inherentBoost=inherentBoostSetup(i);
                    i.powerlessBlocked=!powerlessAbilityAllowed(this.actor,i);
                    i.hasTraitBindings = traitBindingTags(i.system.gameText).length > 0;
                    i.isCustomHeroAbility = isCustomHeroAbility(this.actor.items.get?.(i._id ?? i.id) ?? i);
                }
                abilities.push(i)
            }
        }

        actorData.ability = abilities;
        actorData.power = powers;
        actorData.quality = qualities;
        actorData.heroMinion = heroMinions;
        actorData.minionForm = minionForms;
        actorData.mod = mods;
        actorData.villainStatus = villainstatus;
    }

    _prepareBookCombat(data) {
        const {actor} = data;
        const {dividedPsyche, civilianMode, poweredMode, mode, statusDie, dividedStatus} = actor.system;
        data.bookCanEdit = this.isEditable && this.actor.isOwner;
        const column = (slot, type) => ({
            slot, type, mode,
            title: type === "power" ? "SCRPG.powerquality.powers" : "SCRPG.powerquality.qualities",
            traits: actor[type].filter(item => type === "quality" || item.system.aux === mode)
        });
        data.bookTraitColumns = [
            column("power", dividedPsyche && civilianMode ? "quality" : "power"),
            column("quality", dividedPsyche && poweredMode ? "power" : "quality")
        ];
        if (data.heroPowerless?.active) {
            data.bookTraitColumns[0] = {...column("power","power"),powerlessColumn:true,
                traits:data.heroPowerless.powerRows.map(({id,name,die,selected})=>({_id:id,name,selected,system:{dieType:die}}))};
        }
        data.bookStatusDice = ["green", "yellow", "red"].map(zone => {
            const key = dividedStatus && !poweredMode ? "civilian" + zone[0].toUpperCase() + zone.slice(1) : zone;
            return {zone, label: "SCRPG.scene." + zone, rating: statusDie[key]};
        });
        const minimumRows = {green:4, yellow:3, red:2};
        data.bookAbilityBlanks = Object.fromEntries(Object.entries(minimumRows).map(([zone, size]) => [
            zone, Array.from({length: Math.max(0, size - actor.ability.filter(item => item.system.aux === zone).length)})
        ]));
    }

    //Prepares all items associated with the environment sheets
    _prepareEnvironmentItems(sheetData) {
        const actorData = sheetData.actor
        const twists = [];
        const minionForms = [];
        const heroMinions = [];

        for (let i of sheetData.items) {
            i.img = i.img;
            if (i.type === "environmentTwist") {
                twists.push(i);
            };
            if (i.type === "heroMinion") {
                heroMinions.push(i)
            };
            if (i.type === "minionForm") {
                minionForms.push(i)
            };
        }

        actorData.heroMinion = heroMinions;
        actorData.minionForm = minionForms;
        actorData.environmentTwist = twists;
    }

    _prepareMinionItems(sheetData) {
        const actorData = sheetData.actor;
        const heroMinions = [];
        const minionForms = [];

        for (let i of sheetData.items) {
            i.img = i.img;
            if (i.type === "heroMinion") {
                heroMinions.push(i)
            };
            if (i.type === "minionForm") {
                minionForms.push(i)
            };
        }

        actorData.heroMinion = heroMinions;
        actorData.minionForm = minionForms;
    }

    getNextMinionIndex(group = 1, minionName = null) {
        let minions = this.object.heroMinion;
        let names = [];
        let highestIndex = 0;

        for (let i = 0; i < minions.length; i++) {
            let curname = minions[i].name;
            let curindex;
            let minionPrefix = game.i18n.localize("SCRPG.sheet.newMinion");

            if (minionName) {
                minionPrefix = minionName;
            }

            // Only check index if name starts with the minionPrefix
            if (curname.startsWith(minionPrefix)) {
                let curNamePostfix = curname.substring(minionPrefix.length);
                curindex = parseInt(curNamePostfix);
            }

            //Update highestindex
            if (!isNaN(curindex) && curindex > highestIndex) { highestIndex = curindex; }
        }

        return highestIndex + 1;
    }

    /* -------------------------------------------- */
    /*  Event Listeners and Handlers
    /* -------------------------------------------- */

    _disableFields(form) {
        super._disableFields(form);
        for (const arrow of form.querySelectorAll("[data-collection-available]")) arrow.disabled = false;
    }

    _prepareHeroCollections() {
        const {collections, collectionsUsed, collectionPages = []} = this.actor.system;
        const total = collectionPages.length + 1;
        const page = Math.max(0, Math.min(this._collectionsPage ?? 0, total - 1));
        const {names, used} = page ? collectionPages[page - 1] : {names:collections, used:collectionsUsed};
        return {
            page, total, displayPage:page + 1, previous:page > 0, next:page < total - 1,
            canEdit:this.isEditable && this.actor.isOwner,
            rows:["one","two","three","four","five","six"].map((key, index) => ({
                key, slot:index + 1, name:names?.[key] ?? "", used:used?.[key] ?? false,
                namePath:page ? null : "system.collections." + key,
                usedPath:page ? null : "system.collectionsUsed." + key
            }))
        };
    }

    _queueCollectionWrite(callback) {
        this._collectionWrites = (this._collectionWrites ?? Promise.resolve()).then(callback).catch(error => {
            ui.notifications.warn(error.message ?? String(error));
        });
        return this._collectionWrites;
    }

    _onCollectionChange(event) {
        if (!this.isEditable || !this.actor.isOwner) return;
        const input = event.currentTarget;
        const {collectionKey:key, collectionField:field} = input.dataset;
        const page = Number(input.closest("[data-collection-page]").dataset.collectionPage);
        if (!["names","used"].includes(field) || !["one","two","three","four","five","six"].includes(key)) return;
        const value = field === "used" ? input.checked : input.value;
        return this._queueCollectionWrite(() => {
            if (page === 0) {
                const path = field === "used" ? "collectionsUsed" : "collections";
                return this.actor.update({["system." + path + "." + key]:value},{render:false});
            }
            const pages = this.actor.system.collectionPages.map(row => ({names:{...row.names},used:{...row.used}}));
            if (!pages[page - 1]) return;
            pages[page - 1][field][key] = value;
            return this.actor.update({"system.collectionPages":pages},{render:false});
        });
    }

    _onCollectionPage(event) {
        event.preventDefault();
        const action = event.currentTarget.dataset.collectionNav;
        return this._queueCollectionWrite(async () => {
            const current = this._prepareHeroCollections();
            if (action === "add" && current.canEdit && !current.next) {
                if (!current.rows.every(row => row.name.trim())) {
                    ui.notifications.warn("Fill all six Collections on this page before adding another.");
                    return;
                }
                const blankPage = {
                    names:Object.fromEntries(current.rows.map(row => [row.key,""])),
                    used:Object.fromEntries(current.rows.map(row => [row.key,false]))
                };
                await this.actor.update({"system.collectionPages":[...(this.actor.system.collectionPages ?? []), blankPage]},{render:false});
                this._collectionsPage = current.page + 1;
            } else if (action === "previous" && current.previous) {
                this._collectionsPage = current.page - 1;
            } else if (action === "next" && current.next) {
                this._collectionsPage = current.page + 1;
            } else return;
            this.render(false);
        });
    }

    _onChangeInput(event) {
        if (event.target?.matches?.("[data-summon-link-ability], [data-collection-field], [data-scrpg-local]")) return;
        return super._onChangeInput(event);
    }

    _onBookCostumeClick(event) {
        if (!this.isEditable || !this.actor.isOwner || event.target.closest("a,button")) return;
        const view = event.currentTarget;
        const editor = view.closest("prose-mirror.inactive");
        const button = editor?.querySelector("button.toggle:not(:disabled)");
        if (!button || editor.open || !view.ownerDocument.getSelection()?.isCollapsed) return;
        editor.addEventListener("open", () => editor.focus(), {once: true});
        // Match the native pencil toggle, without blocking links in the displayed copy.
        editor.open = true;
    }

    _closeBookDiePicker(picker, {restoreFocus = false} = {}) {
        if (!picker?.open) return;
        picker.open = false;
        if (restoreFocus) picker.querySelector("summary")?.focus();
    }

    async _updateBookStatusDie(zone, die) {
        const system = this.actor.system;
        if (system.dividedStatus || !["green", "yellow", "red"].includes(zone) || system.statusDie[zone] === die) return;
        const statusDie = {...system.statusDie, [zone]: die};
        const update = scene.sceneStatusUpdate({
            wounds: system.wounds, health: system.health, statusDie,
            dividedStatus: system.dividedStatus, civilianMode: system.civilianMode
        }, system.scene);
        delete update["system.scene"];
        return this.actor.update({[`system.statusDie.${zone}`]: die, ...update});
    }

    async _updateDividedStatusDie(key, die) {
        const system=this.actor.system;
        if (!system.dividedStatus || !["green","yellow","red","civilianGreen","civilianYellow","civilianRed"].includes(key)
            || system.statusDie[key]===die) return;
        const statusDie={...system.statusDie,[key]:die};
        const update=scene.sceneStatusUpdate({
            wounds:system.wounds,health:system.health,statusDie,
            dividedStatus:true,civilianMode:system.civilianMode
        },system.scene);
        delete update["system.scene"];
        return this.actor.update({["system.statusDie."+key]:die,...update});
    }

    async _updateBookTraitDie(id, die) {
        const item = this.actor.items.get(id);
        if (!item || !["power", "quality"].includes(item.type) || item.system.dieType === die) return;
        await item.update({"system.dieType": die});
        // If already selected, editing the rating must not toggle the roll slot
        // or leave the combined roll reading the previous die.
        const slot = {power: "first", quality: "second"}[item.system.selected];
        if (slot) await this.actor.update({[`system.${slot}Die`]: die});
    }

    async _onBookDieChoice(event) {
        if (this.actor.type !== "hero" || !this.isEditable || !this.actor.isOwner) return;
        const {bookDie, bookZone, bookItemId, bookStatusKey} = event.currentTarget.dataset;
        if (!Object.hasOwn(CONFIG.SCRPG.dieTypes, bookDie)) return;
        this._closeBookDiePicker(event.currentTarget.closest("details"), {restoreFocus:true});
        try {
            if (bookStatusKey) await this._updateDividedStatusDie(bookStatusKey,bookDie);
            else if (bookZone) await this._updateBookStatusDie(bookZone, bookDie);
            else if (bookItemId) await this._updateBookTraitDie(bookItemId, bookDie);
        } catch (error) {
            console.error("SCRPG | Die rating update failed", error);
            ui.notifications.error(game.i18n.localize("SCRPG.heroSheet.dieUpdateFailed"));
        }
    }

    activateListeners(html) {
        bindHeroSidekicks(this,html);
        if (this.actor.type==="hero") html.find("[data-create-hero-summon]").on("click",event=>{
            event.preventDefault();
            void createHeroSummon(this).catch(error=>ui.notifications.warn(error.message));
        });
        bindHeroCreationSheet(this,html,openHeroCreationWizard);
        if (this.actor.type==="hero") {
            bindDividedAuxFilters(html);
            bindDividedControls(this,html);
            bindPowerlessControls(this,html);
            html.find("[data-hero-open-aux-combat]").on("click",event=>{
                event.preventDefault();
                this.activateTab("auxiliary",{group:"primary"});
            });
        }
        html.find("[data-collection-field]").on("change", this._onCollectionChange.bind(this));
        html.find("[data-collection-nav]").on("click", this._onCollectionPage.bind(this));
        if (this.actor.type==="scene") {
            bindEncounterRoster(this,html);
            if (this.isEditable) {
                html.find("[data-scene-initiative-command]").on("click",event=>{
                    event.preventDefault();
                    void this.useSceneInitiative(event.currentTarget)
                        .catch(error=>ui.notifications.warn(error.message));
                });
                html.find("[data-scene-initiative-id]").on("contextmenu",event=>{
                    event.preventDefault();
                    const id=event.currentTarget.dataset.sceneInitiativeId;
                    void this.removeSceneParticipant(id,true).catch(error=>ui.notifications.warn(error.message));
                });
            }
        }
        html.find("[data-scrpg-inline-dice]").each((_i, element) =>
            decorateAbilityText(element, this.actor, this.actor.items.get(element.closest("[data-item-id]")?.dataset.itemId)));
        html.on("click", "[data-book-die]", this._onBookDieChoice.bind(this));
        html.on("click", ".scrpg-book-die-picker summary", event => {
            const own = event.currentTarget.closest("details");
            html.find(".scrpg-book-die-picker[open]").each((_i, picker) => {
                if (picker !== own) this._closeBookDiePicker(picker);
            });
        });
        html.on("focusout", ".scrpg-book-die-picker", event => {
            if (!event.currentTarget.contains(event.relatedTarget)) this._closeBookDiePicker(event.currentTarget);
        });
        html.on("keydown", ".scrpg-book-die-picker", event => {
            if (event.key !== "Escape" || !event.currentTarget.open) return;
            event.preventDefault();
            event.stopPropagation();
            this._closeBookDiePicker(event.currentTarget, {restoreFocus:true});
        });
        html.on("click", ".scrpg-book-costume prose-mirror.inactive .editor-content", this._onBookCostumeClick.bind(this));
        html.find("[data-open-summon-link]").on("click", event => {
            const id = event.currentTarget.dataset.openSummonLink;
            const listed = normalizeSummonLinks(this.actor.getFlag("scrpg", SUMMON_LINK_FLAG)).some(row => row.actorId === id);
            const npc = game.actors.get(id);
            if (listed && npc?.visible && LINKABLE_MINION_TYPES.includes(npc.type)) npc.sheet?.render(true);
        });
        if (this.isEditable && this.actor.isOwner) {
            html.find("[data-remove-summon-link]").on("click", event => {
                const id = event.currentTarget.dataset.removeSummonLink;
                void this._queueSummonLinkWrite(() => removeSummonLink(this.actor, id));
            });
            html.find("[data-summon-link-ability]").on("change", event => {
                const input = event.currentTarget;
                const id = input.dataset.summonLinkAbility;
                const value = input.value;
                void this._queueSummonLinkWrite(() => assignSummonAbility(this.actor, id, value));
            });
        }

        if (this.actor.isOwner) {

            const managedItems = ".ability-item, .power-item, .quality-item, .villain-status-item, .mod-item, .environmentTwist-item, .heroMinion-item, .minionForm-item";
            html.on("contextmenu", managedItems, this._onManageItem.bind(this));
            html.find(".item-manage").click(this._onManageItem.bind(this));

            //item creation
            html.find(".item-create").click(this._onItemCreate.bind(this));
            //item deletion
            html.find(".item-delete").click(this._onItemDelete.bind(this));
            //item edit
            html.find(".item-edit").click(this._onItemEdit.bind(this));
            //edit items on character sheet
            html.find(".inline-edit").change(this._onItemEditInline.bind(this))
            //set power to main roll
            html.find(".set-power").click(this._onSetPower.bind(this));
            //set quality to main roll
            html.find(".set-quality").click(this._onSetQuality.bind(this));
            //set villain status to main roll
            html.find(".set-villain-status").click(this._onSetVillainStatus.bind(this));
            //roll set power, quality and status
            html.find(".make-roll").click(this._onMakeRoll.bind(this));
            html.find("[data-hero-effect-roll]").click(event => {
                void this._onCombatEffectRoll(event).catch(error=>ui.notifications.warn(error.message ?? error));
            });
            html.find("[data-hero-create-inherent-boost]").click(event=>{
                event.preventDefault();
                if (!this.isEditable || !this.actor.isOwner) return;
                const button=event.currentTarget;
                const item=this.actor.items.get(button.closest(".item")?.dataset.itemId);
                void createInherentBoost(this.actor,item).then(result=>{
                    if (result.reason==="powerless") ui.notifications.warn(POWERLESS_NOTICE);
                    else if (result.reason==="hasBonus") ui.notifications.info("This Ability only creates a Boost if you have no bonuses.");
                    else if (result.created) ui.notifications.info(item.name+" +"+result.amount+" added to Available Bonuses.");
                }).catch(error=>ui.notifications.warn(error.message??error));
            });
            bindCombatEffectDrop(this,html);
            //roll just power die
            html.find(".roll-power").click(this._onRollPower.bind(this));
            //roll just quality die
            html.find(".roll-quality").click(this._onRollQuality.bind(this));
            //roll just status die
            html.find(".roll-status").click(this._onRollStatus.bind(this));
            //update health ranges after max health update
            html.find(".max-update").change(this._onMaxUpdate.bind(this));
            html.find(".hero-damage-toggle").click(this._onHeroDamageMode.bind(this));
            //update status when health changed
            html.find(".health-update").change(this._onHealthUpdate.bind(this));
            //update status if status die type changed
            html.find(".status-die-update").focusout(this._onStatusDieUpdate.bind(this));
            //update status if scene changes
            html.find(".scene-update").focusout(this._onSceneUpdate.bind(this));
            //create new ability
            html.find(".add-ability").click(this._onAddAbility.bind(this));
            //expand first green mode/form
            html.find(".show-green1").click(this._onShowGreen1.bind(this));
            //expand second green mode/form
            html.find(".show-green2").click(this._onShowGreen2.bind(this));
            //expand first yellow mode/form
            html.find(".show-yellow1").click(this._onShowYellow1.bind(this));
            //expand second yellow mode/form
            html.find(".show-yellow2").click(this._onShowYellow2.bind(this));
            //expand red mode/form
            html.find(".show-red1").click(this._onShowRed1.bind(this));
            //Set mode/form
            html.find(".set-mode").click(this._onSetMode.bind(this));
            //Set mode/form
            html.find(".change-mode").change(this._onChangeMode.bind(this));
            //Turns on/off modular archetype for character
            html.find(".set-modular").click(this._onSetModular.bind(this));
            //Turns off powerless
            html.find(".set-powerless").click(this._onSetPowerless.bind(this));
            //Turns on/off formchanger archetype for character
            html.find(".set-formchanger").click(this._onSetFormChanger.bind(this));
            //Turns on/off divided
            html.find(".set-divided").click(this._onSetDivided.bind(this));
            //Turns on divided psyche powered mode and turns off civilian mode
            html.find(".set-powered").click(this._onSetPowered.bind(this));
            //Turns on divided psyche civilian mode and turns off powered mode
            html.find(".set-civilian").click(this._onSetCivilian.bind(this));
            //expand default mode/form
            html.find(".show-main").click(this._onShowMain.bind(this));
            //create new power
            html.find(".create-twist").click(this._onCreateTwist.bind(this));
            //roll minnion
            html.find(".roll-minion").click(this._onRollMinion.bind(this));
            //downgrade minion
            html.find(".downgrade-minion").click(this._onDowngradeMinion.bind(this));
            //upgrade minion
            html.find(".upgrade-minion").click(this._onUpgradeMinion.bind(this));
            //create mod
            html.find(".create-mod").click(this._onCreateMod.bind(this));
            //push ability to chat
            html.find(".roll-item").click(this._onRollItem.bind(this));
            const outHandlers={roll:()=>rollHeroOut(this.actor),post:()=>postHeroOut(this.actor),bind:()=>bindOutTraits(this.actor)};
            html.find("[data-hero-out-action]").click(event=>{
                event.preventDefault();
                const button=event.currentTarget;
                if (!this.isEditable || !this.actor.isOwner || button.disabled) return;
                const run=outHandlers[button.dataset.heroOutAction];
                if (typeof run!=="function") return;
                button.disabled=true;
                void run().catch(error=>ui.notifications.warn(error.message??error)).finally(()=>{button.disabled=false;});
            });
            //Select the current Scene status
            html.find(".set-scene").click(this._onSetScene.bind(this));
            //Change the number of elements in a scene
            html.find(".update-scene").change(this._onUpdateScene.bind(this));
            //Set Scene Tracker to standard settings
            html.find(".scene-tracker-setting").click(this._onSceneTrackerSetting.bind(this));

            //Open and closes Scene tracker options
            html.find(".scene-options").click(this._onSceneOptions.bind(this));
            //Displays Scene in Chat
            html.find(".display-scene").click(this._onDisplayScene.bind(this));
            //mod select
            html.find(".mod-select").click(this._onModSelect.bind(this));
            html.find("[data-mod-add-all]").click(async event => {
                if (!this.isEditable || !this.actor.isOwner || this.actor.type !== "hero") return;
                const sign = Number(event.currentTarget.dataset.modAddAll);
                const updates = heroAddAllModifierUpdates([...this.actor.items],sign);
                if (updates.length) await this.actor.updateEmbeddedDocuments("Item",updates);
            });
            //DeleteAll
            html.find(".delete-all").click(this._onDeleteAll.bind(this));
            //Deletes all minions
            html.find(".delete-all-minions").click(this._onDeleteAllMinions.bind(this));

            //Increases player health by 1 and then updates status
            html.find(".increase-health").click(this._onIncreaseHealth.bind(this));
            //Decreases player health by 1 and then updates status
            html.find(".decrease-health").click(this._onDecreaseHealth.bind(this));
            //Roll all minions
            html.find(".roll-all-minions").click(this._onRollAllMinions.bind(this));
        }

        super.activateListeners(html);
        if (this.actor.type === "environment") bindEnvironmentSheet(this,html,dice);
    }

    //checks item type and creates new item of that type
    _onItemCreate(event) {
        event.preventDefault();
        let element = event.currentTarget;
        let action = "all"
        let dieType = "d4";
        let itemData = null;
        var aux = "main";
        var group = 1;
        let minionName = "";

        switch (element.dataset.type) {
            case "power":
                if (element.dataset.aux) {
                    aux = element.dataset.aux;
                }
                itemData = {
                    name: game.i18n.localize("SCRPG.sheet.newItem"),
                    type: element.dataset.type,
                    "system.aux": aux
                }
                break;
            case "heroMinion":
                if (element.dataset.group) {
                    group = parseInt(element.dataset.group);
                    switch (group) {
                        case 1: minionName = this.actor.system.groupName.one
                            break
                        case 2: minionName = this.actor.system.groupName.two
                            break
                        case 3: minionName = this.actor.system.groupName.three
                            break
                        case 4: minionName = this.actor.system.groupName.four
                            break
                        case 5: minionName = this.actor.system.groupName.five
                            break
                        case 6: minionName = this.actor.system.groupName.six
                            break
                        case 7: minionName = this.actor.system.groupName.seven
                            break
                        case 8: minionName = this.actor.system.groupName.eight
                            break
                        case 9: minionName = this.actor.system.groupName.nine
                            break
                        case 10: minionName = this.actor.system.groupName.ten
                            break
                    }
                    if (minionName == "") {
                        minionName = game.i18n.localize("SCRPG.sheet.newMinion")
                    }
                }
                if (this.actor.type == "hero") {
                    action = "attack";
                }
                if (element.dataset.dietype) {
                    dieType = element.dataset.dietype
                }
                if (this.actor.type == "minion") {
                    itemData = {
                        name: minionName + " " + this.getNextMinionIndex(1, minionName),
                        type: element.dataset.type,
                        "system.action": action,
                        "system.group": group,
                        "system.dieType": dieType
                    };
                } else {
                    itemData = {
                        name: game.i18n.localize("SCRPG.sheet.newMinion") + " " + this.getNextMinionIndex(),
                        type: element.dataset.type,
                        "system.action": action,
                        "system.group": group
                    };
                }
                break;
            case "minionForm":
                if (element.dataset.group) {
                    group = parseInt(element.dataset.group);
                }
                itemData = {
                    name: game.i18n.localize("SCRPG.sheet.newItem"),
                    type: element.dataset.type,
                    "system.group": group
                }
                break;
            default:
                itemData = {
                    name: game.i18n.localize("SCRPG.sheet.newItem"),
                    type: element.dataset.type
                };
        }

        return this.actor.createEmbeddedDocuments("Item", [itemData]);
    }

    async _onCombatEffectRoll(event) {
        event.preventDefault();
        if (!this.isEditable || !this.actor.isOwner || this.actor.type !== "hero") return;
        const button = event.currentTarget;
        const basicAction = button.dataset.heroEffectRoll;
        if (BASIC_ACTIONS.includes(basicAction)) {
            const pool = basicDividedPool(this.actor);
            if (!pool) return;
            return dice.TaskCheck(this.actor,{...pool,basicAction,flavor:"Basic Action: " + basicAction});
        }
        const item = this.actor.items.get(button.closest(".item")?.dataset.itemId);
        if (item?.type!=="ability" || item.system.type !== "A") return;
        if (!powerlessAbilityAllowed(this.actor,item)) return ui.notifications.warn(POWERLESS_NOTICE);
        const fingerprint=abilityAutomationFingerprint(item);
        const plan = abilityAutomationPlan(item,parseAbilityEffects);
        const effectKinds=[...new Set([...effectKindsForAbility(item),...(plan?.effects ?? []).map(effect=>effect.kind)])];
        if (this._rollingAbility) return;
        this._rollingAbility=true;
        try {
            const form = heroCurrentFormPool(this.actor);
            const pool = plan && plan.die!=="pool" ? await singleAbilityPool(this.actor,item,plan,()=>heroCurrentFormPool(this.actor))
                : form ? await boundHeroFormPool(this.actor,item,form,plan) : await boundAbilityPool(this.actor,item,null,plan);
            if (!pool || plan && !pool.abilityPlan) return;
            if (!powerlessAbilityAllowed(this.actor,item)) return ui.notifications.warn(POWERLESS_NOTICE);
            if (this.actor.items.get(item.id)!==item || abilityAutomationFingerprint(item)!==fingerprint) {
                return ui.notifications.warn("The Ability changed while you chose the dice. Try the roll again.");
            }
            return await dice.TaskCheck(this.actor,{...pool,effectKinds,effectLabel:item.name,abilityItem:item,
                flavor:foundry.utils.escapeHTML(item.name)});
        } finally { this._rollingAbility=false; }
    }

    //Rolls an item into the chat
    _onRollItem(event) {
        event.preventDefault();
        let element = event.currentTarget;
        let itemId = element.closest(".item").dataset.itemId;
        let item = this.actor.items.get(itemId);

        dice.ItemRoll(item);
    }

    _managedItem(id) {
        if (!id || !this.isEditable || !this.actor.isOwner) return null;
        return this.actor.items.get(id) ?? null;
    }

    async _onManageItem(event) {
        if (event.type === "contextmenu" && event.target?.closest("input, textarea, select, [contenteditable]")) return;
        const id = event.currentTarget.closest(".item")?.dataset.itemId;
        const item = this._managedItem(id);
        if (!item) return;
        event.preventDefault();
        event.stopPropagation();
        if (this._itemActionsOpen) return;
        this._itemActionsOpen = true;
        try {
            const action = await foundry.applications.api.DialogV2.wait({
                window: {title:"Item Actions"},
                content: "<p><strong>" + foundry.utils.escapeHTML(item.name) + "</strong></p>",
                buttons: [
                    {action:"edit", label:"Edit", icon:"fa-solid fa-pen"},
                    ...(describeAbilityBindings(this.actor,item).length ? [{action:"rebind",label:"Rebind Traits",icon:"fa-solid fa-link"}] : []),
                    {action:"delete", label:"Delete…", icon:"fa-solid fa-trash"},
                    {action:"cancel", label:"Cancel", type:"button", default:true}
                ]
            });
            if (action === "edit") this._openManagedItem(id);
            if (action === "rebind") await rebindOwnedAbility(this.actor,item);
            if (action === "delete") await this._confirmItemDelete(id);
        } finally { this._itemActionsOpen = false; }
    }

    _openManagedItem(id) {
        const item = this._managedItem(id);
        return item?.sheet?.render(item.sheet.isV2 ? {force:true} : true);
    }

    async _confirmItemDelete(id) {
        const item = this._managedItem(id);
        if (!item || this._itemDeleteOpen) return;
        this._itemDeleteOpen = true;
        try {
            const name = foundry.utils.escapeHTML(item.name);
            const confirmed = await foundry.applications.api.DialogV2.confirm({
                window: {title:"Delete item?"},
                content: "<p>Remove <strong>" + name + "</strong> from this sheet? The compendium original is not changed.</p>",
                yes: {label:"Delete"}, no:{label:"Cancel"}
            });
            if (confirmed && this._managedItem(id)) return await this.actor.deleteEmbeddedDocuments("Item", [id]);
        } finally { this._itemDeleteOpen = false; }
    }

    _onItemDelete(event) {
        event.preventDefault();
        return this._confirmItemDelete(event.currentTarget.closest(".item")?.dataset.itemId);
    }

    //deletes all
    async _onDeleteAll(event) {
        event.preventDefault();
        let element = event.currentTarget;
        let itemsId = this.actor.items.filter(it => it.type == element.dataset.type).map(m => m._id);
        let content = ""

        switch (element.dataset.type) {
            case "mod":
                content = "<p>Are you sure you want to delete all Bonuses and Penalties?</p>"
                break
            case "heroMinion":
                content = "<p>Are you sure you want to delete all Minions?</p>"
                break
            case "initiativeActor":
                content = "<p>Are you sure you want to clear the Initiative Tracker?</p>"
                break
        }

        if (!itemsId.length || !await foundry.applications.api.DialogV2.confirm({
            window: {title: "Delete"}, content, rejectClose: false
        })) return;
        return this.actor.deleteEmbeddedDocuments("Item", itemsId);
    }

    //deletes all minions in a group
    async _onDeleteAllMinions(event) {
        event.preventDefault();
        let element = event.currentTarget;
        let itemsId = this.actor.items.filter(it => it.type == element.dataset.type && it.system.group == parseInt(element.dataset.group)).map(m => m._id);
        console.log(itemsId)
        let content = ""

        content = "<p>Are you sure you want to delete all Minions in this group?</p>"

        if (!itemsId.length || !await foundry.applications.api.DialogV2.confirm({
            window: {title: "Delete"}, content, rejectClose: false
        })) return;
        return this.actor.deleteEmbeddedDocuments("Item", itemsId);
    }

    _onItemEdit(event) {
        event.preventDefault();
        return this._openManagedItem(event.currentTarget.closest(".item")?.dataset.itemId);
    }

    //edit items on character sheet
    _onItemEditInline(event) {
        event.preventDefault();
        let element = event.currentTarget;
        let itemId = element.closest(".item").dataset.itemId;
        let item = this.actor.items.get(itemId);
        let field = element.dataset.field;

        return item.update({ [field]: element.value })
    }

    //Assigns power to main roll
    _onSetPower(event) {
        event.preventDefault();
        let element = event.currentTarget;
        let itemId = element.closest(".item").dataset.itemId;
        let item = this.actor.items.get(itemId);
        let itemSelected = item.system.selected
        let otherPowers = [];

        if (itemSelected == "power") {
            this.actor.update({ "system.firstDie": "d4" });
            this.actor.update({ "system.firstDieName": game.i18n.localize("SCRPG.sheet.newItem") });
            item.update({ "system.selected": null });
        } else {
            if (itemSelected == "quality") {
                this.actor.update({ "system.secondDie": "d4" });
                this.actor.update({ "system.secondDieName": game.i18n.localize("SCRPG.sheet.newItem") });
            }
            this.actor.update({ "system.firstDie": item.system.dieType });
            this.actor.update({ "system.firstDieName": item.name });
            item.update({ "system.selected": "power" });
            if (this.actor.system.civilianMode) {
                otherPowers = this.actor.items.filter(it => (it.type == "quality" && it.key != itemId && it.system.selected != "quality") || it.type == "power");
            } else {
                otherPowers = this.actor.items.filter(it => it.type == "power" && it.key != itemId && it.system.selected != "quality");
            }
            otherPowers.forEach(oe => oe.update({ 'system.selected': null }));
        }
    }

    //Assigns quality to main roll
    _onSetQuality(event) {
        event.preventDefault();
        let element = event.currentTarget;
        let itemId = element.closest(".item").dataset.itemId;
        let item = this.actor.items.get(itemId);
        let itemSelected = item.system.selected
        let otherPowers = [];

        if (itemSelected == "quality") {
            this.actor.update({ "system.secondDie": "d4" });
            this.actor.update({ "system.secondDieName": game.i18n.localize("SCRPG.sheet.newItem") });
            item.update({ "system.selected": null });
        } else {
            if (itemSelected == "power") {
                this.actor.update({ "system.firstDie": "d4" });
                this.actor.update({ "system.firstDieName": game.i18n.localize("SCRPG.sheet.newItem") });
            }
            this.actor.update({ "system.secondDie": item.system.dieType });
            this.actor.update({ "system.secondDieName": item.name });
            item.update({ "system.selected": "quality" });
            if (this.actor.system.poweredMode) {
                otherPowers = this.actor.items.filter(it => (it.type == "power" && it.key != itemId && it.system.selected != "power") || it.type == "quality");
            } else {
                otherPowers = this.actor.items.filter(it => it.type == "quality" && it.key != itemId && it.system.selected != "power");
            }
            otherPowers.forEach(oe => oe.update({ 'system.selected': null }));
        }

    }

    //Assigns villain status to main roll
    _onSetVillainStatus(event) {
        event.preventDefault();
        let element = event.currentTarget;
        let itemId = element.closest(".item").dataset.itemId;
        let item = this.actor.items.get(itemId);
        let itemSelected = item.system.selected

        if (itemSelected) {
            this.actor.update({ "system.thirdDie": "d4" });
            this.actor.update({ "system.thirdDieName": game.i18n.localize("SCRPG.sheet.newItem") });
            item.update({ "system.selected": false });
        } else {
            //system.secondDie represents the die that will be used in the main roll for quality
            let otherPowers = [];
            this.actor.update({ "system.thirdDie": item.system.dieType });
            this.actor.update({ "system.thirdDieName": item.name });
            item.update({ "system.selected": true });
            otherPowers = this.actor.items.filter(it => it.type == "villainStatus" && it.key != itemId);
            otherPowers.forEach(oe => oe.update({ 'system.selected': false }));
        }
    }

    // Reduces the minion die one type
    _onDowngradeMinion(event) {
        event.preventDefault();
        let element = event.currentTarget;
        let itemId = element.closest(".item").dataset.itemId;
        let item = this.actor.items.get(itemId);
        let dieNum = parseInt(item.system.dieType.match(/[0-9]+/g)[0]);
        if (dieNum > 4) {
            dieNum -= 2;
        }
        let dieType = "d" + dieNum;
        item.update({ "system.dieType": dieType });
    }

    // Increases the minion die one type
    _onUpgradeMinion(event) {
        event.preventDefault();
        let element = event.currentTarget;
        let itemId = element.closest(".item").dataset.itemId;
        let item = this.actor.items.get(itemId);
        let dieNum = parseInt(item.system.dieType.match(/[0-9]+/g)[0]);
        if (dieNum < 12) {
            dieNum += 2;
        }
        let dieType = "d" + dieNum;
        item.update({ "system.dieType": dieType });
    }

    //Rolls currently assigned power, quality and status
    _onMakeRoll(event) {
        event.preventDefault();
        let actor = this.actor;
        const pool = basicDividedPool(actor);
        if (!pool) return;
        return dice.TaskCheck(actor,Object.keys(pool).length ? pool : null);
    }

    //Rolls just the power die
    _onRollPower(event) {
        event.preventDefault();
        if (isPowerlessMode(this.actor)) {
            const power=powerlessSelectedPower(this.actor);
            if (!power) return ui.notifications.warn("Choose a configured Powerless Mode Power before rolling.");
            return dice.SingleCheck(power.die,"power",power.name,this.actor);
        }
        //dice type and name of power
        let roll = this.actor.system.firstDie;
        let rollType = "power";
        let actor = this.actor
        if (this.actor.system.civilianMode == true) {
            rollType = "quality";
        };
        let rollName = this.actor.system.firstDieName;
        return dice.SingleCheck(roll, rollType, rollName, actor);
    }

    //Rolls just the quality die
    _onRollQuality(event) {
        event.preventDefault();
        //dice type and name of quality
        let roll = this.actor.system.secondDie;
        let rollType = "quality";
        let actor = this.actor
        if (this.actor.system.poweredMode == true) {
            rollType = "power";
        };
        let rollName = this.actor.system.secondDieName;
        return dice.SingleCheck(roll, rollType, rollName, actor);
    }

    //Rolls just the status die
    _onRollStatus(event) {
        event.preventDefault();
        //dice type and name of status
        let roll = this.actor.system.thirdDie;
        let rollType = "status";
        let rollName = this.actor.system.thirdDieName;
        let actor = this.actor
        return dice.SingleCheck(roll, rollType, rollName, actor);
    }

    // Rolls the minion die
    _onRollMinion(event) {
        event.preventDefault();
        let element = event.currentTarget;
        let itemId = element.closest(".item").dataset.itemId;
        let item = this.actor.items.get(itemId);
        let rollName = item.name;
        let rollType = "minion";
        let roll = item.system.dieType;
        let actor = this.actor;

        return dice.SingleCheck(roll, rollType, rollName, actor);
    }

    _onRollAllMinions(event) {
        event.preventDefault;
        let element = event.currentTarget;
        let actor = this.actor;

        return dice.RollAllMinions(actor, element.dataset.group);
    }

    _onHeroDamageMode(event) {
        event.preventDefault();
        return this.actor.update({"system.ascendingDamage": !this.actor.system.ascendingDamage});
    }

    _onMaxUpdate(event) {
        event.preventDefault();
        const input = event.currentTarget;
        const {wounds, health} = this.actor.system;
        const max = this._readHeroVital(input, wounds.max);
        if (max === null || max === wounds.max) return;
        const ranges = {
            40: [30, 29, 15, 14],
            39: [30, 29, 15, 14],
            38: [29, 28, 14, 13],
            37: [29, 28, 14, 13],
            36: [28, 27, 14, 13],
            35: [27, 26, 13, 12],
            34: [26, 25, 13, 12],
            33: [26, 25, 13, 12],
            32: [25, 24, 12, 11],
            31: [24, 23, 12, 11],
            30: [23, 22, 12, 11],
            29: [23, 22, 11, 10],
            28: [22, 21, 11, 10],
            27: [21, 20, 11, 10],
            26: [21, 20, 10, 9],
            25: [20, 19, 10, 9],
            24: [19, 18, 10, 9],
            23: [19, 18, 9, 8],
            22: [18, 17, 9, 8],
            21: [17, 16, 9, 8],
            20: [16, 15, 8, 7],
            19: [15, 14, 8, 7],
            18: [15, 14, 8, 7],
            17: [14, 13, 7, 6]
        };
        const range = ranges[max];
        const thresholds = range ? {...health, greenLow:range[0], yellowHigh:range[1], yellowLow:range[2], redHigh:range[3]} : health;
        if (max > 0 && !range) ui.notifications.warn("No built-in Hero health ranges for this maximum. Existing thresholds were kept.");
        const value = wounds.max === 0 ? max : Math.min(max, wounds.value);
        const thresholdUpdates = range ? Object.fromEntries(
            ["greenLow", "yellowHigh", "yellowLow", "redHigh"].map(key => ["system.health." + key, thresholds[key]])
        ) : {};
        return this._writeHeroHealth(value, {"system.wounds.max":max, ...thresholdUpdates}, thresholds);
    }

    _readHeroVital(input, previous) {
        const value = Number(input.value);
        if (String(input.value).trim() && Number.isSafeInteger(value) && value >= 0) return value;
        input.value = previous;
        ui.notifications.warn("Enter a nonnegative whole number.");
        return null;
    }

    _writeHeroHealth(value, updates = {}, health = this.actor.system.health) {
        const system = this.actor.system;
        return this.actor.update({
            ...updates, "system.wounds.value":value,
            ...scene.sceneStatusUpdate({...system, wounds:{...system.wounds, value}, health}, system.scene)
        });
    }

    _onHealthUpdate(event) {
        event.preventDefault();
        const {wounds, ascendingDamage} = this.actor.system;
        const amount = this._readHeroVital(event.currentTarget, ascendingDamage ? wounds.max - wounds.value : wounds.value);
        if (amount === null) return;
        const value = ascendingDamage ? Math.max(0, wounds.max - amount) : Math.min(wounds.max, amount);
        return this._writeHeroHealth(value);
    }

    //updates status die when any status die type is changed
    _onStatusDieUpdate(event) {
        event.preventDefault();
        let health = this.actor.system.wounds.value;
        let scene = this.actor.system.scene;
        let actor = this.actor;

        status.HealthUpdate(scene, health, actor);

    }

    //updates status die when scene status is changed
    _onSceneUpdate(event) {
        event.preventDefault();
        let element = event.currentTarget;
        let health = this.actor.system.wounds.value;
        let scene = element.value;
        let actor = this.actor;

        status.HealthUpdate(scene, health, actor);
    }

    //creates a new ability
    _onAddAbility(event) {
        event.preventDefault();
        let element = event.currentTarget;
        //checks datatype of element and assigns that to the ability aux
        //aux is used to determine where the ability goes, ex in a mode/form
        var aux = "green"
        if (element.dataset.aux) {
            aux = element.dataset.aux
        }

        let itemData = {
            name: game.i18n.localize("SCRPG.sheet.newItem"),
            type: element.dataset.type,
            "system.aux": aux
        };
        // Mark authored Hero abilities without tagging a dropped or copied source.
        if (this.actor.type === "hero" && itemData.type === "ability") itemData.flags = {scrpg:{custom:true}};
        //creates new ability and assigns it to actor
        return this.actor.createEmbeddedDocuments("Item", [itemData]);
    }

    //Displays or hides first green mode/form
    _onShowGreen1(event) {
        event.preventDefault();
        let display = this.actor.system.modeDisplayed.green1;
        if (display) {
            this.actor.update({ "system.modeDisplayed.green1": false });
        } else {
            this.actor.update({ "system.modeDisplayed.green1": true });
        }
    }

    //Displays or hides second green mode/form
    _onShowGreen2(event) {
        event.preventDefault();
        let display = this.actor.system.modeDisplayed.green2;
        if (display) {
            this.actor.update({ "system.modeDisplayed.green2": false });
        } else {
            this.actor.update({ "system.modeDisplayed.green2": true });
        }
    }

    //Displays or hides first yellow mode/form
    _onShowYellow1(event) {
        event.preventDefault();
        let display = this.actor.system.modeDisplayed.yellow1;
        if (display) {
            this.actor.update({ "system.modeDisplayed.yellow1": false });
        } else {
            this.actor.update({ "system.modeDisplayed.yellow1": true });
        }
    }

    //Displays or hides second yellow mode/form
    _onShowYellow2(event) {
        event.preventDefault();
        let display = this.actor.system.modeDisplayed.yellow2;
        if (display) {
            this.actor.update({ "system.modeDisplayed.yellow2": false });
        } else {
            this.actor.update({ "system.modeDisplayed.yellow2": true });
        }
    }

    //Displays or hides red mode/form
    _onShowRed1(event) {
        event.preventDefault();
        let display = this.actor.system.modeDisplayed.red1;
        if (display) {
            this.actor.update({ "system.modeDisplayed.red1": false });
        } else {
            this.actor.update({ "system.modeDisplayed.red1": true });
        }
    }

    //Applies the selected mode/form to the character
    _onSetMode(event) {
        event.preventDefault();
        let element = event.currentTarget;
        let powers = [];
        const keepPower=preserveDefaultPowerSelection(this.actor,element.dataset.aux);
        this.actor.update({ "system.mode": element.dataset.aux });
        if (keepPower) return;
        powers = this.actor.items.filter(it => it.type == "power");
        powers.forEach(oe => oe.update({ 'system.selected': false }));
        this.actor.update({ "system.firstDie": "d4" });
        this.actor.update({ "system.firstDieName": game.i18n.localize("SCRPG.sheet.newItem") });
    }

    _onChangeMode(event) {
        if (preserveDefaultPowerSelection(this.actor,event.target.value)) return;
        let powers = [];
        powers = this.actor.items.filter(it => it.type == "power");
        powers.forEach(oe => oe.update({ 'system.selected': false }));
        this.actor.update({ "system.firstDie": "d4" });
        this.actor.update({ "system.firstDieName": game.i18n.localize("SCRPG.sheet.newItem") });
    }

    //Turns on and off modular
    //Disables formchanger if modular active
    _onSetModular(event) {
        if (this.actor.system.modular == true) {
            this.actor.update({ "system.mode": "main" });
            this.actor.update({ "system.modeDisplayed.green1": false });
            this.actor.update({ "system.modeDisplayed.green2": false });
            this.actor.update({ "system.modeDisplayed.yellow1": false });
            this.actor.update({ "system.modeDisplayed.yellow2": false });
            this.actor.update({ "system.modeDisplayed.red1": false });
        } else {
            this.actor.update({ "system.powerless": false });
            this.actor.update({ "system.formchanger": false });
            this.actor.update({ "system.divided": false })
            this.actor.update({ "system.dividedPsyche": false })
            this.actor.update({ "system.dividedStatus": false })
            this.actor.update({ "system.poweredMode": false })
            this.actor.update({ "system.civilianMode": false })
            this.actor.update({ "system.mode": "main" });
        }
    }

    _onSetPowerless(event) {
        if (this.actor.system.powerless == true) {
            this.actor.update({ "system.mode": "main" })
        }
    }

    //Turns on and off formchanger
    //Disables modular if modular active
    _onSetFormChanger(event) {
        if (this.actor.system.formchanger == true) {
            this.actor.update({ "system.mode": "main" });
            this.actor.update({ "system.modeDisplayed.green1": false });
            this.actor.update({ "system.modeDisplayed.green2": false });
            this.actor.update({ "system.modeDisplayed.yellow1": false });
        } else {
            this.actor.update({ "system.modular": false });
            this.actor.update({ "system.powerless": true });
            this.actor.update({ "system.mode": "main" });
        }
    }

    //turns on the divided psyche mode and set the mode powered
    //turns off modular mode
    _onSetDivided(event) {
        let currentStatus = this.actor.system.thirdDieName;
        let actor = this.actor
        if (this.actor.system.divided == true) {
            this.actor.update({ "system.mode": "main" });
            this.actor.update({ "system.poweredMode": false });
            this.actor.update({ "system.civilianMode": false });
            this.actor.update({ "system.dividedStatus": false });
            this.actor.update({ "system.dividedPsyche": false });
            status.DividedHealthChange(currentStatus, actor)

        } else {
            this.actor.update({ "system.modular": false });
            this.actor.update({ "system.mode": "main" });
            this.actor.update({ "system.poweredMode": true });

        }
    }

    //Turns on divided psyche powered mode and turns off civilian mode
    _onSetPowered(event) {
        let currentStatus = this.actor.system.thirdDieName;
        let actor = this.actor;
        let otherPowers = [];
        if (this.actor.system.poweredMode == true) {
            this.actor.update({ "system.civilianMode": true });
        } else {
            this.actor.update({ "system.civilianMode": false });
        }
        otherPowers = this.actor.items.filter(it => it.type == "quality");
        otherPowers.forEach(oe => oe.update({ 'system.selected': null }));
        this.actor.update({ "system.firstDie": "d4" });
        this.actor.update({ "system.firstDieName": game.i18n.localize("SCRPG.sheet.newItem") });
        this.actor.update({ "system.secondDie": "d4" });
        this.actor.update({ "system.secondDieName": game.i18n.localize("SCRPG.sheet.newItem") });
        status.DividedHealthChange(currentStatus, actor)
    }

    //Turns on divided psyche civilian mode and turns off powered mode
    _onSetCivilian(event) {
        let currentStatus = this.actor.system.thirdDieName;
        let actor = this.actor;
        let otherPowers = [];
        if (this.actor.system.civilianMode == true) {
            this.actor.update({ "system.poweredMode": true });
        } else {
            this.actor.update({ "system.poweredMode": false });
        }
        otherPowers = this.actor.items.filter(it => it.type == "power");
        otherPowers.forEach(oe => oe.update({ 'system.selected': null }));
        this.actor.update({ "system.firstDie": "d4" });
        this.actor.update({ "system.firstDieName": game.i18n.localize("SCRPG.sheet.newItem") });
        this.actor.update({ "system.secondDie": "d4" });
        this.actor.update({ "system.secondDieName": game.i18n.localize("SCRPG.sheet.newItem") });
        status.DividedHealthChange(currentStatus, actor)
    }

    //Displays or hides red mode/form
    _onShowMain(event) {
        event.preventDefault();
        let display = this.actor.system.modeDisplayed.main;
        if (display) {
            this.actor.update({ "system.modeDisplayed.main": false });
        } else {
            this.actor.update({ "system.modeDisplayed.main": true });
        }
    }

    //creates a new mod
    _onCreateMod(event) {
        event.preventDefault();
        let element = event.currentTarget;
        let named = false;
        let name = game.i18n.localize("SCRPG.sheet.newItem");
        //checks datatype of element and assigns that to the ability value
        //value is used to determine where the ability goes, ex in a mode/form
        var value = "+1"
        if (element.dataset.value) {
            value = element.dataset.value
        }

        //Tranverse up the DOM to find the input for Mod Names, then get the value via javascript (as the default value isn't updated until it is deselected)
        let InputBox = this.getInputBoxViaDOM(event);

        //Hopefully, will fix issues with blur triggering after this function is called
        InputBox.blur();

        let modNameTrueValue = InputBox.value;

        if (modNameTrueValue != "") {
            name = modNameTrueValue;
            named = modNameTrueValue !== "";
        }

        let itemData = {
            name: name,
            type: element.dataset.type,
            "system.named": named,
            "system.value": value,
            "system.persistent": this.actor.system.persistent,
            "system.exclusive": this.actor.system.exclusive
        };
        this.actor.update({ "system.persistent": false });
        this.actor.update({ "system.exclusive": false });
        this.actor.update({ "system.modName": "" })

        return this.actor.createEmbeddedDocuments("Item", [itemData]);
    }

    /* Transverse up via parentElements, until we find the class 'mod-create-td', then tranverse back down until we find input with name 'system.modName' */
    getInputBoxViaDOM(event) {
        let DOMDepth = 0;
        let foundItem = false;

        let target = event.target;

        //Look for 'mod-create-td' in the DOM
        while (DOMDepth < 20 && foundItem == false) {
            if (target.classList.contains('mod-create-td')) {
                foundItem = true;
            }
            else {
                target = target.parentElement;
                DOMDepth++;
            }
        }

        if (foundItem == false) { throw "getInputBoxViaDOM(event): Can't find the <td> with class 'mod-create-td'"; }
        //Now look for the input with name 'system.modName'
        DOMDepth = 0;
        foundItem = false;

        while (DOMDepth < 20 && foundItem == false) {
            if (target.attributes['name'] && target.attributes['name'].value == 'system.modName') {
                foundItem = true;
            }
            else {
                target = target.children[0];
                DOMDepth++;
            }
        }

        if (foundItem == false) { throw "getInputBoxViaDOM(event): Can't find the input with the name 'system.modename'"; }

        return target;
    }




    //deletes the closest item
    _onModSelect(event) {
        event.preventDefault();

        let element = event.currentTarget;
        let itemId = element.closest(".item").dataset.itemId;
        let item = this.actor.items.get(itemId);
        if (!item || item.type !== "mod" || !this.isEditable || !this.actor.isOwner) return;
        const selected = !item.system.selected;
        const updates = [{_id:item.id,"system.selected":selected}];
        if (selected && item.system.exclusive) {
            const sign = Math.sign(Number(item.system.value));
            updates.push(...this.actor.items.filter(other => other.id !== item.id && other.type === "mod"
                && other.system.exclusive && other.system.selected && Math.sign(Number(other.system.value)) === sign)
                .map(other => ({_id:other.id,"system.selected":false})));
        }
        return this.actor.updateEmbeddedDocuments("Item",updates);
    }

    //creates a new environment twist
    _onCreateTwist(event) {
        event.preventDefault();
        let element = event.currentTarget;
        //checks datatype of element and assigns that to the ability aux
        //aux is used to determine where the ability goes, ex in a mode/form
        var aux = "greenminor"
        if (element.dataset.aux) {
            aux = element.dataset.aux
        }

        console.log(element.dataset.type);

        let itemData = {
            name: game.i18n.localize("SCRPG.sheet.newItem"),
            type: element.dataset.type,
            "system.type": aux
        };
        //creates new power and assigns it to actor
        return this.actor.createEmbeddedDocuments("Item", [itemData]);
    }

    _adjustHeroVital(event, direction) {
        event.preventDefault();
        const {wounds, ascendingDamage} = this.actor.system;
        const health = Math.max(0, Math.min(wounds.max, wounds.value + direction * (ascendingDamage ? -1 : 1)));
        if (health !== wounds.value) return this._writeHeroHealth(health);
    }

    _onIncreaseHealth(event) { return this._adjustHeroVital(event, 1); }
    _onDecreaseHealth(event) { return this._adjustHeroVital(event, -1); }

    _queueSummonLinkWrite(callback) {
        const pending = (this._summonLinkWrites ?? Promise.resolve()).then(callback);
        this._summonLinkWrites = pending.catch(error => {
            ui.notifications.warn(error.message ?? String(error));
            return false;
        });
        return this._summonLinkWrites;
    }

    async _onDropActor(event, data) {
        if (this.actor.type==="scene" && event.target?.closest?.("[data-scene-initiative-drop]")) {
            try { return await this.addSceneParticipant(data?.uuid); }
            catch (error) { ui.notifications.warn(error.message); return false; }
        }
        const summonTarget = event.target?.closest?.("[data-summon-link-drop]");
        const minionTarget = event.target?.closest?.("[data-hero-minion-drop]");
        if (this.actor.type === "hero" && event.target?.closest?.("[data-hero-sidekick-drop]")) {
            return linkDroppedSidekick(this,data);
        }
        if (this.actor.type !== "hero" || (!summonTarget && !minionTarget)) return super._onDropActor(event, data);
        if (!this.isEditable || !this.actor.isOwner) return false;
        const match = typeof data?.uuid === "string" && /^Actor\.([a-zA-Z0-9]{16})$/.exec(data.uuid);
        const source = match ? game.actors.get(match[1]) : null;
        if (minionTarget) {
            if (!game.user.isGM) return ui.notifications.warn("Ask the GM to grant an Individual Minion. Create permanent Sidekicks from this page.");
            return this._copyDroppedMinion(data, source);
        }
        const id = worldMinionId(data, source);
        if (!id) {
            ui.notifications.warn("Drop a world Summon or Minion actor here. Import compendium actors first.");
            return false;
        }
        return this._queueSummonLinkWrite(() => addSummonLink(this.actor, id));
    }

    async _copyDroppedMinion(data, source) {
        try {
            const entry = heroMinionItemFromDrop(data, source);
            if (!entry) throw new Error("Drop an Individual Minion from the Actors directory. Import compendium actors first.");
            return await this.actor.createEmbeddedDocuments("Item", [entry]);
        } catch (error) {
            ui.notifications.warn(error.message ?? String(error));
            return false;
        }
    }

    async _assignDroppedMinionForm(row, form) {
        if (!this.isEditable || !this.actor.isOwner || this.actor.type !== "hero" || form?.type !== "minionForm") return false;
        const target = this.actor.items.get(row?.dataset.itemId);
        const name = String(form.name ?? "").trim();
        if (target?.type !== "heroMinion" || !name || name === "N/A") return false;
        const forms = this.actor.items.filter(item => item.type === "minionForm" && item.name === name);
        if (forms.length > 1) {
            ui.notifications.warn("More than one Minion Form has this name. Rename the forms so the roster can tell them apart.");
            return false;
        }
        if (forms.length && forms[0].uuid !== form.uuid && forms[0].getFlag?.("scrpg","minionFormSource") !== form.uuid) {
            ui.notifications.warn("This Hero already has a different Minion Form with that name.");
            return false;
        }
        if (!forms.length) {
            const data = form.toObject();
            delete data._id;
            data.flags = {...data.flags, scrpg:{...data.flags?.scrpg,minionFormSource:form.uuid}};
            await this.actor.createEmbeddedDocuments("Item",[data]);
        }
        return target.update({"system.form":name});
    }

    async _assignLinkedSummonForm(row, item) {
        if (!this.isEditable || !this.actor.isOwner || this.actor.type !== "hero") return false;
        const id = row.dataset.linkedSummonFormTarget;
        if (!normalizeSummonLinks(this.actor.getFlag("scrpg",SUMMON_LINK_FLAG)).some(link => link.actorId === id)) return false;
        try {
            const result = await attachSummonForm(game.actors.get(id),item,game.user);
            if (!result) ui.notifications.warn("Only an editable world Summon accepts a linked Minion Form.");
            else ui.notifications.info("Minion Form is available on the linked Summon sheet.");
            return result;
        } catch (error) {
            ui.notifications.warn(error.message ?? String(error));
            return false;
        }
    }

    async _onDropItem(event, data) {
        if (!this.actor.isOwner) return false;
        const item = await Item.implementation.fromDropData(data);
        if (!item) return false;
        let itemData = item.toObject();
        if (this.actor.type === "hero" && ["villain", "lieutenant"].includes(itemData.flags?.scrpg?.audience)) return false;
        if (this.actor.type === "villain" && itemData.flags?.scrpg?.audience === "hero") return false;

        if (!this.isValidDropItem(this.actor.type, itemData.type))
        {
            return false;
        }

        if (this.actor.type==="hero" && itemData.type==="ability" && event.target?.closest?.("[data-hero-out-drop]")) {
            if (!this.isEditable || item.testUserPermission?.(game.user,"OBSERVER")===false) return false;
            return replaceHeroOut(this.actor,itemData.system?.gameText);
        }
        const formTarget = this.actor.type === "hero" && itemData.type === "minionForm"
            ? event.target?.closest?.("[data-minion-form-target]") : null;
        if (formTarget) return this._assignDroppedMinionForm(formTarget,item);
        const sidekickRow = this.actor.type === "hero" && itemData.type === "minionForm"
            ? event.target?.closest?.("[data-linked-sidekick-form-target]") : null;
        if (sidekickRow) return assignLinkedSidekickForm(this,sidekickRow.dataset.linkedSidekickFormTarget,item);
        const linkedRow = this.actor.type === "hero" && itemData.type === "minionForm"
            ? event.target?.closest?.("[data-linked-summon-form-target]") : null;
        if (linkedRow) return this._assignLinkedSummonForm(linkedRow,item);

        if (this.actor.type === "hero" && ["backgrounds","powerSources","archetypes","personality"].includes(itemData.type)) {
            if (!heroCreationWritable(this) || item.testUserPermission?.(game.user,"OBSERVER")===false) return false;
            const initialTab=itemData.type==="personality" ? "personalities" : itemData.type;
            await openHeroCreationWizard(this.actor,{source:item,initialTab});
            return false;
        }

        switch (itemData.type) {
            case "principles":
                if (this.checkDropTarget(event, "DroppableFirstPrinciple")) {
                    this.actor.update({ "system.firstPrinciple.name": itemData.name });
                    this.actor.update({ "system.firstPrinciple.roleplaying": item.system.roleplaying });
                    this.actor.update({ "system.firstPrinciple.minorTwist": item.system.minorTwist });
                    this.actor.update({ "system.firstPrinciple.majorTwist": item.system.majorTwist });
                }

                if (this.checkDropTarget(event, "DroppableSecondPrinciple")) {
                    this.actor.update({ "system.secondPrinciple.name": itemData.name });
                    this.actor.update({ "system.secondPrinciple.roleplaying": item.system.roleplaying });
                    this.actor.update({ "system.secondPrinciple.minorTwist": item.system.minorTwist });
                    this.actor.update({ "system.secondPrinciple.majorTwist": item.system.majorTwist });
                }

                return false;
            case "backgrounds":
                this.actor.update({ "system.background": itemData.name });
                return false;
            case "powerSources":
                this.actor.update({ "system.powerSource": itemData.name });
                return false;
            case "archetypes":
                this.actor.update({ "system.archetype": itemData.name });
                return false;
            case "personality":
                this.actor.update({ "system.personality": itemData.name });
                this.actor.update({ "system.out": item.system.out });
                this.actor.update({ "system.statusDie.green": item.system.statusDie.green });
                this.actor.update({ "system.statusDie.yellow": item.system.statusDie.yellow });
                this.actor.update({ "system.statusDie.red": item.system.statusDie.red });
                return false;
        }


        // Handle item sorting within the same Actor
        if (this.actor.uuid === item.parent?.uuid) return this._onSortItem(event, itemData);

        let dividedMechanic;
        // Store bindings only on the new owned copy, never on the dropped source.
        if (this.actor.type === "hero" && itemData.type === "ability") {
            try { dividedMechanic = validateHeroMechanicSources(this.actor,[itemData]); }
            catch (error) { ui.notifications.warn(error.message); return false; }
            itemData = await prepareDroppedAbility(this.actor,itemData);
            if (!itemData) return false;
        }
        // Create the owned item
        delete itemData._id;
        const created = await this._onDropItemCreate(itemData, event);
        if (dividedMechanic && created?.length) await applyHeroMechanic(this.actor,dividedMechanic);
        return created;
    }

    /**    
     *      Helper Function for _onDropItem.
     *      Return true if the dropped itemDataType is a drag and droppable item and is valid for the actorType, else return false
     **/ 
    isValidDropItem(actorType, itemDataType) {

        const dragAndDropableItems = ["power", "quality", "ability", "villainStatus", "environmentTwist", "heroMinion", "minionForm", "mod", "principles", "backgrounds", "powerSources", "archetypes", "personality", "initiativeActor"];     //List of itemTypes that is checked, so item ordering isn't affected.
        const validHeroDrops = ["power", "quality", "ability", "heroMinion", "minionForm", "mod", "principles", "backgrounds", "powerSources", "archetypes", "personality"];
        const validVillainDrops = ["power", "quality", "ability", "villainStatus", "heroMinion", "minionForm", "mod", "archetypes"];
        const validEnvironmentDrops = ["environmentTwist", "heroMinion", "minionForm"];
        const validSceneDrops = ["initiativeActor"];
        const validMinionDrops = ["heroMinion", "minionForm"];

        // This filter is only for Drag and Droppable from side bar, so allow any items that is not a drag and droppable item
        // Basically don't stop the item reorder or create owned item. 
        if (!dragAndDropableItems.includes(itemDataType)) {
            return true;
        }

        if (actorType == 'hero' && !validHeroDrops.includes(itemDataType)) {
            return false;
        }
        else if (actorType == 'villain' && !validVillainDrops.includes(itemDataType)) {
            return false;
        }
        else if (actorType == 'environment' && !validEnvironmentDrops.includes(itemDataType)) {
            return false;
        }
        else if (actorType == 'scene' && !validSceneDrops.includes(itemDataType)) {
            return false;
        }
        else if (actorType == 'minion' && !validMinionDrops.includes(itemDataType)) {
            return false;
        };

        return true;
    }

    // Helper Function for _onDropItem. target example: "DroppableFirstPrinciple"
    checkDropTarget(event, target) {
        //Checks if any parts of the elements have the class name

        function checkClass(event, target) {
            if (event.srcElement.className.includes(target)) { return true; }
            if (!event.srcElement.parentElement) { return false; }
            return checkClassRecursive(event.srcElement.parentElement, target);
        }


        function checkClassRecursive(pElement, target) {
            if (pElement.className.includes(target)) { return true; }
            if (!pElement.parentElement) { return false; }
            return checkClassRecursive(pElement.parentElement, target);
        }

        if (event.path) {
            for (let i = 0; i < event.path.length; i++) {
                if (event.path[i].className != null && event.path[i].className.includes(target)) {
                    return true;
                }
            }
        } else {
            return checkClass(event, target);
        }

        return false;

    }

    //When selecting a space on the scene, updates all section that should be selected and updates character scene
    _onSetScene(event) {
        event.preventDefault();
        let element = event.currentTarget;
        let current = parseInt(element.dataset.num);
        let greenCurrent = this.actor.system.greenSpace.current;
        let greenSetting = this.actor.system.greenSpace.setting;
        let yellowCurrent = this.actor.system.yellowSpace.current;
        let yellowSetting = this.actor.system.yellowSpace.setting;
        let redCurrent = this.actor.system.redSpace.current;
        let redSetting = this.actor.system.redSpace.setting;

        switch (element.dataset.color) {
            case "green":
                if (greenSetting == current && (yellowCurrent == 0 || redCurrent > 0 || yellowCurrent == yellowSetting)) {
                    scene.SetYellow();
                } else if (current < greenSetting && greenSetting == greenCurrent) {
                    scene.SetGreen();
                }
                this.actor.update({ "system.greenSpace.current": current });
                this.actor.update({ "system.yellowSpace.current": 0 });
                this.actor.update({ "system.redSpace.current": 0 });
                if (greenCurrent == current && yellowCurrent == 0) {
                    scene.SceneReset(this.actor);
                    scene.SetGreen();
                    scene.SceneStatus(0, 0, 0, greenSetting, yellowSetting, redSetting);
                } else {
                    scene.SceneStatus(current, 0, 0, greenSetting - current, yellowSetting, redSetting);
                }
                break

            case "yellow":
                if ((greenCurrent < greenSetting || yellowCurrent == yellowSetting) && current != yellowSetting) {
                    scene.SetYellow();
                } else if (yellowSetting == current && yellowCurrent < yellowSetting) {
                    scene.SetRed();
                }
                this.actor.update({ "system.yellowSpace.current": current });
                this.actor.update({ "system.greenSpace.current": greenSetting });
                this.actor.update({ "system.redSpace.current": 0 });
                if (yellowCurrent == current && redCurrent == 0) {
                    scene.SceneReset(this.actor);
                    scene.SetGreen();
                    scene.SceneStatus(0, 0, 0, greenSetting, yellowSetting, redSetting);
                } else {
                    scene.SceneStatus(greenSetting, current, 0, 0, yellowSetting - current, redSetting);
                }
                break

            case "red":

                if (redSetting == current && redCurrent != current) {
                    scene.SetRed();
                } else if (yellowCurrent < this.actor.system.yellowSpace.setting) {
                    scene.SetRed();
                }
                this.actor.update({ "system.redSpace.current": current });
                this.actor.update({ "system.yellowSpace.current": yellowSetting });
                this.actor.update({ "system.greenSpace.current": greenSetting });
                if (redCurrent == current) {
                    scene.SceneReset(this.actor);
                    scene.SetGreen();
                    scene.SceneStatus(0, 0, 0, greenSetting, yellowSetting, redSetting);
                } else {
                    scene.SceneStatus(greenSetting, yellowSetting, current, 0, 0, redSetting - current);
                }

        }
    }

    //when changing the number of scene elements updates selected elements
    _onUpdateScene(event) {
        event.preventDefault();
        scene.SceneReset(this.actor);
        scene.SetGreen();
    }

    //Set the scene tracker to one of the defaults from the books
    _onSceneTrackerSetting(event) {
        event.preventDefault();
        let element = event.currentTarget;

        switch (element.dataset.type) {
            case "standard":
                this.actor.update({ "system.greenSpace.setting": 2 });
                this.actor.update({ "system.yellowSpace.setting": 4 });
                this.actor.update({ "system.redSpace.setting": 2 });
                break;
            case "prolonged":
                this.actor.update({ "system.greenSpace.setting": 3 });
                this.actor.update({ "system.yellowSpace.setting": 5 });
                this.actor.update({ "system.redSpace.setting": 3 });
                break;
            case "epic":
                this.actor.update({ "system.greenSpace.setting": 1 });
                this.actor.update({ "system.yellowSpace.setting": 3 });
                this.actor.update({ "system.redSpace.setting": 4 });
                break;
        }
        scene.SceneReset(this.actor);
        scene.SetGreen();
    }

    get canEditSceneInitiative() {
        return this.isEditable && this.actor.isOwner && this.actor.type==="scene";
    }

    async useSceneInitiative(control) {
        if (!this.canEditSceneInitiative) return;
        const {sceneInitiativeCommand: command}=control.dataset;
        const id=control.closest("[data-scene-initiative-id]")?.dataset.sceneInitiativeId;
        if (command==="add-scene") return this.addSceneParticipant(this.actor.uuid);
        if (command==="active") return this.handoffSceneTurn(id);
        if (command==="remove") return this.removeSceneParticipant(id);
        if (command==="done" || command==="return") return this.setSceneParticipantActed(id,command==="done");
        if (command==="reset") return this.resetSceneInitiative();
        if (command==="open") {
            const item=this.actor.items.get(id);
            if (item?.type!=="initiativeActor") return;
            const actor=await readInitiativeParticipant(item,fromUuid,game.user);
            if (actor?.sheet) return actor.sheet.render(actor.sheet.isV2 ? {force:true} : true);
        }
    }

    async addSceneParticipant(uuid) {
        if (!this.canEditSceneInitiative || this._addingSceneParticipant || typeof uuid!=="string" || !uuid) return false;
        this._addingSceneParticipant=true;
        try {
            const actor=uuid===this.actor.uuid ? this.actor : uuid && await fromUuid(uuid);
            if (!initiativeParticipant(actor,game.user)) throw Error("Drop an Actor you can see onto Initiative.");
            if (this.actor.items.some(item=>item.type==="initiativeActor" && initiativeActorUuid(item)===actor.uuid)) {
                throw Error("This Actor is already on the Initiative tracker.");
            }
            return await this.actor.createEmbeddedDocuments("Item",[initiativeEntry(actor)]);
        } finally { this._addingSceneParticipant=false; }
    }

    async setSceneParticipantActed(id,acted) {
        const item=this.actor.items.get(id);
        if (!this.canEditSceneInitiative || item?.type!=="initiativeActor" || item.system.acted===acted) return;
        await item.update({"system.acted":acted});
        if (this.actor.system.activeInitiativeId===id) await this.actor.update({
            "system.activeInitiativeId":"","system.initiativeStarted":true
        });
    }

    async removeSceneParticipant(id,confirm=false) {
        const item=this.actor.items.get(id);
        if (!this.canEditSceneInitiative || item?.type!=="initiativeActor") return;
        if (confirm && !await foundry.applications.api.DialogV2.confirm({window:{title:"Remove participant?"},
            content:"<p>Remove this entry from Initiative? The Actor will not be deleted.</p>",rejectClose:false})) return;
        if (!this.canEditSceneInitiative || this.actor.items.get(id)!==item) return;
        await this.actor.deleteEmbeddedDocuments("Item",[id]);
        if (this.actor.system.activeInitiativeId===id) await this.actor.update({
            "system.activeInitiativeId":"","system.initiativeStarted":true
        });
    }

    async resetSceneInitiative() {
        if (!this.canEditSceneInitiative) return;
        const updates=this.actor.items.filter(item=>item.type==="initiativeActor")
            .map(item=>({_id:item.id,"system.acted":false}));
        if (updates.length) await this.actor.updateEmbeddedDocuments("Item",updates);
        return this.actor.update({"system.activeInitiativeId":"","system.advancedDoomsdayIds":[],"system.initiativeStarted":false});
    }

    async doomsdayAdvanceForTurn(entry) {
        const target=await readInitiativeParticipant(entry,fromUuid,game.user);
        if (!isDoomsdayDevice(target,game.user)) return null;
        return doomsdayTurnPatch(this.actor.system,entry,isChallengeResolved(target.system));
    }

    async handoffSceneTurn(id) {
        if (!this.isEditable || !this.actor.isOwner || this.actor.type!=="scene" || this._handoffBusy) return;
        const plan=sceneTurnTransition(this.actor.items,this.actor.system.activeInitiativeId,id);
        if (!plan) return;
        this._handoffBusy=true;
        try {
            const previousZone=sceneClockZone(this.actor.system);
            const advance=await this.doomsdayAdvanceForTurn(this.actor.items.get(plan.activeId));
            if (plan.done) await this.actor.updateEmbeddedDocuments("Item",[{_id:plan.done,"system.acted":true}]);
            await this.actor.update({"system.activeInitiativeId":plan.activeId,"system.initiativeStarted":true,...advance});
            if (advance) {
                const currentZone=sceneClockZone(this.actor.system);
                if (currentZone!==previousZone) {
                    if (currentZone==="yellow") await scene.SetYellow();
                    else if (currentZone==="red") await scene.SetRed();
                }
            }
        } finally { this._handoffBusy=false; }
    }

    //Disables and Enables the scene options
    _onSceneOptions() {
        if (this.actor.system.options) {
            this.actor.update({ "system.options": false })
        } else {
            this.actor.update({ "system.options": true })
        }
    }

    //Displays Scene in Chat
    _onDisplayScene() {
        let greenCurrent = this.actor.system.greenSpace.current;
        let greenSetting = this.actor.system.greenSpace.setting;
        let yellowCurrent = this.actor.system.yellowSpace.current;
        let yellowSetting = this.actor.system.yellowSpace.setting;
        let redCurrent = this.actor.system.redSpace.current;
        let redSetting = this.actor.system.redSpace.setting;

        scene.SceneStatus(greenCurrent, yellowCurrent, redCurrent, greenSetting - greenCurrent, yellowSetting - yellowCurrent, redSetting - redCurrent);
    }
}
