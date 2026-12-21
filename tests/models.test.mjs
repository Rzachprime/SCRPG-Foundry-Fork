import assert from "node:assert/strict";
import { access, cp, mkdtemp, readFile, readdir, rmdir, unlink } from "node:fs/promises";
import { test } from "node:test";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { createDataModels } from "../module/data/models.js";
import { HTML_PATHS } from "../module/data/definitions.js";
import { npcCombatModifiers } from "../module/npcs/combat-modifiers.js";

const src = name => new URL("../" + name, import.meta.url);
const json = async name => JSON.parse(await readFile(src(name), "utf8"));
const legacy = await json("tests/fixtures/legacy-template.json");
const manifest = await json("system.json");
const root = process.env.FOUNDRY_APP_ROOT;
const baseCore = async () => import(pathToFileURL(join(root, "common", "server.mjs")).href);

function oldDefaults(group, type) {
    const {templates = [], ...own} = group[type];
    return {...Object.assign({}, ...templates.map(key => group.templates[key])), ...own};
}

test("manifest declares every legacy document type and rich-text path without a runtime template", async () => {
    await assert.rejects(access(src("template.json")), {code: "ENOENT"});
    for (const [doc, legacyGroup] of Object.entries(legacy)) {
        assert.deepEqual(Object.keys(manifest.documentTypes[doc]).filter(type=>!["adventure","challenge","twist","sidekick","summonsRoster"].includes(type)), legacyGroup.types);
        for (const type of legacyGroup.types) {
            const paths = manifest.documentTypes[doc][type].htmlFields ?? [];
            assert.deepEqual(paths, HTML_PATHS[doc][type] ?? []);
            for (const path of paths) {
                assert.equal(typeof path.split(".").reduce((o, key) => o[key], oldDefaults(legacyGroup, type)), "string");
            }
        }
    }
    assert.deepEqual(manifest.authors.map(a => a.name), ["Rzachprime", "Astra (OpenAI)", "RabidRaccoon", "GamerDragon"]);
});

test("real Foundry models preserve the defaults for all 25 Actor and Item types", {skip: !root}, async () => {
    const models = createDataModels(await baseCore());
    let count = 0;
    for (const [doc, legacyGroup] of Object.entries(legacy)) {
        for (const type of legacyGroup.types) {
            const {legacyFields, ...source} = new models[doc][type]({}, {strict: true}).toObject();
            assert.deepEqual(legacyFields, {}, type);
            const expected = oldDefaults(legacyGroup, type);
            if (doc === "Item" && type === "ability") expected.traitBindings = [];
            if (type === "hero") {
                expected.powerless = false;
                expected.ascendingDamage = false;
                expected.collectionPages = [];
                expected.heroPoints = {...expected.heroPoints, unspent:0};
            }
            if (doc === "Actor" && ["lieutenant", "singleMinion", "minionGroup", "summon"].includes(type)) expected.description = "";
            if (doc === "Actor" && ["lieutenant", "singleMinion"].includes(type)) expected.combatModifiers = npcCombatModifiers();
            if (doc === "Actor" && type === "villain") {
                expected.statusSource = "";
                expected.healthStatusDice = {green:"d8",yellow:"d8",red:"d8"};
                expected.ascendingDamage = false;
                expected.dossier = {biography:"", motivations:"", lairs:"", typicalMinions:"", tactics:"", appearance:"", connections:""};
            }
            if (doc === "Actor" && type === "scene") Object.assign(expected,{
                difficulty:"easy",heroCount:4,description:"",encounterLinks:[],activeInitiativeId:"",initiativeStarted:false,advancedDoomsdayIds:[],twistLog:[]
            });
            if (doc === "Actor" && type === "minionGroup") Object.assign(expected, {encounterMode:"", memberCards:[], encounterCount:0, encounterOnePerHero:false});
            if (doc === "Item" && type === "initiativeActor") Object.assign(expected,{challengeUuid:"",actorUuid:""});
            assert.deepEqual(source, expected, type);
            count++;
        }
    }
    assert.equal(count, 25);
});

