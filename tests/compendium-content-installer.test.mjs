import {test} from "node:test";
import assert from "node:assert/strict";
import {
    CONTENT_CATEGORIES, PRIVATE_LIBRARY_ID, installCompendiumContent, previewCompendiumContent
} from "../module/compendium-content-installer-logic.js";

class Collection extends Map {
    map(fn) {return [...this.values()].map(fn);}
    find(fn) {return [...this.values()].find(fn);}
}

function fixture({isGM = true, role = isGM ? 4 : 1, enabled = true, records = {}} = {}) {
    const world = {
        user: {isGM, role},
        modules: new Map([[PRIVATE_LIBRARY_ID, {active: enabled}]]),
        packs: new Map(),
        items: new Collection(),
        folders: new Collection()
    };
    world.items.fromCompendium = (doc) => ({name: doc.name, type: doc.type, folder: "invalid-old-folder",
        ownership: {default: 2, oldOwner: 3}, _stats: {systemId: "scrpg", duplicateSource: null},
        flags: {scrpg: {source: "test"}}});
    const reads = [];
    const installs = [];
    const folders = [];
    for (const {packs} of CONTENT_CATEGORIES) {
        for (const {name, type} of packs) {
            const key = PRIVATE_LIBRARY_ID + "." + name;
            const docs = records[name] ?? [{type, _id: "A000000000000001", name: "Test " + name}];
            for (const doc of docs) doc.uuid = "Compendium." + key + ".Item." + doc._id;
            world.packs.set(key, {
                documentName: "Item", visible: true,
                async getIndex(options) {
                    assert.deepEqual(options, {fields: ["type"]});
                    reads.push(key);
                    return new Collection(docs.map(doc => [doc._id, doc]));
                },
                async getDocument(id) {return docs.find(doc => doc._id === id);}
            });
        }
    }
    const deps = {
        itemClass: {async createDocuments(data, options) {
            assert.deepEqual(options, {keepId: true, fromCompendium: true});
            installs.push(data);
            for (const item of data) {
                assert.equal(world.items.has(item._id), false);
                world.items.set(item._id, {...item, id: item._id});
            }
            return data;
        }},
        folderClass: {async create(data, options) {
            assert.deepEqual(options, {keepId: true});
            folders.push(data);
            const folder = {...data, id: data._id, folder: world.folders.get(data.folder)};
            world.folders.set(folder.id, folder);
            return folder;
        }}
    };
    return {world, deps, reads, installs, folders};
}

test("private content preview reads only allowed pack indexes and never creates documents", async () => {
    const {world, reads, installs, folders} = fixture();
    world.packs.set(PRIVATE_LIBRARY_ID + ".core-example-villains", {
        documentName: "Actor", getIndex: () => assert.fail("actor pack read")
    });
    world.packs.set("unrelated.core-powers", {
        documentName: "Item", getIndex: () => assert.fail("wrong module read")
    });
    world.items.set("existing", {name: "Changed local name",
        _stats: {compendiumSource: "Compendium.scrpg-private-library.core-powers.Item.A000000000000001"}});
    const result = await previewCompendiumContent(world);
    assert.equal(reads.length, 17);
    assert.deepEqual(result.categories.map(({total,pending,installed}) => [total,pending,installed]),
        [[8,7,1],[4,4,0],[2,2,0],[3,3,0]]);
    assert.deepEqual(installs, []);
    assert.deepEqual(folders, []);
});

test("install imports only selected missing UUIDs with NONE and no edits to any matching local Items", async () => {
    const {world, deps, installs, folders} = fixture();
    const edited = {name: "Keep my edits", _stats: {compendiumSource: "Compendium.scrpg-private-library.core-powers.Item.A000000000000001"}};
    world.items.set("existing", edited);
    const unrelated = {name: "Test core-qualities"};
    world.items.set("unrelated", unrelated);
    const first = await installCompendiumContent(world, deps, ["hero-creation", "invalid-injected-category"]);
    assert.equal(first.created, 7);
    assert.equal(first.errors.length, 0);
    assert.equal(folders.length, 8);
    assert.deepEqual(folders.slice(0,2).map(f => [f.name, f.type]), [["SCRPG Private Library","Item"],["Hero Creation","Item"]]);
    assert.equal(folders[1].folder, folders[0]._id);
    const path={quality:"Qualities",backgrounds:"Backgrounds",powerSources:"Power Sources",archetypes:"Archetypes",personality:"Personalities",principles:"Principles"};
    assert.equal(world.items.get("existing"), edited);
    assert.equal(world.items.get("unrelated"), unrelated);
    for (const doc of installs.flat()) {
        const target=world.folders.get(doc.folder);
        assert.equal(target.name,path[doc.type]);
        assert.equal(target.folder.id,folders[1]._id);
        assert.deepEqual(doc.ownership, {default:0});
        assert.match(doc._stats.compendiumSource, /^Compendium\.scrpg-private-library\..+\.Item\./);
    }
    assert.deepEqual(await installCompendiumContent(world, deps, ["hero-creation"]), {created: 0, errors: []});
    assert.equal(folders.length, 8);
    assert.equal(installs.length, 7);
});

