import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
    villainHealth, villainHealthRanges, villainHealthZone, villainRollFormula, summarizeRoll,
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

test("villain Status toggle remembers both choices and uses the visible picker for every roll", async () => {
    installNPCSheetFixture();
    const rolls = [];
    globalThis.foundry.dice = { Roll: class {
        constructor(formula) { rolls.push(formula); this.dice = [{total: 4},{total: 4},{total: 4}]; }
        evaluateSync() { return this; }
        async toMessage() {}
    }};
    globalThis.foundry.documents = { ChatMessage: {getSpeaker: () => ({})} };
    globalThis.foundry.utils.escapeHTML = text => text;
    globalThis.foundry.applications = {ux:{TextEditor:{implementation:{enrichHTML: async text=>text}}}};
    const {SCRPGVillainSheet} = await import("../module/sheets/SCRPGNPCSheets.js");
    const sheet = new SCRPGVillainSheet();
    const status = (id, dieType, selected=false) => ({id, name:id, type:"villainStatus", system:{dieType,selected}, getFlag:()=>undefined});
    const rows = [status("first","d10"), status("old","d12",true)];
    const attack = {id:"strike", name:"Strike", type:"ability", system:{type:"A"}, getFlag:()=>undefined};
    const items = [...rows, attack];
    items.get = id => items.find(i=>i.id===id);
    sheet.actor = { type:"villain", isOwner:true, uuid:"Actor.status", items,
        system:{statusSource:"",statusRowId:"",manualStatusDie:"d6",wounds:{value:20,max:50}},
        async update(values) { for (const [key,value] of Object.entries(values)) this.system[key.split(".")[1]] = value; }
    };
    const roll = action => sheet.handleNPCAction(action, {dataset:{itemId:"strike"}});
    const set = source => sheet.handleNPCAction("status-source", {dataset:{statusSource:source}});
    await roll("pool"); // Preserve the older checked status row when no ID was saved.
    await set("manual");
    assert.equal((await sheet.getData()).manualStatus, true);
    await roll("ability-pool");
    await set("archetype");
    assert.equal((await sheet.getData()).statuses.find(row=>row.selected).id, "old");
    await roll("pool");
    sheet.actor.system.statusRowId = "first";
    await set("manual");
    await roll("pool");
    await set("archetype");
    await roll("ability-pool");
    assert.equal(sheet.actor.system.statusRowId,"first");
    assert.equal(sheet.actor.system.manualStatusDie,"d6");
    items.splice(0,2);
    assert.equal((await sheet.getData()).manualStatus,true);
    await roll("pool"); // With no rows left, the visible Manual value is used.
    assert.deepEqual(rolls, ["{d4,d4,d12}", "{d4,d4,d6}", "{d4,d4,d12}", "{d4,d4,d6}", "{d4,d4,d10}", "{d4,d4,d6}"]);
    sheet.actor.readOnly = true;
    await set("manual");
    assert.equal(sheet.actor.system.statusSource,"archetype");
    sheet.actor.system.statusSource = "";
    sheet.actor.system.statusRowId = "manual";
    assert.equal((await sheet.getData()).manualStatus,true);
});

