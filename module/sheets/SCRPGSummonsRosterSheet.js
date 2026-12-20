import {minionAllowedActions} from "../npcs/rules.js";

const worldActorId = uuid => typeof uuid === "string" && /^Actor\.([a-zA-Z0-9]+)$/.exec(uuid)?.[1];
const uuidList = value => [...new Set((Array.isArray(value) ? value : []).filter(worldActorId))];
const warn = message => ui.notifications.warn(message);

export function readableSummon(uuid, world, user) {
    const id = worldActorId(uuid);
    const source = id && world.actors.get(id);
    return source?.uuid === uuid && source.type === "summon" && source.testUserPermission(user, "OBSERVER")
        ? source : null;
}

const stateLabel = ({dismissed, knockedOut}) => dismissed ? "Dismissed" : knockedOut ? "Knocked out" : "Active";
const turnTimings = {
    "summoner-start": "Start of summoner's turn",
    "now-and-start": "Immediately, then at the start of summoner's turn",
    other: "As specified by the source ability"
};
const durationModes = {scene: "End of scene", manual: "Special / manual"};

export class SCRPGSummonsRosterSheet extends foundry.appv1.sheets.ActorSheet {
    static get defaultOptions() {
        return foundry.utils.mergeObject(super.defaultOptions, {
            classes: ["scrpg-npc", "sheet", "actor"],
            width: 680, height: 630, dragDrop: [{dropSelector: "[data-summon-roster-drop]"}],
            submitOnChange: true, submitOnClose: false, closeOnSubmit: false,
            scrollY: [".summon-roster-list", ".summon-roster-inspector"]
        });
    }

    get template() { return "systems/scrpg/templates/sheets/summons-roster.hbs"; }
    get rosterEditable() {
        return this.isEditable && this.actor.isOwner && game.actors.get(this.actor.id) === this.actor;
    }
    get summonUuids() { return uuidList(this.actor.system.summonUuids); }

    _canDragDrop() { return this.rosterEditable; }
    _canDragStart() { return false; }

    // Roster drag-and-drop accepts only world Actor links. Inherited drop
    // handlers ordinarily copy embedded Items and effects; don't use them here.
    _onDrop(event) {
        const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
        if (Hooks.call("dropActorSheetData", this.actor, this, data) === false) return false;
        if (data.type !== "Actor") return false;
        return this._onDropActor(event, data);
    }

    async _onDropActor(_event, data) {
        if (!this.rosterEditable) return false;
        if (!readableSummon(data.uuid, game, game.user)) {
            warn("Drop a Summon you can open from the world's Actors directory.");
            return false;
        }
        return this.changeLink(data.uuid, true);
    }

    async changeLink(uuid, add) {
        const update = async () => {
            if (!this.rosterEditable || !worldActorId(uuid)) return false;
            const next = this.summonUuids;
            if (add) {
                if (!readableSummon(uuid, game, game.user)) return false;
                this._summonSelection = uuid;
                if (next.includes(uuid)) {
                    this.render(false);
                    return false;
                }
                next.push(uuid);
            } else {
                const index = next.indexOf(uuid);
                if (index < 0) return false;
                next.splice(index, 1);
                if (this._summonSelection === uuid) this._summonSelection = null;
            }
            await this.actor.update({"system.summonUuids": next});
            return true;
        };
        // Rapid consecutive drops must read the just-saved roster, not the same array.
        const pending = (this._summonWrites ?? Promise.resolve()).then(update);
        this._summonWrites = pending.catch(() => undefined);
        return pending;
    }

    async getData(options) {
        const context = await super.getData(options);
        const uuids = this.summonUuids;
        const selected = uuids.includes(this._summonSelection) ? this._summonSelection : uuids[0];
        const members = uuids.map(uuid => {
            const source = readableSummon(uuid, game, game.user);
            return {
                uuid, selected: uuid === selected,
                name: source?.name ?? "Unavailable Summon", img: source?.img,
                status: source ? stateLabel(source.system) : "Not found or not shared"
            };
        });
        const source = readableSummon(selected, game, game.user);
        return {...context, rosterEditable: this.rosterEditable, members, selected,
            detail: source && await this.inspectSummon(source), combat: this._summonPage === "combat"};
    }