test("new hero imports preserve native grant folders without exceeding four levels", async () => {
    const fly={_id:"f",name:"Flyer",folder:"a"}, arch={_id:"a",name:"Archetypes",folder:null};
    const records={"core-hero-green":[{type:"ability",_id:"A000000000000001",name:"First",folder:"f"},
        {type:"ability",_id:"A000000000000002",name:"Second",folder:"f"}]};
    const {world,deps,installs,folders}=fixture({records});
    world.packs.get(PRIVATE_LIBRARY_ID+".core-hero-green").folders=new Collection([["f",fly],["a",arch]]);
    const result=await installCompendiumContent(world,deps,["hero-abilities"]);
    assert.equal(result.errors.length,0);
    const same=installs.flat().filter(i=>i.name==="First"||i.name==="Second");
    assert.equal(same.length,2);
    assert.equal(same[0].folder,same[1].folder);
    assert.equal(folders.filter(f=>f.name==="Archetypes / Flyer").length,1);
    const path=[];
    for(let folder=world.folders.get(same[0].folder);folder;folder=folder.folder)path.unshift(folder.name);
    assert.deepEqual(path,["SCRPG Private Library","Hero Abilities","Green Abilities","Archetypes / Flyer"]);
});

test("player, missing module and empty selection cannot copy anything", async () => {
    const player = fixture({isGM: false});
    await assert.rejects(previewCompendiumContent(player.world), /Game Master/);
    await assert.rejects(installCompendiumContent(player.world, player.deps, ["hero-creation"]), /Game Master/);
    const assistant = fixture({isGM: true, role: 3});
    await assert.rejects(previewCompendiumContent(assistant.world), /Game Master/);
    await assert.rejects(installCompendiumContent(assistant.world, assistant.deps, ["hero-creation"]), /Game Master/);
    const missing = fixture({enabled: false});
    assert.deepEqual((await previewCompendiumContent(missing.world)).errors, []);
    await assert.rejects(installCompendiumContent(missing.world, missing.deps, ["hero-creation"]), /Enable/);
    const untouched = fixture();
    assert.deepEqual(await installCompendiumContent(untouched.world, untouched.deps, []), {created: 0, errors: []});
    assert.deepEqual(untouched.reads, []);
    for (const f of [player,assistant,missing,untouched]) assert.deepEqual([f.installs,f.folders],[[],[]]);
});

test("a failure names the exact pack batch, preserves other progress, and can be retried", async () => {
    const large = Array.from({length:42}, (_,i) => ({type:"ability", _id:String(i+1000).padStart(16,"A"), name:"Green example " + i}));
    const {world, deps, folders} = fixture({records: {"core-hero-green": large}});
    const orig = deps.itemClass.createDocuments;
    deps.itemClass.createDocuments = async (docs, options) => {
        if (docs.length === 40) throw Error("simulated database rejection");
        return orig(docs, options);
    };
    const failed = await installCompendiumContent(world, deps, ["hero-abilities"]);
    assert.equal(failed.created, 5);
    assert.match(failed.errors.join(), /core-hero-green \(entries 1–40\).*database rejection.*retry/i);
    deps.itemClass.createDocuments = orig;
    const retry = await installCompendiumContent(world, deps, ["hero-abilities"]);
    assert.deepEqual(retry, {created: 40, errors: []});
    assert.equal(folders.length, 6);
});

