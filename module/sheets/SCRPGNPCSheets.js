import {bindCurrentDieDismissal, dismissCurrentDieChoice} from "../npcs/current-die-picker.js";
import {sceneModsForRoll} from "../scene-mods.js";
import {comicChatFlags} from "../chat-message-shell.js";
import {openVillainCreation} from "../villain-creation.js";
import { BASIC_ACTIONS, DIE_SIDES, dieSides, VALID_NPC_ITEMS, villainHealth, villainHealthRanges, villainHealthZone, villainHealthEdit,
    villainRollFormula, lieutenantSave, lowerLieutenantDie, minionSave, summonDieFromEffect, minionAllowedActions,
    groupCounts, groupReinforce, groupRequestedRolls, groupDamageSaves, prototypePortraitUpdate, GROUP_ROLL_LIMIT, GROUP_CAPACITY, groupSize, groupOccupancy, groupEncounterMode, GROUP_ENCOUNTER_MODES } from "../npcs/rules.js";

import { createMemberCard, reconcileMemberCards, applyMemberCardSaves, memberCardSlots, changeRosterSlot, changeRosterCombatModifiers, applyRosterMemberSave } from "../npcs/group-member-cards.js";

import { attachCompanionForm, attachSummonForm } from "../npcs/summon-forms.js";
import { TaskCheck } from "../dice.js";
import {parseAbilityEffects} from "../ability-effects.js";
import {abilityAutomationFingerprint,abilityAutomationPlan} from "../ability-automation.js";
import { singleAbilityPool, boundAbilityPool, describeAbilityBindings, prepareDroppedAbility, rebindOwnedAbility } from "../ability-bindings.js";
import { bindVillainCreationDrops } from "../hero-creation-drag.js";
import { bindCombatEffectDrop, effectKindsForAbility } from "../combat-cards.js";

import {completeNpcDamagePatch,npcDamageState,activeCompactDamageActor} from "../npcs/damage-inbox.js";
import { adjustedNpcSave, bindCompactNpcCombat, npcChips, npcChipTotal, npcCombatView, resetNpcDamageScratch, spentNpcChipPatch } from "../npcs/compact-combat.js";
import { npcCombatModifiers, normalizeNpcCombatModifier, npcCombatModifierTotal, consumeNpcCombatModifiers } from "../npcs/combat-modifiers.js";

const combatFields = Object.freeze({bonus: "Boost (next roll)", penalty: "Hinder (next roll)",
    persistentBonus: "Persistent Boost", persistentPenalty: "Persistent Hinder"});
const combatFieldsFor = state => Object.entries(npcCombatModifiers(state))
    .map(([key,value]) => ({key,value,label:combatFields[key]}));
const combatFormula = (dice, mod) => mod ? dice + (mod < 0 ? " - " : " + ") + Math.abs(mod) : dice;
function npcActionSceneMods(actor,ability,action,group=null) {
    const tags=ability ? effectKindsForAbility(ability) : [action];
    const conditions=[...sceneModsForRoll(actor,tags),...(group ? sceneModsForRoll(group,tags) : [])];
    return [...new Map(conditions.map(mod=>[mod.id,mod])).values()];
}
const sceneBonus=conditions=>conditions.reduce((sum,mod)=>sum+mod.value,0);
const sceneFlavor=(name,conditions)=>foundry.utils.escapeHTML(name+(conditions.length
    ? " | Scene Mods: "+conditions.map(mod=>mod.name+" ("+(mod.value>0?"+":"")+mod.value+")").join(", ") : ""));
const productPages = new Map();
const villainDossierFields = Object.freeze({
    motivations: "Motivations", lairs: "Lairs", typicalMinions: "Typical Minions",
    tactics: "Tactics", appearance: "Appearance & Mannerisms", connections: "Connections"
});
const villainActionIcons = ["Attack", "Defend", "Overcome", "Hinder", "Boost", "Recover"]
    .map(label => ({ key: label.toLowerCase(), label }));
function rememberedProductPage(actor, slotKey, next) {
    const game = globalThis.game;
    const key = "scrpg:npc-page:" + JSON.stringify([game?.world?.id, game?.user?.id, actor.uuid, slotKey]);
    const pages = actor.type === "villain" ? ["front", "back", "setup"] : ["front", "back"];
    if (pages.includes(next)) {
        productPages.set(key, next);
        try { globalThis.localStorage?.setItem(key,next); } catch { /* Session fallback */ }
    }
    let saved;
    try { saved = globalThis.localStorage?.getItem(key); } catch { /* Session fallback */ }
    const page = productPages.get(key) ?? saved;
    return pages.includes(page) ? page : "front";
}

function villainStatusText(html) {
    if (!html || typeof document === "undefined") return "";
    const template = document.createElement("template");
    template.innerHTML = html;
    const content = template.content;
    content.querySelectorAll("script,style,.secret").forEach(node => node.remove());
    content.querySelectorAll("p,li,br").forEach(node => node.after("\n"));
    return content.textContent.trim();
}

const villainHealthZones = ["Green", "Yellow", "Red"];
const villainStatusModes = ["archetype", "manual", "health"];

function villainStatusSelection(actor, hpZone) {
    const { statusSource, statusRowId, manualStatusDie, healthStatusDice } = actor.system;
    const rows = actor.items.filter(i => i.type === "villainStatus");
    const selected = statusRowId ? rows.find(row => row.id === statusRowId)
        : rows.find(row => row.system.selected);
    const source = statusSource || (statusRowId === "manual" || (!selected && rows.length)
        || (!rows.length && manualStatusDie && manualStatusDie !== "d4") ? "manual" : "archetype");
    const row = source === "archetype" ? selected ?? rows[0] : undefined;
    if (source === "health") return { source, rows, selected, name: hpZone || "No health band",
        die: villainHealthZones.includes(hpZone) ? healthStatusDice?.[hpZone.toLowerCase()] ?? "d8" : null };
    if (source === "manual") return { source, rows, selected, name: "Manual", die: manualStatusDie ?? "d4" };
    return { source, rows, selected, row, name: row?.name ?? "Default", die: row?.system.dieType ?? "d4" };
}

function villainPool(actor, status) {
    const slots = [["Power", "power", actor.system.powerRowId], ["Quality", "quality", actor.system.qualityRowId]];
    const sources = slots.map(([role,type,id]) => {
        const item = actor.items.find(row => row.id === id && row.type === type);
        return { role, name: item?.name || "Default", die: item?.system.dieType ?? "d4" };
    });
    return [...sources, {role:"Status", name:status.name, die:status.die}];
}
import { decorateAbilityText } from "./ability-text.js";

