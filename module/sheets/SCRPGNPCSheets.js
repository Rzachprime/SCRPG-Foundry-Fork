import { BASIC_ACTIONS, DIE_SIDES, dieSides, VALID_NPC_ITEMS, villainHealth, villainHealthZone,
    villainRollFormula, summarizeRoll, lieutenantSave, lowerLieutenantDie } from "../npcs/rules.js";

const dice = DIE_SIDES.map(n => ({ value: "d" + n, label: "d" + n }));
const label = (value) => String(value ?? "");
const notify = (error) => ui.notifications.warn(error.message ?? String(error));

class NPCSheet extends foundry.appv1.sheets.ActorSheet {
    static get defaultOptions() {
        return foundry.utils.mergeObject(super.defaultOptions, {
            classes: ["scrpg-npc", "sheet", "actor"], width: 690, height: 720,
            submitOnChange: true, submitOnClose: true, closeOnSubmit: false
        });
    }

    get template() { return "systems/scrpg/templates/sheets/" + this.actor.type + "-npc.hbs"; }

    traitRows(type, selectedId = "") {
        return this.actor.items.filter(i => i.type === type).map(i => ({
            id: i.id, name: i.name, dieType: i.system.dieType, kind: i.system.type,
            selected: i.id === selectedId,
            category: i.getFlag("scrpg", "category"),
            page: i.getFlag("scrpg", "page"),
            group: i.getFlag("scrpg", "villainGroup"),
            effect: i.system.gameText
        }));
    }

    async getData(options) {
        const context = await super.getData(options);
        const system = this.actor.system;
        const abilities = this.traitRows("ability");
        for (const ability of abilities) {
            ability.enrichedEffect = await foundry.applications.ux.TextEditor.implementation.enrichHTML(ability.effect ?? "");
        }
        return {
            ...context, system, npcName: this.actor.name, editable: this.isEditable,
            dice, basicActions: BASIC_ACTIONS, abilities,
            savingDie: dice.map(d => ({ ...d, selected: d.value === system.dieType }))
        };
    }

    activateListeners(html) {
        super.activateListeners(html);
        html.find("[data-open-item]").on("click", event => {
            this.actor.items.get(event.currentTarget.dataset.openItem)?.sheet?.render(true);
        });
        if (!this.isEditable) return;
        html.find("[data-npc-action]").on("click", async event => {
            event.preventDefault();
            if (this._npcBusy || !this.actor.isOwner) return;
            this._npcBusy = true;
            try {
                await this.handleNPCAction(event.currentTarget.dataset.npcAction, event.currentTarget);
            } catch (error) {
                notify(error);
            } finally {
                this._npcBusy = false;
            }
        });
    }

    async _onDropItemCreate(itemData, event) {
        if (!this.actor.isOwner) return false;
        const entries = Array.isArray(itemData) ? itemData : [itemData];
        // A build template configures a villain without replacing existing custom traits or HP.
        const builds = this.actor.type === "villain"
            ? entries.filter(i => ["villainApproach", "villainArchetype"].includes(i?.type)) : [];
        for (const build of builds) await this.applyVillainBuild(build);
        const allow = VALID_NPC_ITEMS[this.actor.type];
        const data = entries
            .filter(i => !builds.includes(i))
            .filter(item => allow.includes(item?.type))
            .filter(item => item.type !== "ability" || !item.flags?.scrpg?.audience
                || item.flags.scrpg.audience === this.actor.type)
            .map(item => {
                const copy = foundry.utils.deepClone(item);
                delete copy._id;
                if (this.actor.type === "villain" && copy.type === "ability") {
                    copy.system = { ...copy.system, aux: "villain" };
                }
                return copy;
            });
        if (!data.length) {
            if (builds.length) return true;
            ui.notifications.warn("That item does not belong on this NPC sheet.");
            return false;
        }
        return super._onDropItemCreate(data, event);
    }

