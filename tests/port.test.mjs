import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { join } from "node:path";

// The startup/sheet and game-flow tests stub browser-only Foundry APIs. The
// optional manifest test below uses the classes in the installed Foundry app.
const hooks = new Map(), registrations = [], settings = [], menus = [], keys = [], templates = [], messages = [];
const core = { mergeObject: (a, b) => ({ ...a, ...b }) };
class Actor {}
class Item {}
class JournalEntryPage {}
class ActorSheet { static defaultOptions = {}; }
class ItemSheet { static defaultOptions = {}; }
class FakeRoll {
    constructor(formula) { this.formula = formula; }
    async evaluate() {
        this.dice = this.formula.startsWith("{") ? [
            { faces: 12, total: 2 }, { faces: 6, total: 5 }, { faces: 8, total: 5 }
        ] : [{ faces: Number(this.formula.slice(1)), total: 3 }];
        return this;
    }
    async toMessage(data) {
        messages.push({ data, roll: this });
        return data;
    }
}
const fakeFoundry = {
    abstract: {TypeDataModel: class {}}, data: {fields: {}},
    appv1: { sheets: { ActorSheet, ItemSheet } },
    dice: { Roll: FakeRoll },
    documents: {
        Actor, Item, JournalEntryPage, Folder: { implementation: {} },
        ChatMessage: { getSpeaker: () => ({ actor: "fixture" }), create: (data) => data }
    },
    utils: core,
    applications: {
        api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (base) => class extends base {} },
        sheets: {ItemSheetV2:ItemSheet,journal:{JournalEntryPageHandlebarsSheet: class {
            static EDIT_PARTS = {header:{},footer:{}};
        }}},
        apps: { DocumentSheetConfig: { registerSheet: (...args) => registrations.push(args) } },
        handlebars: {
            loadTemplates: async (paths) => templates.push(...paths),
            renderTemplate: async (path, context) => ({ path, context })
        }
    }
};
Object.assign(globalThis, {
    foundry: fakeFoundry, CONFIG: {Actor: {dataModels: {}}, Item: {dataModels: {}}, JournalEntryPage:{dataModels:{},typeLabels:{}}}, Hooks: { once: (key, fn) => hooks.set(key, fn), on: (key, fn) => hooks.set(key, fn) },
    Handlebars: { registerHelper() {} },
    game: { actors: [], keybindings: { register: (...args) => keys.push(args) }, settings: { register: (...args) => settings.push(args), registerMenu: (...args) => menus.push(args), get: () => true } }
});
const src = (name) => new URL("../" + name, import.meta.url);
const { TaskCheck, SingleCheck, RollAllMinions } = await import(src("module/dice.js"));
const { sceneStatusUpdate, SetGreen, SetYellow, SceneReset } = await import(src("module/scene.js"));
await import(src("SCRPG.js"));
const manifest = JSON.parse(await readFile(src("system.json"), "utf8"));
const schema = JSON.parse(await readFile(src("tests/fixtures/legacy-template.json"), "utf8"));

test("registers actor and item sheets without legacy globals, and finds each preloaded template", async () => {
    hooks.get("init")();
    assert.equal(typeof hooks.get("createActor"), "function");
    assert.deepEqual(registrations.map(([type, scope, cls, options]) =>
        [type.name, scope, cls.name, options.makeDefault]), [
        ["Item", "SCRPG", "SCRPGItemSheet", true], ["Actor", "SCRPG", "SCRPGCharacterSheet", true],
        ["Actor", "SCRPG", "SCRPGVillainSheet", true], ["Actor", "SCRPG", "SCRPGLieutenantSheet", true],
        ["Actor", "SCRPG", "SCRPGSidekickSheet", true], ["Actor", "SCRPG", "SCRPGMinionSheet", true], ["Actor", "SCRPG", "SCRPGSummonSheet", true],
        ["Actor", "SCRPG", "SCRPGSummonsRosterSheet", true], ["Actor", "SCRPG", "SCRPGMinionGroupSheet", true], ["Actor","SCRPG","SCRPGTwistSheet",true], ["Actor","SCRPG","SCRPGPlanningSheet",true], ["JournalEntryPage","SCRPG","SCRPGCampaignJournalSheet",true]
    ]);
    assert.deepEqual(Object.keys(CONFIG.Actor.dataModels).filter(type=>!["adventure","challenge","twist","sidekick","summonsRoster"].includes(type)), schema.Actor.types);
    assert.deepEqual(Object.keys(CONFIG.Item.dataModels), schema.Item.types);
    assert.deepEqual(Object.keys(CONFIG.JournalEntryPage.dataModels),["campaignManager"]);
    assert.equal(typeof hooks.get("renderJournalDirectory"), "function");
    assert.equal(settings.length, 4);
    assert.equal(menus.length, 2);
    const installer = menus.find(([,key]) => key === "installPrivateContent");
    assert.equal(installer[2].restricted,true);
    assert.equal(typeof hooks.get("ready"),"function");
    assert.equal(typeof hooks.get("renderCompendiumDirectory"),"function");
    assert.equal(keys[0][1],"compendiumBrowser");
    const [namespace, key, credits] = menus[0];
    assert.equal(namespace, "scrpg");
    assert.equal(key, "credits");
    assert.equal(credits.restricted, false);
    assert.ok(new credits.type() instanceof fakeFoundry.applications.api.ApplicationV2);
    assert.equal(credits.type.PARTS.credits.template, "systems/scrpg/templates/apps/credits.hbs");
    const layout = settings.find(([, key]) => key === "heroSheetLayout")[2];
    assert.equal(layout.scope, "user");
    assert.equal(layout.default, "book");
    assert.deepEqual(Object.keys(layout.choices), ["book", "beta", "classic"]);
    assert.equal(new Set(templates).size, templates.length);
    for (const name of ["book-companion-masthead","book-hero-summons","book-hero-minions"]) {
        assert.ok(templates.includes("systems/scrpg/templates/partials/" + name + ".hbs"), name);
    }
    await Promise.all(templates.map(path => access(src(path.replace("systems/scrpg/", "")))));
});

