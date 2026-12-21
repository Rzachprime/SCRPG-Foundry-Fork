import assert from "node:assert/strict";
import {readFile, readdir, writeFile, mkdtemp, rm} from "node:fs/promises";
import {execFile, spawn} from "node:child_process";
import {promisify} from "node:util";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {createRequire} from "node:module";
import {test} from "node:test";
import {SCRPG} from "../module/config.js";
import {MODEL_DEFAULTS} from "../module/data/definitions.js";

const root = process.env.FOUNDRY_APP_ROOT;
const file = name => new URL("../" + name, import.meta.url);
const read = name => readFile(file(name), "utf8");

test("no packaged sheet or partial still calls the removed v14 select block helper", async () => {
    for(const dir of ["templates/partials", "templates/sheets", "templates/chat"]) {
        for(const name of await readdir(file(dir + "/"))) {
            if(name.endsWith(".hbs")) assert.doesNotMatch(await read(dir + "/" + name), /{{[#/]select(?:\s|})/, name);
        }
    }
});

test("complete Hero and item sheets render with v14 helpers and preserve selections on edit", {skip: !root}, async () => {
    const hb = createRequire(join(root, "package.json"))("handlebars").create();
    const coreHelpers = await readFile(join(root, "client", "applications", "handlebars.mjs"), "utf8");
    assert.match(coreHelpers, /\n\s+selectOptions,/);
    assert.doesNotMatch(coreHelpers, /\n\s+select,/);
    assert.equal(hb.helpers.select, undefined);
    // Use the installed implementation's option normalization. Only the DOM
    // select element factory and the editor are replaced by server-test doubles.
    const start = coreHelpers.indexOf("export function selectOptions(");
    const end = coreHelpers.indexOf("\n}\r\n", start);
    const body = end >= 0 ? coreHelpers.slice(start, end + 2)
        : coreHelpers.slice(start, coreHelpers.indexOf("\n}\n", start) + 2);
    const esc = hb.Utils.escapeExpression;
    const optionFactory = ({options, value, labelAttr, localize: translate}) => ({innerHTML: options.map(o =>
        '<option value="' + esc(String(o.value)) + '"' + (value.map(String).includes(String(o.value)) ? ' selected' : '') + '>'
        + esc(String(translate ? localize(o[labelAttr ?? "label"]) : o[labelAttr ?? "label"])) + '</option>').join("")});
    hb.registerHelper("selectOptions", new Function("foundry", "Handlebars", body.replace("export ", "") + "\nreturn selectOptions;")(
        {applications: {fields: {createSelectInput: optionFactory}}}, hb));
    hb.registerHelper("eq", (a,b)=> a === b);
    hb.registerHelper("ne", (a,b)=> a !== b);
    hb.registerHelper({lt:(a,b)=>a<b,lte:(a,b)=>a<=b,gt:(a,b)=>a>b,gte:(a,b)=>a>=b,not:a=>!a});
    hb.registerHelper("and", (...a)=>a.slice(0,-1).every(Boolean));
    hb.registerHelper("or", (...a)=>a.slice(0,-1).some(Boolean));
    hb.registerHelper("checked", a => a ? "checked" : "");
    const lang = JSON.parse(await read("lang/en.json"));
    const localize = key => typeof key === "string" ? (lang[key] ?? key.split(".").reduce((value, part) => value?.[part], lang) ?? key) : key;
    hb.registerHelper("localize", localize);
    hb.registerHelper("editor", (a, opts) => new hb.SafeString('<textarea name="' + esc(opts.hash.target) + '">' + esc(a ?? "") + '</textarea>'));
    const registrations = new Map();
    class Sheet {
        constructor(actor, options = {}) { this.actor = actor; this.object = actor; this.document = actor; this.isEditable = actor.isOwner; this.options = options; }
        _prepareContext() { return this.getData(); }
        getData() { return { actor: this.actor, items: this.actor.items, editable: this.isEditable }; }
    }
    globalThis.foundry = {
        appv1: {sheets:{ActorSheet: Sheet, ItemSheet: Sheet}},
        applications: {api:{HandlebarsApplicationMixin: Base=>Base},sheets:{ItemSheetV2:Sheet},ux:{TextEditor:{implementation:{enrichHTML: async s => s}}}}
    };
    globalThis.Handlebars = hb;
    globalThis.Hooks = {once: (event, handler) => registrations.set(event, handler)};
    globalThis.CONFIG = {SCRPG};
    let layout;
    globalThis.game = {actors: new Map(), i18n:{localize}, settings:{get: (_, key) => key === "heroSheetLayout" ? layout : true}};
    await import(file("SCRPG.js"));
    for (const name of await readdir(file("templates/partials/"))) {
        hb.registerPartial("systems/scrpg/templates/partials/" + name, await read("templates/partials/" + name));
    }
    const {default: CharacterSheet} = await import(file("module/sheets/SCRPGCharacterSheet.js"));
    const system = structuredClone(MODEL_DEFAULTS.Actor.hero);
    Object.assign(system.statusDie, {green:"d10", yellow:"d8", red:"d12"});
    system.wounds = {value:17,max:26};
    system.formchanger = true;
    system.mode = "green1";
    system.modeName.green1 = "Night Form";
    system.scene = "yellow";
    Object.assign(system.health, {greenLow:18, yellowHigh:17, yellowLow:9, redHigh:8, redLow:1});
    Object.assign(system, {
        alias:"Avery Solano", background:"First Responder", powerSource:"Experiment",
        gender:"Female", age:"32", height:"5′ 9″", eyes:"Brown", hair:"Black", skin:"Tan", build:"Athletic",
        archetype:"Powerhouse", personality:"Protector",
        costume:"An insulated jacket and a pair of tinted flight goggles.",
        firstDieName:"Light Control", firstDie:"d12", secondDieName:"Engineering", secondDie:"d8",
        thirdDieName:"yellow", thirdDie:"d8"
    });
    Object.assign(system.heroPoints, {unspent:4});
    Object.assign(system.heroPoints.game, {one:true, three:true});
    Object.assign(system.heroPoints.one, {two:true});
    Object.assign(system.backIssues, {one:"High Tide", two:"The Off Hours"});
    Object.assign(system.collections, {one:"Daybreak Vol. 1"});
    Object.assign(system.firstPrinciple, {name:"Protection", roleplaying:"Keep the civilians safe.",
        minorTwist:"Who panics?", majorTwist:"Who is still in danger?"});
    Object.assign(system.secondPrinciple, {name:"Discovery", roleplaying:"Investigate the strange light.",
        minorTwist:"What do you overlook?", majorTwist:"What discovery puts your team at risk?"});
    const fixtureItem = (type, name, props, id = name.replaceAll(/\W/g, "")) => ({_id:id, id, type, name,
        system:{...MODEL_DEFAULTS.Item[type], ...props}});
    const items = [
        fixtureItem("power", "Light Control", {dieType:"d12", selected:"power", aux:"green1"}),
        fixtureItem("power", "Flight", {dieType:"d8", aux:"green1"}),
        fixtureItem("quality", "Engineering", {dieType:"d8", selected:"quality"}),
        fixtureItem("quality", "Situational Awareness", {dieType:"d10"}),
        fixtureItem("ability", "Bright Shield", {aux:"green", type:"A", icon:{defend:true}, gameText:"Defend using Light Control. Use your Max die or d6."}),
        fixtureItem("ability", "Guiding Flare", {aux:"green", type:"A", icon:{boost:true,overcome:true,recover:true,hinder:true}, gameText:"Boost an ally using Engineering. Use your Mid die."}, "GuidingFlare0001"),
        fixtureItem("ability", "Overload", {aux:"yellow", type:"A", icon:{attack:true}, gameText:"Attack multiple targets using Light Control. Use your Min die."}),
        fixtureItem("ability", "Last Light", {aux:"red", type:"R", icon:{defend:true}, gameText:"When a nearby ally is Attacked, Defend that ally using Light Control."}),
        fixtureItem("minionForm", "Signal Construct", {description:"A small construct that can carry a light through smoke.", bonus:"one"}),
        fixtureItem("minionForm", "Ward Drone", {description:"A hovering shield projector that keeps an exit clear.", bonus:"two"}),
        fixtureItem("heroMinion", "Beacon", {dieType:"d8", action:"boost", form:"Signal Construct"}),
        fixtureItem("heroMinion", "Parapet", {dieType:"d6", action:"defend", form:"Ward Drone"})
    ];
    const portrait = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 220"><path fill="#d8e5ed" d="M0 0h160v220H0z"/><path fill="#edbf48" d="M0 143L160 20v31L0 171z"/><circle cx="80" cy="62" r="32" fill="#234e73"/><path fill="#234e73" d="M18 218v-58q0-55 62-60 62 5 62 60v58z"/><path fill="#ffda73" d="M80 113l-21 39h17l-7 30 31-45H84z"/></svg>');
    const links = [{actorId:"LanternWisp00001", abilityId:"GuidingFlare0001"}, {actorId:"HarborSentry0001", abilityId:""}];
    game.actors.set("LanternWisp00001", {type:"summon", visible:true, name:"Lantern Wisp", img:portrait,
        system:{dieType:"d6"}});
    game.actors.set("HarborSentry0001", {type:"singleMinion", visible:true, name:"Harbor Sentry", img:portrait,
        system:{dieType:"d8", knockedOut:true}});
    const actor = {type:"hero", name:"Daybreak", img:portrait, limited:false, isOwner:true, system, items, getFlag:()=>links};
    const context = await new CharacterSheet(actor).getData({});
    const render = hb.compile(await read("templates/sheets/heroCharacter-sheet.hbs"));
    const html = render(context);
    assert.match(html, /data-hero-vital="current"[^>]*value="17"/);
    const withOut=render({...context,heroOut:{hasText:true,html:"<p>Out rules example.</p>",hasTags:true,editable:true,canRoll:true,die:"d8"}});
    for (const action of ["bind","roll","post"]) assert.match(withOut,new RegExp('data-hero-out-action="'+action+'"'));
    assert.match(withOut,/data-hero-out-drop[\s\S]*?Out rules example\./);
    assert.doesNotMatch(render({...context,heroOut:{hasText:true,html:"Out rules.",editable:false,canRoll:true}}),/data-hero-out-action=/);
    assert.match(html, /role="switch" aria-checked="false"[\s\S]*?Ascending Damage/);
    system.ascendingDamage = true;
    const damageHTML = render(await new CharacterSheet(actor).getData({}));
    assert.match(damageHTML, /data-hero-vital="current"[^>]*value="9"/);
    assert.match(damageHTML, /aria-label="Current Damage"/);
    assert.match(damageHTML, /role="switch" aria-checked="true"/);
    assert.match(damageHTML, /17 Health left/);
    system.ascendingDamage = false;
    assert.match(html, /name="system.costume"/);
    assert.match(html, /data-book-die="d10"[^>]*data-book-zone="green"[^>]*aria-[^>]*aria-pressed="true"/);
    assert.match(html, /value="yellow" selected/);
    assert.match(html, /value="green1"\s+selected[^>]*>Night Form/);
    assert.match(html, /data-tab="summons"/);
    assert.match(html, /Page 1 of 1/);
    const pageView = new CharacterSheet(actor);
    const blankPage = {names:Object.fromEntries(Object.keys(system.collections).map(key=>[key,""])),
        used:{...system.collectionsUsed}};
    system.collectionPages = [{...blankPage, names:{...blankPage.names,one:"Second page trade"}}];
    pageView._collectionsPage = 1;
    const collectionHTML = render(await pageView.getData({}));
    assert.match(collectionHTML, /value="Second page trade"/);
    assert.match(collectionHTML, /Page 2 of 2/);
    assert.doesNotMatch(collectionHTML, /name="system.collections.one"/);
    assert.equal((collectionHTML.match(/data-collection-field="names"/g) ?? []).length,6);
    system.collectionPages = [];
    const fields = markup => [...markup.matchAll(/<(?:input|select|textarea)\b[^>]*\bname="([^"]+)"/g)]
        .map(match => match[1]).concat(
            [...markup.matchAll(/data-book-status="(green|yellow|red)"/g)].map(match => "system.statusDie." + match[1])
        ).sort();
    const tabs = ["info", "powerabilities", "auxiliary", "summons", "minions"];
    const layoutMarkup = {};
    for (layout of ["book", "beta", "classic", "unknown"]) {
        const next = render(await new CharacterSheet(actor).getData({}));
        layoutMarkup[layout] = next;
        assert.equal((next.match(/<form\b/g) ?? []).length, 1);
        for (const tab of tabs) assert.equal(next.match(new RegExp(`data-tab="${tab}"`, "g")).length, 2);
        const unchangedFields = html => fields(html).filter(name => name !== "system.heroPoints.unspent");
        assert.deepEqual(unchangedFields(next), unchangedFields(html), `identical existing form bindings for ${layout}`);
        const isBook = layout === "book" || layout === "unknown";
        assert.equal(fields(next).filter(name => name === "system.heroPoints.unspent").length, isBook ? 1 : 0);
        for (const group of ["game","one","two","three","four"]) {
            assert.equal(fields(next).filter(name => name.startsWith(`system.heroPoints.${group}.`)).length, group === "game" ? 5 : 4);
        }
        assert.equal(fields(next).filter(name => name.startsWith("system.backIssues.")).length, 6);
        for (const hook of ["make-roll", "set-power", "set-quality", "roll-status", "data-hero-out-drop", "add-ability",
            "increase-health", "decrease-health", "max-update"]) {
            const count = markup => (markup.match(new RegExp(`\\b${hook}\\b`, "g")) ?? []).length;
            assert.ok(count(html) > 0, `fixture renders ${hook}`);
            assert.equal(count(next), count(html), `identical ${hook} hooks for ${layout}`);
        }
    }
    assert.match(layoutMarkup.book, /scrpg-hero-book/);
    assert.match(layoutMarkup.book, /scrpg-combat-mods[\s\S]+scrpg-abilities-heading[\s\S]+scrpg-tier-title/);
    assert.equal((layoutMarkup.book.match(/scrpg-book-die-column-title/g) ?? []).length, 2);
    assert.equal((layoutMarkup.book.match(/class="scrpg-book-traits"/g) ?? []).length, 1);
    assert.equal((layoutMarkup.book.match(/class="scrpg-book-identity-paper"/g) ?? []).length, 5);
    assert.doesNotMatch(layoutMarkup.beta, /scrpg-book-traits|scrpg-book-identity-paper/);
    assert.doesNotMatch(layoutMarkup.classic, /scrpg-book-traits|scrpg-book-identity-paper/);
    const split = (markup, tab) => markup.split('<div class="tab ' + tab + '"')[1]?.split('<div class="tab ')[0];
    for (const style of ["book","beta","classic"]) {
        const summons = split(layoutMarkup[style], "summons");
        const minions = split(layoutMarkup[style], "minions");
        assert.match(summons, /data-summon-link-drop[\s\S]+Lantern Wisp/);
        assert.match(summons, /value="GuidingFlare0001"\s+selected/);
        assert.match(summons, /data-open-summon-link="LanternWisp00001"/);
        assert.match(summons, /data-remove-summon-link="HarborSentry0001"/);
        assert.match(summons, /class="scrpg-minion-maker-steps"[^>]*>[\s\S]+one of your abilities\.[\s\S]+basic actions they can take[\s\S]+start of your turn\. See page 17[\s\S]+result of your roll\.[\s\S]+<table class="npc-creation-chart">[\s\S]+<\/table>[\s\S]+class="scrpg-minion-maker-note"[^>]*>The minions you summon are only temporary\. See page 87/);
        assert.match(minions, /class="roll-minion"/);
        assert.match(minions,/data-hero-sidekick-drop[\s\S]+Permanent Sidekicks[\s\S]+Minion Forms[\s\S]+GM-Granted Minions/);
        assert.doesNotMatch(layoutMarkup[style], /class="tab minions" data-group="primary" data-tab="minions" data-hero-minion-drop/);
        assert.match(minions, /class="downgrade-minion"/);
        assert.match(minions, /class="upgrade-minion"/);
        assert.match(minions, /data-item-id="Beacon"/);
        assert.equal(summons.includes("scrpg-book-summon-sheet"), style === "book");
        assert.match(minions,/class="item-manage" aria-label="Manage Signal Construct"/);
        assert.match(minions,/data-minion-form-target/);
        assert.equal(minions.includes("scrpg-book-minion-sheet"), style === "book");
        assert.match(minions, /(?:minionForm-item|minionForm-parent)[^>]+data-item-id="SignalConstruct"/);
    }
    const actorSheetSource = await readFile(join(root, "client", "appv1", "sheets", "actor-sheet.mjs"), "utf8");
    const dropBody = actorSheetSource.match(/async _onDrop\(event\) \{([\s\S]+?)\r?\n  \}/)?.[1];
    assert.ok(dropBody, "read native ActorSheet drop dispatcher");
    const drop = new Function("TextEditor", "Hooks", "return async function(event) {" + dropBody + "\n}")(
        {implementation:{getDragEventData:event=>JSON.parse(event.dataTransfer.getData("text/plain"))}},
        {call:()=>true});
    const minion = Object.freeze({id:"HarborSentry0001",type:"singleMinion",name:"Harbor Sentry",visible:true,
        system:Object.freeze({dieType:"d8",commandedAction:"Defend"})});
    game.actors.set(minion.id,minion);
    const rosterWrites = [], notices = [];
    globalThis.ui = {notifications:{warn: message => notices.push(message)}};
    const testHero = {...actor, createEmbeddedDocuments:(type,docs)=>{
        rosterWrites.push({type,docs});
        return docs;
    }};
    const eventFor = (uuid, selector="[data-hero-minion-drop]") => ({
        target:{closest: value => value === selector ? {} : null},
        dataTransfer:{getData:mime=>{ assert.equal(mime,"text/plain"); return JSON.stringify({type:"Actor",uuid}); }}
    });
    const sheetForDrop = new CharacterSheet(testHero);
    const validDrop = eventFor("Actor."+minion.id);
    game.user={isGM:false};
    await drop.call(sheetForDrop,validDrop);
    assert.equal(rosterWrites.length,0);
    assert.match(notices.pop(),/Ask the GM/);
    game.user={isGM:true};
    await drop.call(sheetForDrop,validDrop);
    await drop.call(sheetForDrop,validDrop);
    assert.deepEqual(rosterWrites, Array.from({length:2},()=>({type:"Item",docs:[
        {type:"heroMinion",name:"Harbor Sentry",system:{dieType:"d8",action:"defend"}}
    ]})));
    const guestDrop = new CharacterSheet({...testHero,isOwner:false});
    assert.equal(await drop.call(guestDrop,validDrop),false);
    assert.equal(await drop.call(sheetForDrop,eventFor("Actor.LanternWisp00001")),false);
    assert.equal(await drop.call(sheetForDrop,eventFor("Compendium.scrpg.pack.Actor."+minion.id)),false);
    assert.equal(await drop.call(sheetForDrop,eventFor("Actor."+minion.id,"[data-summon-link-drop]")),false,
        "existing Summons link does not create a roster item");
    assert.equal(notices.length,2);
    assert.equal(rosterWrites.length,2);
    Object.assign(testHero,{id:"Hero000000000001",uuid:"Actor.Hero000000000001",
        canUserModify:()=>true,testUserPermission:()=>true});
    game.actors.set(testHero.id,testHero);
    const sidekickUpdates=[];
    let openedSidekick=0;
    const sidekick={type:"sidekick",id:"Sidekick00000001",uuid:"Actor.Sidekick00000001",
        isOwner:true,system:{heroUuid:"",active:false,knockedOut:true},visible:true,
        canUserModify:()=>true,testUserPermission:()=>true,items:[],
        async update(changes) {
            sidekickUpdates.push(changes);
            this.system.heroUuid=changes["system.heroUuid"];
        },sheet:{render(){openedSidekick++;}}};
    game.actors.set(sidekick.id,sidekick);
    sheetForDrop.render=()=>{};
    assert.equal(await drop.call(sheetForDrop,eventFor(sidekick.uuid,"[data-hero-sidekick-drop]")),sidekick);
    assert.deepEqual(sidekickUpdates,[{"system.heroUuid":testHero.uuid}]);
    assert.deepEqual(sidekick.system,{heroUuid:testHero.uuid,active:false,knockedOut:true});
    assert.equal(openedSidekick,1);
    assert.equal(await drop.call(sheetForDrop,eventFor(sidekick.uuid,"[data-hero-sidekick-drop]")),sidekick);
    assert.equal(sidekickUpdates.length,1,"opening an already linked Sidekick does not rewrite its data");
    assert.equal(openedSidekick,2);
    assert.equal(await drop.call(sheetForDrop,eventFor(sidekick.uuid,"[data-hero-minion-drop]")),false);
    assert.equal(rosterWrites.length,2,"dropping a Sidekick on the house-rule lane never creates a roster item");
    const form={id:"FormSource",uuid:"Item.FormSource",type:"minionForm",name:"Signal Construct",
        testUserPermission:()=>true,getFlag:()=>null,toObject:()=>({type:"minionForm",name:"Signal Construct",_id:"FormSource"})};
    sidekick.createEmbeddedDocuments=async(type,docs)=>{
        assert.equal(type,"Item");
        const copied=docs.map(d=>({...d,id:"linked-form",getFlag:(scope,key)=>d.flags[scope][key]}));
        sidekick.items.push(...copied);
        return copied;
    };
    globalThis.Item={implementation:{fromDropData:async data=>data.uuid===form.uuid ? form : null}};
    const formDrop={target:{closest:selector=>selector==="[data-linked-sidekick-form-target]"
        ? {dataset:{linkedSidekickFormTarget:sidekick.id}} : null},
        dataTransfer:{getData:()=>JSON.stringify({type:"Item",uuid:form.uuid})}};
    assert.equal((await drop.call(sheetForDrop,formDrop))?.name,form.name);
    assert.equal((await drop.call(sheetForDrop,formDrop))?.name,form.name);
    assert.equal(sidekick.items.length,1);
    assert.equal(sidekick.items[0].getFlag("scrpg","minionFormSource"),form.uuid);
    assert.deepEqual(sidekick.system,{heroUuid:testHero.uuid,active:false,knockedOut:true});
    assert.equal(rosterWrites.length,2);
    delete globalThis.Item;
    delete game.user;
    assert.equal((layoutMarkup.book.match(/scrpg-book-ability-blank/g) ?? []).length, 5);
    for (const die of ["d4","d6","d8","d10","d12"]) {
        assert.match(layoutMarkup.book, new RegExp(`data-book-die="${die}"[^>]*data-book-zone="green"`));
    }
    assert.match(layoutMarkup.book, /class="scrpg-book-trait-name set-power"[^>]*>Light Control<\/button>/);
    assert.doesNotMatch(layoutMarkup.book, /<a\b[^>]*class="[^"]*set-power/);
    assert.doesNotMatch(layoutMarkup.beta, /scrpg-book-die-picker|scrpg-book-ability-blank/);
    const actionKinds = ["attack","defend","overcome","hinder","boost","recover"];
    for (const action of actionKinds) {
        const label = action[0].toUpperCase() + action.slice(1);
        assert.match(layoutMarkup.book, new RegExp(`data-action-kind="${action}"[\\s\\S]{0,125}src="systems/scrpg/dist/art/actions/${action}\\.svg" alt="${label}"`));
    }
    const basic = layoutMarkup.book.match(/<div class="scrpg-hero-effect-actions"[\s\S]*?<\/div>/)?.[0];
    assert.deepEqual([...basic.matchAll(/data-hero-effect-roll="([^"]+)" title="([^"]+)" aria-label="([^"]+)"/g)]
        .map(([,action,title,label])=>[action,title,label]),
        ["Attack","Boost","Hinder","Defend","Overcome"].map(action=>[action,action,action]));
    assert.equal([...basic.matchAll(/dist\/art\/actions\//g)].length,5);
    assert.match(layoutMarkup.book,/scrpg-health-range-values[\s\S]+data-hero-vital="maximum"[\s\S]*scrpg-range-separator/);
    assert.ok(layoutMarkup.book.indexOf("scrpg-combat-mods")<layoutMarkup.book.indexOf("scrpg-abilities-heading"));
    const guiding = layoutMarkup.book.match(/data-item-id="GuidingFlare0001"[\s\S]+?(?=<div class="ability-item item"|<div class="scrpg-book-ability-blank")/)?.[0];
    assert.equal((guiding?.match(/data-action-kind=/g) ?? []).length, 4);
    for (const oldLayout of ["beta","classic"]) {
        assert.doesNotMatch(layoutMarkup[oldLayout],/data-action-kind=|dist\/art\/actions\//);
        for (const icon of ["hand-rock","shield-alt","share","angle-double-down","angle-double-up","plus-square"]) {
            assert.match(layoutMarkup[oldLayout],new RegExp("fas fa-" + icon));
        }
    }
    for (const markup of Object.values(layoutMarkup)) {
        assert.match(markup,/<nav class="sheet-tabs[^>]+>[\s\S]*?class="scrpg-hero-creation-launcher"[\s\S]*?<\/nav>/);
        for (const tab of ["backgrounds","powerSources","archetypes","personalities"]) {
            assert.match(markup,new RegExp('class="scrpg-hero-browse" data-hero-creation-open="'+tab+'" title="Browse [^"]+" aria-label="Browse [^"]+">Browse</button>'));
        }
        assert.match(markup, /scrpg-minion-name-actions[^]*?item-manage[^]*?Manage Beacon/);
        assert.match(markup, /class="downgrade-minion"[^]*?class="upgrade-minion"/);
    }
    if (process.env.SCRPG_CHROMIUM_PATH) await clickHeroCreationOnAllLayouts(layoutMarkup);
    assert.match(layoutMarkup.beta, /value="d10" selected/);
    assert.match(layoutMarkup.classic, /name="system.statusDie.green"/);
    assert.match(layoutMarkup.book, /type="checkbox" name="system.heroPoints.game.one"[^>]*checked/);
    assert.match(layoutMarkup.book, /type="checkbox" name="system.heroPoints.one.two"[^>]*checked/);
    assert.match(layoutMarkup.book, /name="system.heroPoints.unspent"[^>]*type="number"[^>]*value="4"[^>]*aria-label="Unspent Hero Points"/);
    assert.match(layoutMarkup.book, /scrpg-unspent-title" aria-hidden="true">\s*<span>Unspent<\/span>\s*<span>Hero Points<\/span>/);
    assert.match(layoutMarkup.book, /name="system.backIssues.one"[^>]*value="High Tide"/);
    assert.match(layoutMarkup.book, /scrpg-book-health-ranges[\s\S]+data-hero-vital="maximum"/);
    assert.match(split(layoutMarkup.beta,"auxiliary"), /name="system.statusDie.green"[\s\S]+data-hero-vital="current"/);
    for (const style of ["book","beta","classic"]) {
        const markup = split(layoutMarkup[style],"auxiliary");
        assert.match(markup,/scrpg-combat-dice[\s\S]+combined-roll[\s\S]+scrpg-combat-mods[\s\S]+scrpg-combat-form-settings[\s\S]+scrpg-combat-abilities[\s\S]+data-hero-out-drop/);
        assert.match(split(layoutMarkup[style],"powerabilities"),/data-hero-open-aux-combat/);
    }
    for (const markup of Object.values(layoutMarkup)) {
        assert.equal([...markup.matchAll(/data-hero-vital="current"/g)].length, 1, "one authoritative current HP control");
        assert.equal([...markup.matchAll(/data-hero-vital="maximum"/g)].length, 1, "one authoritative max HP control");
        assert.match(markup, /class="health-update yellow-border yellow-status-background"\s+data-hero-vital="current"/);
    }
    assert.doesNotMatch(layoutMarkup.classic, /scrpg-current-burst/);
    assert.match(layoutMarkup.book, /scrpg-polymath-die" data-die="d12">d12</);
    assert.match(layoutMarkup.beta, /scrpg-hero-beta/);
    assert.doesNotMatch(split(layoutMarkup.beta,"auxiliary"), /scrpg-combat-portrait|scrpg-health-summary/);
    assert.doesNotMatch(layoutMarkup.classic, /scrpg-hero-layout|scrpg-polymath-die/);
    assert.equal(layoutMarkup.unknown, layoutMarkup.book);
    layout = "beta";
    let viewport = Object.getOwnPropertyDescriptor(globalThis, "innerWidth");
    try {
        Object.defineProperty(globalThis, "innerWidth", {value:1024, configurable:true});
        assert.equal(new CharacterSheet(actor).options.width, 1000);
        assert.equal(new CharacterSheet(actor, {width:765}).options.width, 765);
        assert.equal(new CharacterSheet({...actor, limited:true}).options.width, undefined);
        assert.equal(new CharacterSheet({...actor, type:"villain"}).options.width, undefined);
        layout = "classic";
        assert.equal(new CharacterSheet(actor).options.width, undefined);
    } finally {
        if (viewport) Object.defineProperty(globalThis,"innerWidth",viewport);
        else delete globalThis.innerWidth;
        layout = "beta";
    }
    const standardSystem = {...system,formchanger:false,modular:false,divided:false,dividedPsyche:false};
    const standardBeta = render(await new CharacterSheet({...actor,system:standardSystem}).getData({}));
    assert.match(split(standardBeta,"powerabilities"), /scrpg-combat-portrait[\s\S]+scrpg-health-summary/);
    assert.match(split(standardBeta,"powerabilities"), /scrpg-combat-principles[\s\S]+Protection/);
    assert.doesNotMatch(split(standardBeta,"auxiliary"), /scrpg-hero-aux-combat/);
    const modularSystem={...standardSystem,modular:true,powerless:true,mode:"green2"};
    const defaultFlight=fixtureItem("power","Gliding",{aux:"main",dieType:"d12"},"Gliding");
    const defaultGuard=fixtureItem("power","Armor",{aux:"main",dieType:"d8"},"Armor");
    const principle=fixtureItem("ability","Principle of Protection",{aux:"green",type:"A",gameText:"Overcome."},"Principle");
    principle.flags={scrpg:{category:"Principle of Protection"}};
    const modularActor={...actor,system:modularSystem,items:[...items,defaultFlight,defaultGuard,principle],
        flags:{scrpg:{powerlessPowers:{d6:"Gliding",d10:"Armor"},powerlessSelectedPower:"Gliding"}}};
    for (layout of ["book","beta","classic"]) {
        const powerless=split(render(await new CharacterSheet(modularActor).getData({})),"auxiliary");
        assert.match(powerless,/data-powerless-select="Gliding" aria-pressed="true"/);
        assert.match(powerless,/data-powerless-assign="d6"[\s\S]+value="Gliding" selected/);
        assert.match(powerless,/combined-roll[\s\S]+Gliding[\s\S]+d6/);
        const guard=powerless.split('data-item-id="Principle"')[1]?.split('data-item-id=')[0];
        assert.match(guard,/data-hero-effect-roll="ability"/);
        const flare=powerless.split('data-item-id="GuidingFlare0001"')[1]?.split('data-item-id=')[0];
        assert.doesNotMatch(flare,/data-hero-effect-roll="ability"/);
        assert.match(flare,/Powerless[\s\S]+roll-item/);
    }
    layout="beta";
    const limited = render(await new CharacterSheet({...actor, limited:true, isOwner:false}).getData({}));
    assert.doesNotMatch(limited, /data-tab="(?:powerabilities|auxiliary|summons)"|scrpg-combat-portrait/);
    layout = "book";
    const unowned = render(await new CharacterSheet({...actor, limited:false, isOwner:false}).getData({}));
    assert.doesNotMatch(unowned, /data-book-die|scrpg-book-trait-name set-/);
    assert.match(unowned, /scrpg-book-die-readonly/);
    const dividedSystem = structuredClone(system);
    Object.assign(dividedSystem, {dividedPsyche:true, dividedStatus:true, civilianMode:true, poweredMode:false});
    dividedSystem.statusDie.civilianGreen = "d4";
    const dividedContext = await new CharacterSheet({...actor,system:dividedSystem}).getData({});
    assert.deepEqual(dividedContext.bookTraitColumns.map(column=>[column.slot,column.type]), [["power","quality"],["quality","quality"]]);
    assert.doesNotMatch(split(render(dividedContext),"powerabilities"), /data-book-status=|data-book-zone=/);
    assert.match(split(render(dividedContext),"auxiliary"), /data-book-status-key="civilianGreen"/);
    assert.match(render(dividedContext), /scrpg-book-die-readonly scrpg-book-die-green" title="Green: d4"/);
    const many = items.concat(Array.from({length:4}, (_,i) => fixtureItem("ability", `Green Extra ${i}`, {aux:"green"})));
    const manyContext = await new CharacterSheet({...actor, items:many}).getData({});
    assert.equal(manyContext.bookAbilityBlanks.green.length, 0);
    assert.equal((render(manyContext).match(/data-item-id="GreenExtra/g) ?? []).length, 4);

    if (process.env.SCRPG_CHROMIUM_PATH) await activateHeroControlsFromKeyboard(layoutMarkup);

    const writes = [];
    const recordUpdate = async update => writes.push(update);
    const itemMap = new Map(items.map(item => [item._id, {...item,update:recordUpdate}]));
    const owner = new CharacterSheet({...actor, type:"hero", items:itemMap, update:recordUpdate});
    const choice = dataset => ({currentTarget:{dataset,closest:()=>null}});
    await owner._onBookDieChoice(choice({bookDie:"d12",bookZone:"yellow"}));
    assert.deepEqual(writes.pop(), {"system.statusDie.yellow":"d12","system.thirdDieName":"yellow","system.thirdDie":"d12"});
    await owner._onBookDieChoice(choice({bookDie:"d4",bookZone:"green"}));
    assert.deepEqual(writes.pop(), {"system.statusDie.green":"d4","system.thirdDieName":"yellow","system.thirdDie":"d8"});
    await owner._onBookDieChoice(choice({bookDie:"d4",bookItemId:"LightControl"}));
    assert.deepEqual(writes.splice(0), [{"system.dieType":"d4"}]);
    await owner._onBookDieChoice(choice({bookDie:"d12",bookItemId:"Engineering"}));
    assert.deepEqual(writes.splice(0), [{"system.dieType":"d12"}]);
    await owner._onBookDieChoice(choice({bookDie:"d10",bookItemId:"Flight"}));
    assert.deepEqual(writes.splice(0), [{"system.dieType":"d10"}]);
    await owner._onBookDieChoice(choice({bookDie:"d20",bookZone:"yellow"}));
    await owner._onBookDieChoice(choice({bookDie:"d4",bookZone:"civilianRed"}));
    await owner._onBookDieChoice(choice({bookDie:"d4",bookItemId:"BrightShield"}));
    const guest = new CharacterSheet({...actor,isOwner:false,items:itemMap,update:recordUpdate});
    await guest._onBookDieChoice(choice({bookDie:"d4",bookZone:"green"}));
    const dividedOwner = new CharacterSheet({...actor,system:dividedSystem,items:itemMap,update:recordUpdate});
    await dividedOwner._onBookDieChoice(choice({bookDie:"d4",bookZone:"green"}));
    assert.equal(writes.length, 0, "invalid target, unsupported die, divided status and guests write nothing");

    const bookLimited = render(await new CharacterSheet({...actor, limited:true, isOwner:false}).getData({}));
    assert.equal((bookLimited.match(/name="system.heroPoints.unspent"/g) ?? []).length, 1);
    assert.doesNotMatch(bookLimited, /data-tab="(?:powerabilities|auxiliary|summons)"/);
    let clicks = 0, focus = 0, onOpen;
    const prose = {get open(){return false;}, set open(value){assert.equal(value,true); ++clicks;},
        querySelector: () => ({}), focus:()=>++focus,
        addEventListener:(evt, fn, config)=>{assert.equal(evt,"open"); assert.equal(config.once,true); onOpen=fn;}};
    const view = {closest:()=>prose, ownerDocument:{getSelection:()=>({isCollapsed:true})}};
    const event = {currentTarget:view, target:{closest:()=>null}};
    new CharacterSheet(actor)._onBookCostumeClick(event);
    assert.equal(clicks, 1, "activate native rich-text editor through its stock toggle");
    onOpen();
    assert.equal(focus, 1);
    new CharacterSheet({...actor,isOwner:false})._onBookCostumeClick(event);
    new CharacterSheet(actor)._onBookCostumeClick({...event,target:{closest:()=>({})}});
    assert.equal(clicks, 1, "non-owner and inline links do not activate editor");
    const nonHero = render(await new CharacterSheet({...actor, type:"villain"}).getData({}));
    assert.doesNotMatch(nonHero, /scrpg-hero-layout|scrpg-polymath-die|scrpg-hero-browse|scrpg-hero-creation-launcher/);
    assert.equal(hb.helpers.scrpgDieLabel("<script>", true), "<script>");
    if (process.env.SCRPG_PREVIEW_HTML) {
        actor.system.formchanger = false;
        actor.system.mode = "main";
        for (const item of actor.items.filter(item => item.type === "power")) item.system.aux = "main";
        const examples = [];
        for (layout of ["book", "beta", "classic"]) examples.push([layout, render(await new CharacterSheet(actor).getData({}))]);
        const companionSystem = structuredClone(system);
        Object.assign(companionSystem, {formchanger:true, modular:true, divided:true, dividedStatus:true});
        Object.assign(companionSystem.modeDisplayed, {green1:true, yellow1:false, red1:false});
        Object.assign(companionSystem.modeName, {green1:"Night Form", yellow1:"Light Rig", yellow2:"Rescue Rig", red1:"Nova Form"});
        companionSystem.modeDescription.green1 = "Daybreak folds the light into a dark mantle to work unseen.";
        const companionActor = {...actor, system:companionSystem, items:[
            ...actor.items,
            fixtureItem("power", "Shadow Step", {dieType:"d8", aux:"green1", description:"Move without being seen."}),
            fixtureItem("ability", "Douse the Room", {aux:"green1", type:"A", icon:{hinder:true}, gameText:"Hinder up to two nearby opponents using Shadow Step."})
        ]};
        layout = "book";
        examples.push(["book-auxiliary", render(await new CharacterSheet(companionActor).getData({}))]);
        const awesome = pathToFileURL(join(root,"public","fonts","fontawesome","css","all.min.css")).href;
        const css = `<link rel="stylesheet" href="${awesome}">` + JSON.parse(await read("system.json")).styles
            .map(path => `<link rel="stylesheet" href="${pathToFileURL(resolve(path)).href}">`).join("");
        const inlineDice = (await read("module/sheets/inline-dice.js")).replace("export function", "function");
        const preview = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
        <title>SCRPG Hero sheet visual fixture</title>${css}
        <style>
        *{box-sizing:border-box}body{font:14px system-ui;background:#334250;margin:16px;color:#182638}
        .fixture{margin:0 auto;max-width:1080px}.fixture-controls{display:flex;gap:.4em;align-items:center;color:white;margin-bottom:.5em}
        .sheet-body>.tab:not(.active){display:none}textarea,input:not([type=checkbox]){max-width:100%;border:1px solid #8c94a0;padding:4px}
        input[name]{width:100%;min-width:0}input[type=checkbox]{width:auto}table{width:100%;border-collapse:collapse}
        h3{font-size:1em}h4{font-size:.9em}a{cursor:pointer}p{margin:.25em}button{cursor:pointer}textarea{width:100%;vertical-align:top;font:inherit}
        </style>
        <div class="fixture"><div class="fixture-controls"><label for="layout">Visual fixture (not a Foundry world)</label>
        <select id="layout"><option value="book">Book</option><option value="beta">Modern Beta</option><option value="classic">Classic</option></select></div>
        ${examples.map(([key,markup]) => `<div class="SCRPG sheet actor layout" data-layout="${key}">${markup
            .replaceAll('src="systems/scrpg/dist/art/actions/', 'src="' + pathToFileURL(resolve("dist/art/actions")).href + "/")}</div>`).join("")}
        </div>
        <script>
        ${inlineDice}
        document.querySelectorAll("[data-scrpg-inline-dice]").forEach(decorateInlineDice);
        const params=new URLSearchParams(location.search);
        const picker=document.getElementById("layout");
        picker.value=params.get("layout") || "book";
        let tab=params.get("tab") || "powerabilities";
        function update(){
            for(const view of document.querySelectorAll(".layout")){
                const displayed = picker.value==="book" && tab==="auxiliary" ? "book-auxiliary" : picker.value;
                view.hidden=view.dataset.layout!==displayed;
                for(const element of view.querySelectorAll("[data-tab]")) {
                    element.classList.toggle("active",element.dataset.tab===tab);
                }
            }
        }
        picker.onchange=update;
        for(const element of document.querySelectorAll("nav [data-tab]"))
            element.onclick=()=>{tab=element.dataset.tab;update()};
        update();
        if (params.has("verify")) {
            const view = document.querySelector(".layout:not([hidden])");
            const er = (selector) => view.querySelector(selector).getBoundingClientRect();
            const report = {layout:picker.value,tab,viewport:innerWidth,content:er("form").width};
            if(tab==="powerabilities"){
                const abilities=er(".scrpg-combat-abilities"), dice=er(".scrpg-combat-dice"), mods=er(".scrpg-combat-mods");
                report.modsAfterAbilities = mods.y >= abilities.bottom - 1;
                report.exactlyOneControl = ["current","maximum"]
                    .every(name=>view.querySelectorAll('[data-hero-vital="'+name+'"]').length===1)
                    && view.querySelectorAll(picker.value==="book" ? '[data-book-status="green"]' : '[name="system.statusDie.green"]').length===1;
                if(picker.value==="beta"){
                    const portrait=er(".scrpg-combat-portrait"), caption=er(".scrpg-combat-portrait figcaption"),
                        image=er(".scrpg-combat-portrait img"), health=er(".scrpg-health-summary"),
                        band=er(".scrpg-tier-title"), principles=er(".scrpg-combat-principles");
                    report.portraitVisible=portrait.height>0;
                    report.captionOverlapsPortraitEdge=caption.bottom>=image.top;
                    report.healthAboveAbilityBands=health.bottom<band.top;
                    report.principlesBelowAbilities=principles.top>=abilities.bottom-1;
                    report.wideColumns=portrait.right<=abilities.left+1 && abilities.right<=dice.left+1 &&
                        Math.abs(portrait.top-abilities.top)<2 && Math.abs(abilities.top-dice.top)<2;
                }else{
                    report.diceAboveAbilities=dice.bottom<=abilities.top+1;
                    report.zoneLabelsSideways=getComputedStyle(view.querySelector(".scrpg-tier-title")).writingMode==="vertical-rl";
                }
            }else if(tab==="info"){
                const image=er(".character-photo"),info=er(".hero-info"),principles=er(".principles"),issues=er(".issues-grid");
                report.portraitLeftOfFields=image.right<=info.left+1;
                report.principlesBelowIdentity=principles.top>=Math.max(image.bottom,info.bottom)-1;
                report.issuesBelowPrinciples=issues.top>=principles.bottom-1;
                report.noDuplicateMasthead=!view.querySelector(".tab.info .scrpg-hero-masthead");
            } else {
                const panel=view.querySelector(".tab.active");
                const panels=[...panel.querySelectorAll(".scrpg-book-companion-panel,.scrpg-aux-frame")];
                report.panels=panels.map(p=>({width:p.clientWidth,scroll:p.scrollWidth,title:p.querySelector("h3")?.textContent}));
                report.oneForm=view.querySelectorAll("form").length===1;
                report.visible=panel.getBoundingClientRect().height>0;
                report.noOverflow=document.documentElement.scrollWidth<=innerWidth && panels.every(p=>p.scrollWidth<=p.clientWidth+2);
            }
            const out=document.createElement("pre"); out.id="layout-verification"; out.textContent=JSON.stringify(report);
            document.body.append(out);
        }
        </script></html>`;
        await writeFile(process.env.SCRPG_PREVIEW_HTML, preview, "utf8");
    }
    const item = {name:"Test Ability", type:"ability", system:{...MODEL_DEFAULTS.Item.ability, aux:"yellow", type:"R"}};
    const ability = hb.compile(await read("templates/sheets/ability-sheet.hbs"))({item,config:SCRPG,editable:true});
    assert.match(ability, /value="R"\s+selected/);
    assert.match(ability, /name="system.gameText"/);
    const mod = hb.compile(await read("templates/sheets/mod-sheet.hbs"))({
        item:{name:"Test Mod",system:{...MODEL_DEFAULTS.Item.mod,value:2}}, config:SCRPG, editable:true
    });
    assert.match(mod, /value="\+2"\s+selected/);
});

// Rendered Handlebars buttons, real bubbling clicks (including on the launcher's icon),
// and production handlers. This catches mismatches between visible controls and permission gates.
async function clickHeroCreationOnAllLayouts(layoutMarkup) {
    const launcherModule="data:text/javascript;base64,"+Buffer.from(await read("module/hero-creation-drag.js")).toString("base64");
    const layouts=["book","beta","classic"].map(layout=>[layout,layoutMarkup[layout]]);
    const html='<!doctype html><meta charset="utf-8"><output id="result">waiting</output><script type="module">'+
        'import {bindHeroCreationSheet} from '+JSON.stringify(launcherModule)+';'+
        'const layouts='+JSON.stringify(layouts).replaceAll("<","\\u003c")+';'+
        'const hero={id:"hero",type:"hero",isOwner:true,canUserModify:()=>true};'+
        'const token={id:"hero",type:"hero",isOwner:true,isToken:true,token:{baseActor:hero}};'+
        'const unfound={...token,token:{baseActor:{...hero}}};'+
        'globalThis.game={user:{},actors:new Map([[hero.id,hero]])};'+
        'const warnings=[]; globalThis.ui={notifications:{warn:message=>warnings.push(message)}};'+
        'const errors=[];const order=["backgrounds","backgrounds","powerSources","archetypes","personalities"];'+
        'for(const [layout,markup] of layouts){'+
        'for(const [name,actor] of [["directory",hero],["token",token],["no source",unfound]]){'+
        'const parsed=new DOMParser().parseFromString(markup,"text/html"); const root=parsed.body.querySelector("form");'+
        'const opens=[]; for(let i=0;i<2;i++)bindHeroCreationSheet({isEditable:true,actor},[root],(target,options)=>opens.push([target===hero,options.initialTab,options.fromUnlinkedToken]));'+
        'const buttons=[...root.querySelectorAll("[data-hero-creation-open]")];'+
        'for(const button of buttons)(button.querySelector("i")??button).click();await new Promise(resolve=>setTimeout(resolve,0));'+
        'const expected=actor===unfound?[]:order.map(tab=>[true,tab,actor===token]);'+
        'if(buttons.length!==5||JSON.stringify(opens)!==JSON.stringify(expected))errors.push(layout+" "+name+" wrong destination");'+
        '}} if(warnings.length!==15||warnings.some(message=>!message.includes("Actors sidebar")))errors.push("invalid token missing an explanation");'+
        'document.getElementById("result").textContent=errors.join("; ")||"OK";</script>';
    const dir=await mkdtemp(join(tmpdir(),"scrpg-creation-clicks-"));
    try{
        const path=join(dir,"fixture.html");
        await writeFile(path,html);
        const {stdout}=await promisify(execFile)(process.env.SCRPG_CHROMIUM_PATH,["--headless","--disable-gpu","--no-first-run",
            "--dump-dom","--virtual-time-budget=6000",pathToFileURL(path).href],{timeout:8000});
        assert.equal(stdout.match(/<output id="result">([^<]*)<\/output>/)?.[1],"OK");
    }finally{await rm(dir,{recursive:true,force:true});}
}

/** Test real native key activation without a local web server or opening the user's world. */
async function activateHeroControlsFromKeyboard(layouts) {
    const chrome=spawn(process.env.SCRPG_CHROMIUM_PATH,["--headless","--remote-debugging-pipe","about:blank"],
        {stdio:["ignore","ignore","ignore","pipe","pipe"],windowsHide:true});
    const replies=new Map();
    let buffer="", next=0, sessionId;
    const finish=error=>{
        for (const {reject} of replies.values()) reject(error);
        replies.clear();
    };
    chrome.once("error",finish);
    chrome.once("exit",code=>finish(Error("Chromium exited: "+code)));
    chrome.stdio[3].on("error",finish);
    chrome.stdio[4].setEncoding("utf8").on("data",chunk=>{
        buffer+=chunk;
        const frames=buffer.split("\0");
        buffer=frames.pop();
        for(const frame of frames) {
            const {id,result,error}=JSON.parse(frame);
            const reply=replies.get(id);
            if (!reply) continue;
            replies.delete(id);
            if (error) reply.reject(Error(error.message));
            else reply.resolve(result);
        }
    });
    const send=(method,params={})=>new Promise((resolve,reject)=>{
        const id=++next;
        replies.set(id,{resolve,reject});
        chrome.stdio[3].write(JSON.stringify({id,method,params,sessionId})+"\0");
    });
    const evaluate=async expression=>(await send("Runtime.evaluate",{expression,returnByValue:true})).result.value;
    const timer=setTimeout(()=>{finish(Error("Keyboard test timed out"));chrome.kill();},10000);
    try {
        const {targetInfos}=await send("Target.getTargets");
        ({sessionId}=await send("Target.attachToTarget",{targetId:targetInfos.find(t=>t.type==="page").targetId,flatten:true}));
        const {frameTree}=await send("Page.getFrameTree");
        for(const [layout,markup] of Object.entries(layouts).filter(([name])=>name!=="unknown")) {
            await send("Page.setDocumentContent",{frameId:frameTree.frame.id,html:markup});
            for(const [selector,pressed,key,code,keyCode] of [
                [".set-power","true","Enter","Enter",13],[".set-quality","true"," ","Space",32],
                [".increase-health",null,"Enter","Enter",13],[".decrease-health",null," ","Space",32]
            ]) {
                const pick=await evaluate("(()=>{const b=document.querySelector("+JSON.stringify(".tab.auxiliary "+selector)+"); "+
                    "b?.focus(); window.pressed=0;b?.addEventListener('click',()=>window.pressed++); "+
                    "return [b?.tagName,document.activeElement===b,b?.getAttribute('aria-pressed'),b?.getAttribute('aria-label')];})()");
                assert.deepEqual(pick?.slice(0,3),["BUTTON",true,pressed],layout+" "+selector);
                if (pressed===null) assert.match(pick[3],/^(Increase|Decrease) health$/);
                await send("Input.dispatchKeyEvent",{type:"keyDown",key,code,text:key==="Enter" ? "\r" : key,windowsVirtualKeyCode:keyCode});
                await send("Input.dispatchKeyEvent",{type:"keyUp",key,code,windowsVirtualKeyCode:keyCode});
                assert.equal(await evaluate("window.pressed"),1,layout+" "+selector+" should click via "+code);
            }
        }
    } finally {clearTimeout(timer); chrome.kill();}
}