    async inspectSummon(source) {
        const system = source.system;
        const viewText = async (text) => foundry.applications.ux.TextEditor.implementation.enrichHTML(text ?? "",
            {secrets: source.isOwner, relativeTo: source});
        const rows = Array.from(source.items)
            .filter(item => item.type === "ability" || item.type === "minionForm");
        const entries = await Promise.all(rows.map(async item => ({
            name: item.name, type: item.type, kind: item.system.type,
            text: await viewText(item.type === "ability" ? item.system.gameText : item.system.description)
        })));
        // Recheck after awaits, so a concurrent change of access cannot leave shown data.
        if (readableSummon(source.uuid, game, game.user) !== source) return null;
        const summoner = game.actors.get(system.summonerId);
        const actions = minionAllowedActions(system.commandedAction);
        const status = stateLabel(system);
        const combatEditable = this.rosterEditable && source.isOwner && source.sheet?.isEditable
            && typeof source.sheet.runRosterCombat === "function";
        return {
            name: source.name, img: source.img, token: source.prototypeToken?.texture?.src,
            status, die: system.dieType, saveModifier: system.saveModifier, combatEditable,
            combatCanRoll: combatEditable && status === "Active",
            basicActions: actions.map(name => ({name, key:name.toLowerCase()})),
            alias: system.alias, origin: system.summonOrigin,
            summoner: summoner?.type === "hero" && summoner.testUserPermission(game.user, "OBSERVER") ? summoner.name : "",
            timing: turnTimings[system.turnTiming], duration: durationModes[system.durationMode],
            durationNotes: system.durationNotes,
            actions: actions.join(", "),
            forms: entries.filter(row => row.type === "minionForm"),
            abilities: entries.filter(row => row.type === "ability")
        };
    }

    _onChangeInput(event) {
        if (event.target?.matches("[data-summon-damage], [data-summon-save-twice]")) return;
        return super._onChangeInput(event);
    }

    _disableFields(form) {
        super._disableFields(form);
        // Foundry V1 disables every button for observers. These only navigate or
        // open an independently permission-checked source, so keep them usable.
        for (const control of form.querySelectorAll("[data-summon-select], [data-summon-page], [data-summon-open]")) {
            control.disabled = false;
        }
    }

    activateListeners(html) {
        super.activateListeners(html);
        for (const [selector, callback] of [
            ["[data-summon-select]", button => {
                this._summonSelection = button.dataset.summonSelect;
                this._summonFocus = ["summonSelect", this._summonSelection];
                this.render(false);
            }],
            ["[data-summon-page]", button => {
                this._summonPage = button.dataset.summonPage;
                this._summonFocus = ["summonPage", this._summonPage];
                this.render(false);
            }],
            ["[data-summon-open]", button => this.openSource(button.dataset.summonOpen)],
            ["[data-summon-combat]", button => this.runSourceCombat(button)],
            ["[data-summon-unlink]", button => this.changeLink(button.dataset.summonUnlink, false)]
        ]) {
            html.find(selector).on("click", event => {
                event.preventDefault();
                const button = event.currentTarget;
                Promise.resolve().then(() => callback(button)).catch(error => warn(error.message));
            });
        }

        if (this._summonFocus) {
            const [key, value] = this._summonFocus;
            this._summonFocus = null;
            const matching = html[0]?.querySelectorAll("[data-summon-select], [data-summon-page]");
            Array.from(matching ?? []).find(button => button.dataset[key] === value)?.focus();
        }

        if (this._sourceHooks) return;
        const refresh = document => {
            const actor = document.documentName === "Item" ? document.parent : document;
            if (actor && this.summonUuids.includes(actor.uuid)) this.render(false);
        };
        this._sourceHooks = ["updateActor", "deleteActor", "createItem", "updateItem", "deleteItem"]
            .map(event => [event, Hooks.on(event, refresh)]);
    }

    async runSourceCombat(button) {
        const {summonCombat: command, summonCombatUuid: uuid, summonBasicAction: action} = button.dataset;
        if (!this.rosterEditable || !this.summonUuids.includes(uuid)) return false;
        const source = readableSummon(uuid, game, game.user);
        if (!source?.isOwner || !source.sheet?.isEditable || source.system.dismissed || source.system.knockedOut
            || typeof source.sheet.runRosterCombat !== "function") return false;
        if (command === "roll-action") {
            if (!minionAllowedActions(source.system.commandedAction).includes(action)) return false;
            return source.sheet.runRosterCombat(command, {action});
        }
        if (command === "save") {
            const card = button.closest("[data-summon-combat-card]");
            const damageField = card?.querySelector("[data-summon-damage]");
            if (!damageField?.value.trim() || !damageField.checkValidity()) {
                warn("Enter incoming damage as a whole number from 0 to 10000.");
                return false;
            }
            const twice = card.querySelector("[data-summon-save-twice]")?.checked;
            return source.sheet.runRosterCombat(command, {damage: damageField.value, twice});
        }
        return false;
    }

    openSource(uuid) {
        if (!this.summonUuids.includes(uuid)) return false;
        const sourceSheet = readableSummon(uuid, game, game.user)?.sheet;
        if (!sourceSheet) {
            warn("That Summon was removed or is no longer shared with you.");
            return false;
        }
        return sourceSheet.render(sourceSheet.isV2 ? {force: true} : true);
    }

    async close(options = {}) {
        for (const [event, id] of this._sourceHooks ?? []) Hooks.off(event, id);
        this._sourceHooks = null;
        return super.close(options);
    }
}