test("keeps the system id and actor types and points to the GitHub fork", async () => {
    assert.equal(manifest.id, "scrpg");
    assert.equal(manifest.compatibility.minimum, "14");
    assert.equal(manifest.compatibility.verified, "14.371");
    assert.equal(manifest.url, "https://github.com/Rzachprime/SCRPG-Foundry-Fork");
    assert.equal(manifest.manifest, "https://raw.githubusercontent.com/Rzachprime/SCRPG-Foundry-Fork/main/system.json");
    assert.equal(manifest.download, `${manifest.url}/releases/download/v${manifest.version}/scrpg.zip`);
    assert.deepEqual(schema.Actor.types, ["hero", "villain", "environment", "scene", "minion", "lieutenant", "singleMinion", "summon", "minionGroup"]);
    assert.equal(manifest.primaryTokenAttribute, "wounds");
    await Promise.all([...manifest.esmodules, ...manifest.styles, ...manifest.packs.map(p => p.path)]
        .map(path => access(src(path))));
});

const actorFixture = () => ({
    type: "hero",
    system: { firstDie: "d12", secondDie: "d6", thirdDie: "d8",
        firstDieName: "Test Power", secondDieName: "Test Quality", thirdDieName: "green" },
    items: [],
    async deleteEmbeddedDocuments() { throw new Error("Unexpected deletion"); },
    async updateEmbeddedDocuments() { throw new Error("Unexpected update"); }
});

test("rolls the real three-trait formula and assigns ranks by result, not die size", async () => {
    await TaskCheck(actorFixture());
    const { data, roll } = messages.at(-1);
    assert.equal(roll.formula, "{d12,d6,d8}");
    assert.deepEqual(data.content.context.dice.map(d => [d.dicePosition, d.faces, d.total]),
        [["Max", 8, 5], ["Mid", 6, 5], ["Min", 12, 2]]);
    assert.deepEqual(roll.dice.map(d => d.faces), [12, 6, 8]);
});

test("single die remains single, and selected one-use and persistent mods resolve separately", async () => {
    const actor = actorFixture();
    actor.items = actor.mod = [
        { type: "mod", _id: "consume", system: { selected: true, value: -1 } },
        { type: "mod", _id: "persist", system: { selected: true, persistent: true, value: 2 } },
        { type: "mod", _id: "ignored", system: { selected: false, value: 1 } }
    ];
    actor.deleteEmbeddedDocuments = async (type, ids) => {
        assert.equal(type, "Item"); assert.deepEqual(ids, ["consume"]);
    };
    actor.updateEmbeddedDocuments = async (type, changes) => {
        assert.equal(type, "Item"); assert.deepEqual(changes, [{ _id: "persist", "system.selected": false }]);
    };
    await SingleCheck("d8", "power", "Test Power", actor);
    assert.equal(messages.at(-1).roll.dice.length, 1);
    assert.equal(messages.at(-1).roll.dice[0].faces, 8);
});