test("villain statuses have one starting slot, preserve row identity, and edit dice independently", async () => {
    installNPCSheetFixture();
    const {SCRPGVillainSheet} = await import("../module/sheets/SCRPGNPCSheets.js");
    const sheet = new SCRPGVillainSheet();
    const items = [];
    items.get = id => items.find(item => item.id === id);
    sheet.actor = {type:"villain",isOwner:true,items,system:{wounds:{value:40,max:60},statusSource:"",statusRowId:""},
        async update(values) { for (const [k,v] of Object.entries(values)) this.system[k.split(".")[1]]=v; },
        async createEmbeddedDocuments(type,[data]) {
            assert.equal(type,"Item");
            const item = {...data,id:String(items.length+1),getFlag:()=>null,async update(patch) {
                if ("name" in patch) this.name=patch.name;
                if ("system.dieType" in patch) this.system.dieType=patch["system.dieType"];
            }};
            items.push(item);
            return [item];
        }
    };
    let rename;
    sheet.activateListeners({find(selector) {
        return Object.assign([], {on(event, callback) {
            if (selector === "[data-villain-status-name]" && event === "change") rename=callback;
        }});
    }});
    let vm = await sheet.getData();
    assert.deepEqual(vm.statusSlots,[{id:"",name:"",dieType:"d4",pickerLabel:"New Status"}]);
    assert.deepEqual(vm.healthBands.map(r=>[r.zone,r.label,r.active]),[["Green","60–41",false],["Yellow","40–17",true],["Red","16–1",false]]);
    await rename({currentTarget:{dataset:{villainStatusName:""},value:"Four towers standing"}});
    assert.equal(sheet.actor.system.statusRowId,"1");
    await sheet.handleNPCAction("add-status",{dataset:{}});
    await rename({currentTarget:{dataset:{villainStatusName:"2"},value:"Towers destroyed"}});
    await sheet.handleNPCAction("villain-die",{dataset:{bookItemId:"1",bookDie:"d12"}});
    await sheet.handleNPCAction("villain-die",{dataset:{bookItemId:"2",bookDie:"d6"}});
    await sheet.handleNPCAction("villain-die",{dataset:{bookItemId:"2",bookDie:"d20"}});
    vm = await sheet.getData();
    assert.deepEqual(vm.statusSlots.map(r=>[r.name,r.dieType,r.selected]),[
        ["Four towers standing","d12",true],["Towers destroyed","d6",false]
    ]);
    assert.equal(vm.activeStatusDie,"d12");
    sheet.actor.system.statusRowId="2";
    assert.equal((await sheet.getData()).activeStatusDie,"d6");
    await sheet.handleNPCAction("status-source",{dataset:{statusSource:"manual"}});
    await sheet.handleNPCAction("manual-villain-die",{dataset:{bookDie:"d8"}});
    assert.equal((await sheet.getData()).activeStatusDie,"d8");
    assert.equal(items[1].system.dieType,"d6");
    sheet.actor.readOnly=true;
    await rename({currentTarget:{dataset:{villainStatusName:"2"},value:"do not save"}});
    assert.equal(items[1].name,"Towers destroyed");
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
    for (const name of ["npc-abilities", "npc-portrait", "npc-product-overview", "book-die-picker"]) {
        handlebars.registerPartial("systems/scrpg/templates/partials/" + name + ".hbs", await source("partials/" + name + ".hbs"));
    }
    const renderVillain = handlebars.compile(await source("sheets/villain-npc.hbs"));
    const portrait = "data:image/svg+xml," + encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 300"><rect width="240" height="300" fill="#ebceab"/><circle cx="123" cy="100" r="78" fill="#b54f58"/><path fill="#402337" d="M13 300v-51l52-53 22-4-15-83 23-52 35-10 38 38-1 47-18 62 34 8 45 53 12 45z"/><path fill="#7e526c" d="M72 109l23-52 35-10 38 38-25 5-19 33-29 4z"/><path fill="#f5cf7c" d="m92 111 20 3-12 8zm41 4 24-16-5 18z"/><path fill="#842e48" d="m88 181 35 30 32-27 22 20-54 56-55-55z"/></svg>');
    const villainData = {
        npcName: "The Glass Regent", editable: true, actor: { img: portrait }, prototypeImage: portrait,
        hpZone: "Yellow", healthCalculation: 50, villainPage: "front",
        config: {dieTypes:["d4","d6","d8","d10","d12"]},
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
            { id: "fewer", name: "Fewer than two mirrors active", dieType: "d6" }],
        mods: [{ id: "barrier", name: "Reflective Barrier", value: 2 }],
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
    for (const name of ["value","max"]) {
        assert.equal(combat.split('name="system.wounds.'+name+'"').length-1,1);
        assert.doesNotMatch(villain, /system\.wounds/);
    }
    assert.match(villain, /Biography[\s\S]*Motivations[\s\S]*Lairs[\s\S]*Typical Minions[\s\S]*Tactics/);
    assert.doesNotMatch(villain, /Powers|Qualities|Status Dice|Game Text/);
    assert.match(combat, /Powers[\s\S]*Qualities[\s\S]*Status Descriptions[\s\S]*Status Dice[\s\S]*Current Health[\s\S]*Current Status/);
    assert.match(combat, /data-die="d10"/);
    assert.match(combat, /actions\/attack\.svg/);
    assert.match(combat, /<option value="one" selected>Flight/);
    assert.equal([...combat.matchAll(/data-villain-status-name="/g)].length,3);
    assert.equal([...combat.matchAll(/data-book-item-id="mirrors"/g)].length,5);
    const manualCombat = renderVillain({...villainData, villainPage:"back", manualStatus:true});
    assert.match(combat, /data-status-source="archetype"\s+aria-pressed="true"/);
    assert.match(combat, /<select name="system\.statusRowId"/);
    assert.doesNotMatch(combat, /data-npc-action="manual-villain-die"/);
    assert.match(manualCombat, /data-status-source="manual"\s+aria-pressed="true"/);
    assert.match(manualCombat, /data-npc-action="manual-villain-die"/);
    assert.doesNotMatch(manualCombat, /<select name="system\.statusRowId"/);
    assert.match(combat, /data-band="Yellow" aria-current="true"/);
    assert.equal([...combat.matchAll(/data-npc-action="ability-pool"/g)].length, 2);
    assert.deepEqual([...combat.matchAll(/data-villain-group="([^"]+)"/g)].map(m=>m[1]), ["Ability","Upgrade","Mastery"]);
    assert.match(combat, /Hall of Mirrors[\s\S]*Unbroken Crown/);
    assert.doesNotMatch(villain, /data-npc-action="(?:pool|ability-pool)"/);
    assert.doesNotMatch(combat, /Health calculator|name="system\.notes"/);
    assert.doesNotMatch(setup, /data-npc-action="(?:pool|ability-pool)"/);
    assert.match(setup, /Health calculator/);
    assert.match(combat, /Reflective Barrier[\s\S]*villain-rating">\s*2/);
    assert.match(setup, /name="system\.notes"/);
    for (const villainPage of ["front","back","setup"]) {
        assert.doesNotMatch(renderVillain({...villainData, villainPage, editable: false}), /data-npc-action=/);
    }
    if (process.env.SCRPG_VILLAIN_PREVIEW_HTML) {
        const css = await Promise.all(["hero-book-lettering.css","fonts/polymath/polymath.css","npc.css","villain-book.css","hero-layouts.css"].map(path =>
            '<link rel="stylesheet" href="' + new URL("../dist/" + path, import.meta.url).href + '">'));
        for (const [page, markup] of Object.entries({front:villain, combat, manual:manualCombat, setup})) {
          await writeFile(process.env.SCRPG_VILLAIN_PREVIEW_HTML.replace(".html", "-" + page + ".html"), `<!doctype html><meta charset="utf-8">
            <meta name="viewport" content="width=device-width,initial-scale=1"><title>SCRPG Villain sheet preview</title>
            ${css.join("")}<style>*{box-sizing:border-box}body{margin:0;font:14px system-ui;background:#33313c}
            main{width:min(95%,780px);margin:18px auto}input,select,textarea,label{font:inherit}input,textarea,select{width:100%;padding:.25rem .35rem}
            p{margin:.35rem 0}button{padding:.25rem .4rem}</style><main class="scrpg-npc">${markup.replaceAll("systems/scrpg/dist/", new URL("../dist/", import.meta.url).href)}</main>
            <script>addEventListener("load",async()=>{await document.fonts.ready;const form=document.querySelector("form");const ledgers=document.querySelector(".villain-dossier");document.body.dataset.overflow=String(form.scrollWidth>form.clientWidth);if(ledgers)document.body.dataset.columns=getComputedStyle(ledgers).gridTemplateColumns;})</script>`, "utf8");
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
