import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
    villainHealth, villainHealthZone, villainRollFormula, summarizeRoll,
    lieutenantSave, lowerLieutenantDie
} from "../module/npcs/rules.js";

test("villain Health uses approach + archetype + five per hero + upgrades", () => {
    assert.equal(villainHealth({ approachHealth: 20, archetypeHealth: 10, heroCount: 4, upgradeHealth: 0 }), 50);
    assert.equal(villainHealth({ approachHealth: 20, archetypeHealth: -5, heroCount: 3, upgradeHealth: 10 }), 40);
    assert.throws(() => villainHealth({ approachHealth: 20, archetypeHealth: 0, heroCount: 3.1, upgradeHealth: 10 }));
});

test("printed villain Health bands, including 100+, and no invented band for 42", () => {
    for (const [hp, max, status] of [
        [41, 60, "Green"], [40, 60, "Yellow"], [17, 60, "Yellow"], [16, 60, "Red"],
        [1, 60, "Red"], [0, 60, "Out"], [75, 125, "Green"], [74, 125, "Yellow"], [25, 125, "Red"], [24, 42, null]
    ]) assert.equal(villainHealthZone(hp, max), status);
});

test("villain pool keeps the same three dice and ranks their results, including ties", () => {
    assert.equal(villainRollFormula("d12", "d6", "d8"), "{d12,d6,d8}");
    assert.deepEqual(summarizeRoll([{ total: 2 }, { total: 5 }, { total: 5 }]), { max: 5, mid: 5, min: 2 });
    assert.throws(() => villainRollFormula("d20", "d6", "d8"));
});

test("lieutenant damage-save and twist outcomes match the one-die rules", () => {
    assert.equal(lieutenantSave("d8", 0).outcome, "no-damage");
    assert.equal(lieutenantSave("d8", 15).outcome, "roll-save");
    assert.equal(lieutenantSave("d8", 16).outcome, "immediate-knockout");
    assert.equal(lieutenantSave("d8", 6, 6).outcome, "saved");
    assert.deepEqual(lieutenantSave("d8", 6, 5).changes, { die: "d6", knockedOut: false });
    assert.deepEqual(lieutenantSave("d4", 6, -1).changes, { knockedOut: true });
    assert.deepEqual(lowerLieutenantDie("d12"), { die: "d10", knockedOut: false });
    assert.deepEqual(lowerLieutenantDie("d4"), { knockedOut: true });
});

function installNPCSheetFixture() {
    globalThis.foundry = {
        appv1: { sheets: { ActorSheet: class {
            get isEditable() { return this.actor.isOwner && !this.actor.readOnly; }
            async _onDropItemCreate(list) { return this.actor.createEmbeddedDocuments("Item", list); }
        } } },
        utils: { deepClone: structuredClone }
    };
    globalThis.ui = { notifications: { warn() {} } };
}

test("drag-and-drop creates independent embedded entries and preserves custom status rows", async () => {
    installNPCSheetFixture();
    const { SCRPGVillainSheet, SCRPGLieutenantSheet } = await import("../module/sheets/SCRPGNPCSheets.js");
    const villain = new SCRPGVillainSheet();
    const custom = { name: "Custom Status", type: "villainStatus", system: { dieType: "d8" } };
    const patches = [];
    villain.actor = {
        type: "villain", isOwner: true, items: [custom],
        async createEmbeddedDocuments(kind, data) {
            assert.equal(kind, "Item");
            this.items.push(...data); return data;
        },
        async update(data) { patches.push(data); }
    };
    const power = { _id: "abcdefghijklmnop", type: "power", name: "Fire", system: { dieType: "d8" } };
    await villain._onDropItemCreate(power);
    assert.equal(villain.actor.items[1]._id, undefined);
    assert.equal(power._id, "abcdefghijklmnop");
    assert.equal(await villain._onDropItemCreate({ type: "ability", flags: { scrpg: { audience: "hero" } } }), false);
    const build = { type: "villainArchetype", name: "Inventor", system: { health: 10 },
        flags: { scrpg: { page: 228, statusBasis: "Inventions", statusRows: [{ name: "Four", die: "d12" }] } } };
    await villain._onDropItemCreate(build);
    await villain._onDropItemCreate(build);
    assert.equal(villain.actor.items.length, 3);
    assert.equal(villain.actor.items[0], custom);
    assert.equal(villain.actor.items[2].system.dieType, "d12");
    assert.deepEqual(patches[0], {
        "system.archetype": "Inventor", "system.villainBuild.archetypeHealth": 10,
        "system.statusBasis": "Inventions", "system.statusRowId": "manual"
    });
    const lieutenant = new SCRPGLieutenantSheet();
    lieutenant.actor = { type: "lieutenant", isOwner: false };
    assert.equal(await lieutenant._onDropItemCreate({ type: "ability" }), false);
    lieutenant.actor.isOwner = true;
    assert.equal(await lieutenant._onDropItemCreate({ type: "quality" }), false);
});