const dice = DIE_SIDES.map(n => ({ value: "d" + n, label: "d" + n }));
const label = (value) => String(value ?? "");
const notify = (error) => ui.notifications.warn(error.message ?? String(error));
const openItem = item => item?.sheet?.render(item.sheet.isV2 ? {force:true} : true);
const productLabels = Object.freeze({ lieutenant: "Lieutenant", singleMinion: "Minion", sidekick: "Sidekick", minionGroup: "Minions" });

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
            actions: type === "ability" && this.actor.type === "villain"
                ? villainActionIcons.filter(({key}) => i.system.icon?.[key] === true) : undefined,
            effect: ["power","villainStatus"].includes(type) ? i.system.description : i.system.gameText
        }));
    }

    async getData(options) {
        const context = await super.getData(options);
        const system = this.actor.system;
        const productLabel = productLabels[this.actor.type];
        const abilities = this.traitRows("ability");
        // Powers on the single-die product cards are reference items only.
        const productPowers = productLabel || this.actor.type==="summon" ? this.traitRows("power") : [];
        const productQualities = ["singleMinion","lieutenant","minionGroup","summon"].includes(this.actor.type)
            ? this.traitRows("quality") : [];
        for (const row of [...abilities, ...productPowers, ...productQualities]) {
            row.enrichedEffect = await foundry.applications.ux.TextEditor.implementation.enrichHTML(row.effect ?? "");
        }
        return {
            ...context, system, npcName: this.actor.name, editable: this.isEditable,
            productNPC: Boolean(productLabel), productLabel, showProductToken: true,
            productLargeArt: ["lieutenant", "minionGroup"].includes(this.actor.type),
            productCount: 1, productAbilityLabel: abilities.length === 1 ? "Ability" : "Abilities",
            npcPortrait: this.actor.img, prototypeImage: this.actor.prototypeToken?.texture?.src,
            dice, basicActions: BASIC_ACTIONS, abilities, productPowers, productQualities,
            savingDie: dice.map(d => ({ ...d, selected: d.value === system.dieType }))
        };
    }

    _onChangeInput(event) {
        // A scratch amount is not an Actor field. Don't save/rerender while the
        // GM is filling out a roll, or blur-to-click can replace the amount.
        if (event.target?.hasAttribute?.("data-scrpg-local")) return;
        return super._onChangeInput(event);
    }

    activateListeners(html) {
        super.activateListeners(html);
        bindVillainCreationDrops(this,html);
        bindCurrentDieDismissal(html[0]);
        if (["singleMinion","lieutenant","summon","sidekick","minionGroup"].includes(this.actor.type)) bindCompactNpcCombat(this,html);
        if (this.actor.type==="villain" && this.isEditable && this.actor.isOwner) {
            html.find("[data-villain-bound-ability]").on("contextmenu",event=>{
                event.preventDefault();
                openItem(this.actor.items.get(event.currentTarget.dataset.itemId));
            });
        }
        for (const root of html[0]?.querySelectorAll("[data-scrpg-inline-dice]") ?? []) {
            decorateAbilityText(root, this.actor, this.actor.items.get(root.closest("[data-item-id]")?.dataset.itemId));
        }
        html.find("[data-open-item]").on("click", event => {
            openItem(this.actor.items.get(event.currentTarget.dataset.openItem));
        });
        html.find("[data-preview-npc-portrait]").on("click", () => this.previewPortrait());
        html.find(".npc-product-name > input").on("input", event => {
            const input = event.currentTarget;
            const display = input.nextElementSibling;
            if (display?.matches(".npc-product-name-display")) display.textContent = input.value;
        });
        html.find("[data-npc-page]").on("click", event => {
            const page = event.currentTarget.dataset.npcPage;
            const slot = event.currentTarget.closest("[data-roster-member-key]")?.dataset.rosterMemberKey;
            rememberedProductPage(this.actor, slot, page);
            this._npcPageFocus = page;
            this.render(false);
        });
        if (this._npcPageFocus) {
            [...html.find("[data-npc-page]")].find(button => button.dataset.npcPage === this._npcPageFocus)?.focus();
            this._npcPageFocus = undefined;
        }
        if (!this.isEditable) return;
        html.find("[data-npc-combat-mod]").on("change", async event => {
            const input = event.currentTarget;
            try {
                await this.updateCombatModifier(input.dataset.npcCombatMod, input.value,
                    input.closest("[data-roster-member-key]")?.dataset.rosterMemberKey);
                input.defaultValue = input.value;
            } catch (error) {
                input.value = input.defaultValue;
                notify(error);
            }
        });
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
        if (!this.isEditable || !this.actor.isOwner) return false;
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
                || item.flags.scrpg.audience === (this.actor.type === "singleMinion" ? "minion" : this.actor.type))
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
        if (this.actor.type === "villain") {
            const prepared = [];
            for (const copy of data) {
                const entry = copy.type === "ability" ? await prepareDroppedAbility(this.actor,copy) : copy;
                if (entry) prepared.push(entry);
            }
            if (!prepared.length) return Boolean(builds.length);
            return super._onDropItemCreate(prepared,event);
        }
        return super._onDropItemCreate(data, event);
    }

    previewPortrait() {
        if ((!productLabels[this.actor.type] && this.actor.type !== "summon") || !this.actor.visible || !this.actor.img) return;
        const { ImagePopout } = foundry.applications.apps;
        // Opening the local popout does not share. The native GM-only Show
        // Players control remains available in the popout window.
        return new ImagePopout({ src: this.actor.img, uuid: this.actor.uuid,
            window: { title: this.actor.name } }).render({ force: true });
    }

    chooseArtwork(current, buildUpdate) {
        if (!this.actor.isOwner) return;
        const picker = new foundry.applications.apps.FilePicker.implementation({
            type: "image", current,
            callback: async path => {
                try {
                    if (this.actor.isOwner && path) await this.actor.update(buildUpdate(path));
                } catch (error) { notify(error); }
            }
        });
        return picker.browse();
    }

    async handleNPCAction(action, button) {
        if (action === "villain-creation") return openVillainCreation(this, [], button?.dataset.villainCreationStep);
        if (action === "choose-portrait") {
            return this.chooseArtwork(this.actor.img, img => ({ img }));
        }
        if (action === "choose-product-token" && (productLabels[this.actor.type] || this.actor.type === "summon")) {
            return this.chooseArtwork(this.actor.prototypeToken?.texture?.src, prototypePortraitUpdate);
        }
        if (action === "portrait-to-token") {
            await this.actor.update(prototypePortraitUpdate(this.actor.img));
            return ui.notifications.info("Portrait copied to the prototype token. Tokens already placed are unchanged.");
        }
        if (action === "create") {
            const type = button.dataset.itemType;
            if (!this.isEditable || !this.actor.isOwner || !VALID_NPC_ITEMS[this.actor.type]?.includes(type)) return;
            const system = type === "ability" ? { aux: "villain", type: "A" } : {};
            const [item] = await this.actor.createEmbeddedDocuments("Item", [{ type, name: "New " + type, system }]);
            openItem(item);
        }
        if (action === "remove") {
            const item = this.actor.items.get(button.dataset.itemId);
            if (!item) return;
            const confirmed = await foundry.applications.api.DialogV2.confirm({
                window: {title: "Remove item from " + this.actor.name}, rejectClose:false,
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
            "system.statusRowId": "manual",
            "system.statusSource": "manual"
        };
        const state = this.actor.items.filter(i => i.type === "villainStatus");
        if (!isApproach && Array.isArray(source?.statusRows)) {
            // Some archetypes (e.g. Fragile) explicitly use three named Health
            // bands. Import these exact dice without assuming that other status
            // descriptions are Health bands.
            const healthDice = Object.fromEntries(source.statusRows
                .map(row => [label(row.name).trim().toLowerCase().replace(/:$/, ""), row.die]));
            if (source.statusRows.length === 3 && ["green","yellow","red"].every(zone => Object.hasOwn(healthDice, zone))) {
                for (const die of Object.values(healthDice)) dieSides(die);
                updates["system.healthStatusDice"] = healthDice;
                updates["system.statusSource"] = "health";
            }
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
    async _onDropItem(event, data) {
        if (!this.isEditable || !this.actor.isOwner) return false;
        const item = await Item.implementation.fromDropData(data);
        if (["villainApproach", "villainArchetype"].includes(item?.type)) {
            if (!item.visible) return false;
            return openVillainCreation(this, [item]);
        }
        return super._onDropItem(event, data);
    }

    static get defaultOptions() {
        return { ...super.defaultOptions, width: 820 };
    }

    async getData(options) {
        const data = await super.getData(options);
        const sys = this.actor.system;
        const hpZone = villainHealthZone(sys.wounds.value, sys.wounds.max);
        const status = villainStatusSelection(this.actor, hpZone);
        const powers = this.traitRows("power", sys.powerRowId);
        const qualities = this.traitRows("quality", sys.qualityRowId);
        const statuses = this.traitRows("villainStatus", status.row?.id);
        for (const row of data.abilities) {
            row.bindable=describeAbilityBindings(this.actor,this.actor.items.get?.(row.id) ?? this.actor.items.find(item=>item.id===row.id)).length>0;
        }
        const standardAbilities = data.abilities.filter(i => !["Upgrade", "Mastery"].includes(i.group));
        const healthRanges = villainHealthRanges(sys.wounds.max);
        const statusSlots = statuses.length ? statuses.map(row => ({ ...row, pickerLabel: row.name,
            description: villainStatusText(row.effect) }))
            : [{ id: "", name: "", dieType: "d4", pickerLabel: "New Status" }];
        const mods = this.actor.items.filter(i => i.type === "mod").map(i => {
            const {value, named, persistent, exclusive, selected} = i.system;
            return {id:i.id, name:i.name, value, named, persistent, exclusive, selected};
        });
        const modifierButtons = [1, 2, 3, 4, -1, -2, -3, -4]
            .map(value => ({ value, label: value > 0 ? "+" + value : String(value), positive: value > 0 }));
        return {
            ...data, abilities: undefined, villainPage: rememberedProductPage(this.actor),
            powers, qualities, statuses, standardAbilities,
            statusSource: status.source,
            statusModes: villainStatusModes.map(value => ({
                value, label: value[0].toUpperCase() + value.slice(1), active: value === status.source
            })),
            statusSlots,
            manualDice: dice.map(d => ({ ...d, selected: d.value === (sys.manualStatusDie ?? "d4") })),
            pool: villainPool(this.actor, status),
            poolActions: BASIC_ACTIONS.map(action => ({
                name:action, icon:action.toLowerCase(), selected:action === this._villainBasicAction
            })),
            canRollPool: Boolean(data.editable && status.die),
            currentVital: sys.ascendingDamage ? Math.max(0, sys.wounds.max - sys.wounds.value) : sys.wounds.value,
            bonuses: mods.filter(i => i.value >= 0),
            penalties: mods.filter(i => i.value < 0),
            modifierButtons,
            config: { dieTypes: dice.map(d => d.value) },
            dossierFields: Object.entries(villainDossierFields).map(([key, title]) => ({
                key, title, value: sys.dossier?.[key]
            })),
            healthBands: villainHealthZones.map(zone => {
                const range = healthRanges.find(r => r.zone === zone);
                return { zone, active: hpZone === zone, label: !range ? "—"
                    : range.max === range.min ? String(range.min) : range.max + "–" + range.min };
            }),
            hasHealthRanges: healthRanges.length > 0,
            activeStatusDie: status.die,
            healthStatusRows: villainHealthZones.map(name => {
                const zone = name.toLowerCase();
                return { name, zone, active: hpZone === name, dieType: sys.healthStatusDice?.[zone] ?? "d8" };
            }),
            upgrades: data.abilities.filter(i => i.group === "Upgrade"),
            masteries: data.abilities.filter(i => i.group === "Mastery"),
            hpZone,
            healthCalculation: villainHealth(sys.villainBuild ?? { approachHealth: 0, archetypeHealth: 0, heroCount: 4, upgradeHealth: 0 })
        };
    }

    async setVillainStatusSource(source) {
        if (!this.isEditable || !this.actor.isOwner || !villainStatusModes.includes(source)) return;
        const status = villainStatusSelection(this.actor);
        const updates = { "system.statusSource": source };
        // Remember the row across manual rolls. Older actors with the manual
        // sentinel, or a removed row, start with the first available row.
        if (source === "archetype" && !status.selected) updates["system.statusRowId"] = status.rows[0]?.id ?? "";
        return this.actor.update(updates);
    }

    activateListeners(html) {
        super.activateListeners(html);
        if (!this.isEditable) return;
        bindCombatEffectDrop(this,html);
        html.find("[data-villain-vital], [data-villain-manual-die]").on("change", async event => {
            const input = event.currentTarget;
            try {
                if (input.dataset.villainVital) await this.changeVillainHealth(input.dataset.villainVital, input.value);
                else await this.setVillainStatusDie("manual", input.value);
            } catch (error) {
                input.value = input.defaultValue;
                notify(error);
            }
        });
        if (this._statusPeek) {
            const id = this._statusPeek;
            this._statusPeek = undefined;
            const buttons = [...html.find(".villain-status-select")];
            const button = buttons.find(element => element.dataset.itemId === id);
            if (button) requestAnimationFrame(() => this.showStatusPeek(button));
        }
        const pickers = html.find(".scrpg-book-die-picker");
        pickers.on("keydown", event => {
            if (event.key !== "Escape" || !event.currentTarget.open) return;
            event.stopPropagation();
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
        });
        pickers.on("focusout", event => {
            if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
        });
    }

    async changeVillainHealth(field, value) {
        if (!this.isEditable || !this.actor.isOwner) return;
        const wounds = villainHealthEdit(this.actor.system.wounds, field, value);
        return this.actor.update({"system.wounds.max": wounds.max, "system.wounds.value": wounds.value});
    }

    async addVillainStatus(die = "d4", name = "New Status", description = "") {
        if (!this.isEditable || !this.actor.isOwner || !dice.some(d => d.value === die)) return;
        const first = !this.actor.items.some(item => item.type === "villainStatus");
        const [row] = await this.actor.createEmbeddedDocuments("Item", [{
            type: "villainStatus", name, system: { dieType: die, description, selected: false }
        }]);
        if (row?.id && first) return this.actor.update({ "system.statusSource": "archetype", "system.statusRowId": row.id });
    }

    async openVillainStatusEditor(id) {
        if (!this.isEditable || !this.actor.isOwner) return;
        const row = id ? this.actor.items.get(id) : null;
        if (id && row?.type !== "villainStatus") return;
        const escape = foundry.utils.escapeHTML;
        const plain = villainStatusText(row?.system.description);
        const options = dice.map(d => '<option value="' + d.value + '"' +
            ((row?.system.dieType ?? "d4") === d.value ? " selected" : "") + ">" + d.label + "</option>").join("");
        const draft = await foundry.applications.api.DialogV2.input({
            window:{title:id ? "Edit Status" : "Add Status"},
            content:'<div class="villain-status-editor"><label>Name<input name="name" maxlength="180" required value="' +
                escape(row?.name ?? "") + '"></label><label>Description<textarea name="description" rows="5">' +
                escape(plain) + '</textarea></label><label>Status die<select name="die">' + options + '</select></label></div>',
            ok:{label:"Save Status"}
        });
        if (!draft || !this.isEditable || !this.actor.isOwner) return;
        const name = String(draft.name ?? "").trim();
        if (!name || !dice.some(d => d.value === draft.die)) return notify("Enter a name and choose a Status die.");
        const text = String(draft.description ?? "").trim();
        const description = row && text === plain ? row.system.description
            : text ? "<p>" + escape(text).replace(/\r?\n/g,"<br>") + "</p>" : "";
        if (!row) return this.addVillainStatus(draft.die,name,description);
        return row.update({name,"system.description":description,"system.dieType":draft.die});
    }

    showStatusPeek(button) {
        if (!button.isConnected) return;
        const popup = button.parentElement.querySelector("[data-villain-status-peek]");
        if (!popup?.showPopover || popup.matches(":popover-open")) return;
        popup.showPopover();
        const {left,bottom,top} = button.getBoundingClientRect();
        const {width,height} = popup.getBoundingClientRect();
        const x = Math.max(8,Math.min(left,window.innerWidth-width-8));
        const y = bottom+height+8 <= window.innerHeight ? bottom+4 : Math.max(8,top-height-4);
        popup.style.left = x + "px";
        popup.style.top = y + "px";
    }

    async selectVillainTrait(id, button) {
        if (!this.isEditable || !this.actor.isOwner) return;
        const item = this.actor.items.get(id);
        const field = { power:"powerRowId", quality:"qualityRowId", villainStatus:"statusRowId" }[item?.type];
        if (!field) return;
        const peek = item.type === "villainStatus" && [...(button?.querySelectorAll?.("[data-status-line]") ?? [])]
            .some(line => line.scrollHeight > line.clientHeight + 1);
        if (button?.getAttribute?.("aria-pressed") === "true" || this.actor.system[field] === id) {
            if (peek) this.showStatusPeek(button);
            return;
        }
        if (peek) this._statusPeek = id;
        try { return await this.actor.update({ ["system." + field]: id }); }
        catch (error) { this._statusPeek = undefined; throw error; }
    }

    async setVillainStatusDie(slot, die) {
        if (!this.isEditable || !this.actor.isOwner || !dice.some(d => d.value === die)) return;
        if (slot === "manual") return this.actor.update({ "system.manualStatusDie": die });
        if (villainHealthZones.some(zone => zone.toLowerCase() === slot)) {
            return this.actor.update({ ["system.healthStatusDice." + slot]: die });
        }
    }

    async setVillainTraitDie(id, die) {
        if (!this.isEditable || !this.actor.isOwner || !dice.some(d => d.value === die)) return;
        if (!id) return this.addVillainStatus(die);
        const item = this.actor.items.get(id);
        if (["power", "quality", "villainStatus"].includes(item?.type)) return item.update({ "system.dieType": die });
    }

    async createVillainMod(button) {
        const value = Number(button.dataset.modValue);
        if (![1,2,3,4,-1,-2,-3,-4].includes(value)) return;
        const controls = button.closest("[data-villain-mods]");
        if (!controls) return;
        const input = controls.querySelector("[data-mod-name]");
        const name = input.value.trim();
        await this.actor.createEmbeddedDocuments("Item", [{
            type:"mod", name: name || (value > 0 ? "Boost" : "Hinder"), system:{
                value, named:Boolean(name), selected:false,
                persistent:controls.querySelector("[data-mod-persistent]").checked,
                exclusive:controls.querySelector("[data-mod-exclusive]").checked
            }
        }]);
    }

    async selectVillainMod(id) {
        const item = this.actor.items.get(id);
        if (item?.type !== "mod") return;
        const selected = !item.system.selected;
        const updates = [{_id:id, "system.selected": selected}];
        if (selected && item.system.exclusive) {
            for (const other of this.actor.items) {
                if (other.id !== id && other.type === "mod" && other.system.selected && other.system.exclusive
                    && Math.sign(other.system.value) === Math.sign(item.system.value)) {
                    updates.push({_id:other.id, "system.selected":false});
                }
            }
        }
        return this.actor.updateEmbeddedDocuments("Item", updates);
    }

    async clearVillainMods() {
        const ids = this.actor.items.filter(item => item.type === "mod").map(item => item.id);
        if (!ids.length || !await foundry.applications.api.DialogV2.confirm({
            window:{title:"Clear modifiers"}, rejectClose:false, content:"<p>Remove all Boosts and Hinders from this villain?</p>"
        })) return;
        return this.actor.deleteEmbeddedDocuments("Item", ids);
    }

    async createVillainAbility(group) {
        if (!this.isEditable || !this.actor.isOwner || !["Ability", "Upgrade", "Mastery"].includes(group)) return;
        const data = { type: "ability", name: "New " + group, system: { aux: "villain", type: "A" } };
        if (group !== "Ability") data.flags = { scrpg: { villainGroup: group } };
        const [item] = await this.actor.createEmbeddedDocuments("Item", [data]);
        openItem(item);
    }

    async handleNPCAction(action, button) {
        if (action === "create" && button.dataset.itemType === "ability") {
            return this.createVillainAbility(button.dataset.villainGroup ?? "Ability");
        }
        if (!this.isEditable || !this.actor.isOwner) return;
        const { itemId, bookItemId, bookDie, bookZone, statusSource } = button.dataset;
        if (action === "rebind-ability") return rebindOwnedAbility(this.actor,this.actor.items.get(itemId));
        if (action === "add-status" || action === "edit-status") return this.openVillainStatusEditor(itemId);
        if (action === "select-trait") return this.selectVillainTrait(itemId, button);
        if (action === "villain-die") return this.setVillainTraitDie(bookItemId, bookDie);
        if (action === "health-die") return this.setVillainStatusDie(bookZone, bookDie);
        if (action === "status-source") return this.setVillainStatusSource(statusSource);
        if (action === "basic-action") {
            const chosen = button.dataset.basicAction;
            if (!BASIC_ACTIONS.includes(chosen)) return;
            this._villainBasicAction = this._villainBasicAction === chosen ? undefined : chosen;
            return this.render(false);
        }
        if (action === "damage-mode") return this.actor.update({"system.ascendingDamage": !this.actor.system.ascendingDamage});
        if (action === "create-mod") return this.createVillainMod(button);
        if (action === "select-mod") return this.selectVillainMod(itemId);
        if (action === "clear-mods") return this.clearVillainMods();
        if (action === "recalculate") {
            const sys = this.actor.system;
            const max = villainHealth(sys.villainBuild ?? { approachHealth: 0, archetypeHealth: 0, heroCount: 4, upgradeHealth: 0 });
            return this.actor.update({ "system.wounds.max": max, "system.wounds.value": Math.min(sys.wounds.value, max) });
        }
        if (action === "fill-health") {
            return this.actor.update({ "system.wounds.value": this.actor.system.wounds.max });
        }
        if (action === "pool" || action === "ability-pool") {
            const { value, max } = this.actor.system.wounds;
            const status = villainStatusSelection(this.actor, villainHealthZone(value, max));
            const ability = action === "ability-pool" ? this.actor.items.get(itemId) : null;
            if (action === "ability-pool" && (ability?.type !== "ability" || ability.system.type !== "A")) return;
            const fingerprint=ability && abilityAutomationFingerprint(ability);
            const plan=ability ? abilityAutomationPlan(ability,parseAbilityEffects) : null;
            if (!status.die && (!plan || ["pool","status"].includes(plan.die))) return ui.notifications.warn("No Status die for the current Health band.");
            const pool = villainPool(this.actor, status);
            const bound = ability ? plan && plan.die!=="pool" ? await singleAbilityPool(this.actor,ability,plan,null,pool[2])
                : await boundAbilityPool(this.actor,ability,pool,plan) : {};
            if (!bound || plan && !bound.abilityPlan) return;
            if (ability && (this.actor.items.get(itemId)!==ability || abilityAutomationFingerprint(ability)!==fingerprint)) {
                return ui.notifications.warn("The Ability changed while you chose the dice. Try the roll again.");
            }
            return TaskCheck(this.actor, {
                formula: bound.formula ?? villainRollFormula(...pool.map(entry => entry.die)),
                names: bound.names ?? pool.map(entry => entry.name),
                ...(ability ? {effectKinds:[...new Set([...effectKindsForAbility(ability),...(plan?.effects ?? []).map(effect=>effect.kind)])],
                    effectLabel:ability.name,abilityItem:ability}
                    : {basicAction:this._villainBasicAction}),
                flavor: foundry.utils.escapeHTML(label(ability?.name
                    ?? (this._villainBasicAction ? "Basic Action: " + this._villainBasicAction : "Villain pool")))
            });
        }
        return super.handleNPCAction(action, button);
    }
}

class SingleDieNPCSheet extends NPCSheet {
    get savePolicy() { return lieutenantSave; }
    get inactive() { return Boolean(this.actor.system.knockedOut); }
    get label() { return "lieutenant"; }
    get allowedActions() { return [...BASIC_ACTIONS]; }

    get usesProductCombat() { return ["singleMinion", "lieutenant", "sidekick"].includes(this.actor.type); }

    async getData(options) {
        const data = await super.getData(options);
        return { ...data, basicActions: this.allowedActions, inactive: this.inactive,
            productPageToggle: this.usesProductCombat, productMinion: this.actor.type === "singleMinion",
            productBack: this.usesProductCombat && rememberedProductPage(this.actor) === "back",
            combatEditable: data.editable, combatCanRoll: data.editable && !this.inactive,
            combatModifiers: this.usesProductCombat ? combatFieldsFor(this.actor.system.combatModifiers) : undefined,
            compactCombat:npcCombatView(this.actor,this.allowedActions,"self",this),
            showCombatDegrade:this.actor.type==="lieutenant", abilityRoll: "roll-ability"};
    }

    async updateCombatModifier(field, value) {
        if (!this.usesProductCombat || !this.actor.isOwner || !this.isEditable) return;
        const normalized = normalizeNpcCombatModifier(field,value);
        return this.actor.update({["system.combatModifiers." + field]:normalized}, {render:false});
    }

    async handleNPCAction(action, button) {
        if (action === "set-current-die") {
            const rating=button.dataset.npcRating;
            if (!this.isEditable || !this.actor.isOwner || !dice.some(die=>die.value===rating)) return;
            dismissCurrentDieChoice(button);
            if (this.actor.system.dieType === rating) return;
            return this.actor.update({"system.dieType":rating});
        }
        const { dieType } = this.actor.system;
        if (["roll-action", "roll-ability", "save", "degrade", "minor-twist"].includes(action) && this.inactive) {
            return ui.notifications.warn("This " + this.label + " is not active.");
        }
        if (action === "roll-action" || action === "roll-ability") {
            const ability = action === "roll-ability" ? this.actor.items.get(button.dataset.itemId) : null;
            const name = ability?.name ?? button.dataset.actionName;
            if (action === "roll-ability" && (ability?.type !== "ability" || ability.system.type !== "A")) return;
            if (!ability && !this.allowedActions.includes(name)) return;
            const modifiers = this.usesProductCombat ? npcCombatModifiers(this.actor.system.combatModifiers) : null;
            const chips = npcChips(this.actor);
            const conditions=npcActionSceneMods(this.actor,ability,name);
            const bonus = npcCombatModifierTotal(modifiers) + npcChipTotal(chips,"action") + sceneBonus(conditions);
            const roll = await new foundry.dice.Roll(combatFormula("d" + dieSides(dieType), bonus)).evaluate();
            const patch=spentNpcChipPatch(this.actor,"self",chips,["action"]);
            if (modifiers?.bonus || modifiers?.penalty) patch["system.combatModifiers"]=consumeNpcCombatModifiers(modifiers);
            if (Object.keys(patch).length) await this.actor.update(patch);
            return roll.toMessage({ speaker: this.speaker(), flags:comicChatFlags(), flavor: sceneFlavor(name,conditions) });
        }
        if (action === "save") {
            const field=this.form.querySelector("[data-npc-combat-damage], [data-lieutenant-damage], [data-single-die-damage]");
            const twice=this.form.querySelector("[data-npc-combat-twice], [data-save-twice]").checked;
            const saved=await this.resolveCompactDamage(field.value,twice);
            if (saved) field.value="0";
            return saved;
        }
        return super.handleNPCAction(action, button);
    }

    async resolveDroppedNpcDamage(incoming,twice,scope="self",_modifier=0,expectedKey) {
        if (scope!=="self" || !activeCompactDamageActor(this.actor)) return false;
        return this.resolveCompactDamage(incoming,twice,expectedKey);
    }

    async resolveCompactDamage(incoming, twice = false, expectedKey=npcDamageState(this.actor).pending?.key) {
        if (!this.isEditable || !this.actor.isOwner || this.inactive || this._compactSaving) return false;
        this._compactSaving=true;
        try {
            const {dieType}=this.actor.system;
            const chips = npcChips(this.actor);
            const {raw,damage,saveMod} = adjustedNpcSave(chips,incoming,this.actor.system.saveModifier);
            if (raw === 0) return;
            let result = this.savePolicy(dieType,damage);
            let roll;
            if (result.outcome === "roll-save") {
                roll = await new foundry.dice.Roll(combatFormula(twice ? "2"+dieType+"kh" : dieType,saveMod)).evaluate();
                result = this.savePolicy(dieType,damage,roll.total);
            }
            if (!this.isEditable || !this.actor.isOwner || this.inactive) return false;
            const receipt=completeNpcDamagePatch(this.actor,"self",expectedKey);
            await this.applySave(result.changes,{...spentNpcChipPatch(this.actor,"self",chips,roll ? ["damage","save"] : ["damage"]),...receipt});
            resetNpcDamageScratch(this);
            const flavor = "Damage save (" + raw + " incoming → " + damage + "): " + result.outcome.replaceAll("-", " ")
                + (result.changes.die ? " to " + result.changes.die : "");
            if (roll) await roll.toMessage({ speaker: this.speaker(), flags:comicChatFlags(), flavor });
            else await foundry.documents.ChatMessage.create({ speaker: this.speaker(), flags:comicChatFlags(), content: flavor });
            return true;
        } finally { this._compactSaving=false; }
    }

    async applySave(changes, patch = {}) {
        const updates = {...patch};
        if ("die" in changes) updates["system.dieType"] = changes.die;
        if ("knockedOut" in changes) updates["system.knockedOut"] = changes.knockedOut;
        if (Object.keys(updates).length) return this.actor.update(updates);
    }
}


export class SCRPGLieutenantSheet extends SingleDieNPCSheet {
    async handleNPCAction(action, button) {
        if (action === "degrade" && !this.inactive) {
            return this.applySave(lowerLieutenantDie(this.actor.system.dieType));
        }
        return super.handleNPCAction(action, button);
    }
}

const selectOptions = (options, value) => options.map(({ id, name }) => ({
    value: id, label: name, selected: id === value
}));

export class SCRPGMinionSheet extends SingleDieNPCSheet {
    get savePolicy() { return minionSave; }
    get label() { return "minion"; }
    get allowedActions() { return minionAllowedActions(this.actor.system.commandedAction); }
    get template() { return "systems/scrpg/templates/sheets/minion-npc.hbs"; }

    async getData(options) {
        const data = await super.getData(options);
        const actionChoices = [{ id: "", name: "Any basic action (autonomous)" },
            ...BASIC_ACTIONS.map(name => ({ id: name, name }))];
        return { ...data, titleLabel: "Minion", actionChoices: selectOptions(actionChoices, data.system.commandedAction) };
    }

    async handleNPCAction(action, button) {
        if (action === "minor-twist" && !this.inactive) {
            const confirmed = await foundry.applications.api.DialogV2.confirm({
                window: {title: "Pay the minor twist?"}, rejectClose:false,
                content: "<p>Knock this minion out to keep its Overcome success.</p>"
            });
            if (confirmed) return this.applySave({ knockedOut: true });
            return;
        }
        return super.handleNPCAction(action, button);
    }
}

// Preserve ordinary minion restrictions: a Sidekick is a distinct, linked Actor.
export class SCRPGSidekickSheet extends SingleDieNPCSheet {
    get label() { return "sidekick"; }
    get savePolicy() { return minionSave; }
    get inactive() { return !this.actor.system.active || super.inactive; }
    get allowedActions() { return [...BASIC_ACTIONS, "Recover"]; }
    get template() { return "systems/scrpg/templates/sheets/minion-npc.hbs"; }

    async getData(options) {
        const data = await super.getData(options);
        const hero = await this.owningHero();
        const sidekickForms = await Promise.all(this.actor.items.filter(item=>item.type==="minionForm").map(async item=>({
            id:item.id, name:item.name,
            enrichedEffect:await foundry.applications.ux.TextEditor.implementation.enrichHTML(item.system.description ?? "")
        })));
        return { ...data, productSidekick: true, sidekickHeroName: hero?.name, sidekickGM: game.user.isGM,
            sidekickForms, sidekickStatus: data.system.knockedOut ? "Knocked out" : data.system.active ? "Active" : "Inactive" };
    }

    async _onDropItem(event,data) {
        if (!this.isEditable || !this.actor.isOwner) return false;
        const item=await foundry.documents.Item.implementation.fromDropData(data);
        if (item?.type!=="minionForm") return super._onDropItem(event,data);
        try {
            const attached=await attachCompanionForm(this.actor,item,game.user,()=>this.isEditable && this.actor.isOwner);
            if (!attached) ui.notifications.warn("Drop a readable Minion Form onto a world Sidekick you can edit.");
            return attached;
        } catch (error) {
            notify(error);
            return false;
        }
    }

    async owningHero() {
        const uuid = this.actor.system.heroUuid;
        const hero = uuid ? await foundry.utils.fromUuid(uuid).catch(()=>null) : null;
        return hero?.type === "hero" && hero.visible ? hero : null;
    }

    async rollSidekickAction(action) {
        return this.handleNPCAction("roll-action", {dataset:{actionName:action}});
    }

    async rollSidekickAbility(itemId) {
        return this.handleNPCAction("roll-ability", {dataset:{itemId}});
    }

    async restoreSidekickAtIssueStart() {
        if (!game.user.isGM || !this.actor.isOwner) return;
        const startingDie = "d" + dieSides(this.actor.system.startingDie);
        return this.actor.update({"system.dieType":startingDie,"system.knockedOut":false,"system.active":false});
    }

    async _updateObject(event, formData) {
        // Knockouts last through this issue. Do not save a stale Active control after a knockout.
        if (this.actor.system.knockedOut) delete formData["system.active"];
        delete formData["system.knockedOut"];
        return super._updateObject(event, formData);
    }

    async applySave(changes, patch = {}) {
        if (changes.knockedOut) return this.actor.update({...patch,"system.knockedOut":true,"system.active":false});
        return super.applySave(changes,patch);
    }

    async handleNPCAction(action, button) {
        if (action === "open-owning-hero") return (await this.owningHero())?.sheet?.render(true);
        if (["minor-twist", "degrade"].includes(action)) return;
        if (["roll-action", "roll-ability", "save"].includes(action)) {
            if (!this.actor.isOwner || !this.isEditable || this._sidekickRolling) return;
            this._sidekickRolling = true;
            try { return await super.handleNPCAction(action,button); }
            finally { this._sidekickRolling = false; }
        }
        if (["sidekick-ko", "sidekick-scene-recovery", "sidekick-restore"].includes(action)) {
            if (!game.user.isGM || !this.actor.isOwner || !this.isEditable) return;
            if (action === "sidekick-ko") return this.applySave({knockedOut:true});
            if (action === "sidekick-scene-recovery") {
                const system = this.actor.system;
                if (system.knockedOut) return ui.notifications.warn("This sidekick is knocked out until the next issue.");
                const die = dieSides(system.dieType);
                if (die >= dieSides(system.startingDie)) return;
                return this.actor.update({"system.dieType":"d" + DIE_SIDES[DIE_SIDES.indexOf(die)+1]});
            }
            const confirmed = await foundry.applications.api.DialogV2.confirm({window:{title:"Start the next issue?"},
                rejectClose:false,content:"<p>Restore this sidekick to its starting die, clear Knocked out, and leave it inactive.</p>"});
            if (confirmed) return this.restoreSidekickAtIssueStart();
            return;
        }
        return super.handleNPCAction(action, button);
    }
}

export class SCRPGSummonSheet extends SCRPGMinionSheet {
    get label() { return "summon"; }
    get template() { return "systems/scrpg/templates/sheets/summon-npc.hbs"; }

    async _onDropItem(event, data) {
        if (!this.isEditable || !this.actor.isOwner) return false;
        const item = await foundry.documents.Item.implementation.fromDropData(data);
        if (item?.type !== "minionForm") return super._onDropItem(event,data);
        try {
            const attached = await attachSummonForm(this.actor,item,game.user);
            if (!attached) ui.notifications.warn("Drop a readable Minion Form onto a world Summon you can edit.");
            return attached;
        } catch (error) {
            notify(error);
            return false;
        }
    }
    get inactive() { return super.inactive || Boolean(this.actor.system.dismissed); }

    // The roster owns its own local damage fields; a source sheet can be closed.
    async runRosterCombat(command, inputs = {}) {
        if (!this.actor.isOwner || !this.isEditable || this.inactive || this._npcBusy) return false;
        if (command === "roll-action" && !this.allowedActions.includes(inputs.action)) return false;
        if (command !== "roll-action" && command !== "save") return false;
        this._npcBusy = true;
        try {
            if (command === "save") return await this.resolveCompactDamage(inputs.damage, inputs.twice, inputs.expectedKey);
            return await super.handleNPCAction(command, {dataset:{actionName:inputs.action}});
        } finally {
            this._npcBusy = false;
        }
    }

    async getData(options) {
        const data = await super.getData(options);
        const heroes = [...game.actors].filter(actor => actor.type === "hero" && actor.visible);
        const timings = [{ id: "summoner-start", name: "Start of summoner's turn" },
            { id: "now-and-start", name: "Immediately, then at the start of summoner's turn" },
            { id: "other", name: "As specified by the source ability" }];
        const durations = [{ id: "scene", name: "End of scene" }, { id: "manual", name: "Special / manual" }];
        const forms = this.actor.items.filter(item => item.type === "minionForm");
        return { ...data, titleLabel: "Summon", isSummon: true,
            villainSummon: this.actor.flags?.scrpg?.villainSummon === true,
            productPageToggle: true, productBack: rememberedProductPage(this.actor) === "back",
            canAct: data.editable && !this.inactive,
            summoners: selectOptions(heroes, data.system.summonerId),
            timings: selectOptions(timings, data.system.turnTiming),
            durations: selectOptions(durations, data.system.durationMode),
            forms: await Promise.all(forms.map(async form => ({
                id: form.id, name: form.name,
                description: await foundry.applications.ux.TextEditor.implementation.enrichHTML(form.system.description ?? "")
            })))
        };
    }

    async handleNPCAction(action, button) {
        if (action === "creation-die") {
            const result = this.form.querySelector("[data-summon-creation-result]").value;
            return this.actor.update({ "system.dieType": summonDieFromEffect(result) });
        }
        if (action === "dismiss") return this.actor.update({ "system.dismissed": true });
        if (action === "restore") return this.actor.update({ "system.dismissed": false });
        return super.handleNPCAction(action, button);
    }
}


export class SCRPGMinionGroupSheet extends NPCSheet {
    get template() { return "systems/scrpg/templates/sheets/minion-group-npc.hbs"; }
    get allowedActions() { return minionAllowedActions(this.actor.system.commandedAction); }

    rosterSlots(system = this.actor.system) {
        return memberCardSlots(system.memberCards, system.counts, system.defeatedCount, GROUP_CAPACITY)
            .map((slot, index) => {
                if (!slot) return null;
                const key = slot.card ? "member-" + slot.card.id : "anonymous-" + index;
                return {...slot, key, selected: key === this._rosterSelection,
                    name: slot.card?.name || "Minion " + (index + 1),
                    status: slot.knockedOut ? "Knocked out" : slot.value};
            });
    }

    async visibleMemberSource(slot) {
        if (!slot?.card?.sourceUuid) return null;
        // A visible Limited actor is not permission to read its full notes/items.
        const source = await foundry.utils.fromUuid(slot.card.sourceUuid).catch(() => null);
        return source?.documentName === "Actor" && source.type === "singleMinion" &&
            source.visible && source.testUserPermission(game.user, "OBSERVER") ? source : null;
    }

    async memberDetail(slot) {
        if (!slot) return null;
        const source = await this.visibleMemberSource(slot);
        const abilities = [];
        const productPowers = [];
        const productQualities = [];
        for (const item of source?.items ?? []) {
            if (!["power","quality","ability"].includes(item.type)) continue;
            const trait = item.type !== "ability";
            const text = trait ? item.system.description : item.system.gameText;
            const rows = item.type==="power" ? productPowers : item.type==="quality" ? productQualities : abilities;
            rows.push({id:item.id,name: item.name, kind: trait ? (item.type==="power" ? "Power" : "Quality") : item.system.type,
                enrichedEffect: await foundry.applications.ux.TextEditor.implementation.enrichHTML(text ?? "")});
        }
        const prototypeImage = source?.prototypeToken?.texture?.src || slot.card?.img;
        return {...slot, sourceAvailable: Boolean(source), canOpenSource: Boolean(source?.sheet),
            npcName: slot.name, productCount: 1, productLabel: "Minion", prototypeImage,
            productPageToggle: true, productBack: rememberedProductPage(this.actor, slot.key) === "back",
            combatLegacy: !slot.card,
            combatEditable: this.isEditable && this.actor.isOwner && Boolean(slot.card),
            combatCanRoll: this.isEditable && this.actor.isOwner && Boolean(slot.card) && !slot.knockedOut,
            combatModifiers: slot.card ? combatFieldsFor(slot.card.combatModifiers) : undefined,
            basicActions: source ? minionAllowedActions(source.system.commandedAction) : this.allowedActions,
            compactCombat:npcCombatView(this.actor,source ? minionAllowedActions(source.system.commandedAction) : this.allowedActions,slot.key,this),
            abilityRoll: "member-roll-ability",
            npcPortrait: source?.img || slot.card?.img, showProductToken: Boolean(prototypeImage),
            system: {dieType: slot.value || slot.card?.die, description: source?.system.description,
                notes: source?.system.notes, alias: source?.system.alias},
            fallback: slot.card ? "The source actor is unavailable. You can still manage this roster entry."
                : "This member came from a saved group count and has no linked Individual Minion actor.",
            abilities, productPowers, productQualities, productAbilityLabel: abilities.length === 1 ? "Ability" : "Abilities"};
    }

    async getData(options) {
        const data = await super.getData(options);
        const sys = this.actor.system;
        const counts = groupCounts(sys.counts);
        const actionChoices = [{ id: "", name: "Any basic action (autonomous)" },
            ...BASIC_ACTIONS.map(name => ({ id: name, name }))];
        const activeCount = groupSize(counts);
        const mode = groupEncounterMode(sys);
        const modeLabel = value => value === "H" ? "\u24bd" : value === "halfH" ? "\u00bd H" : value;
        const slots = this.rosterSlots(sys);
        const occupancy = groupOccupancy(counts, sys.defeatedCount);
        return { ...data, titleLabel: "Minion Control", basicActions: this.allowedActions,
            productGroup: true, groupCanRoll: data.editable, productCanEditCount: data.editable, productCount: modeLabel(mode), productPerHero: mode === "H", productHalfHero: mode === "halfH",
            encounterChoices: GROUP_ENCOUNTER_MODES
                .map(value => ({value, label: modeLabel(value), selected: value === mode})),
            slots, occupancy, capacity: GROUP_CAPACITY, overCapacity: occupancy > GROUP_CAPACITY,
            memberDetail: await this.memberDetail(slots.find(slot => slot?.selected)),
            batchOpen: this._rosterDisclosures?.batch, appearanceOpen: this._rosterDisclosures?.appearance,
            actionChoices: selectOptions(actionChoices, sys.commandedAction), buckets: dice.map(d => ({
                ...d, count: counts[d.value], selected: sys.dieType === d.value
            })), activeCount, rollLimit: GROUP_ROLL_LIMIT
        };
    }

    activateListeners(html) {
        super.activateListeners(html);
        const slots = new Map(this.rosterSlots().filter(Boolean).map(slot => [slot.key, slot]));
        html.find("[data-roster-select]").on("click", event => {
            const key = event.currentTarget.dataset.rosterSelect;
            if (!slots.has(key)) return;
            this._rosterSelection = key;
            this._rosterFocus = {detail: true};
            this.render(false);
        });
        html.find("[data-roster-open-source]").on("click", async () => {
            const source = await this.visibleMemberSource(slots.get(this._rosterSelection));
            source?.sheet?.render(true);
        });
        html.find("[data-roster-disclosure]").on("toggle", event => {
            const {open, dataset} = event.currentTarget;
            (this._rosterDisclosures ??= {})[dataset.rosterDisclosure] = open;
        });
        html.find("[data-roster-defeated]").on("change", async event => {
            const checkbox = event.currentTarget;
            try {
                const result = await this.changeSlot(slots.get(checkbox.dataset.rosterDefeated),
                    "toggle", checkbox.checked, checkbox === checkbox.ownerDocument.activeElement);
                if (!result && checkbox.isConnected) checkbox.checked = !checkbox.checked;
            } catch (error) {
                checkbox.checked = !checkbox.checked;
                notify(error);
            }
        });
        const focus = this._rosterFocus;
        this._rosterFocus = undefined;
        if (focus?.detail) html.find("[data-roster-detail-focus]")[0]?.focus();
        else if (focus?.heading) html.find("[data-roster-heading]")[0]?.focus();
        else if (focus?.key) {
            [...html.find("[data-roster-defeated]")]
                .find(element => element.dataset.rosterDefeated === focus.key)?.focus();
        }
    }

    async changeSlot(slot, action, defeated, focus = false) {
        if (!slot || !this.isEditable || !this.actor.isOwner) return false;
        return this.queueGroupWrite(async () => {
            if (!this.isEditable || !this.actor.isOwner) return false;
            const live = this.actor.system;
            const currentSlot = slot.card
                ? this.rosterSlots(live).find(entry => entry?.card?.id === slot.card.id)
                : slot;
            if (!currentSlot || (action === "toggle" && Boolean(currentSlot.knockedOut) === defeated)) return false;
            const next = changeRosterSlot(live.memberCards, live.counts, live.defeatedCount,
                currentSlot, action, live.dieType);
            if (!next) return false;
            if (action === "remove" && this._rosterSelection === slot.key) {
                this._rosterSelection = undefined;
                this._rosterFocus = {heading: true};
            }
            if (focus && slot.card) this._rosterFocus = {key: slot.key};
            return this.actor.update({"system.counts": next.counts, "system.defeatedCount": next.defeated,
                "system.memberCards": next.cards});
        });
    }

    queueGroupWrite(write) {
        const queued = (this._groupWrite ?? Promise.resolve()).then(write);
        this._groupWrite = queued.catch(() => {});
        return queued;
    }

    async _onDropActor(event, data) {
        if (!this.isEditable || !this.actor.isOwner) return false;
        try {
            const source = data?.type === "Actor" && typeof data.uuid === "string"
                ? await foundry.utils.fromUuid(data.uuid) : null;
            if (source?.documentName !== "Actor" || source.type !== "singleMinion" || !source.visible) {
                throw new Error("Drop a visible Individual Minion actor onto this group.");
            }
            return await this.queueGroupWrite(() => {
                if (!this.isEditable || !this.actor.isOwner) return false;
                const current = this.actor.system;
                const counts = groupReinforce(current.counts, source.system.dieType, 1, current.defeatedCount);
                const cards = reconcileMemberCards(current.memberCards, current.counts, current.defeatedCount);
                cards.push(createMemberCard(source, foundry.utils.randomID()));
                return this.actor.update({"system.counts": counts, "system.memberCards": cards});
            });
        } catch (error) { notify(error); return false; }
    }

    async _updateObject(event, formData) {
        // Roster state is written only by slot actions, drops and saves.
        const fields = new Set(["name", "system.alias", "system.description", "system.notes",
            "system.encounterMode", "system.commandedAction", "system.dieType", "system.saveModifier"]);
        const patch = Object.fromEntries(Object.entries(formData).filter(([key]) => fields.has(key)));
        return this.queueGroupWrite(() => this.isEditable && this.actor.isOwner && super._updateObject(event, patch));
    }

    saveFormula(die) {
        const mod = Number(this.actor.system.saveModifier ?? 0);
        if (!Number.isSafeInteger(mod) || Math.abs(mod) > 999) throw new Error("Invalid save modifier.");
        const twice = this.form.querySelector("[data-save-twice]").checked;
        return (twice ? "2" + die + "kh" : die) + (mod < 0 ? " - " + Math.abs(mod) : " + " + mod);
    }

    async updateCombatModifier(field, value, key = this._rosterSelection) {
        const normalized = normalizeNpcCombatModifier(field,value);
        return this.queueGroupWrite(() => {
            const slot = this.rosterSlots().find(slot => slot?.key === key);
            if (!slot?.card || !this.isEditable || !this.actor.isOwner) return false;
            const {memberCards,counts,defeatedCount} = this.actor.system;
            const modifiers = {...npcCombatModifiers(slot.card.combatModifiers), [field]:normalized};
            const cards = changeRosterCombatModifiers(memberCards, counts, defeatedCount, slot.card.id, modifiers);
            return this.actor.update({"system.memberCards":cards}, {render:false});
        });
    }

    async memberCombat(action, button) {
        const panel = button.closest("[data-roster-member-key]");
        const key = panel?.dataset.rosterMemberKey;
        const payload = {...button.dataset};
        const combat = panel?.querySelector("[data-npc-combat]");
        const damage = combat?.querySelector("[data-npc-combat-damage]")?.value;
        const twice = combat?.querySelector("[data-npc-combat-twice]")?.checked;
        const modifier = combat?.querySelector("[data-member-save-modifier]")?.value;
        return this.queueGroupWrite(async () => {
            if (!this.isEditable || !this.actor.isOwner) return false;
            const slot = this.rosterSlots().find(entry => entry?.key === key);
            if (!slot?.card || slot.knockedOut) return false;
            if (action === "member-save") {
                const saved=await this.saveMember(slot,damage,twice,modifier);
                if (saved && combat) combat.querySelector("[data-npc-combat-damage]").value="0";
                return saved;
            }
            const source = await this.visibleMemberSource(slot);
            const ability = action === "member-roll-ability"
                ? source?.items.find(item => item.id === payload.itemId && item.type === "ability" && item.system.type === "A") : null;
            const available = source ? minionAllowedActions(source.system.commandedAction) : this.allowedActions;
            if (action === "member-roll-ability" ? !ability : !available.includes(payload.actionName)) return false;
            const {memberCards,counts,defeatedCount} = this.actor.system;
            const modifiers = npcCombatModifiers(slot.card.combatModifiers);
            const chips = npcChips(this.actor,slot.key);
            const conditions=npcActionSceneMods(source ?? this.actor,ability,payload.actionName,source ? this.actor : null);
            const formula = combatFormula("d" + dieSides(slot.value), npcCombatModifierTotal(modifiers)+npcChipTotal(chips,"action")+sceneBonus(conditions));
            const roll = await new foundry.dice.Roll(formula).evaluate();
            const patch=spentNpcChipPatch(this.actor,slot.key,chips,["action"]);
            if (modifiers.bonus || modifiers.penalty) {
                patch["system.memberCards"] = changeRosterCombatModifiers(memberCards, counts, defeatedCount,
                    slot.card.id, consumeNpcCombatModifiers(modifiers));
            }
            if (Object.keys(patch).length) await this.actor.update(patch);
            return roll.toMessage({speaker:this.speaker(), flags:comicChatFlags(),
                flavor:sceneFlavor(slot.name + ": " + (ability?.name ?? payload.actionName),conditions)});
        });
    }

    async resolveDroppedNpcDamage(incoming,twice,scope,modifier=0,expectedKey) {
        return this.queueGroupWrite(async()=>{
            if (!this.isEditable || !this.actor.isOwner) return false;
            const slot=this.rosterSlots().find(entry=>entry?.key===scope);
            if (!slot?.card || slot.knockedOut) return false;
            return this.saveMember(slot,incoming,twice,modifier,expectedKey);
        });
    }

    async saveMember(slot, damage, twice, modifier, expectedKey=npcDamageState(this.actor,slot.key).pending?.key) {
        const sys = this.actor.system;
        const chips=npcChips(this.actor,slot.key);
        const adjusted=adjustedNpcSave(chips,damage,modifier);
        if (adjusted.raw===0) return;
        const policy = minionSave(slot.value,adjusted.damage);
        const roll = policy.outcome === "roll-save"
            ? await new foundry.dice.Roll(combatFormula(twice ? "2" + slot.value + "kh" : slot.value,adjusted.saveMod)).evaluate()
            : null;
        const next = applyRosterMemberSave(sys.memberCards,sys.counts,sys.defeatedCount,slot.card.id,adjusted.damage,roll?.total);
        if (!this.isEditable || !this.actor.isOwner) return false;
        const patch={...spentNpcChipPatch(this.actor,slot.key,chips,roll ? ["damage","save"] : ["damage"]),
            ...completeNpcDamagePatch(this.actor,slot.key,expectedKey)};
        if (adjusted.damage>0) Object.assign(patch,{"system.memberCards":next.cards,"system.counts":next.counts,
            "system.defeatedCount":next.defeated});
        if (Object.keys(patch).length) await this.actor.update(patch);
        const flavor = foundry.utils.escapeHTML(slot.name + ": damage save (" + adjusted.raw + " incoming → " + adjusted.damage + "): "
            + next.result.outcome.replaceAll("-", " "));
        resetNpcDamageScratch(this,slot.key);
        if (roll) await roll.toMessage({speaker:this.speaker(),flags:comicChatFlags(),flavor});
        else await foundry.documents.ChatMessage.create({speaker:this.speaker(),flags:comicChatFlags(),content:flavor});
        return true;
    }

    async handleNPCAction(action, button) {
        if (["member-roll-action","member-roll-ability","member-save"].includes(action)) {
            return this.memberCombat(action, button);
        }
        if (action === "remove-roster-member") {
            return this.changeSlot(this.rosterSlots().find(slot => slot?.key === button.dataset.slotKey), "remove");
        }
        if (["group-roll", "group-save", "group-ability"].includes(action)) {
            const die = "d" + dieSides(this.form.querySelector("[data-active-tier]").value);
            return this.queueGroupWrite(() => this.actor.isOwner && this.rollGroup(action, button, die));
        }
        return super.handleNPCAction(action, button);
    }

    async rollGroup(action, button, die) {
        const sys = this.actor.system;
        const count = groupRequestedRolls(sys.counts, die, this.form.querySelector("[data-affected-count]").value);
        const ability = action === "group-ability" ? this.actor.items.get(button.dataset.itemId) : null;
        if (action === "group-ability" && (ability?.type !== "ability" || ability.system.type !== "A")) return;
        if (action === "group-roll" && !this.allowedActions.includes(button.dataset.actionName)) return;
        const saving = action === "group-save";
        const damage = Number(this.form.querySelector("[data-group-damage]").value);
        if (saving && (!Number.isSafeInteger(damage) || damage < 1)) throw new Error("Enter positive whole-number damage.");
        const conditions=saving ? [] : npcActionSceneMods(this.actor,ability,button.dataset.actionName);
        const formula = saving ? this.saveFormula(die) : combatFormula(die,sceneBonus(conditions));
        const rolls = [];
        for (let i = 0; i < count; i++) rolls.push(await new foundry.dice.Roll(formula).evaluate());
        const results = rolls.map(roll => roll.total);
        let title = (ability?.name ?? button.dataset.actionName ?? "Damage saves") + " (" + count + " × " + die + ")";
        if (saving) {
            const next = groupDamageSaves(sys.counts, die, damage, results);
            const cards = applyMemberCardSaves(sys.memberCards, sys.counts, sys.defeatedCount, die, damage, results);
            await this.actor.update({ "system.counts": next.counts, "system.memberCards": cards,
                "system.defeatedCount": Number(sys.defeatedCount ?? 0) + next.defeated });
            title += " — " + next.defeated + " knocked out, " + next.downgraded + " stepped down, "
                + next.unchanged + " unchanged";
        }
        // Present each minion's result, not an aggregate damage total.
        const content = "<p><strong>" + sceneFlavor(title,conditions) + "</strong></p><p>"
            + results.join(", ") + "</p>";
        return foundry.documents.ChatMessage.create({ speaker: this.speaker(), flags:comicChatFlags(), content, rolls });
    }
}
