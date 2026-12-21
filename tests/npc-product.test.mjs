import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { MODEL_DEFAULTS } from "../module/data/definitions.js";
import { SCRPG } from "../module/config.js";

const root = process.env.FOUNDRY_APP_ROOT;
const seen = [];
const href = name => new URL("../" + name, import.meta.url);
globalThis.foundry = {
    appv1: { sheets: {
        ActorSheet: class {
            constructor(actor) { this.actor = actor; this.isEditable = actor.isOwner; }
            getData() { return {actor: this.actor}; }
            activateListeners() {}
            _updateObject(_event, data) { return this.actor.update(data); }
            render() {}
        },
        ItemSheet: class {}
    } },
    applications: {
        api:{HandlebarsApplicationMixin:Base=>Base}, sheets:{ItemSheetV2:class{}},
        apps: {
            FilePicker: {implementation: class {
                constructor(config) { this.config = config; }
                async browse() { seen.push(["picker", this.config.current]); await this.config.callback("chosen.webp"); }
            }},
            ImagePopout: class {
                constructor(options) { this.options = options; }
                render(options) { seen.push(["preview", this.options, options]); return this; }
                shareImage() { assert.fail("Preview must never broadcast"); }
            }
        },
        ux: {TextEditor:{implementation:{enrichHTML:async text=>text}}}
    }
};
globalThis.ui = {notifications:{info(){},warn(){}}};
globalThis.CONFIG = {SCRPG};
const {SCRPGLieutenantSheet,SCRPGMinionSheet,SCRPGMinionGroupSheet,SCRPGSummonSheet,SCRPGSidekickSheet} =
    await import(href("module/sheets/SCRPGNPCSheets.js"));

const fixtureActor = (type, details = {}) => ({
    type, name:"Test actor", img:"portrait.svg", prototypeToken:{texture:{src:"separate-token.svg"}},
    visible:true, isOwner:true, uuid:"Actor.TestActor001",
    system:structuredClone(MODEL_DEFAULTS.Actor[type]),
    items:[], ...details
});

test("product counts are reference metadata, not roster mutations", async () => {
    const group = fixtureActor("minionGroup", {update:()=>assert.fail("Reading authoring metadata wrote an Actor")});
    group.system.counts.d6 = 7;
    group.system.encounterCount = 4;
    const groupSheet = new SCRPGMinionGroupSheet(group);
    let data = await groupSheet.getData({});
    assert.equal(data.productCount, "4");
    assert.equal(data.activeCount, 7);
    group.system.encounterOnePerHero = true;
    data = await groupSheet.getData({});
    assert.equal(data.productPerHero, true);
    assert.equal(data.activeCount, 7);
    assert.deepEqual(group.system.counts, {d4:0,d6:7,d8:0,d10:0,d12:0});
    group.system.encounterCount = 0;
    assert.equal((await groupSheet.getData({})).productCount, "\u24bd");
    group.system.encounterMode = "halfH";
    const half = await groupSheet.getData({});
    assert.equal(half.productHalfHero, true);
    assert.equal(half.productCount, "\u00bd H");
    assert.deepEqual(half.encounterChoices.find(option => option.selected),
        {value:"halfH", label:"\u00bd H", selected:true});
    assert.equal(half.activeCount, 7);
    group.system.encounterMode = "12";
    assert.equal((await groupSheet.getData({})).productCount, "12");
    const lieutenant = await new SCRPGLieutenantSheet(fixtureActor("lieutenant")).getData({});
    assert.equal(lieutenant.productCount, 1);
    assert.equal(lieutenant.productLargeArt, true);
    const minion = await new SCRPGMinionSheet(fixtureActor("singleMinion")).getData({});
    assert.equal(minion.productLargeArt, false);
    globalThis.game = {actors:[]};
    const summon = await new SCRPGSummonSheet(fixtureActor("summon")).getData({});
    assert.equal(summon.productNPC, false);
});

