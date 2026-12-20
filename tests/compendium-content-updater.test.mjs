import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {applyLibraryUpdates, previewLibraryUpdates} from "../module/compendium-content-updater.js";

const ID = "abcdefghijklmnop";
const EMBED = "stuvwxyzABCDEFGH";
const origin = `Compendium.scrpg-private-library.actual.Item.${ID}`;
const actorOrigin = `Compendium.scrpg-private-library.archives.Actor.${ID}`;
const exact = `${actorOrigin}.Item.${EMBED}`;

function ability(uuid, text, fields = {}) {
    const id = uuid.split(".").at(-1);
    const source = {_id:id, name:"Example", type:"ability", system:{gameText:text, power:"binding"},
        img:"custom.webp", ownership:{default:2}, ...fields};
    return {id, uuid, name:source.name, type:source.type, _source:source, flags:source.flags,
        toObject:() => structuredClone(source),
        async update(patch) {
            assert.deepEqual(Object.keys(patch), ["system.gameText"]);
            source.system.gameText = patch["system.gameText"];
            return this;
        }
    };
}

function fixture() {
    const old = "Earlier library text";
    const base = ability(origin, "Revised wording.", {flags:{scrpg:{libraryUpdate:{
        previousGameTextSha256:[createHash("sha256").update(old).digest("hex")]
    }}}});
    const copy = ability(`Item.${ID}`, old, {_stats:{compendiumSource:origin}});
    const linked = ability(`Actor.${ID}.Item.${EMBED}`, "Different local wording", {_stats:{duplicateSource:copy.uuid},
        flags:{scrpg:{heroCreation:{sourceUuid:origin}, abilityAutomation:{mode:"manual"}}}});
    const fallback = ability(`Actor.${EMBED}.Item.${EMBED}`, "Old embedded reference");
    const nativeEmbedded = ability(exact,"New embedded reference");
    const noLink = ability(`Item.${EMBED}`, old);
    const world = {
        user:{role:4}, modules:new Map([["scrpg-private-library",{active:true}]]),
        items:new Map([[copy.id,copy],[noLink.id,noLink]]),
        actors:new Map([[ID,{name:"Hero",items:new Map([[linked.id, linked]])}],
            [EMBED,{name:"Villain",_source:{_stats:{compendiumSource:actorOrigin}},items:new Map([[fallback.id,fallback]])}]]),
        folders:[],
        packs:new Map([
            ["scrpg-private-library.actual",{collection:"actual",visible:true,documentName:"Item", getDocument:async () => base}],
            ["scrpg-private-library.archives",{collection:"archives",visible:true,documentName:"Actor",
                getDocument:async () => ({uuid:actorOrigin,items:new Map([[EMBED,nativeEmbedded]])})}]
        ])
    };
    const copies = [];
    const deps = {
        folderClass:{async create(data){const folder = {...data,id:"saved"}; world.folders.push(folder); return folder;}},
        itemClass:{async createDocuments(data){copies.push(...data); return [{id:"copy"}];}}
    };
    return {world, deps, copies, copy, linked, fallback, noLink, base};
}

test("preview reads linked world and embedded documents only, known baselines are classified", async () => {
    const {world, copy, linked, fallback, copies, noLink} = fixture();
    const preview = await previewLibraryUpdates(world);
    assert.deepEqual(preview.rows.map(row => [row.id, row.source, row.needsCopy]), [
        [copy.uuid, origin, false], [linked.uuid, origin, true], [fallback.uuid, exact, true]
    ]);
    assert.equal(preview.rows.some(row => row.id === noLink.uuid), false);
    assert.equal(preview.unavailable, 0);
    assert.deepEqual([copies.length,world.folders.length], [0,0]);
});

test("applies only selected wording, preserves Actor bindings and backs up edited versions as private world Items", async () => {
    const {world, deps, copy, linked, fallback, copies} = fixture();
    const {rows} = await previewLibraryUpdates(world);
    const original = structuredClone(linked._source);
    assert.deepEqual(await applyLibraryUpdates(world, deps, rows.slice(0,2)),{updated:2,preserved:1,errors:[]});
    assert.deepEqual(linked._source, {...original,system:{...original.system,gameText:"Revised wording."}});
    assert.equal(copy._source.system.gameText, "Revised wording.");
    assert.equal(fallback._source.system.gameText,"Old embedded reference");
    assert.equal(copies.length,1);
    assert.equal(copies[0].name,"Example (Saved Edit)");
    assert.equal(copies[0].system.gameText,"Different local wording");
    assert.equal(copies[0].flags.scrpg.abilityAutomation.mode,"manual");
    assert.deepEqual(copies[0].ownership,{default:0});
    assert.deepEqual(copies[0].flags.scrpg.libraryEditedCopy,{originalItem:linked.uuid,originalSource:origin,actor:"Hero"});
    assert.equal(copies[0].flags.scrpg.heroCreation.sourceUuid, undefined);
    assert.equal(copies[0]._stats,undefined);
    assert.equal(copies[0]._id,undefined);
    const saved = ability(`Item.${EMBED}`,copies[0].system.gameText,{flags:copies[0].flags,_stats:{compendiumSource:origin}});
    world.items.set(saved.id,saved);
    assert.deepEqual((await previewLibraryUpdates(world)).rows.map(({id})=>id),[fallback.uuid]);
});