test("Minion Control accepts half-hero count without changing roster slots", {skip: !root}, async () => {
    const {Actor:{minionGroup:Group}} = createDataModels(await baseCore());
    const group = new Group({encounterMode:"H", counts:{d6:7}}, {strict:true});
    group.updateSource({encounterMode:"halfH"});
    const reopened = new Group(group.toObject(), {strict:true});
    assert.equal(reopened.encounterMode, "halfH");
    assert.equal(reopened.counts.d6, 7);
});

test("villain dossier round-trips in Foundry without replacing legacy GM notes", {skip: !root}, async () => {
    const models = createDataModels(await baseCore());
    const Villain = models.Actor.villain;
    const villain = new Villain({notes:"GM only",wounds:{value:15,max:50}}, {strict:true});
    villain.updateSource({dossier:{biography:"A former architect",tactics:"Protect the mirrors"}});
    const reopened = new Villain(villain.toObject(), {strict:true});
    assert.equal(reopened.dossier.biography,"A former architect");
    assert.equal(reopened.dossier.tactics,"Protect the mirrors");
    assert.equal(reopened.notes,"GM only");
    assert.equal(reopened.wounds.value,15);
});

test("legacy character fields and custom data survive updates and reconstruction", {skip: !root}, async () => {
    const models = createDataModels(await baseCore());
    const hero = new models.Actor.hero({
        health: {greenLow: 21, redHigh: 10, houseRule: 5}, wounds: {value: "27", max: 35},
        firstDie: "d10", firstPrinciple: {roleplaying: "<p>Keep this.</p>"},
        modeDescription: {Green1: "<p>Saved form</p>"}, powerlessMode: true,
        backIssues: {one: "The Harbor"}, collectionsUsed: {one: true},
        campaignNotes: {contact: "an invented contact"}
    }, {strict: true});
    assert.deepEqual(hero.wounds, {value: 27, max: 35});
    assert.equal(hero.powerless, true);
    assert.equal(hero.modeDescription.green1, "<p>Saved form</p>");
    assert.equal(hero.firstPrinciple.roleplaying, "<p>Keep this.</p>");
    assert.equal(hero.backIssues.one, "The Harbor");
    assert.equal(hero.collectionsUsed.one, true);
    assert.equal(hero.legacyFields.health.houseRule, 5);
    assert.equal(hero.legacyFields.campaignNotes.contact, "an invented contact");
    hero.updateSource({"wounds.value": "18", "modeDescription.green2": "<p>Second form</p>"});
    const reopened = new models.Actor.hero(hero.toObject(), {strict: true});
    assert.equal(reopened.wounds.value, 18);
    assert.equal(reopened.wounds.max, 35);
    assert.equal(reopened.modeDescription.green2, "<p>Second form</p>");
    assert.equal(reopened.legacyFields.health.houseRule, 5);
    assert.deepEqual(reopened.toObject(), hero.toObject());
});

test("manual Hero Points do not consume bubbles and old Back Issues migrate without overwrites", {skip: !root}, async () => {
    const {Actor} = createDataModels(await baseCore());
    const hero = new Actor.hero({
        heroPoints:{game:{one:true},one:{three:true}},
        backIssues:{one:"Native title",three:""},
        legacyFields:{backIssue:{one:"Old overlapping title",two:"Recovered title"}},
        backIssue:{three:"Saved old singular form"}
    }, {strict:true});
    assert.equal(hero.heroPoints.unspent, 0);
    assert.equal(hero.backIssues.one, "Native title");
    assert.equal(hero.backIssues.two, "Recovered title");
    assert.equal(hero.backIssues.three, "Saved old singular form");
    assert.equal(hero.legacyFields.backIssue.one, "Old overlapping title");
    hero.updateSource({"heroPoints.unspent":"4","backIssues.three":""});
    const reopened = new Actor.hero(hero.toObject(), {strict:true});
    assert.equal(reopened.heroPoints.unspent, 4);
    assert.equal(reopened.heroPoints.game.one, true);
    assert.equal(reopened.heroPoints.one.three, true);
    assert.equal(reopened.backIssues.three, "", "cleared slot does not revive on reload");
    const storedLegacy = new Actor.hero({backIssues:{one:"",two:""},legacyFields:{backIssue:{two:"Recovered title"}}}, {strict:true});
    assert.equal(storedLegacy.backIssues.two,"Recovered title");
});