test("minions, lieutenants and groups copy Power/Ability drops and create either inline without changing their roll dice", async () => {
    installNPCSheetFixture();
    const rolls = [];
    const rendered = [];
    foundry.dice = { Roll: class {
        constructor(formula) { this.formula = formula; this.total = 4; }
        evaluateSync() { rolls.push(this.formula); return this; }
        async toMessage() {}
    } };
    foundry.documents = { ChatMessage: { getSpeaker: () => ({}), async create() {} } };
    foundry.utils.escapeHTML = String;
    const { SCRPGLieutenantSheet, SCRPGMinionSheet, SCRPGMinionGroupSheet, SCRPGSummonSheet } =
        await import("../module/sheets/SCRPGNPCSheets.js");
    const power = { _id: "world-power", type: "power", name: "Electric Armor",
        system: { dieType: "d12", description: "Protective sparks." } };
    const ability = { _id: "world-ability", type: "ability", name: "Discharge", system: { type: "A", dieType: "d10" } };
    for (const [type, Sheet] of [["lieutenant", SCRPGLieutenantSheet], ["singleMinion", SCRPGMinionSheet],
        ["minionGroup", SCRPGMinionGroupSheet]]) {
        const sheet = new Sheet();
        const writes = [];
        const items = new Map();
        sheet.actor = { type, isOwner: true, items, system: { dieType: "d6", counts: { d6: 1 } },
            async createEmbeddedDocuments(kind, sources) {
                assert.equal(kind, "Item");
                writes.push(...sources);
                return sources.map(source => {
                    const id = "embedded-" + items.size;
                    const embed = { ...source, id, sheet: { render: opened => rendered.push([source.type, opened]) } };
                    items.set(id, embed);
                    return embed;
                });
            } };
        await sheet._onDropItemCreate([power, ability, { type: "quality" },
            { ...ability, flags: { scrpg: { audience: "hero" } } }]);
        assert.deepEqual(writes.map(item => item.type), ["power", "ability"]);
        assert.equal(writes[0]._id, undefined);
        assert.equal(writes[1]._id, undefined);
        assert.notEqual(writes[0].system, power.system);
        assert.equal(writes[0].system.description, power.system.description);
        assert.equal(power._id, "world-power");
        assert.equal(ability._id, "world-ability");
        for (const itemType of ["power", "ability", "quality"]) {
            await sheet.handleNPCAction("create", { dataset: { itemType } });
        }
        assert.deepEqual(writes.map(item => item.type), ["power", "ability", "power", "ability"]);
        assert.deepEqual(rendered.splice(0), [["power", true], ["ability", true]]);

        const rollAction = type === "minionGroup" ? "group-ability" : "roll-ability";
        sheet.form = { querySelector: key => ({ value: key === "[data-active-tier]" ? "d6" : "1" }) };
        await sheet.handleNPCAction(rollAction, { dataset: { itemId: "embedded-0" } });
        assert.deepEqual(rolls, [], "a Power may not roll on this sheet");
        await sheet.handleNPCAction(rollAction, { dataset: { itemId: "embedded-1" } });
        assert.deepEqual(rolls.splice(0), ["d6"], "the Ability must roll only the actor/bucket's die");
        assert.equal(sheet.actor.system.dieType, "d6");

        sheet.actor.readOnly = true;
        assert.equal(await sheet._onDropItemCreate(power), false);
        await sheet.handleNPCAction("create", { dataset: { itemType: "power" } });
        sheet.actor.readOnly = false;
        sheet.actor.isOwner = false;
        assert.equal(await sheet._onDropItemCreate(ability), false);
        await sheet.handleNPCAction("create", { dataset: { itemType: "ability" } });
        assert.equal(writes.length, 4);
    }
    const summon = new SCRPGSummonSheet();
    summon.actor = { type: "summon", isOwner: true };
    assert.equal(await summon._onDropItemCreate(power), false);
});

const root = process.env.FOUNDRY_APP_ROOT;