test("selecting the current NPC die dismisses the picker without writing the Actor", async () => {
    globalThis.game = {user:{}, actors:[]};
    for (const [type, Sheet] of [
        ["lieutenant",SCRPGLieutenantSheet], ["singleMinion",SCRPGMinionSheet],
        ["sidekick",SCRPGSidekickSheet], ["summon",SCRPGSummonSheet]
    ]) {
        const patches = [];
        const actor = fixtureActor(type, {update:async patch=>{patches.push(patch);}});
        actor.system.dieType = "d8";
        const sheet = new Sheet(actor);
        let focus = 0;
        const picker = {open:true, querySelector:()=>({focus:()=>focus++})};
        const choice = rating => ({dataset:{npcRating:rating}, closest:()=>picker});
        await sheet.handleNPCAction("set-current-die",choice("d8"));
        assert.equal(picker.open,false,type);
        assert.equal(focus,1,type);
        assert.deepEqual(patches,[],type);
        picker.open = true;
        await sheet.handleNPCAction("set-current-die",choice("d10"));
        assert.equal(picker.open,false,type);
        assert.deepEqual(patches,[{"system.dieType":"d10"}],type);
    }
});

test("portrait preview is local, and portrait/token writes stay independent", async () => {
    seen.length = 0;
    const group = fixtureActor("minionGroup", {async update(patch) { seen.push(["patch", patch]); }});
    const sheet = new SCRPGMinionGroupSheet(group);
    sheet.previewPortrait();
    await sheet.handleNPCAction("choose-portrait");
    await sheet.handleNPCAction("choose-product-token");
    assert.deepEqual(seen, [
        ["preview", {src:"portrait.svg",uuid:group.uuid,window:{title:group.name}}, {force:true}],
        ["picker", "portrait.svg"], ["patch", {img:"chosen.webp"}],
        ["picker", "separate-token.svg"], ["patch", {"prototypeToken.texture.src":"chosen.webp"}]
    ]);
    group.isOwner = false;
    group.visible = false;
    sheet.previewPortrait();
    await sheet.handleNPCAction("choose-portrait");
    await sheet.handleNPCAction("choose-product-token");
    assert.equal(seen.length, 5);
});