test("NPC state and mixed legacy selection values survive native model loading", {skip: !root}, async () => {
    const {Actor, Item} = createDataModels(await baseCore());
    const villain = new Actor.villain({wounds:{value:22,max:40}, villainBuild:{heroCount:3}, statusRowId:"old-status"}, {strict:true});
    assert.equal(villain.wounds.value, 22);
    assert.equal(villain.villainBuild.heroCount, 3);
    assert.equal(villain.statusRowId, "old-status");
    const summon = new Actor.summon({summonOrigin:"Raise", dieType:"d10", dismissed:true}, {strict:true});
    assert.equal(new Actor.summon(summon.toObject()).summonOrigin, "Raise");
    assert.equal(summon.dismissed, true);
    const group = new Actor.minionGroup({counts:{d6:4,d8:2}, defeatedCount:3}, {strict:true});
    group.updateSource({"counts.d6": 3});
    assert.equal(group.counts.d6, 3);
    assert.equal(group.counts.d8, 2);
    assert.equal(group.defeatedCount, 3);
    for (const selected of ["power", "quality", false, true, null]) {
        assert.equal(new Item.power({selected}).toObject().selected, selected);
    }
    const ability = new Item.ability({aux:"villain",type:"R",gameText:"<p>Test effect.</p>",icon:{boost:true}}, {strict:true});
    assert.equal(ability.gameText, "<p>Test effect.</p>");
    assert.equal(ability.icon.boost, true);
    assert.equal(ability.icon.attack, false);
});

test("Foundry Actor and embedded Item documents use the native models and retain identity and flags", {skip: !root}, async () => {
    const core = await baseCore();
    const models = createDataModels(core);
    globalThis.foundry = core;
    globalThis.CONFIG = { Token: {}, Actor: {dataModels: models.Actor}, Item: {dataModels: models.Item} };
    globalThis.game = { release: {version: "14.371"}, system: {id: "scrpg", version: manifest.version, documentTypes: manifest.documentTypes}, modules: new Map(),
        model: {Actor: manifest.documentTypes.Actor, Item: manifest.documentTypes.Item} };
    globalThis.getDocumentClass = name => core.documents["Base" + name];
    const source = {
        _id: "TestHeroActor001", name: "Test Hero", type: "hero",
        system: {firstDie: "d10", wounds: {value: 20, max: 30}, houseTrait: "keep me"},
        flags: {scrpg: {summonLinks: [{actorId: "TestSummon000001", abilityId: "TestHeroItem0001"}]}},
        items: [{_id: "TestHeroItem0001", name: "Test Ability", type: "ability",
            system: {aux: "green", gameText: "<p>Test ability.</p>"},
            flags: {scrpg: {category: "Homebrew"}}}]
    };
    const actor = new core.documents.BaseActor(source, {strict:true});
    assert.ok(actor.system instanceof models.Actor.hero);
    assert.ok(actor.items.get("TestHeroItem0001").system instanceof models.Item.ability);
    actor.updateSource({"system.wounds.value": 15, "system.collections.one":"First collection",
        "system.collectionsUsed.one":true,"system.collectionPages":[{names:{three:"Later collection"},used:{three:true}}]});
    const reopened = new core.documents.BaseActor(actor.toObject(), {strict:true});
    assert.equal(reopened.id, source._id);
    assert.equal(reopened.system.wounds.value, 15);
    assert.equal(reopened.system.wounds.max, 30);
    assert.equal(reopened.system.collections.one,"First collection");
    assert.equal(reopened.system.collectionsUsed.one,true);
    assert.equal(reopened.system.collectionPages[0].names.three,"Later collection");
    assert.equal(reopened.system.collectionPages[0].used.three,true);
    assert.equal(reopened.system.collectionPages[0].used.one,false);
    assert.equal(reopened.system.legacyFields.houseTrait, "keep me");
    assert.deepEqual(reopened.flags, source.flags);
    assert.equal(reopened.items.get("TestHeroItem0001").flags.scrpg.category, "Homebrew");
    assert.equal(reopened.items.get("TestHeroItem0001").system.gameText, "<p>Test ability.</p>");
});


