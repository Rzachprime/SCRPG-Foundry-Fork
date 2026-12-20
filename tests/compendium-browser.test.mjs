import assert from "node:assert/strict";
import { test } from "node:test";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { buildBrowserIndex, filterBrowserEntries, browserOptions, browserDragData }
    from "../module/compendium-browser-index.js";

const fixture = (name, type, system, flag, id="1000000000000001") =>
    ({ _id:id, name, type, system, flags:{scrpg:flag} });

function pack(collection, visible, documentName, records) {
    return {
        collection, visible, documentName, title: collection,
        indexCalls: 0,
        getUuid(id) { return "Compendium." + this.collection + "." + this.documentName + "." + id; },
        async getIndex({fields}) {
            this.indexCalls++;
            assert.ok(fields.includes("flags.scrpg.source"));
            return new Map(records.map(x => [x._id, x]));
        }
    };
}

test("searches by title and structured filters without fetching document bodies", async () => {
    const core = pack("module.core", true, "Item", [
        fixture("Café Break", "ability", {aux:"red1", type:"R", icon:{defend:true,recover:true}}, {source:"Sentinel Comics RPG Core Rulebook", page:111}),
        fixture("Called Shot", "ability", {aux:"villain", type:"I"}, {source:"Core Rulebook", villainGroup:"Mastery"},
            "1000000000000002")
    ]);
    const monsters = pack("module.terror", true, "Actor", [
        fixture("Terror’s New Form", "scene", {}, {source:"Sentinel_Comics_RPG_Terror_Forms_OEF,_2023_09_07,_high_res.pdf"})
    ]);
    const {entries, failed} = await buildBrowserIndex([core, monsters]);
    assert.equal(failed, 0);
    assert.deepEqual(browserOptions(entries,"source"), ["Core Rulebook", "Terror Forms"]);
    assert.equal(filterBrowserEntries(entries, {query:"cafe core", zone:"Red", action:"Reaction"})[0].page, "111");
    assert.equal(filterBrowserEntries(entries, {kind:"Villain Mastery"})[0].name, "Called Shot");
    assert.deepEqual(browserOptions(entries,"basicActions"), ["Defend", "Recover"]);
    assert.equal(filterBrowserEntries(entries, {basicActions:"Recover"})[0].name, "Café Break");
    assert.equal(filterBrowserEntries(entries, {query:"terrors new"})[0].name, "Terror’s New Form");
    assert.deepEqual(browserDragData(entries.find(x=>x.documentType==="Actor")),
        {type:"Actor", uuid:"Compendium.module.terror.Actor.1000000000000001"});
});

test("identifies the actual supplement folder, not all packs with the same source",async()=>{
    const oldDirectory={name:"Dawn",folder:{name:"Supplemental Material",folder:{name:"Heroes"}}};
    const newDirectory={name:"Other Book",folder:{name:"Supplements"}};
    const adventure=pack("library.adventure",true,"Item",[
        fixture("Narrative Ability","ability",{aux:"red"},{source:"Dawn"})
    ]);
    const supplemental=pack("library.supplement",true,"Item",[
        fixture("Supplemental Ability","ability",{aux:"green"},{source:"Dawn"})
    ]);
    supplemental.folder=oldDirectory;
    const other=pack("library.other",true,"Item",[
        fixture("Bonus Ability","ability",{aux:"green"},{source:"Other Book"})
    ]);
    other.folder=newDirectory;
    const {entries}=await buildBrowserIndex([adventure,supplemental,other]);
    assert.deepEqual(browserOptions(entries,"supplement"),["Dawn","Other Book"]);
    assert.deepEqual(filterBrowserEntries(entries,{supplement:"Dawn",query:"supplements"}).map(x=>x.name),["Supplemental Ability"]);
    assert.equal(filterBrowserEntries(entries,{source:"Dawn"}).length,2);
});

test("ignores hidden packs, even when permissions change before an index arrives", async () => {
    const secret = pack("module.secret", false, "Item", [fixture("Spoiler","power",{}, {})]);
    const macros = pack("module.macros", true, "Macro", []);
    const revoked = pack("module.revoked", true, "Actor", []);
    revoked.getIndex = async () => { revoked.visible = false; return new Map([["secret", fixture("Revoked","hero",{}, {})]]); };
    const errorPack = pack("module.error", true, "Item", []);
    errorPack.getIndex = async () => { throw new Error("Unavailable pack"); };
    const visible = pack("world.visible", true, "Actor", [fixture("Allowed","hero",{}, {})]);
    const {entries, failed} = await buildBrowserIndex([secret, macros, revoked, errorPack, visible]);
    assert.equal(secret.indexCalls, 0);
    assert.equal(macros.indexCalls, 0);
    assert.equal(failed, 1);
    assert.deepEqual(entries.map(x=>x.name), ["Allowed"]);
});

test("native compendium entry point, search, pages, sheet opening and drag in Chromium", {
    skip: !process.env.SCRPG_CHROMIUM_PATH,
    timeout: 20000
}, async () => {
    const browser = process.env.SCRPG_CHROMIUM_PATH;
    const root = new URL("../", import.meta.url);
    const paths = new Map([
        ["/module/compendium-browser.js", "module/compendium-browser.js"],
        ["/module/compendium-browser-index.js", "module/compendium-browser-index.js"],
        ["/module/compendium-content-installer-logic.js", "module/compendium-content-installer-logic.js"],
        ["/templates/apps/compendium-browser.hbs","templates/apps/compendium-browser.hbs"]
    ]);
    const page = '<main><aside><header class="directory-header"><div class="header-actions"></div></header></aside></main>'
        + '<p id="test-result">TEST_RUNNING</p>'
        + '<script type="module" src="/test-driver.js"></script>';
    const driver = await readFile(new URL("tests/fixtures/compendium-browser-test-driver.mjs",root), "utf8");
    const app = createServer(async (req,res) => {
        const path = req.url;
        if (path === "/") {res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});return res.end(page);}
        if (path === "/test-driver.js") {res.writeHead(200,{"Content-Type":"text/javascript; charset=utf-8"});return res.end(driver);}
        const file = paths.get(path);
        if (!file) {res.writeHead(404);return res.end();}
        try {
            const data = await readFile(new URL(file,root));
            res.writeHead(200,{"Content-Type":path.endsWith(".js")?"text/javascript; charset=utf-8":"text/plain; charset=utf-8"});
            res.end(data);
        } catch {res.writeHead(500);res.end();}
    });
    await new Promise(resolve=>app.listen(0,"127.0.0.1",resolve));
    try {
        const {stdout} = await promisify(execFile)(browser, ["--headless","--disable-gpu","--no-first-run",
            "--dump-dom","--virtual-time-budget=4000","http://127.0.0.1:" + app.address().port], {timeout:14000});
        const marker = stdout.match(/<p id="test-result">([^<]*)/u)?.[1];
        assert.equal(marker, "TEST_OK");
    } finally {
        app.closeAllConnections();
        await new Promise(resolve=>app.close(resolve));
    }
});
