import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
    villainHealth, villainHealthRanges, villainHealthZone, villainHealthEdit, villainRollFormula, summarizeRoll,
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

test("all printed Villain Health Chart rows have exact ranges, with no gaps or overlaps", () => {
    const limits = [[10,10,4],[15,11,5],[20,16,7],[25,20,9],[30,23,11],[35,27,12],[40,30,14],
        [45,32,15],[50,35,15],[55,38,16],[60,41,16],[65,45,17],[70,50,17],[75,50,19],
        [80,55,20],[85,60,21],[90,66,22],[95,70,24],[100,75,25],[125,75,25]];
    for (const [max, greenMin, redMax] of limits) {
        assert.deepEqual(villainHealthRanges(max), [
            {zone:"Green",min:greenMin,max}, {zone:"Yellow",min:redMax+1,max:greenMin-1}, {zone:"Red",min:1,max:redMax}
        ]);
        for (let hp = 1; hp <= max; hp++) {
            assert.equal(villainHealthZone(hp,max), hp >= greenMin ? "Green" : hp <= redMax ? "Red" : "Yellow");
        }
    }
    for (const max of [0,8,32,42,97,99]) assert.deepEqual(villainHealthRanges(max),[]);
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
            async getData() { return {}; }
            activateListeners() {}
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
        "system.statusBasis": "Inventions", "system.statusRowId": "manual", "system.statusSource": "manual"
    });
    const fragile = {type:"villainArchetype",name:"Health-based example",system:{health:-5},flags:{scrpg:{
        statusRows:[{name:"Green",die:"d12"},{name:"Yellow",die:"d8"},{name:"Red",die:"d4"}]
    }}};
    await villain._onDropItemCreate(fragile);
    assert.equal(patches.at(-1)["system.statusSource"],"health");
    assert.deepEqual(patches.at(-1)["system.healthStatusDice"],{green:"d12",yellow:"d8",red:"d4"});
    assert.equal(custom.system.dieType,"d8");
    const lieutenant = new SCRPGLieutenantSheet();
    lieutenant.actor = { type: "lieutenant", isOwner: false };
    assert.equal(await lieutenant._onDropItemCreate({ type: "ability" }), false);
    lieutenant.actor.isOwner = true;
    assert.equal(await lieutenant._onDropItemCreate({ type: "villainStatus" }), false);
});