test("backup failure or stale selection leaves the original untouched", async () => {
    const {world, deps, linked, fallback, base} = fixture();
    const {rows} = await previewLibraryUpdates(world);
    deps.itemClass.createDocuments = async () => {throw Error("Copy failed");};
    linked._source.system.gameText = "Edited again";
    let result = await applyLibraryUpdates(world, deps, rows.slice(1));
    assert.equal(result.updated,0);
    assert.match(result.errors[0],/changed since preview/);
    assert.match(result.errors[1],/Copy failed/);
    assert.equal(linked._source.system.gameText,"Edited again");
    assert.equal(fallback._source.system.gameText,"Old embedded reference");
    base._source.system.gameText = "Different source text";
    result = await applyLibraryUpdates(world,deps,rows.slice(0,1));
    assert.match(result.errors[0],/source changed/);
});

test("conflicting explicit provenance, non-GMs and missing sources cannot update", async () => {
    const {world,deps,copy,linked} = fixture();
    linked._source.flags.core = {sourceId:`Compendium.some-other-module.pack.Item.${ID}`};
    world.packs.get("scrpg-private-library.actual").visible = false;
    const preview = await previewLibraryUpdates(world);
    assert.equal(preview.rows.some(row => row.id === copy.uuid || row.id === linked.uuid),false);
    assert.equal(preview.unavailable,1);
    world.user.role = 3;
    await assert.rejects(previewLibraryUpdates(world), /Only a Game Master/);
    await assert.rejects(applyLibraryUpdates(world,deps,preview.rows),/Only a Game Master/);
});

test("the actual installer action opens an inert unselected update review and the UI escapes both texts", {
    skip: !process.env.FOUNDRY_APP_ROOT
}, async () => {
    const {createRequire} = await import("node:module");
    const {join} = await import("node:path");
    const {readFile} = await import("node:fs/promises");
    const hb = createRequire(join(process.env.FOUNDRY_APP_ROOT,"package.json"))("handlebars").create();
    const render = hb.compile(await readFile(new URL("../templates/apps/compendium-content-installer.hbs",import.meta.url),"utf8"));
    const {world, base, copies} = fixture();
    base._source.system.gameText = "<p>New</p>";
    let app;
    globalThis.game = {...world,settings:{registerMenu:(_key,_id,{type})=>{app = new type();}}};
    globalThis.Hooks = {once(){}};
    globalThis.foundry = {applications:{api:{HandlebarsApplicationMixin:c=>c,ApplicationV2:class {
        async _prepareContext(){return {};}
        async render(){return this._prepareContext({});}
    }}}};
    try {
        const api = await import("../module/compendium-content-installer.js");
        api.registerCompendiumContentInstaller();
        const html = render(await app.constructor.DEFAULT_OPTIONS.actions.showUpdates.call(app));
        assert.match(html,/Update Imported Items/);
        assert.match(html,/data-action="applyUpdates" disabled/);
        assert.match(html,/data-action="applyUpdates"[\s\S]*?scrpg-installer-update-scroll[^>]*tabindex="0"[\s\S]*?data-update-id/);
        assert.ok(app.constructor.PARTS.preview.scrollable.includes(".scrpg-installer-update-scroll"));
        assert.match(html,/&lt;p&gt;New&lt;\/p&gt;/);
        assert.doesNotMatch(html,/data-update-id[^>]*checked/);
        assert.match(html,/Edited or not verifiable/);
        assert.equal(copies.length,0);
        const selected = await app.constructor.DEFAULT_OPTIONS.actions.selectVerified.call(app);
        assert.equal(selected.chosenUpdates,1);
        assert.deepEqual(selected.rows.filter(row=>row.selected).map(row=>row.actor),[undefined]);
        const cleared = await app.constructor.DEFAULT_OPTIONS.actions.clearUpdates.call(app);
        assert.equal(cleared.chosenUpdates,0);
    } finally {
        delete globalThis.game;
        delete globalThis.Hooks;
        delete globalThis.foundry;
    }
});