test("both NPC templates compile and render with installed Handlebars", { skip: !root }, async () => {
    const require = createRequire(join(root, "package.json"));
    const handlebars = require("handlebars").create();
    handlebars.registerHelper("eq", (a, b) => a === b);
    handlebars.registerHelper("checked", (x) => x ? "checked" : "");
    handlebars.registerHelper("scrpgDieLabel", x => x);
    const source = path => readFile(new URL("../templates/" + path, import.meta.url), "utf8");
    for (const name of ["npc-abilities", "npc-portrait", "npc-product-overview"]) {
        handlebars.registerPartial("systems/scrpg/templates/partials/" + name + ".hbs", await source("partials/" + name + ".hbs"));
    }
    const villain = handlebars.compile(await source("sheets/villain-npc.hbs"))({
        npcName: "Proof Villain", editable: true, system: { wounds: { value: 20, max: 50 } },
        powers: [{ id: "one", name: "Flight", dieType: "d10", selected: true }],
        standardAbilities: [{ id: "two", name: "Test attack", kind: "A", enrichedEffect: "<p>Test.</p>" }]
    });
    assert.match(villain, /Flight/);
    assert.match(villain, /name="system\.wounds\.value"/);
    assert.match(villain, /data-npc-action="ability-pool"/);
    assert.match(villain, /<p>Test\.<\/p>/);
    const lieutenantTemplate = handlebars.compile(await source("sheets/lieutenant-npc.hbs"));
    const lieutenantData = {
        npcName: "Proof Lieutenant", editable: true, system: { dieType: "d8", description: "Separate description", notes: "Existing notes" },
        productCount:1, productLabel:"Lieutenant", productAbilityLabel:"Abilities", npcPortrait:"art.webp",
        productLargeArt:true, productBack:true, combatEditable:true, combatCanRoll:true,
        basicActions: ["Attack"], savingDie: [{ value: "d8", label: "d8", selected: true }]
    };
    const lieutenant = lieutenantTemplate(lieutenantData);
    const overview = lieutenantTemplate({...lieutenantData, productBack:false});
    assert.match(lieutenant, /data-npc-combat-damage/);
    assert.match(lieutenant, /data-npc-combat-twice/);
    assert.match(lieutenant, /npc-product-count">1/);
    assert.match(lieutenant, /npc-product-spread-large/);
    assert.match(overview, /name="system.description"[^>]+>Separate description/);
    assert.match(overview, /name="system.notes"[^>]+>Existing notes/);
    assert.doesNotMatch(lieutenant, /system\.wounds/);
});

const staged = process.env.SCRPG_PRIVATE_TEST_ROOT;

test("private package matches Foundry's manifest schema and NeDB reader", { skip: !root || !staged }, async () => {
    const require = createRequire(join(root, "package.json"));
    const NEDB = require("nedb-promises");
    const f = await import(pathToFileURL(join(root, "common", "server.mjs")).href);
    const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
    globalThis.release = { version: pkg.version, generation: 14, maxStableGeneration: 14, maxGeneration: 14 };
    const manifest = JSON.parse(await readFile(join(staged, "system.json"), "utf8"));
    globalThis.getDocumentClass = name => f.documents["Base" + name];
    const normalized = new f.packages.BaseSystem(structuredClone(manifest), { strict: true }).toObject();
    const counts = { macros: 3, powers: 54, qualities: 25, "hero-abilities": 378,
        "villain-abilities": 219, "villain-builds": 32, villains: 4, lieutenants: 8 };
    const actorTypes = new Set(["villain", "lieutenant"]);
    assert.equal(normalized.id, "scrpg");
    assert.equal(normalized.packs.length, Object.keys(counts).length);
    for (const pack of normalized.packs) {
        assert.equal(pack.path, "packs/" + pack.name);
        let entities;
        if (pack.type === "Macro") {
            const {ClassicLevel} = require("classic-level");
            const db = new ClassicLevel(join(staged, pack.path), {valueEncoding: "json", createIfMissing: false});
            try {
                await db.open();
                entities = await db.sublevel(f.documents.BaseMacro.metadata.collection, {valueEncoding: "json"}).values().all();
            } finally {
                await db.close();
            }
        } else {
            const store = NEDB.create({ filename: join(staged, pack.path + ".db"), corruptAlertThreshold: 0 });
            await store.load();
            entities = await store.find({});
        }
        assert.equal(entities.length, counts[pack.name], pack.name);
        assert.equal(new Set(entities.map(e => e._id)).size, counts[pack.name], pack.name);
        for (const entity of entities) {
            assert.ok(entity.name);
            if (pack.type === "Actor") {
                assert.ok(actorTypes.has(entity.type));
                assert.equal(new Set(entity.items.map(e => e._id)).size, entity.items.length);
                if (entity.type === "lieutenant") assert.match(entity.system.dieType, /^d(?:4|6|8|10|12)$/);
            }
        }
        if (pack.name === "villains") {
            const blade = entities.find(e => e.name === "Baron Blade");
            assert.equal(blade.system.wounds.max, 50);
            assert.equal(blade.items.find(e => e.name === "Inventions").system.dieType, "d12");
        }
    }
});
