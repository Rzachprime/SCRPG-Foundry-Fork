import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { test } from "node:test";
import { TWIST_CATEGORIES, TWIST_SEVERITIES } from "../module/twists.js";
import { campaignCategory, campaignLinkGroups } from "../module/campaign-journal.js";
import { createBrowserEntry } from "../module/compendium-browser-index.js";
import { createDataModels } from "../module/data/models.js";

const root = process.env.FOUNDRY_APP_ROOT;
const read = name => readFile(new URL("../" + name,import.meta.url),"utf8");
const manifest = JSON.parse(await read("system.json"));
const pack = manifest.packs.find(p => p.name === "twist-examples");
const uuid = "Compendium.scrpg.twist-examples.Actor.0123456789abcdef";

test("Twists are categorized as native Actors rather than environment-twist Items", async () => {
    const actor = {type:"twist", uuid, documentName:"Actor", name:"Test", testUserPermission:()=>true};
    assert.equal(campaignCategory(actor),"Twists");
    const [group] = await campaignLinkGroups([uuid],async()=>actor);
    assert.equal(group.label,"Twists");
    assert.equal(group.entries[0].label,"Test");
    const entry = createBrowserEntry({documentName:"Actor",collection:"scrpg.twist-examples",getUuid:()=>uuid}, {_id:"0123456789abcdef",type:"twist",name:"Test"});
    assert.equal(entry.kind,"Twist");
    assert.equal(entry.uuid,uuid);
});

test("native compendium opens all adapted examples as typed Actor documents", {skip:!root}, async () => {
    const native = await import(pathToFileURL(join(root,"common","server.mjs")).href);
    const {ClassicLevel} = createRequire(join(root,"package.json"))("classic-level");
    const models = createDataModels(native);
    globalThis.CONFIG = {Token:{}, Actor:{dataModels:models.Actor}, Item:{dataModels:models.Item}};
    globalThis.game = {release:{version:"14.363"},system:manifest,modules:new Map(),model:manifest.documentTypes};
    assert.throws(()=>new models.Actor.twist({category:"other"},{strict:true}));
    assert.throws(()=>new models.Actor.twist({severity:"large"},{strict:true}));
    const folder = await mkdtemp(join(tmpdir(),"scrpg-twist-"));
    try {
        const copy = join(folder,"pack");
        await cp(new URL("../"+pack.path,import.meta.url),copy,{recursive:true});
        const db = new ClassicLevel(copy,{createIfMissing:false,keyEncoding:"utf8",valueEncoding:"json"});
        try {
            const stored = await db.iterator().all();
            const source = JSON.parse(await read("pack-sources/twist-examples.json"));
            const variants = new Set();
            assert.equal(stored.length,source.length);
            for (const [key,data] of stored) {
                const actor = new native.documents.BaseActor(data,{strict:true});
                const [name,category,severity,page,description,effect] = source.find(x => x[0] === actor.name);
                variants.add(category+"."+severity);
                assert.equal(key,"!actors!"+actor.id);
                assert.equal(actor.type,"twist");
                assert.ok(actor.system instanceof models.Actor.twist);
                assert.deepEqual({name,category,severity,description,effect},{name:actor.name,category:actor.system.category,severity:actor.system.severity,description:actor.system.description,effect:actor.system.effect});
                assert.equal(actor.flags.scrpg.source,"Core Rulebook");
                assert.equal(actor.flags.scrpg.page,page);
            }
            assert.deepEqual(variants,new Set(Object.keys(TWIST_CATEGORIES).flatMap(c=>Object.keys(TWIST_SEVERITIES).map(s=>c+"."+s))));
        } finally { await db.close(); }
    } finally { await rm(folder,{recursive:true,force:true}); }
});

test("Twist sheet renders the native actor fields, honors read-only state, and exports native drag payload", {skip:!root}, async () => {
    globalThis.foundry = {appv1:{sheets:{ActorSheet:class {
        getData() {return {actor:this.actor};}
        activateListeners() {}
    }}}};
    const {SCRPGTwistSheet} = await import("../module/sheets/SCRPGTwistSheet.js");
    const sheet = new SCRPGTwistSheet();
    const system = {category:"story",severity:"major",description:"<private>",effect:"One choice"};
    sheet.actor = {name:"Test",type:"twist",system,flags:{scrpg:{example:true,page:201}},toDragData:()=>({type:"Actor",uuid})};
    sheet.isEditable = false;
    const hb = createRequire(join(root,"package.json"))("handlebars").create();
    hb.registerHelper("selectOptions",(options,h)=>new hb.SafeString(Object.entries(options).map(([k,v])=>`<option value="${k}" ${h.hash.selected===k?"selected":""}>${v}</option>`).join("")));
    const html = hb.compile(await read(sheet.template.replace("systems/scrpg/","")))(await sheet.getData());
    assert.match(html,/name="system.category" disabled/);
    assert.match(html,/value="story" selected/);
    assert.match(html,/value="major" selected/);
    assert.match(html,/&lt;private&gt;/);
    assert.match(html,/Core Rulebook, p. 201/);
    assert.match(html,/data-scrpg-twist-drag/);
    let useDrag, actual;
    sheet.activateListeners({find:(sel)=>({on:(event,callback)=>{assert.equal(event,"dragstart"); useDrag=callback;}})});
    useDrag({originalEvent:{dataTransfer:{setData:(type,data)=>actual={type,data:JSON.parse(data)}}}});
    assert.deepEqual(actual,{type:"text/plain",data:{type:"Actor",uuid}});
});