test("only minions from the requested group are included with their own ratings", async () => {
    const actor = { heroMinion: [
        { name: "Other", system: { group: 2, dieType: "d10" } },
        { name: "One", system: { group: 1, dieType: "d4" } },
        { name: "Two", system: { group: 1, dieType: "d8" } }
    ], system: { groupName: { one: "Alpha" } } };
    const { content } = await RollAllMinions(actor, 1);
    assert.deepEqual(content.context.minions.map(m => [m.name, m.rollResult.dice[0].faces]),
        [["One", 4], ["Two", 8]]);
});

const hp = (value, options = {}) => ({
    wounds: { value }, health: { redHigh: 5, yellowHigh: 11 },
    statusDie: { green: "d6", yellow: "d8", red: "d10",
        civilianGreen: "d8", civilianYellow: "d10", civilianRed: "d12" },
    ...options
});
test("uses the higher scene/health zone, including a divided civilian status die", () => {
    assert.deepEqual(sceneStatusUpdate(hp(16), "yellow"), {
        "system.scene": "yellow", "system.thirdDieName": "yellow", "system.thirdDie": "d8"
    });
    assert.equal(sceneStatusUpdate(hp(4), "yellow")["system.thirdDieName"], "red");
    assert.equal(sceneStatusUpdate(hp(6), "green")["system.thirdDieName"], "yellow");
    assert.equal(sceneStatusUpdate(hp(17), "red")["system.thirdDieName"], "red");
    assert.equal(sceneStatusUpdate(hp(17, { dividedStatus: true, civilianMode: true }), "red")["system.thirdDie"], "d12");
    assert.equal(sceneStatusUpdate(hp(17, { dividedStatus: false, civilianMode: true }), "red")["system.thirdDie"], "d10");
});

test("scene macros use actors directly and skip non-heroes and actors the caller cannot edit", async () => {
    const updates = [];
    game.actors = [
        { type: "hero", isOwner: true, system: hp(16), update: async data => updates.push(data) },
        { type: "villain", isOwner: true, update: () => assert.fail("Changed villain") },
        { type: "hero", isOwner: false, update: () => assert.fail("Changed unowned actor") }
    ];
    await SetYellow();
    await SetGreen();
    await SceneReset({ update: async data => updates.push(data) });
    assert.deepEqual(updates.map(x => x["system.scene"]), ["yellow", "green", undefined]);
    assert.equal(Object.keys(updates[2]).length, 3);
    const macros = JSON.parse(await readFile(src("pack-sources/macros.json"), "utf8"));
    assert.equal(macros.length, 3);
    assert.equal(new Set(macros.map(m => m._id)).size, 3);
    for (const m of macros) assert.match(m.command, /await scene\.Set(?:Green|Yellow|Red)\(\)/);
});

test("parses the manifest using the installed Foundry system schema", { skip: !process.env.FOUNDRY_APP_ROOT }, async () => {
    const root = process.env.FOUNDRY_APP_ROOT;
    const f = await import(pathToFileURL(join(root, "common", "server.mjs")).href);
    const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
    const previous = globalThis.release;
    try {
        globalThis.release = { version: pkg.version, generation: 14, maxStableGeneration: 14, maxGeneration: 14 };
        globalThis.getDocumentClass = name => f.documents["Base" + name];
        const system = new f.packages.BaseSystem(structuredClone(manifest), { strict: true });
        assert.equal(system.id, "scrpg");
        const codes = f.CONST.PACKAGE_AVAILABILITY_CODES;
        const target = {version: "14.371", generation: 14, maxStableGeneration: 14, maxGeneration: 14};
        assert.equal(f.packages.BaseSystem.testAvailability({compatibility: manifest.compatibility}, {release: target}), codes.VERIFIED);
        assert.equal(f.packages.BaseSystem.testAvailability({compatibility: {minimum: "14", maximum: "14"}}, {release: target}), codes.UNKNOWN);
        const next = {...target, version: "15.1", generation: 15};
        assert.equal(f.packages.BaseSystem.testAvailability({compatibility: manifest.compatibility}, {release: next}), codes.REQUIRES_CORE_DOWNGRADE);
        assert.equal(system.grid.distance, 5);
        assert.equal(system.grid.units, "ft");
        assert.equal(system.primaryTokenAttribute, "wounds");
        assert.equal(system.toObject().packs[0].type, "Macro");
    } finally {
        globalThis.release = previous;
        globalThis.foundry = fakeFoundry;
    }
});

