import {inherentBoostEditorView,wireInherentBoostEditor} from "../inherent-boost.js";
import {ENVIRONMENT_ACTIONS} from "./environment-sheet.js";
import { describeAbilityBindings, rebindOwnedAbility } from "../ability-bindings.js";
import { decorateInlineDice } from "./inline-dice.js";
import { decorateAbilityText } from "./ability-text.js";
import { wireAbilityEditor } from "./ability-editor.js";
import {abilityAutomationEditorView,wireAbilityAutomationEditor} from "./ability-automation-editor.js";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ItemSheetV2 } = foundry.applications.sheets;
const descriptionViews = ["Archetype", "Background", "EnvironmentTwist", "MinionFormSheet",
    "Personality", "Power", "PowerSources", "Quality", "VillainStatus"];
const actionIcons = new Set(["attack", "defend", "overcome", "hinder", "boost", "recover"]);

export default class SCRPGItemSheet extends HandlebarsApplicationMixin(ItemSheetV2) {
    static DEFAULT_OPTIONS = {
        classes: ["SCRPG", "sheet", "item"],
        position: {width: 520, height: "auto"},
        window: {resizable: true},
        form: {submitOnChange: true, closeOnSubmit: false}
    };

    _configureRenderParts() {
        const kind = ["villainApproach", "villainArchetype"].includes(this.item.type) ? "npc-build" : this.item.type;
        return {body: {template: "systems/scrpg/templates/sheets/" + kind + "-sheet.hbs", scrollable: [""]}};
    }

    async _prepareContext(options) {
        const data = await super._prepareContext(options);
        const item = this.item;
        if (item.type==="environmentTwist") data.environmentActions=ENVIRONMENT_ACTIONS;
        const system = item.system;
        const enrich = text => foundry.applications.ux.TextEditor.implementation.enrichHTML(text ?? "", {
            relativeTo: item, secrets: item.isOwner
        });
        const [description, gameText, roleplaying, minorTwist, majorTwist] = await Promise.all(
            [system.description, system.gameText, system.roleplaying, system.minorTwist, system.majorTwist].map(enrich));
        for (const name of descriptionViews) data[`enriched${name}Description`] = description;
        Object.assign(data, {
            item, cssClass: this.isEditable ? "editable" : "locked", config: CONFIG.SCRPG,
            enrichedAbilityGameText: gameText, enrichedPrincipleRoleplaying: roleplaying,
            enrichedPrincipleMinorTwist: minorTwist, enrichedPrincipleMajorTwist: majorTwist,
            bookItemStyles: ["power", "quality"].includes(item.type) && game.settings.get("scrpg", "heroSheetLayout") === "book",
            bookItemCanEdit: this.isEditable && item.isOwner
        });
        if (item.type === "ability") {
            data.traitBindings = describeAbilityBindings(item.actor,item);
            data.abilityAutomation = abilityAutomationEditorView(this);
            data.inherentBoostEditor = inherentBoostEditorView(this);
        }
        if (item.type === "heroMinion") data.availableMinionForms = item.actor?.items.filter(entry => entry.type === "minionForm") ?? [];
        if (item.type === "minionForm") data.showMinionFormBonus = !item.actor || ["hero","summon"].includes(item.actor.type);
        return data;
    }

    async _preClose(options) {
        await super._preClose(options);
        if (this.isEditable && this.item.isOwner && this.form?.isConnected) await this.submit({render: false});
    }

    async _onBookItemDieChoice(event) {
        if (!this.isEditable || !this.item.isOwner || !["power", "quality"].includes(this.item.type)) return;
        const die = event.currentTarget.dataset.bookDie;
        if (!Object.hasOwn(CONFIG.SCRPG.dieTypes, die)) return;
        const picker = event.currentTarget.closest("details");
        picker.open = false;
        picker.querySelector("summary")?.focus();
        if (this.item.system.dieType === die) return;
        try {
            await this.item.update({"system.dieType": die});
            const slot = {power: "first", quality: "second"}[this.item.system.selected];
            if (slot && this.item.actor?.type === "hero") {
                await this.item.actor.update({[`system.${slot}Die`]: die});
            }
        } catch (error) {
            console.error("SCRPG | Die rating update failed", error);
            ui.notifications.error(game.i18n.localize("SCRPG.heroSheet.dieUpdateFailed"));
        }
    }

    _attachPartListeners(partId, element, options) {
        super._attachPartListeners(partId, element, options);
        if (this.item.type === "ability") {
            wireAbilityAutomationEditor(this,element.querySelector("[data-ability-automation-editor]"));
            wireInherentBoostEditor(this,element.querySelector("[data-inherent-boost-editor]"));
        }
        for (const choice of element.querySelectorAll("[data-book-die]")) {
            choice.addEventListener("click", this._onBookItemDieChoice.bind(this));
        }
        for (const picker of element.querySelectorAll(".scrpg-book-die-picker")) {
            picker.addEventListener("keydown", event => {
                if (event.key !== "Escape" || !picker.open) return;
                event.preventDefault();
                event.stopPropagation();
                picker.open = false;
                picker.querySelector("summary")?.focus();
            });
            picker.addEventListener("focusout", event => {
                if (!picker.contains(event.relatedTarget)) picker.open = false;
            });
        }
        const textField = {power:"description", quality:"description", ability:"gameText"}[this.item.type];
        if (textField && (this.item.type === "ability" || game.settings.get("scrpg", "heroSheetLayout") === "book")) {
            const editor = element.querySelector(`prose-mirror[name="system.${textField}"]`);
            const decorate = () => {
                const view = editor?.querySelector(".editor-content");
                if (!view) return;
                if (this.item.type === "ability") decorateAbilityText(view, this.item.actor, this.item);
                else decorateInlineDice(view);
            };
            if (editor?.classList.contains("inactive")) decorate();
            editor?.addEventListener("close", decorate);
            if (this.item.type === "ability") {
                wireAbilityEditor(editor, element.querySelector("[data-ability-tag-toolbar]"), () => this.isEditable && this.item.isOwner);
            }
        }
        element.querySelector("[data-rebind-ability]")?.addEventListener("click",()=>{
            if (!this.isEditable || this._rebindingAbility) return;
            this._rebindingAbility=true;
            void rebindOwnedAbility(this.item.actor,this.item).catch(error=>ui.notifications.warn(error.message ?? error))
                .finally(()=>{this._rebindingAbility=false;});
        });
        for (const control of element.querySelectorAll("[data-item-action-icon]")) {
            control.addEventListener("click", event => this._toggleActionIcon(event));
        }
    }

    async _toggleActionIcon(event) {
        event.preventDefault();
        if (!this.isEditable || !this.item.isOwner || this.item.type !== "ability") return;
        const icon = event.currentTarget.dataset.itemActionIcon;
        if (!actionIcons.has(icon)) return;
        return this.item.update({[`system.icon.${icon}`]: !this.item.system.icon[icon]});
    }
}