test("bundled macro pack opens with Foundry's native LevelDB reader", {skip: !root}, async () => {
    const core = await baseCore();
    const {ClassicLevel} = createRequire(join(root, "package.json"))("classic-level");
    const scratch = await mkdtemp(join(tmpdir(), "scrpg-macro-test-"));
    const packDir = join(scratch, "macros");
    await cp(src("packs/macros"), packDir, {recursive: true});
    const db = new ClassicLevel(packDir, {valueEncoding: "json", createIfMissing: false});
    try {
        await db.open();
        const stored = await db.sublevel(core.documents.BaseMacro.metadata.collection, {valueEncoding:"json"}).values().all();
        const expected = await json("pack-sources/macros.json");
        globalThis.game.model.Macro = {script:{}, chat:{}};
        for (const document of stored) new core.documents.BaseMacro(structuredClone(document), {strict:true});
        const byId = (a,b) => a._id.localeCompare(b._id);
        assert.equal(stored.length, 3);
        assert.deepEqual(stored.sort(byId), expected.sort(byId));
    } finally {
        await db.close();
        for (const name of await readdir(packDir)) await unlink(join(packDir, name));
        await rmdir(packDir);
        await rmdir(scratch);
    }
});

test("native model replaces named Minion Control cards atomically", {skip: !root}, async () => {
    const {Actor} = createDataModels(await baseCore());
    const card = {id:"member", sourceUuid:"Actor.Source", name:"Harbor Scout", img:"token.webp", die:"d6", knockedOut:false};
    const group = new Actor.minionGroup({counts:{d6:1}, memberCards:[card]}, {strict:true});
    assert.deepEqual(group.toObject().memberCards, [{...card, combatModifiers: npcCombatModifiers()}]);
    group.updateSource({"counts.d6":0, defeatedCount:1,
        memberCards:[{...card, knockedOut:true, combatModifiers: npcCombatModifiers({persistentPenalty:2})}]});
    const saved = new Actor.minionGroup(group.toObject(), {strict:true}).memberCards[0];
    assert.equal(saved.knockedOut,true);
    assert.equal(saved.combatModifiers.persistentPenalty,2);
    group.updateSource({defeatedCount:0, memberCards:[]});
    assert.deepEqual(new Actor.minionGroup(group.toObject(), {strict:true}).toObject().memberCards, []);
});

test("native Foundry Sidekick schema round-trips hero link, starting die, art text and combat state", {skip: !root}, async () => {
    const models = createDataModels(await baseCore());
    const sidekick = new models.Actor.sidekick({heroUuid:"Actor.hero",appearance:"Blue coat",startingDie:"d10",
        dieType:"d6",active:true,knockedOut:false}, {strict:true});
    assert.deepEqual(Object.fromEntries(["heroUuid","appearance","startingDie","dieType","active","knockedOut"].map(key=>[key,sidekick.toObject()[key]])),
        {heroUuid:"Actor.hero",appearance:"Blue coat",startingDie:"d10",dieType:"d6",active:true,knockedOut:false});
    assert.deepEqual(manifest.documentTypes.Actor.sidekick.htmlFields, HTML_PATHS.Actor.sidekick);
});

test("native Summons Roster schema saves more than twelve world Actor references", {skip: !root}, async () => {
    const models = createDataModels(await baseCore());
    const summonUuids = Array.from({length:24},(_,i)=>"Actor.summon"+i);
    const roster = new models.Actor.summonsRoster({summonUuids}, {strict:true});
    assert.deepEqual(roster.toObject().summonUuids, summonUuids);
    assert.deepEqual(manifest.documentTypes.Actor.summonsRoster.htmlFields, HTML_PATHS.Actor.summonsRoster);
});