    async handleNPCAction(action, button) {
        if (action === "create") {
            const type = button.dataset.itemType;
            if (!VALID_NPC_ITEMS[this.actor.type].includes(type)) return;
            const system = type === "ability" ? { aux: "villain", type: "A" } : {};
            const [item] = await this.actor.createEmbeddedDocuments("Item", [{ type, name: "New " + type, system }]);
            item?.sheet?.render(true);
        }
        if (action === "remove") {
            const item = this.actor.items.get(button.dataset.itemId);
            if (!item) return;
            const confirmed = await foundry.appv1.api.Dialog.confirm({
                title: "Remove item from " + this.actor.name,
                content: "<p>Remove this embedded item? This does not change its compendium source.</p>"
            });
            if (confirmed) await this.actor.deleteEmbeddedDocuments("Item", [item.id]);
        }
    }

    async applyVillainBuild(build) {
        const source = build.flags?.scrpg;
        const isApproach = build.type === "villainApproach";
        const hp = Number(build.system?.health);
        if (!Number.isSafeInteger(hp)) throw new Error("Invalid villain build Health.");
        const updates = isApproach ? {
            "system.approach": build.name, "system.villainBuild.approachHealth": hp
        } : {
            "system.archetype": build.name, "system.villainBuild.archetypeHealth": hp,
            "system.statusBasis": label(source?.statusBasis),
            "system.statusRowId": "manual"
        };
        const state = this.actor.items.filter(i => i.type === "villainStatus");
        if (!isApproach && Array.isArray(source?.statusRows)) {
            const seen = new Set(state.map(i => i.name + "|" + i.system.dieType));
            const newRows = [];
            for (const row of source.statusRows) {
                dieSides(row.die);
                const name = build.name + " · " + row.name;
                const key = name + "|" + row.die;
                if (seen.has(key)) continue;
                seen.add(key);
                newRows.push({ name, type: "villainStatus",
                    system: { dieType: row.die, selected: false }, flags: { scrpg: { page: source.page } } });
            }
            if (newRows.length) await this.actor.createEmbeddedDocuments("Item", newRows);
        }
        await this.actor.update(updates);
    }

    speaker() { return foundry.documents.ChatMessage.getSpeaker({ actor: this.actor }); }
}

export class SCRPGVillainSheet extends NPCSheet {
    async getData(options) {
        const data = await super.getData(options);
        const sys = this.actor.system;
        const status = sys.statusRowId || this.actor.items.find(i => i.type === "villainStatus" && i.system.selected)?.id;
        const abilityOptions = data.abilities.filter(a => (a.kind ?? "A") === "A");
        const entries = await foundry.applications.ux.TextEditor.implementation.enrichHTML(sys.notes ?? "");
        return {
            ...data, abilities: undefined, abilityOptions, notesHTML: entries,
            powers: this.traitRows("power", sys.powerRowId),
            qualities: this.traitRows("quality", sys.qualityRowId),
            statuses: this.traitRows("villainStatus", status),
            manualDice: dice.map(d => ({ ...d, selected: d.value === sys.manualStatusDie })),
            mods: this.actor.items.filter(i => i.type === "mod").map(i => ({ id: i.id, name: i.name, value: i.system.value })),
            standardAbilities: data.abilities.filter(i => !["Upgrade", "Mastery"].includes(i.group)),
            upgrades: data.abilities.filter(i => i.group === "Upgrade"),
            masteries: data.abilities.filter(i => i.group === "Mastery"),
            hpZone: villainHealthZone(sys.wounds.value, sys.wounds.max),
            healthCalculation: villainHealth(sys.villainBuild ?? { approachHealth: 0, archetypeHealth: 0, heroCount: 4, upgradeHealth: 0 })
        };
    }

