import { decorateInlineDice } from "./inline-dice.js";

/**
 * Loads all item sheets
 */

export default class SCRPGItemSheet extends foundry.appv1.sheets.ItemSheet {

    static get defaultOptions() {
        return foundry.utils.mergeObject(super.defaultOptions, {
            classes: ["SCRPG", "sheet", "item"]
        });
    }

    get template() {
        const kind = ['villainApproach', 'villainArchetype'].includes(this.item.type) ? 'npc-build' : this.item.type;
        return 'systems/scrpg/templates/sheets/' + kind + '-sheet.hbs';
    }

    async getData(options) {
        const data = await super.getData(options);

        data.enrichedAbilityGameText = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.gameText ?? "");
        data.enrichedArchetypeDescription = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.description ?? "");
        data.enrichedBackgroundDescription = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.description ?? "");
        data.enrichedEnvironmentTwistDescription = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.description ?? "");
        data.enrichedMinionFormSheetDescription = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.description ?? "");
        data.enrichedPersonalityDescription = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.description ?? "");
        data.enrichedPowerDescription = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.description ?? "");
        data.enrichedPowerSourcesDescription = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.description ?? "");
        data.enrichedPrincipleRoleplaying = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.roleplaying ?? "");
        data.enrichedPrincipleMinorTwist = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.minorTwist ?? "");
        data.enrichedPrincipleMajorTwist = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.majorTwist ?? "");
        data.enrichedQualityDescription = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.description ?? "");
        data.enrichedVillainStatusDescription = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.object.system.description ?? "");

        data.config = CONFIG.SCRPG;
        if (this.item.type === "heroMinion") {
            data.availableMinionForms = this.item.actor?.items.filter(item => item.type === "minionForm") ?? [];
        }
        if (this.item.type === "minionForm") {
            data.showMinionFormBonus = !this.item.actor || ["hero","summon"].includes(this.item.actor.type);
        }
        data.bookItemStyles = ["power", "quality"].includes(this.item.type)
            && game.settings.get("scrpg", "heroSheetLayout") === "book";
        data.bookItemCanEdit = this.isEditable && this.item.isOwner;

        return data;
    }

    /* -------------------------------------------- */
    /*  Event Listeners and Handlers
    /* -------------------------------------------- */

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

    activateListeners(html) {
        html.on("click", "[data-book-die]", this._onBookItemDieChoice.bind(this));
        html.on("keydown", ".scrpg-book-die-picker", event => {
            if (event.key !== "Escape" || !event.currentTarget.open) return;
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
        });
        html.on("focusout", ".scrpg-book-die-picker", event => {
            if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
        });
        const textField = { power: "description", quality: "description", ability: "gameText" }[this.item.type];
        if (textField && game.settings.get("scrpg", "heroSheetLayout") === "book") {
            const editor = `prose-mirror[name="system.${textField}"]`;
            html.find(`${editor}.inactive .editor-content`).each((_index, view) => decorateInlineDice(view));
            html.on("close", editor, event => {
                const view = event.currentTarget.querySelector(".editor-content");
                if (view) decorateInlineDice(view);
            });
        }

        //set ability attack icon
        html.find(".set-attack").click(this._onSetAttack.bind(this));
        //set ability defend icon
        html.find(".set-defend").click(this._onSetDefend.bind(this));
        //set ability overcome icon
        html.find(".set-overcome").click(this._onSetOvercome.bind(this));
        //set ability hinder icon
        html.find(".set-hinder").click(this._onSetHinder.bind(this));
        //set ability boost icon
        html.find(".set-boost").click(this._onSetBoost.bind(this));
        //set ability recover icon
        html.find(".set-recover").click(this._onSetRecover.bind(this));

        super.activateListeners(html);
    }

    //Set attack icon to true or false
    _onSetAttack(event) {
        event.preventDefault();
        let state = this.item.system.icon.attack
        if (state) {
            this.item.update({ "system.icon.attack": false });
        } else {
            this.item.update({ "system.icon.attack": true });
        }
    }

    //Set defend icon to true or false
    _onSetDefend(event) {
        event.preventDefault();
        let state = this.item.system.icon.defend
        if (state) {
            this.item.update({ "system.icon.defend": false });
        } else {
            this.item.update({ "system.icon.defend": true });
        }
    }

    //Set overcome icon to true or false
    _onSetOvercome(event) {
        event.preventDefault();
        let state = this.item.system.icon.overcome
        if (state) {
            this.item.update({ "system.icon.overcome": false });
        } else {
            this.item.update({ "system.icon.overcome": true });
        }
    }

    //Set hinder icon to true or false
    _onSetHinder(event) {
        event.preventDefault();
        let state = this.item.system.icon.hinder
        if (state) {
            this.item.update({ "system.icon.hinder": false });
        } else {
            this.item.update({ "system.icon.hinder": true });
        }
    }

    //Set boost icon to true or false
    _onSetBoost(event) {
        event.preventDefault();
        let state = this.item.system.icon.boost
        if (state) {
            this.item.update({ "system.icon.boost": false });
        } else {
            this.item.update({ "system.icon.boost": true });
        }
    }

    //Set recover icon to true or false
    _onSetRecover(event) {
        event.preventDefault();
        let state = this.item.system.icon.recover
        if (state) {
            this.item.update({ "system.icon.recover": false });
        } else {
            this.item.update({ "system.icon.recover": true });
        }
    }

}