test("product sheet fixture renders actual data, controls and distinct art", {skip:!root}, async () => {
    const hb = createRequire(join(root,"package.json"))("handlebars").create();
    globalThis.Handlebars = hb;
    globalThis.Hooks = {once(){}};
    await import(href("SCRPG.js"));
    hb.registerHelper("eq",(a,b)=>a===b);
    hb.registerHelper("checked",value=>value?"checked":"");
    for(const partial of await readdir(href("templates/partials/"))) {
        hb.registerPartial("systems/scrpg/templates/partials/"+partial,await readFile(href("templates/partials/"+partial),"utf8"));
    }
    const art = (base, highlight) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 200"><rect width="160" height="200" fill="#e5d6b4"/><circle cx="86" cy="61" r="46" fill="${highlight}"/><path d="M0 154L160 65v28L0 181z" fill="#f3e8d5"/><path d="M51 43l28-15 28 15 12 35-18 34H62L42 78zM20 181l10-50 38-20h32l32 18 12 52z" fill="${base}"/><path d="M56 65l54-5v11l-53 8z" fill="${highlight}"/><path d="M56 137h54l-13 26H69z" fill="#f1e5cb"/></svg>`);
    const ability = (name,id,gameText,type="A") => ({id,name,type:"ability",system:{type,gameText},getFlag(){}});
    const types = [
        ["lieutenant","lieutenant-npc", SCRPGLieutenantSheet,"Copper Warden","#343042","#f4a845"],
        ["singleMinion","minion-npc", SCRPGMinionSheet,"Harbor Scout","#2a4357","#89b7d1"],
        ["minionGroup","minion-group-npc", SCRPGMinionGroupSheet,"Lantern Runners","#3e394c","#d65e62"]
    ];
    globalThis.game = {user:{}};
    const views=[];
    for (const [type,template,Sheet,name,base,highlight] of types) {
        const actor=fixtureActor(type,{name,img:art(base,highlight),prototypeToken:{texture:{src:art("#364955","#6bb989")}}});
        actor.system.alias = type === "lieutenant" ? "Ari Vale" : "";
        actor.system.description = type === "lieutenant" ? "A rescue engineer who keeps a late watch over the harbor floodgates." : "Harbor workers trained to spot trouble, signal the watch, and keep people clear of the piers.";
        actor.system.notes = type === "lieutenant" ? "Stay near the sluice mechanism. Draw attention away from workers repairing it." : "Use the lower walkways as cover. Sound the warning bell if the upper bridge is cut off.";
        actor.items = [ability("Raise the Signal","signal","Use the lantern to draw the watch to your position."),
            ability("Hold the Line","line","Guard the exit until everyone has cleared it.","R"),
            {id:"fire",name:"Fireside Ward",type:"power",system:{dieType:"d12",description:"<p>Glows in the dark.</p>"},getFlag(){}}];
        if (type === "minionGroup") {
            actor.system.counts.d6 = 5;
            actor.system.defeatedCount = 2;
            actor.system.memberCards = [
                {id:"harbor", sourceUuid:"Actor.Harbor", name:"Harbor Scout", img:art("#45627a","#89b7d1"), die:"d6", knockedOut:false},
                {id:"gate", sourceUuid:"Actor.Gate", name:"Gate Runner", img:art("#6a3945","#f6ab92"), die:"d6", knockedOut:true}
            ];
            actor.system.encounterCount = 4;
            actor.system.encounterOnePerHero = true;
        }
        const sheet=new Sheet(actor);
        if (type === "minionGroup") {
            sheet._rosterSelection = "member-harbor";
            foundry.utils = {fromUuid:async () => fixtureActor("singleMinion", {
                documentName:"Actor", img:art("#45627a","#89b7d1"), items:actor.items,
                prototypeToken:{texture:{src:art("#364955","#6bb989")}}, sheet:{render(){}},
                system:{description:"Scouts the northern docks for floods.",notes:"Signal before entering."},
                testUserPermission:()=>true
            })};
        }
        const markup=hb.compile(await readFile(href("templates/sheets/"+template+".hbs"),"utf8"));
        const data=await sheet.getData({});
        const html=markup(data);
        assert.match(html,/npc-product-banner[\s\S]+npc-product-statline/);
        assert.match(html,/scrpg-polymath-die/);
        assert.match(html,/Description[\s\S]+Abilities[\s\S]+Tactics/);
        assert.match(html,/data-preview-npc-portrait/);
        assert.match(html,/data-npc-action="choose-product-token"/);
        assert.match(html,/data-npc-action="portrait-to-token"/);
        assert.match(html,/data-open-item="signal"/);
        assert.match(html,/data-npc-action="remove" data-item-id="signal"/);
        assert.match(html,/data-npc-action="create" data-item-type="ability"[^>]*>.*Add Ability/);
        assert.match(html,/data-npc-action="create" data-item-type="power"[^>]*>.*Add Power/);
        const powerRow = html.match(/<li class="item npc-row" data-item-id="fire">([\s\S]+?)<\/li>/)?.[1];
        assert.match(powerRow ?? "", /Fireside Ward[\s\S]+<p>Glows in the dark\.<\/p>/);
        assert.match(powerRow, /data-open-item="fire"/);
        assert.doesNotMatch(powerRow, /Roll dice|d12/);
        const viewOnly = markup({ ...data, editable: false });
        assert.match(viewOnly, /Fireside Ward/);
        assert.doesNotMatch(viewOnly, /data-npc-action="create"|data-open-item="fire"/);
        if (type === "minionGroup") assert.match(html,/group-ability/);
        else {
            assert.match(html,/data-npc-page="front" aria-pressed="true"/);
            assert.doesNotMatch(html,/data-npc-combat-damage|name="system.dieType"|data-npc-action="roll-ability"/);
        }
        const combat = type === "minionGroup" ? markup({...data,memberDetail:{...data.memberDetail,productBack:true}})
            : markup({...data,productBack:true});
        const combatCard = type === "minionGroup" ? combat.match(/<section class="npc-section npc-member-detail"[\s\S]*?(?=<details class="npc-section" data-roster-disclosure="appearance")/)?.[0] : combat;
        assert.match(combatCard ?? "", /data-npc-page="back" aria-pressed="true"/);
        assert.match(combatCard, /Raise the Signal[\s\S]+data-npc-combat-damage/);
        assert.match(combatCard, /data-npc-combat-mod="persistentPenalty"/);
        assert.doesNotMatch(combatCard,/name="system.notes"|Scouts the northern docks|Add Ability/);
        if (type === "minionGroup") {
            assert.match(combatCard,/data-npc-action="member-roll-ability"/);
            assert.doesNotMatch(combatCard,/name="system\./);
        } else {
            assert.equal((combatCard.match(/data-npc-action="set-current-die"/g)??[]).length,5);
            assert.match(combatCard,/npc-combat-portrait/);
            assert.doesNotMatch(combatCard,/choose-portrait|choose-product-token|portrait-to-token|Prototype token|npc-product-art-preview/);
        }
        assert.equal((html.match(/name="system.notes"/g)??[]).length,1);
        if(type==="minionGroup") {
            assert.match(html,/name="system.encounterMode"/);
            assert.match(html, /<option value="H" selected>Ⓗ<\/option>/);
            assert.match(html, /<option value="halfH" >\u00bd H<\/option>/);
            actor.system.encounterMode = "halfH";
            const half = await sheet.getData({});
            assert.match(markup(half), /<option value="halfH" selected>\u00bd H<\/option>/);
            assert.match(markup({...half,productCanEditCount:false}), /aria-label="Half the hero count">\u00bd H<\/abbr>/);
            assert.match(html, /<option value="12" >12<\/option>/);
            assert.equal((html.match(/class="npc-roster-slot[ "]/g) ?? []).length, 12);
            assert.match(html, /title="Harbor Scout: d6"/);
            assert.match(html, /title="Gate Runner: Knocked out"/);
            assert.match(html, /data-roster-select="member-harbor" aria-pressed="true"/);
            assert.match(html, /data-roster-defeated="member-harbor"/);
            const nested = html.match(/<section class="npc-section npc-member-detail"[\s\S]*?(?=<details class="npc-section" data-roster-disclosure="appearance")/)?.[0];
            assert.match(nested ?? "", /npc-product-banner[\s\S]*data-roster-detail-focus[\s\S]*Scouts the northern docks[\s\S]*Powers[\s\S]*Abilities[\s\S]*Tactics/);
            assert.doesNotMatch(nested, /<form|name="system\.|data-npc-action="create"|data-npc-action="choose-portrait"/);
            assert.doesNotMatch(html,/name="system\.counts|reinforce-group|Roster counts and reinforcements/);
        }
        views.push([type,html,combat]);
    }
    if (process.env.SCRPG_NPC_PREVIEW_HTML) {
        const css=["dist/SCRPG.css","dist/npc.css","dist/npc-product.css","dist/hero-book-lettering.css","dist/fonts/polymath/polymath.css"]
            .map(file=>`<link rel="stylesheet" href="${pathToFileURL(resolve(file)).href}">`).join("");
        const page=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
        <title>SCRPG NPC card preview</title>${css}<style>
        *{box-sizing:border-box}body{margin:12px auto;max-width:760px;background:#394551;color:#fff;font:14px system-ui;padding:0 6px}
        main[hidden]{display:none}.fixture-caption{padding:.2rem .4rem .45rem}.npc-product-sheet button{cursor:pointer}
        input,textarea,select,button{font:inherit;color:inherit}textarea,select,input:not([type=checkbox]){width:100%}textarea{min-height:3.9rem}
        .npc-product-sheet label{margin:.12rem 0}
        </style><div class="fixture-caption">Visual fixture (not a Foundry world)</div>
        ${views.map(([type,overview,combat])=>[["front",overview],["back",combat]].map(([page,markup])=>`<main class="scrpg-npc" data-type="${type}" data-page="${page}" hidden>${markup}</main>`).join("")).join("")}
        <script>const query=new URLSearchParams(location.search), key=query.get("actor") || "lieutenant";
        const show=page=>document.querySelectorAll("main").forEach(main=>{main.hidden=main.dataset.type!==key||main.dataset.page!==page});
        show(query.get("page")||"front");
        document.addEventListener("click",event=>{const button=event.target.closest("[data-npc-page]"); if(button)show(button.dataset.npcPage);});</script></html>`;
        await writeFile(process.env.SCRPG_NPC_PREVIEW_HTML,page,"utf8");
    }
});

const drop = uuid => ({type:"Actor", uuid});
function writableGroup() {
    const actor = fixtureActor("minionGroup", { async update(patch) {
        for (const [path,value] of Object.entries(patch)) {
            const keys = path.split(".");
            const target = keys.slice(0,-1).reduce((obj,key)=>obj[key],this);
            target[keys.at(-1)] = value;
        }
        return this;
    }});
    return { actor, sheet: new SCRPGMinionGroupSheet(actor) };
}

test("drop adds one active member by die, serializes at twelve, and rejects invalid Actors", async () => {
    const {actor,sheet} = writableGroup();
    const minion = fixtureActor("singleMinion", {documentName:"Actor",update:()=>assert.fail("Source changed")});
    minion.system.dieType = "d8";
    foundry.utils = { fromUuid: async id => id === "minion" ? minion : null, randomID: () => "dropped000000001" };
    actor.system.counts.d6 = 9;
    actor.system.defeatedCount = 2;
    const result = await Promise.all([sheet._onDropActor({}, drop("minion")), sheet._onDropActor({}, drop("minion"))]);
    assert.equal(result.filter(value => value === false).length, 1);
    assert.equal(actor.system.counts.d8, 1);
    assert.equal(actor.system.defeatedCount, 2);
    assert.deepEqual(actor.system.memberCards, [{id:"dropped000000001",sourceUuid:minion.uuid,
        name:minion.name,img:"separate-token.svg",die:"d8",knockedOut:false,
        combatModifiers:{bonus:0,penalty:0,persistentBonus:0,persistentPenalty:0}}]);
    assert.equal(await sheet._onDropActor({}, drop("missing")), false);
    actor.system.counts.d6 = 3;
    minion.visible = false;
    assert.equal(await sheet._onDropActor({}, drop("minion")), false);
    minion.visible = true;
    minion.type = "summon";
    assert.equal(await sheet._onDropActor({}, drop("minion")), false);
    minion.type = "singleMinion";
    actor.isOwner = false;
    assert.equal(await sheet._onDropActor({}, drop("minion")), false);
    assert.equal(actor.system.counts.d8, 1);
});

test("group form writes no roster state; slot actions conserve twelve and free a place only on removal", async () => {
    const {actor,sheet} = writableGroup();
    actor.system.counts.d6 = 12;
    actor.system.memberCards = [{id:"harbor",sourceUuid:"Actor.Harbor",name:"Harbor Scout",
        img:"harbor.svg",die:"d6",knockedOut:false}];
    sheet._rosterSelection = "member-harbor";
    await sheet._updateObject({}, {"system.encounterMode":"halfH", "system.counts.d6":10});
    assert.equal(actor.system.counts.d6,12);
    assert.equal(actor.system.encounterMode,"halfH");
    const getSlot = () => sheet.rosterSlots().find(slot => slot?.card?.id === "harbor");
    await sheet.changeSlot(getSlot(),"toggle",true);
    assert.equal(actor.system.counts.d6,11);
    assert.equal(actor.system.defeatedCount,1);
    assert.equal(sheet._rosterSelection,"member-harbor");
    await sheet.changeSlot(getSlot(),"toggle",false);
    assert.equal(actor.system.counts.d6,12);
    assert.equal(actor.system.defeatedCount,0);
    await sheet.handleNPCAction("remove-roster-member",{dataset:{slotKey:"member-harbor"}});
    assert.equal(actor.system.counts.d6,11);
    assert.equal(actor.system.memberCards.length,0);
    assert.equal(sheet._rosterSelection,undefined);
});

test("inline details require observer permission and tolerate missing compendium actors", async () => {
    const {actor,sheet} = writableGroup();
    actor.system.counts.d6 = 1;
    actor.system.memberCards = [{id:"link",sourceUuid:"Compendium.scrpg.demo.Actor.ref",
        name:"Harbor Scout",img:"harbor.svg",die:"d6",knockedOut:false}];
    sheet._rosterSelection = "member-link";
    globalThis.game = {user:{}};
    const source = fixtureActor("singleMinion", { documentName:"Actor", system:{description:"private"},
        testUserPermission:(_user, level) => level === "OWNER"});
    foundry.utils = {fromUuid:async () => source};
    let view = await sheet.getData({});
    assert.equal(view.memberDetail.sourceAvailable,false);
    assert.equal(view.memberDetail.system.description,undefined);
    source.testUserPermission = (_user,level) => level === "OBSERVER";
    view = await sheet.getData({});
    assert.equal(view.memberDetail.system.description,"private");
    foundry.utils.fromUuid = async () => { throw new Error("Missing compendium"); };
    view = await sheet.getData({});
    assert.equal(view.memberDetail.sourceAvailable,false);
    assert.equal(view.memberDetail.name,"Harbor Scout");
});

test("batch damage saves occupy the same roster slots, even for a legacy oversized group", async () => {
    const {actor,sheet} = writableGroup();
    actor.system.counts.d6 = 13;
    actor.system.memberCards = [{id:"harbor",sourceUuid:"Actor.Harbor",name:"Harbor Scout",
        img:"harbor.svg",die:"d6",knockedOut:false}];
    const inputs = {"[data-active-tier]":{value:"d6"}, "[data-affected-count]":{value:"1"},
        "[data-group-damage]":{value:"6"}, "[data-save-twice]":{checked:false}};
    sheet.form = {querySelector: selector => inputs[selector]};
    sheet.speaker = () => ({});
    foundry.utils.escapeHTML = text => text;
    foundry.dice = {Roll:class {async evaluate(){return {total:1};}}};
    foundry.documents = {ChatMessage:{create: message=>message}};
    await sheet.handleNPCAction("group-save", {dataset:{}});
    assert.equal(actor.system.counts.d6, 12);
    assert.equal(actor.system.defeatedCount, 1);
    assert.equal((await sheet.getData({})).occupancy, 13);
    assert.equal(actor.system.memberCards[0].knockedOut, true);
    // Roster overflow remains legal for processing. Remove an anonymous
    // member first to bring the legacy KO card into the visible 12 slots.
    await sheet.changeSlot(sheet.rosterSlots()[0],"remove");
    await sheet.changeSlot(sheet.rosterSlots().find(slot=>slot?.knockedOut),"remove");
    assert.deepEqual(actor.system.memberCards, []);
    assert.equal((await sheet.getData({})).occupancy, 11);
});


test("roster button selection and defeated change use independent listeners", async () => {
    const {actor,sheet} = writableGroup();
    actor.system.counts.d6 = 2;
    actor.system.memberCards = ["one","two"].map(id=>({id,name:id,img:"",sourceUuid:"",die:"d6",knockedOut:false}));
    const events = new Map();
    const html = {find(selector) { return {on(event, fn) { events.set(selector + event,fn); }}; }};
    sheet.activateListeners(html);
    events.get("[data-roster-select]click")({currentTarget:{dataset:{rosterSelect:"member-one"}}});
    const checkbox={checked:true,dataset:{rosterDefeated:"member-two"},ownerDocument:{},isConnected:true};
    await events.get("[data-roster-defeated]change")({currentTarget:checkbox});
    assert.equal(sheet._rosterSelection,"member-one");
    assert.equal(actor.system.memberCards.find(item=>item.id==="one").knockedOut,false);
    assert.equal(actor.system.memberCards.find(item=>item.id==="two").knockedOut,true);
});

test("Overview and Combat preference is remembered separately for an actor and each roster slot", async () => {
    globalThis.game = {world:{id:"page-test"},user:{id:"viewer"}};
    const stored = new Map();
    globalThis.localStorage = {setItem:(key,value)=>stored.set(key,value),getItem:key=>stored.get(key)};
    const actor = fixtureActor("lieutenant",{uuid:"Actor.LieutenantView"});
    const sheet = new SCRPGLieutenantSheet(actor);
    const buttons = new Map();
    const listeners = {find(selector){return {on(event, fn){buttons.set(selector + event,fn);}};}};
    sheet.activateListeners(listeners);
    const show = (page,key) => buttons.get("[data-npc-page]click")({currentTarget:{dataset:{npcPage:page},
        closest:()=>key ? {dataset:{rosterMemberKey:key}} : null}});
    assert.equal((await sheet.getData({})).productBack,false);
    show("back");
    const otherView = new SCRPGLieutenantSheet(actor);
    assert.equal((await otherView.getData({})).productBack,true);
    assert.ok([...stored.values()].includes("back"));
    const {actor:group,sheet:control} = writableGroup();
    group.uuid = "Actor.ActorGroupPages";
    group.system.counts.d6 = 2;
    group.system.memberCards = ["first","second"].map(id=>({id,name:id,img:"",sourceUuid:"",die:"d6",knockedOut:false}));
    control.activateListeners(listeners);
    show("back","member-first");
    control._rosterSelection = "member-second";
    assert.equal((await control.getData({})).memberDetail.productBack,false);
    const reopened = new SCRPGMinionGroupSheet(group);
    reopened._rosterSelection = "member-first";
    assert.equal((await reopened.getData({})).memberDetail.productBack,true);
    delete globalThis.localStorage;
});

test("nested combat uses the clicked roster member rather than selected or source actor", async () => {
    const {actor,sheet} = writableGroup();
    actor.system.counts.d8 = 2;
    actor.system.saveModifier = 9;
    actor.system.memberCards = ["first","second"].map(id=>({id,name:id,img:"",sourceUuid:"Actor.Original",
        die:"d8",knockedOut:false,combatModifiers:{bonus:3,penalty:1,persistentBonus:2,persistentPenalty:1}}));
    sheet._rosterSelection = "member-first";
    const source = fixtureActor("singleMinion",{documentName:"Actor",testUserPermission:()=>true,
        items:[{id:"source-ability",name:"Original ray",type:"ability",system:{type:"A"}}],
        update:()=>assert.fail("Combat may not update the source Actor")});
    globalThis.game = {user:{}};
    foundry.utils = {fromUuid:async()=>source,escapeHTML: text=>text};
    const rolled = [];
    foundry.dice = {Roll:class {
        constructor(formula){this.formula=formula;rolled.push(formula)}
        async evaluate(){this.total=5;return this}
        toMessage(message){return message}
    }};
    sheet.speaker = () => ({});
    const inputs = {"[data-npc-combat-damage]":{value:"8"},
        "[data-member-save-modifier]":{value:"-1"},"[data-npc-combat-twice]":{checked:true}};
    const button = {dataset:{itemId:"source-ability"},closest:()=>({dataset:{rosterMemberKey:"member-second"},
        querySelector:()=>({querySelector:key=>inputs[key]})})};
    const result = await sheet.handleNPCAction("member-roll-ability",button);
    assert.match(result.flavor,/second: Original ray/);
    assert.deepEqual(rolled,["d8 + 3"]);
    assert.equal(actor.system.memberCards[0].combatModifiers.bonus,3);
    assert.deepEqual(actor.system.memberCards[1].combatModifiers,{bonus:0,penalty:0,persistentBonus:2,persistentPenalty:1});
    await sheet.handleNPCAction("member-save",button);
    assert.deepEqual(rolled,["d8 + 3","2d8kh - 1"]);
    assert.equal(actor.system.memberCards[0].knockedOut,false);
    assert.equal(actor.system.memberCards[1].knockedOut,true);
    assert.equal(actor.system.counts.d8,1);
    assert.equal(actor.system.defeatedCount,1);
});

test("compact sheet headers, tabs, and die pickers work with Foundry styling", {
    skip: !root || !process.env.SCRPG_CHROMIUM_PATH || !process.env.SCRPG_FOUNDRY_CSS
}, async () => {
    const hb = createRequire(join(root, "package.json"))("handlebars").create();
    hb.registerHelper("eq", (a,b) => a===b);
    hb.registerHelper("scrpgDieLabel", d => d);
    hb.registerHelper("checked", value => value ? "checked" : "");
    globalThis.game = {user:{}, actors:[]};
    for (const name of await readdir(href("templates/partials/"))) {
        hb.registerPartial("systems/scrpg/templates/partials/"+name, await readFile(href("templates/partials/"+name),"utf8"));
    }

    const views = [];
    for (const [type, template, Sheet] of [
        ["lieutenant","lieutenant-npc", SCRPGLieutenantSheet],
        ["singleMinion","minion-npc", SCRPGMinionSheet],
        ["sidekick","minion-npc", SCRPGSidekickSheet],
        ["summon","summon-npc", SCRPGSummonSheet]
    ]) {
        const data = await new Sheet(fixtureActor(type, {name:"T-LT"})).getData({});
        const render = hb.compile(await readFile(href("templates/sheets/"+template+".hbs"),"utf8"));
        views.push([type, render({...data,productBack:false}), render({...data,productBack:true})]);
    }

    const dir = await mkdtemp(join(tmpdir(),"scrpg-compact-header-"));
    try {
        const manifest = JSON.parse(await readFile(href("system.json"),"utf8"));
        const css = [pathToFileURL(process.env.SCRPG_FOUNDRY_CSS), ...manifest.styles.map(href)]
            .map(url=>'<link rel="stylesheet" href="'+url.href+'">').join("");
        const file = join(dir,"sheets.html");
        const fixtures = views.map(([type, front, back]) =>
            '<section data-type="'+type+'"><template>'+front+'</template><template>'+back+'</template></section>').join("");
        await writeFile(file,'<!doctype html><meta charset="utf-8">'+css+
            '<main id="sheet" class="scrpg-npc sheet actor app window-app"><div class="window-content"></div></main>'+
            fixtures+'<output id="proof">FAIL</output><script type="module">import {bindCurrentDieDismissal, dismissCurrentDieChoice} from '+
            JSON.stringify(href("module/npcs/current-die-picker.js").href)+'; ('+String(verifyCompactHeaders)+
            ')(bindCurrentDieDismissal, dismissCurrentDieChoice)</script>');
        const stdout = execFileSync(process.env.SCRPG_CHROMIUM_PATH, [
            "--headless","--disable-gpu","--allow-file-access-from-files","--virtual-time-budget=4500",
            "--user-data-dir="+join(dir,"profile"),"--dump-dom",pathToFileURL(file).href
        ],{encoding:"utf8",timeout:18000,maxBuffer:2**22,windowsHide:true});
        assert.equal(stdout.match(/<output id="proof">([^<]*)<\/output>/)?.[1],"PASS");
    } finally {
        await rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:150});
    }
});

async function verifyCompactHeaders(bindCurrentDieDismissal, dismissCurrentDieChoice) {
    const failures = [];
    const sheet = document.getElementById("sheet");
    const content = sheet.querySelector(".window-content");
    const shape = (el, origin) => {
        const r = el.getBoundingClientRect(), a = origin.getBoundingClientRect();
        return [r.left-a.left,r.top-a.top,r.width,r.height];
    };
    const ctx = document.createElement("canvas").getContext("2d");
    await document.fonts.load('28px "SCRPG Bangers"');
    const close = (a,b) => a.every((x,i) => Math.abs(x-b[i]) < 1);
    for (const theme of ["light","dark"]) {
        document.body.className = "theme-"+theme;
        for (const width of [365,650]) {
            sheet.style.width = width+"px";
            for (const fixture of document.querySelectorAll("[data-type]")) {
                const key = [theme,width,fixture.dataset.type].join("/");
                let first;
                for (const [index,template] of [...fixture.querySelectorAll("template")].entries()) {
                    content.replaceChildren(template.content.cloneNode(true));
                    const banner = content.querySelector(".npc-product-banner");
                    const tabs = [...content.querySelectorAll("[data-npc-page]")];
                    const bar = banner.nextElementSibling;
                    if (!bar.matches(".npc-product-pages") || tabs.length!==2 ||
                        tabs[index].getAttribute("aria-pressed")!=="true") {
                        failures.push(key+":tabs"); continue;
                    }
                    const spots = tabs.flatMap(el=>shape(el,content));
                    if (index===0) first=spots;
                    else if (first && !close(first,spots)) failures.push(key+":shift "+first+" vs "+spots);
                    const input = banner.querySelector('input[name="name"]');
                    const display = banner.querySelector(".npc-product-name-display");
                    const style = getComputedStyle(display);
                    ctx.font = style.fontSize+' "SCRPG Bangers"';
                    const last = ctx.measureText("T");
                    if (display.textContent!=="T-LT" || style.visibility!=="visible" ||
                        !document.fonts.check('28px "SCRPG Bangers"') ||
                        parseFloat(style.paddingRight) < Math.max(0, last.actualBoundingBoxRight-last.width)+2 ||
                        display.scrollWidth > display.clientWidth ||
                        getComputedStyle(input).color!=="rgba(0, 0, 0, 0)") failures.push(key+":display");
                    display.textContent = "Lieutenant With A Very Long Unbroken Surname".repeat(5);
                    if (getComputedStyle(display).textOverflow!=="ellipsis" || display.scrollWidth<=display.clientWidth) {
                        failures.push(key+":long-name");
                    }
                    input.focus();
                    if (getComputedStyle(display).visibility!=="hidden" ||
                        getComputedStyle(input).color==="rgba(0, 0, 0, 0)") failures.push(key+":edit");
                    if (index===1) {
                        const picker = content.querySelector(".npc-current-die-picker");
                        if (!picker) { failures.push(key+":no-die-picker"); continue; }
                        bindCurrentDieDismissal(content);
                        const summary = picker.querySelector("summary");
                        const option = picker.querySelector('[aria-pressed="true"]');
                        summary.click();
                        if (!picker.open) failures.push(key+":no-open");
                        option.focus();
                        option.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
                        if (picker.open || document.activeElement!==summary) failures.push(key+":escape");
                        summary.click();
                        banner.click();
                        if (picker.open) failures.push(key+":outside-click");
                        summary.click();
                        banner.dispatchEvent(new MouseEvent("contextmenu",{button:2,bubbles:true,cancelable:true}));
                        if (picker.open) failures.push(key+":outside-contextmenu");
                        summary.click();
                        dismissCurrentDieChoice(option);
                        if (picker.open || document.activeElement!==summary) failures.push(key+":selection");
                    }
                }
            }
        }
    }
    document.getElementById("proof").textContent = failures.join("; ") || "PASS";
}