    async handleNPCAction(action, button) {
        if (action === "recalculate") {
            const sys = this.actor.system;
            const max = villainHealth(sys.villainBuild ?? { approachHealth: 0, archetypeHealth: 0, heroCount: 4, upgradeHealth: 0 });
            return this.actor.update({ "system.wounds.max": max, "system.wounds.value": Math.min(sys.wounds.value, max) });
        }
        if (action === "fill-health") {
            return this.actor.update({ "system.wounds.value": this.actor.system.wounds.max });
        }
        if (action === "pool" || action === "ability-pool") {
            const sys = this.actor.system;
            const power = this.actor.items.get(sys.powerRowId);
            const quality = this.actor.items.get(sys.qualityRowId);
            const statusId = sys.statusRowId || this.actor.items.find(i => i.type === "villainStatus" && i.system.selected)?.id;
            const status = this.actor.items.get(statusId);
            const ability = action === "ability-pool" ? this.actor.items.get(button.dataset.itemId) : null;
            if (ability && ability.system.type !== "A") return;
            const formula = villainRollFormula(
                power?.type === "power" ? power.system.dieType : "d4",
                quality?.type === "quality" ? quality.system.dieType : "d4",
                status?.type === "villainStatus" ? status.system.dieType : sys.manualStatusDie
            );
            const roll = new foundry.dice.Roll(formula).evaluateSync();
            const summary = summarizeRoll(roll.dice);
            const flavor = foundry.utils.escapeHTML(label(ability?.name ?? "Villain pool"))
                + " — Max " + summary.max + " · Mid " + summary.mid + " · Min " + summary.min;
            return roll.toMessage({ speaker: this.speaker(), flavor });
        }
        return super.handleNPCAction(action, button);
    }
}

export class SCRPGLieutenantSheet extends NPCSheet {
    async handleNPCAction(action, button) {
        const { knockedOut, dieType } = this.actor.system;
        if (["roll-action", "roll-ability", "save", "degrade"].includes(action) && knockedOut) {
            return ui.notifications.warn("This lieutenant is knocked out.");
        }
        if (action === "roll-action" || action === "roll-ability") {
            const ability = action === "roll-ability" ? this.actor.items.get(button.dataset.itemId) : null;
            const name = ability?.name ?? button.dataset.actionName;
            if (!ability && !BASIC_ACTIONS.includes(name)) return;
            const roll = new foundry.dice.Roll("d" + dieSides(dieType)).evaluateSync();
            return roll.toMessage({ speaker: this.speaker(), flavor: foundry.utils.escapeHTML(name) });
        }
        if (action === "save") {
            const damage = this.form.querySelector("[data-lieutenant-damage]").value;
            let result = lieutenantSave(dieType, damage);
            if (result.outcome === "no-damage") return;
            let roll;
            if (result.outcome === "roll-save") {
                const mod = Number(this.actor.system.saveModifier ?? 0);
                if (!Number.isSafeInteger(mod) || Math.abs(mod) > 999) throw new Error("Invalid save modifier.");
                const twice = this.form.querySelector("[data-save-twice]").checked;
                const formula = (twice ? "2" + dieType + "kh" : dieType)
                    + (mod < 0 ? " - " + Math.abs(mod) : " + " + mod);
                roll = new foundry.dice.Roll(formula).evaluateSync();
                result = lieutenantSave(dieType, damage, roll.total);
            }
            await this.applySave(result.changes);
            const flavor = "Damage save (" + Number(damage) + "): " + result.outcome.replaceAll("-", " ")
                + (result.changes.die ? " to " + result.changes.die : "");
            if (roll) return roll.toMessage({ speaker: this.speaker(), flavor });
            return foundry.documents.ChatMessage.create({ speaker: this.speaker(), content: flavor });
        }
        if (action === "degrade") return this.applySave(lowerLieutenantDie(dieType));
        return super.handleNPCAction(action, button);
    }

    async applySave(changes) {
        const updates = {};
        if ("die" in changes) updates["system.dieType"] = changes.die;
        if ("knockedOut" in changes) updates["system.knockedOut"] = changes.knockedOut;
        if (Object.keys(updates).length) return this.actor.update(updates);
    }
}