test("minions, lieutenants and groups copy Power/Ability drops and create either inline without changing their roll dice", async () => {
    installNPCSheetFixture();
    const rolls = [];
    const rendered = [];
    foundry.dice = { Roll: class {
        constructor(formula) { this.formula = formula; this.total = 4; }
        async evaluate() { rolls.push(this.formula); return this; }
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
        assert.deepEqual(writes.map(item => item.type), ["power", "ability", "quality"]);
        assert.equal(writes[0]._id, undefined);
        assert.equal(writes[1]._id, undefined);
        assert.notEqual(writes[0].system, power.system);
        assert.equal(writes[0].system.description, power.system.description);
        assert.equal(power._id, "world-power");
        assert.equal(ability._id, "world-ability");
        for (const itemType of ["power", "ability", "quality"]) {
            await sheet.handleNPCAction("create", { dataset: { itemType } });
        }
        assert.deepEqual(writes.map(item => item.type), ["power", "ability", "quality", "power", "ability", "quality"]);
        assert.deepEqual(rendered.splice(0), [["power", true], ["ability", true], ["quality", true]]);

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
        assert.equal(writes.length, 6);
    }
    const summon = new SCRPGSummonSheet();
    summon.actor = { type: "summon", isOwner: true, createEmbeddedDocuments:async (_kind,rows)=>rows };
    assert.equal((await summon._onDropItemCreate(power))[0].type,"power");
});

test("villain page controls remember the last page without changing the Actor", async () => {
    installNPCSheetFixture();
    globalThis.foundry.applications = { ux: { TextEditor: { implementation: { enrichHTML: async text => text } } } };
    const { SCRPGVillainSheet } = await import("../module/sheets/SCRPGNPCSheets.js");
    const sheet = new SCRPGVillainSheet();
    const actor = { uuid: "Actor.villain-test", type: "villain", isOwner: true, items: [],
        system: { wounds: {value: 20, max: 50} }, update: () => assert.fail("Page changes don't write to the Actor") };
    sheet.actor = actor;
    let pageClick, rerenders = 0;
    sheet.render = () => rerenders++;
    const html = {find(selector) {
        return Object.assign([], {on(event, cb) { if (selector === "[data-npc-page]" && event === "click") pageClick = cb; }});
    }};
    assert.equal((await sheet.getData()).villainPage, "front");
    sheet.activateListeners(html);
    for (const page of ["back","setup","front"]) {
        pageClick({currentTarget: {dataset: {npcPage: page}, closest: () => null}});
        const reopened = new SCRPGVillainSheet();
        reopened.actor = actor;
        assert.equal((await reopened.getData()).villainPage, page);
    }
    assert.equal(rerenders, 3);
});

test("villain Combat creates separate abilities, upgrades, and repeatable masteries", async () => {
    installNPCSheetFixture();
    globalThis.foundry.applications = { ux: { TextEditor: { implementation: { enrichHTML: async text => text } } } };
    const { SCRPGVillainSheet } = await import("../module/sheets/SCRPGNPCSheets.js");
    const sheet = new SCRPGVillainSheet();
    const opened = [];
    sheet.actor = {
        uuid: "Actor.villain-create-test", type: "villain", isOwner: true, name: "Test", items: [],
        system: { wounds: { value: 20, max: 50 } },
        async createEmbeddedDocuments(kind, [data]) {
            assert.equal(kind, "Item");
            const id = String(this.items.length + 1);
            const item = { ...data, id, getFlag: (scope,key) => data.flags?.[scope]?.[key],
                sheet: {render: () => opened.push(id)} };
            this.items.push(item);
            return [item];
        }
    };
    const click = group => sheet.handleNPCAction("create", {dataset: {itemType:"ability", villainGroup:group}});
    for (const group of ["Ability", "Upgrade", "Mastery", "Mastery", "wrong"]) await click(group);
    sheet.actor.readOnly = true;
    await click("Upgrade");
    const model = await sheet.getData();
    assert.deepEqual(opened, ["1","2","3","4"]);
    assert.deepEqual(model.standardAbilities.map(i=>i.id), ["1"]);
    assert.deepEqual(model.upgrades.map(i=>i.id), ["2"]);
    assert.deepEqual(model.masteries.map(i=>i.id), ["3","4"]);
    assert.deepEqual(sheet.actor.system.wounds, { value: 20, max: 50 });
});

test("villain Health and Ascending Damage write the same wounds without resetting a fight", () => {
    assert.deepEqual(villainHealthEdit({max:0,value:0},"maximum",50),{max:50,value:50});
    assert.deepEqual(villainHealthEdit({max:50,value:50},"damage",20),{max:50,value:30});
    assert.deepEqual(villainHealthEdit({max:50,value:30},"damage",35),{max:50,value:15});
    assert.deepEqual(villainHealthEdit({max:50,value:15},"damage",99),{max:50,value:0});
    assert.deepEqual(villainHealthEdit({max:50,value:15},"current",20),{max:50,value:20});
    assert.deepEqual(villainHealthEdit({max:50,value:15},"maximum",10),{max:10,value:10});
    assert.throws(()=>villainHealthEdit({max:50,value:15},"current",2.3));
});

function villainFixture(items, system = {}) {
    installNPCSheetFixture();
    const rolls = [], chat = [], mods = [];
    globalThis.game = {settings:{get:()=>true}};
    globalThis.foundry.dice = { Roll: class {
        constructor(formula) {
            rolls.push(formula);
            this.dice = formula.match(/d\d+/g).map((die,index)=>({faces:Number(die.slice(1)),total:[2,5,4][index]}));
        }
        async evaluate() { return this; }
        async toMessage(fields) { chat.push(fields); return {id:"posted-villain-roll"}; }
    }};
    globalThis.foundry.documents = {ChatMessage:{getSpeaker: ({actor}) => ({actor:actor.uuid})}};
    globalThis.foundry.utils.escapeHTML = text => text;
    globalThis.foundry.applications = {
        ux:{TextEditor:{implementation:{enrichHTML:async text=>text}}},
        handlebars:{renderTemplate:async (template,data)=>{mods.push({template,data}); return "formatted roll";}}
    };
    items.get = id => items.find(item=>item.id===id);
    const actor = {
        type:"villain",uuid:"Actor.status",isOwner:true,items,
        system:{statusSource:"",statusRowId:"",manualStatusDie:"d6",wounds:{value:20,max:50},...system},
        async update(values) {
            for (const [key,value] of Object.entries(values)) {
                const [_,field,nested] = key.split(".");
                if (nested) this.system[field][nested]=value; else this.system[field]=value;
            }
        },
        async createEmbeddedDocuments(kind,[data]) {
            assert.equal(kind,"Item");
            const item = {...data,id:"new"+items.length,getFlag:()=>null,
                async update(patch) { this.system.dieType=patch["system.dieType"]; }};
            items.push(item);
            return [item];
        },
        async updateEmbeddedDocuments(kind,patches) {
            assert.equal(kind,"Item");
            for (const patch of patches) this.items.get(patch._id).system.selected=patch["system.selected"];
        },
        async deleteEmbeddedDocuments(kind,ids) {
            assert.equal(kind,"Item");
            for (const id of ids) items.splice(items.indexOf(items.get(id)),1);
        }
    };
    return {actor,rolls,chat,mods};
}

const villainTrait = (id, type, dieType, selected = false) => ({
    id,name:id,type,system:{dieType,selected},getFlag:()=>null,
    async update(patch) { this.system.dieType=patch["system.dieType"]; }
});

test("highlighted Villain traits set one die per category and both roll entry points agree", async () => {
    const dom={createTreeWalker:()=>({nextNode:()=>null}),createElement:()=>({content:{childNodes:[],ownerDocument:dom}})};
    const items = [villainTrait("Flight","power","d10"),villainTrait("Force","power","d12"),
        villainTrait("Command","quality","d8"),villainTrait("Open","villainStatus","d10"),
        villainTrait("Closed","villainStatus","d12",true),
        {id:"strike", name:"Strike", type:"ability", system:{type:"A"}, getFlag:()=>undefined}];
    const {actor,rolls,chat} = villainFixture(items);
    const {SCRPGVillainSheet} = await import("../module/sheets/SCRPGNPCSheets.js");
    const sheet = new SCRPGVillainSheet();
    sheet.actor = actor;
    sheet.render = () => {};
    const run = (action,dataset={}) => sheet.handleNPCAction(action,{dataset});
    await run("select-trait",{itemId:"Flight"});
    await run("select-trait",{itemId:"Command"});
    assert.deepEqual((await sheet.getData()).pool.map(d=>d.die),["d10","d8","d12"]);
    await run("basic-action",{basicAction:"Attack"});
    await run("basic-action",{basicAction:"Hinder"});
    assert.deepEqual((await sheet.getData()).poolActions.filter(action=>action.selected).map(action=>action.name),["Hinder"]);
    await run("pool");
    await run("select-trait",{itemId:"Force"});
    await run("select-trait",{itemId:"Open"});
    globalThis.document=dom;
    try { await run("ability-pool",{itemId:"strike"}); }
    finally { delete globalThis.document; }
    assert.deepEqual((await sheet.getData()).powers.filter(i=>i.selected).map(i=>i.id),["Force"]);
    await run("status-source",{statusSource:"manual"});
    await sheet.setVillainStatusDie("manual","d6");
    assert.equal((await sheet.getData()).statusSource,"manual");
    await run("pool");
    await run("status-source",{statusSource:"archetype"});
    await run("pool");
    assert.deepEqual(rolls,["{d10,d8,d12}","{d12,d8,d10}","{d12,d8,d6}","{d12,d8,d10}"]);
    assert.equal(chat[0].flavor,"Basic Action: Hinder");
    assert.equal(chat[0].flags.scrpg.combatEffect.kind,"hinder");
    assert.equal(chat[0].flags.scrpg.combatEffect.amount,2);
    assert.equal(chat[1].flavor,"Strike");
    assert.equal(chat[1].flags,undefined); // The ability is not tagged as an attack or modifier.
    actor.system.statusSource="";
    actor.system.statusRowId="manual";
    assert.equal((await sheet.getData()).statusSource,"manual");
    actor.readOnly=true;
    await run("select-trait",{itemId:"Flight"});
    assert.equal(actor.system.powerRowId,"Force");
});

test("Health mode tracks the current band and preserves independent Status dice", async () => {
    const {actor,rolls} = villainFixture([], {statusSource:"archetype",wounds:{value:50,max:50},healthStatusDice:{green:"d12",yellow:"d8",red:"d4"}});
    const {SCRPGVillainSheet} = await import("../module/sheets/SCRPGNPCSheets.js");
    const sheet = new SCRPGVillainSheet();
    sheet.actor = actor;
    const run = (action,dataset={}) => sheet.handleNPCAction(action,{dataset});
    assert.deepEqual((await sheet.getData()).statusSlots,[{id:"",name:"",dieType:"d4",pickerLabel:"New Status"}]);
    globalThis.foundry.applications.api = {DialogV2:{input:async()=>null}};
    await run("add-status");
    assert.equal(actor.items.length,0);
    globalThis.foundry.applications.api.DialogV2.input = async () => ({name:"Two mirrors",description:"",die:"d4"});
    await run("add-status");
    globalThis.foundry.applications.api.DialogV2.input = async () => ({name:"No mirrors",description:"Line one\nLine two",die:"d4"});
    await run("add-status");
    assert.equal(actor.items.get("new1").system.description,"<p>Line one<br>Line two</p>");
    await run("villain-die",{bookItemId:"new1",bookDie:"d10"});
    await run("select-trait",{itemId:"new1"});
    await run("status-source",{statusSource:"health"});
    await run("damage-mode");
    let vm = await sheet.getData();
    assert.equal(vm.currentVital,0);
    assert.equal(vm.activeStatusDie,"d12");
    await run("pool");
    await sheet.changeVillainHealth("damage",20);
    vm=await sheet.getData();
    assert.equal(vm.currentVital,20);
    assert.equal(vm.hpZone,"Yellow");
    await run("pool");
    await run("health-die",{bookZone:"red",bookDie:"d6"});
    await sheet.changeVillainHealth("damage",35);
    await run("pool");
    await sheet.changeVillainHealth("damage",50);
    assert.equal((await sheet.getData()).hpZone,"Out");
    await run("pool"); // No automatic die when Out or unlisted.
    await sheet.changeVillainHealth("damage",15);
    await run("damage-mode");
    assert.equal((await sheet.getData()).currentVital,35);
    await sheet.changeVillainHealth("maximum",42);
    assert.equal((await sheet.getData()).canRollPool,false);
    await run("pool");
    await run("status-source",{statusSource:"archetype"});
    await run("pool");
    assert.deepEqual(rolls,["{d4,d4,d12}","{d4,d4,d8}","{d4,d4,d6}","{d4,d4,d10}"]);
    assert.equal(actor.system.statusRowId,"new1");
});

test("Villain Boosts and Hinders use Hero roll display, one-use consumption and exclusive selection", async () => {
    const mod = (id,value,{persistent=false,exclusive=false,selected=false}={}) =>
        ({id,name:id,type:"mod",system:{named:true,value,persistent,exclusive,selected}});
    const items = [mod("previous",1,{exclusive:true,selected:true}),mod("new",2,{exclusive:true}),
        mod("repeat",-2,{persistent:true,selected:true}), mod("unused",-1)];
    const {actor,rolls,mods} = villainFixture(items,{statusSource:"manual"});
    const {SCRPGVillainSheet} = await import("../module/sheets/SCRPGNPCSheets.js");
    const sheet = new SCRPGVillainSheet();
    sheet.actor = actor;
    const run = (action,dataset={}) => sheet.handleNPCAction(action,{dataset});
    const fields = {"[data-mod-name]":{value:"  Cover "},"[data-mod-persistent]":{checked:true},"[data-mod-exclusive]":{checked:false}};
    await sheet.handleNPCAction("create-mod",{dataset:{modValue:"1"},closest:()=>({querySelector:key=>fields[key]})});
    assert.deepEqual(items.at(-1).system,{value:1,named:true,selected:false,persistent:true,exclusive:false});
    assert.equal(items.at(-1).name,"Cover");
    await run("select-mod",{itemId:"new"});
    assert.equal(items.get("previous").system.selected,false);
    await run("pool");
    assert.equal(mods[0].template,"systems/scrpg/templates/chat/mainroll.hbs");
    assert.deepEqual(mods[0].data.selectedmods.map(i=>i.id),["new","repeat"]);
    assert.equal(mods[0].data.coloring,"red");
    assert.deepEqual(rolls,["{d4,d4,d6}"]);
    assert.equal(items.get("new"),undefined);
    assert.equal(items.get("repeat").system.selected,false);
    assert.ok(items.get("unused"));
});

const root = process.env.FOUNDRY_APP_ROOT;

test("both NPC templates compile and render with installed Handlebars", { skip: !root }, async () => {
    const require = createRequire(join(root, "package.json"));
    const handlebars = require("handlebars").create();
    handlebars.registerHelper("eq", (a, b) => a === b);
    handlebars.registerHelper("localize", (key) => key === "SCRPG.heroSheet.chooseDie" ? "Choose die" : key);
    handlebars.registerHelper("checked", (x) => x ? "checked" : "");
    handlebars.registerHelper("scrpgDieLabel", die => /^d(?:4|6|8|10|12)$/.test(die)
        ? new handlebars.SafeString(`<span class="scrpg-polymath-die" data-die="${die}">${die}</span>`)
        : die);
    const source = path => readFile(new URL("../templates/" + path, import.meta.url), "utf8");
    for (const name of ["npc-abilities", "npc-portrait", "npc-product-overview", "npc-product-name", "npc-product-pages", "book-die-picker", "npc-compact-combat", "npc-current-die"]) {
        handlebars.registerPartial("systems/scrpg/templates/partials/" + name + ".hbs", await source("partials/" + name + ".hbs"));
    }
    const renderVillain = handlebars.compile(await source("sheets/villain-npc.hbs"));
    const portrait = "data:image/svg+xml," + encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 300"><rect width="240" height="300" fill="#ebceab"/><circle cx="123" cy="100" r="78" fill="#b54f58"/><path fill="#402337" d="M13 300v-51l52-53 22-4-15-83 23-52 35-10 38 38-1 47-18 62 34 8 45 53 12 45z"/><path fill="#7e526c" d="M72 109l23-52 35-10 38 38-25 5-19 33-29 4z"/><path fill="#f5cf7c" d="m92 111 20 3-12 8zm41 4 24-16-5 18z"/><path fill="#842e48" d="m88 181 35 30 32-27 22 20-54 56-55-55z"/></svg>');
    const villainData = {
        npcName: "The Glass Regent", editable: true, actor: { img: portrait }, prototypeImage: portrait,
        hpZone: "Yellow", healthCalculation: 50, villainPage: "front",
        config: {dieTypes:["d4","d6","d8","d10","d12"]},
        statusSource:"archetype", canRollPool:true, currentVital:20,
        statusModes:[{value:"archetype",label:"Archetype",active:true},{value:"manual",label:"Manual"},{value:"health",label:"Health"}],
        manualDice:[{value:"d4",label:"d4"},{value:"d8",label:"d8",selected:true},{value:"d12",label:"d12"}],
        healthStatusRows:[{name:"Green",zone:"green",dieType:"d12"},{name:"Yellow",zone:"yellow",dieType:"d8",active:true},
            {name:"Red",zone:"red",dieType:"d4"}],
        pool:[{role:"Power",name:"Flight",die:"d10"},{role:"Quality",name:"Command",die:"d8"},{role:"Status",name:"Two mirrors active",die:"d8"}],
        poolActions:["Attack","Boost","Hinder","Defend","Overcome"].map(name=>({name,icon:name.toLowerCase(),selected:name==="Attack"})),
        activeStatusDie: "d8", hasHealthRanges: true,
        healthBands: [{zone:"Green",label:"50–35"}, {zone:"Yellow",label:"34–16",active:true}, {zone:"Red",label:"15–1"}],
        dossierFields: [
            {key:"motivations",title:"Motivations",value:"Prove that the city cannot function without her designs."},
            {key:"lairs",title:"Lairs",value:"A shuttered observatory above the old tram depot."},
            {key:"typicalMinions",title:"Typical Minions",value:"Mirror constructs."},
            {key:"tactics",title:"Tactics",value:"Separate the heroes and send a reflection after each one."},
            {key:"appearance",title:"Appearance & Mannerisms",value:"Speaks softly and never turns her back on a mirror."},
            {key:"connections",title:"Connections",value:"The city archivist knows who paid for the observatory."}
        ],
        system: { alias: "Morgan Vale", approach: "Overlord", archetype: "Inventor", statusBasis: "Working mirror constructs",
            wounds: { value: 20, max: 50 }, villainBuild: { approachHealth: 20, archetypeHealth: 10, heroCount: 4, upgradeHealth: 0 },
            dossier: {biography:"A former city architect who learned to animate the reflections in her buildings."},
            notes: "The Regent retreats if the last active mirror is removed." },
        powers: [{ id: "one", name: "Flight", dieType: "d10", selected: true }, { id: "glass", name: "Glass Manipulation", dieType: "d12" }],
        qualities: [{ id: "orders", name: "Command", dieType: "d8", selected: true }],
        statuses: [{ id: "mirrors", name: "Two mirrors active", dieType: "d8", selected: true },
            { id: "more", name: "Three or more mirrors active", dieType: "d12" },
            { id: "fewer", name: "Fewer than two mirrors active", dieType: "d6", description:"Use this when the heroes break the remaining mirrors or block their line of sight." }],
        bonuses:[{id:"barrier",name:"Reflective Barrier",named:true,selected:true,persistent:true,exclusive:true,value:2}],
        penalties:[{id:"broken",name:"Broken Mirror",named:true,value:-1}],
        modifierButtons:[1,2,3,4,-1,-2,-3,-4].map(value=>({value,label:value>0?"+"+value:String(value),positive:value>0})) ,
        standardAbilities: [{ id: "two", name: "Shatter the Floor", kind: "A", actions: [{key:"attack",label:"Attack"}], enrichedEffect: "<p>Test.</p><p>The Regent sends a wave of glass across the floor.</p>" },
            {id: "watch", name: "A Thousand Reflections", kind: "I", enrichedEffect: "<p>Keep this ability in view while mirror constructs are active.</p>"}],
        upgrades: [{ id: "repair", name: "Mirror Renewal", kind: "A", group: "Upgrade", enrichedEffect: "<p>Rebuild a shattered mirror.</p>" }],
        masteries: [{ id: "throne", name: "Hall of Mirrors", kind: "R", group: "Mastery", enrichedEffect: "<p>Reveal another reflection.</p>" },
            { id: "crown", name: "Unbroken Crown", kind: "I", group: "Mastery", enrichedEffect: "<p>Count the Regent's last standing reflection as a mirror.</p>" }]
    };
    villainData.statusSlots = villainData.statuses.map(row => ({...row,pickerLabel:row.name}));
    const villain = renderVillain(villainData);
    const combat = renderVillain({...villainData, villainPage:"back"});
    const setup = renderVillain({...villainData, villainPage:"setup"});
    assert.match(villain, /data-npc-page="front" aria-pressed="true"/);
    assert.match(combat, /data-npc-page="back" aria-pressed="true"/);
    assert.match(setup, /data-npc-page="setup" aria-pressed="true"/);
    assert.equal([...combat.matchAll(/data-villain-vital="/g)].length,2);
    assert.doesNotMatch(villain, /data-villain-vital/);
    assert.match(villain, /Biography[\s\S]*Status Basis[\s\S]*Motivations[\s\S]*Lairs[\s\S]*Typical Minions[\s\S]*Tactics/);
    assert.doesNotMatch(villain, /Powers|Qualities|Status Dice|Game Text/);
    assert.doesNotMatch(combat, /name="system\.statusBasis"|name="system\.(powerRowId|qualityRowId|statusRowId)"/);
    assert.match(combat, /Powers[\s\S]*Qualities[\s\S]*Status Descriptions[\s\S]*Status Dice[\s\S]*Dice Pool[\s\S]*Current Health[\s\S]*Bonuses &amp; Penalties[\s\S]*Abilities/);
    assert.match(combat, /data-die="d10"/);
    assert.match(combat, /actions\/attack\.svg/);
    assert.match(combat, /data-basic-action="Attack"\s+aria-label="Attack" title="Attack" aria-pressed="true"/);
    assert.equal([...combat.matchAll(/data-basic-action=/g)].length,5);
    assert.match(combat, /data-npc-action="select-trait" data-item-id="one" aria-pressed="true"/);
    assert.match(combat, /data-npc-action="select-trait" data-item-id="mirrors" aria-pressed="true"/);
    assert.equal([...combat.matchAll(/data-book-item-id="mirrors"/g)].length,5);
    assert.match(combat, /data-villain-status-peek popover="auto"><strong>Fewer than two mirrors active<\/strong><p>Use this when/);
    assert.match(combat, /data-npc-action="edit-status" data-item-id="fewer"/);
    const manualCombat = renderVillain({...villainData, villainPage:"back", statusSource:"manual",
        pool:[...villainData.pool.slice(0,2),{role:"Status",name:"Manual",die:"d8"}],
        statusModes:villainData.statusModes.map(mode=>({...mode,active:mode.value==="manual"}))});
    const healthCombat = renderVillain({...villainData, villainPage:"back", statusSource:"health",
        pool:[...villainData.pool.slice(0,2),{role:"Status",name:"Yellow",die:"d8"}],
        statusModes:villainData.statusModes.map(mode=>({...mode,active:mode.value==="health"})),
        system:{...villainData.system,ascendingDamage:true},currentVital:30});
    assert.match(combat, /data-status-source="archetype"\s+aria-pressed="true"/);
    assert.doesNotMatch(combat, /data-villain-manual-die/);
    assert.match(manualCombat, /data-status-source="manual"\s+aria-pressed="true"/);
    assert.match(manualCombat, /data-villain-manual-die/);
    assert.doesNotMatch(manualCombat, /data-book-item-id="mirrors"/);
    assert.match(healthCombat, /data-book-zone="yellow"/);
    assert.match(healthCombat, /data-villain-vital="damage"/);
    assert.match(healthCombat, /data-npc-action="damage-mode" role="switch"\s+aria-checked="true"/);
    assert.match(combat, /data-npc-action="damage-mode" role="switch"\s+aria-checked="false"/);
    assert.match(combat, /data-band="Yellow" aria-current="true"/);
    assert.equal([...combat.matchAll(/data-npc-action="ability-pool"/g)].length, 2);
    assert.deepEqual([...combat.matchAll(/data-villain-group="([^"]+)"/g)].map(m=>m[1]), ["Ability","Upgrade","Mastery"]);
    assert.match(combat, /Hall of Mirrors[\s\S]*Unbroken Crown/);
    assert.doesNotMatch(villain, /data-npc-action="(?:pool|ability-pool)"/);
    assert.doesNotMatch(combat, /Health calculator|name="system\.notes"/);
    assert.doesNotMatch(setup, /data-npc-action="(?:pool|ability-pool)"/);
    assert.match(setup, /Health calculator/);
    assert.match(combat, /title="Reflective Barrier: \+2, Persistent, Exclusive"\s+aria-pressed="true"/);
    assert.match(combat, /scrpg-mod-chip-name">Reflective Barrier<\/span>[\s\S]*?scrpg-mod-chip-value">\+2<\/span>[\s\S]*?fa-hourglass[\s\S]*?fa-lock/);
    assert.match(combat, /class="villain-mod-remove"[^>]*data-item-id="barrier"[^>]*><i class="fas fa-times"/);
    assert.match(setup, /name="system\.notes"/);
    for (const page of [villain,combat,setup]) {
        assert.match(page, /<nav class="villain-nav"[^>]*>(?:(?!<\/nav>)[\s\S])*class="villain-creation-launcher"/);
        assert.equal((page.match(/data-npc-action="villain-creation"/g)??[]).length,page===villain ? 5 : 1);
    }
    assert.match(villain, /class="villain-intro">[\s\S]*?name="name"[\s\S]*?name="system\.dossier\.biography"/);
    assert.doesNotMatch(villain, /data-edit="img"|data-villain-art-tools|data-npc-action="choose-portrait"/);
    assert.doesNotMatch(combat, /data-villain-art-tools/);
    assert.match(setup, /data-villain-art-tools[\s\S]*?data-npc-action="choose-portrait"/);
    assert.match(combat, /data-npc-action="pool"[^>]*aria-label="Roll dice pool"[^>]*><i class="fas fa-dice"/);
    assert.match(renderVillain({...villainData,villainPage:"back",canRollPool:false}), /data-npc-action="pool"\s+disabled/);
    for (const villainPage of ["front","back","setup"]) {
        assert.doesNotMatch(renderVillain({...villainData, villainPage, editable: false}), /data-npc-action=/);
    }
    if (process.env.SCRPG_CHROMIUM_PATH) {
        const css=JSON.parse(await readFile(new URL("../system.json",import.meta.url),"utf8")).styles
            .map(path=>'<link rel="stylesheet" href="'+new URL("../"+path,import.meta.url).href+'">');
        if (process.env.SCRPG_FOUNDRY_CSS) css.unshift('<link rel="stylesheet" href="'+pathToFileURL(process.env.SCRPG_FOUNDRY_CSS).href+'">');
        const extended=renderVillain({...villainData,villainPage:"back",statusSlots:villainData.statusSlots.map(
            (slot,index)=>index===2 ? {...slot,description:slot.description.repeat(9)} : slot)});
        const dir=await mkdtemp(join(tmpdir(),"scrpg-villain-layout-"));
        try {
            const file=join(dir,"fixture.html");
            const markup={archetype:extended,health:healthCombat,manual:manualCombat};
            await writeFile(file,'<!doctype html><meta charset="utf-8">'+css.join("")+
                '<style>body{display:block;overflow:auto}main{box-sizing:border-box}</style>'+
                Object.entries(markup).map(([mode,form])=>'<main class="application scrpg-npc" data-mode="'+mode+'">'+form+'</main>').join("")+
                '<output id="villain-proof">PENDING</output><script>('+String(checkVillainCombatGeometry)+')()</script>');
            const stdout=execFileSync(process.env.SCRPG_CHROMIUM_PATH,["--headless","--disable-gpu",
                "--user-data-dir="+join(dir,"profile"),"--allow-file-access-from-files","--window-size=1000,950",
                "--virtual-time-budget=4500","--dump-dom",pathToFileURL(file).href],
                {encoding:"utf8",timeout:14000,maxBuffer:2**22,windowsHide:true});
            assert.equal(stdout.match(/<output id="villain-proof">([^<]*)<\/output>/)?.[1],"PASS");
        } finally {await rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:150});}
    }
    if (process.env.SCRPG_VILLAIN_PREVIEW_HTML) {
        const css = await Promise.all(["hero-book-lettering.css","fonts/polymath/polymath.css","npc.css","villain-book.css","hero-layouts.css","compact-modifiers.css"].map(path =>
            '<link rel="stylesheet" href="' + new URL("../dist/" + path, import.meta.url).href + '">'));
        for (const [page, markup] of Object.entries({front:villain, combat, manual:manualCombat, health:healthCombat, setup})) {
          await writeFile(process.env.SCRPG_VILLAIN_PREVIEW_HTML.replace(".html", "-" + page + ".html"), `<!doctype html><meta charset="utf-8">
            <meta name="viewport" content="width=device-width,initial-scale=1"><title>SCRPG Villain sheet preview</title>
            ${css.join("")}<style>*{box-sizing:border-box}body{margin:0;font:14px system-ui;background:#33313c}
            main{width:min(95%,780px);margin:18px auto}input,select,textarea,label{font:inherit}input,textarea,select{width:100%;padding:.25rem .35rem}
            p{margin:.35rem 0}button{padding:.25rem .4rem}</style><main class="scrpg-npc">${markup.replaceAll("systems/scrpg/dist/", new URL("../dist/", import.meta.url).href)}</main>
            <script>addEventListener("load",async()=>{await document.fonts.ready;const form=document.querySelector("form");const ledgers=document.querySelector(".villain-dossier");
            const launcher=document.querySelector(".villain-creation-launcher"), nav=launcher.parentElement;
            document.body.dataset.launcherRight=String(Math.abs(nav.getBoundingClientRect().right-launcher.getBoundingClientRect().right)<2);
            document.body.dataset.overflow=String(form.scrollWidth>form.clientWidth);
            if(ledgers){
              const name=document.querySelector(".villain-name").getBoundingClientRect(), bio=document.querySelector(".villain-biography").getBoundingClientRect();
              document.body.dataset.bioNearName=String(Math.abs(bio.top-name.bottom)<10);
              document.body.dataset.columns=getComputedStyle(ledgers).gridTemplateColumns;
            }
            const roll=document.querySelector('[data-npc-action="pool"]');
            if(roll){
              const panel=roll.closest(".villain-combat-pool").getBoundingClientRect(), r=roll.getBoundingClientRect();
              document.body.dataset.compactRoll=String(r.width<70 && Math.abs(panel.x+panel.width/2-r.x-r.width/2)<2);
              document.body.dataset.largerDice=String(parseFloat(getComputedStyle(document.querySelector(".villain-combat-pool .scrpg-polymath-die")).fontSize)>25);
            }})</script>`, "utf8");
        }
    }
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

async function checkVillainCombatGeometry() {
    await document.fonts.ready;
    const failures=[];
    const rect=el=>el.getBoundingClientRect();
    const near=(a,b)=>Math.abs(a-b)<2;
    for (const width of [790,480]) for (const pane of document.querySelectorAll("[data-mode]")) {
        pane.style.cssText="position:relative;width:"+width+"px;height:auto;";
        const mode=pane.dataset.mode;
        const grid=pane.querySelector(".villain-top-grid");
        const [power,quality,status]=grid.children;
        const p=rect(power),q=rect(quality),s=rect(status),g=rect(grid);
        const fail=reason=>failures.push(width+" "+mode+" "+reason);
        if(!near(p.width,q.width)) fail("unequal trait widths");
        if(width>610 && (!near(p.top,s.top) || p.width<g.width*.30 || s.width>g.width*.38)) fail("desktop proportions");
        if(width<610 && (s.top<q.bottom || !near(s.width,g.width))) fail("narrow layout");
        const rows=[...status.querySelectorAll(".villain-status-description")];
        const dice=[...status.querySelectorAll(".villain-status-rating")];
        if(rows.length!==(mode==="manual"?1:3) || dice.length!==rows.length) fail("row count");
        for (let i=0;i<rows.length;i++) {
            const row=rect(rows[i]),rating=rect(dice[i]);
            if(!near(row.top,rating.top) || !near(row.bottom,rating.bottom) || row.height<68) fail("row pairing and height");
            const glyph=dice[i].querySelector(".scrpg-polymath-die");
            if(parseFloat(getComputedStyle(glyph).fontSize)<28) fail("die glyph size");
        }
        if(mode==="archetype") {
            const desc=status.querySelector(".villain-status-select small");
            const style=getComputedStyle(desc);
            if(desc.clientHeight<35 || desc.scrollHeight<=desc.clientHeight || style.webkitLineClamp!=="4") fail("long text and peek");
            const last=dice.at(-1).querySelector("details");
            last.open=false;
            last.querySelector("summary").click();
            const option=last.querySelector('[data-book-die="d12"]');
            if(!last.open || rect(option).width<60 || rect(option).right>s.right+1) fail("die menu");
        }
    }
    document.querySelector("#villain-proof").textContent=failures.join("; ") || "PASS";
}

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