test("automatic welcome offers the GM an inert preview once; manual settings entry remains available", async () => {
    const {world, installs, folders} = fixture();
    let welcome, registered, renders = 0;
    const flags = new Map();
    globalThis.game = world;
    world.user.getFlag = (scope, key) => flags.get(scope + "." + key);
    world.user.setFlag = async (scope, key, value) => flags.set(scope + "." + key, value);
    world.settings = {registerMenu: (...args) => registered = args};
    globalThis.Hooks = {once: (k, fn) => {assert.equal(k, "ready"); welcome = fn;}};
    globalThis.foundry = {applications:{api:{
        HandlebarsApplicationMixin: cls => cls,
        ApplicationV2: class {
            async _prepareContext() {return {};}
            async render() {renders++; return this._prepareContext({});}
        }
    }}};
    try {
        const {registerCompendiumContentInstaller, openCompendiumContentInstaller} =
            await import("../module/compendium-content-installer.js");
        registerCompendiumContentInstaller();
        assert.deepEqual(registered.slice(0,2), ["scrpg", "installPrivateContent"]);
        assert.equal(registered[2].restricted, true);
        await welcome();
        await welcome();
        assert.equal(renders, 1);
        const context = await openCompendiumContentInstaller();
        assert.equal(renders, 2);
        assert.equal(context.pending, 17);
        assert.deepEqual([installs,folders],[[],[]]);
        world.user.role = 3;
        assert.equal(openCompendiumContentInstaller(), null);
        await welcome();
        assert.equal(renders, 2);
    } finally {
        delete globalThis.game;
        delete globalThis.Hooks;
        delete globalThis.foundry;
    }
});
test("the actual installer template renders actionable GM and disabled states", {
    skip: !process.env.FOUNDRY_APP_ROOT
}, async () => {
    const {createRequire} = await import("node:module");
    const {join} = await import("node:path");
    const {readFile} = await import("node:fs/promises");
    const hb = createRequire(join(process.env.FOUNDRY_APP_ROOT, "package.json"))("handlebars").create();
    const template = hb.compile(await readFile(new URL("../templates/apps/compendium-content-installer.hbs", import.meta.url),"utf8"));
    const {world} = fixture();
    const preview = await previewCompendiumContent(world);
    const context = {...preview, gm: true, pending: 17,
        categories: preview.categories.map(category => ({...category, selected: true}))};
    const html = template(context);
    assert.equal([...html.matchAll(/type="checkbox"/g)].length, 4);
    assert.match(html, /data-selected-count>17</);
    assert.match(html, /data-action="install"\s*>/);
    assert.match(template({...context, pending: 0}), /data-action="install"\s+disabled/);
    assert.match(template({...context, installing: true}), /data-action="install"\s+disabled/);
    assert.doesNotMatch(template({...context, enabled: false}), /data-action="install"/);
    assert.doesNotMatch(template({...context, gm: false}), /data-action="install"/);
});
test("a same-ID Item without matching provenance is never overwritten", async () => {
    const {world, deps} = fixture();
    const category = ["villain-creation"];
    assert.equal((await installCompendiumContent(world, deps, category)).created, 2);
    const id = [...world.items.keys()][0];
    const unrelated = {id, name: "Keep this unrelated Item"};
    world.items.set(id, unrelated);
    const result = await installCompendiumContent(world, deps, category);
    assert.equal(result.created, 0);
    assert.match(result.errors.join(), /stable world Item ID.*untouched/);
    assert.equal(world.items.get(id), unrelated);
});

test("new Villain imports separate build stages, ability origins, upgrades and masteries", async () => {
    const records={
        "core-villain-abilities":[{type:"ability",_id:"A000000000000001",name:"Approach Ability",folder:"a"}],
        "core-villain-upgrades":[{type:"ability",_id:"A000000000000001",name:"Upgrade Ability",folder:"upgrade"}]
    };
    const {world,deps,installs}=fixture({records});
    world.packs.get(PRIVATE_LIBRARY_ID+".core-villain-abilities").folders=new Collection([
        ["a",{_id:"a",name:"Adaptive",folder:"parent"}],["parent",{_id:"parent",name:"Approaches",folder:null}]
    ]);
    world.packs.get(PRIVATE_LIBRARY_ID+".core-villain-upgrades").folders=new Collection([
        ["upgrade",{_id:"upgrade",name:"Mook Squad",folder:null}]
    ]);
    const result=await installCompendiumContent(world,deps,["villain-creation","villain-abilities"]);
    assert.deepEqual(result,{created:5,errors:[]});
    const expected={
        "Test core-villain-approaches":["Villain Creation","Approaches"],
        "Test core-villain-archetypes":["Villain Creation","Archetypes"],
        "Approach Ability":["Villain Abilities, Upgrades & Masteries","Abilities","Approaches / Adaptive"],
        "Upgrade Ability":["Villain Abilities, Upgrades & Masteries","Upgrades","Mook Squad"],
        "Test core-villain-masteries":["Villain Abilities, Upgrades & Masteries","Villainous Masteries"]
    };
    for (const doc of installs.flat()) {
        const path=[];
        for(let f=world.folders.get(doc.folder);f;f=f.folder) path.unshift(f.name);
        assert.deepEqual(path,["SCRPG Private Library",...expected[doc.name]]);
    }
});