test("Hero Ascending Damage is display-only and edits update health and the status die together", async () => {
    const {default: Sheet} = await import(src("module/sheets/SCRPGCharacterSheet.js"));
    const actor = {system: hp(17, {wounds:{value:17,max:26}, scene:"green", ascendingDamage:false}),
        updates:[], update(updates) { this.updates.push(updates); }};
    const sheet = Object.assign(Object.create(Sheet.prototype), {actor});
    const event = value => ({preventDefault() {}, currentTarget:{value}});
    sheet._onHeroDamageMode(event());
    assert.deepEqual(actor.updates.pop(), {"system.ascendingDamage":true});
    actor.system.ascendingDamage = true;
    sheet._onHealthUpdate(event("22"));
    assert.deepEqual(actor.updates.pop(), {"system.wounds.value":4,"system.scene":"green",
        "system.thirdDieName":"red","system.thirdDie":"d10"});
    sheet._onIncreaseHealth(event());
    assert.equal(actor.updates.pop()["system.wounds.value"],16);
    actor.system.ascendingDamage = false;
    sheet._onIncreaseHealth(event());
    assert.equal(actor.updates.pop()["system.wounds.value"],18);
});

test("Hero max health saves charted and uncharted values without undefined lookups", async () => {
    const {default: Sheet} = await import(src("module/sheets/SCRPGCharacterSheet.js"));
    const warnings = [];
    globalThis.ui = {notifications:{warn: message => warnings.push(message)}};
    const actor = {system: hp(17,{wounds:{value:17,max:26},scene:"green"}),
        updates:[], update(updates) { this.updates.push(updates); }};
    const sheet = Object.assign(Object.create(Sheet.prototype), {actor});
    const event = value => ({preventDefault() {}, currentTarget:{value}});
    sheet._onMaxUpdate(event("30"));
    const charted = actor.updates.pop();
    assert.equal(charted["system.health.greenLow"],23);
    assert.equal(charted["system.wounds.max"],30);
    assert.equal(charted["system.wounds.value"],17);
    assert.equal(charted["system.thirdDieName"],"yellow");
    sheet._onMaxUpdate(event("41"));
    const uncharted = actor.updates.pop();
    assert.equal(uncharted["system.wounds.max"],41);
    assert.ok(!("system.health.greenLow" in uncharted));
    const blank = event("");
    sheet._onMaxUpdate(blank);
    assert.equal(blank.currentTarget.value,26);
    assert.equal(actor.updates.length,0);
    assert.equal(warnings.length,2);
});

test("Collections preserve the first six entries and give later pages independent names and used boxes", async () => {
    const {default: Sheet} = await import(src("module/sheets/SCRPGCharacterSheet.js"));
    const keys = ["one","two","three","four","five","six"];
    const make = value => Object.fromEntries(keys.map(key=>[key,value]));
    const warnings=[];
    globalThis.ui = {notifications:{warn: message => warnings.push(message)}};
    const actor = {isOwner:true, system:{collections:make(""), collectionsUsed:make(false), collectionPages:[]},
        async update(patch, options) {
            assert.equal(options.render,false);
            for (const [path,value] of Object.entries(patch)) {
                const [key,slot] = path.replace("system.","").split(".");
                if (slot) this.system[key][slot]=value;
                else this.system[key]=value;
            }
        }};
    const sheet = Object.assign(Object.create(Sheet.prototype), {actor,isEditable:true, render() {}});
    const navigate = action => sheet._onCollectionPage({preventDefault(){},currentTarget:{dataset:{collectionNav:action}}});
    const input = (page, key, field, value) => ({currentTarget:{
        value, checked: value === true, dataset:{collectionKey:key,collectionField:field},
        closest:()=>({dataset:{collectionPage:String(page)}})
    }});
    await navigate("add");
    assert.equal(warnings.length,1);
    assert.equal(sheet._prepareHeroCollections().total,1);
    for (const key of keys) await sheet._onCollectionChange(input(0,key,"names","Original "+key));
    await sheet._onCollectionChange(input(0,"one","used",true));
    await navigate("add");
    assert.equal(sheet._prepareHeroCollections().displayPage,2);
    assert.equal(sheet._prepareHeroCollections().rows[0].used,false);
    await sheet._onCollectionChange(input(1,"one","names","New trade"));
    await sheet._onCollectionChange(input(1,"two","used",true));
    await navigate("previous");
    assert.equal(sheet._prepareHeroCollections().rows[0].name,"Original one");
    assert.equal(sheet._prepareHeroCollections().rows[0].used,true);
    await navigate("next");
    assert.equal(sheet._prepareHeroCollections().rows[0].name,"New trade");
    assert.equal(sheet._prepareHeroCollections().rows[1].used,true);
    assert.equal(new Set(sheet._prepareHeroCollections().rows.map(row=>row.key)).size,6);
});
