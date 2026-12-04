import assert from "node:assert/strict";
import {readFile, readdir} from "node:fs/promises";
import {join} from "node:path";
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
    const optionFactory = ({options, value, labelAttr}) => ({innerHTML: options.map(o =>
        '<option value="' + esc(String(o.value)) + '"' + (value.map(String).includes(String(o.value)) ? ' selected' : '') + '>'
        + esc(String(o[labelAttr ?? "label"])) + '</option>').join("")});
    hb.registerHelper("selectOptions", new Function("foundry", "Handlebars", body.replace("export ", "") + "\nreturn selectOptions;")(
        {applications: {fields: {createSelectInput: optionFactory}}}, hb));
    hb.registerHelper("eq", (a,b)=> a === b);
    hb.registerHelper("ne", (a,b)=> a !== b);
    hb.registerHelper({lt:(a,b)=>a<b,lte:(a,b)=>a<=b,gt:(a,b)=>a>b,gte:(a,b)=>a>=b,not:a=>!a});
    hb.registerHelper("and", (...a)=>a.slice(0,-1).every(Boolean));
    hb.registerHelper("or", (...a)=>a.slice(0,-1).some(Boolean));
    hb.registerHelper("checked", a => a ? "checked" : "");
    hb.registerHelper("localize", a => a);
    hb.registerHelper("editor", (a, opts) => new hb.SafeString('<textarea name="' + esc(opts.hash.target) + '">' + esc(a ?? "") + '</textarea>'));
    const registrations = new Map();
    class Sheet {
        constructor(actor) { this.actor = actor; this.object = actor; this.isEditable = actor.isOwner; }
        getData() { return { actor: this.actor, items: this.actor.items, editable: this.isEditable }; }
    }
    globalThis.foundry = {
        appv1: {sheets:{ActorSheet: Sheet, ItemSheet: Sheet}},
        applications: {ux:{TextEditor:{implementation:{enrichHTML: async s => s}}}}
    };
    globalThis.Handlebars = hb;
    globalThis.Hooks = {once: (event, handler) => registrations.set(event, handler)};
    globalThis.CONFIG = {SCRPG};
    globalThis.game = {actors: new Map(), i18n:{localize: a => a}, settings:{get: () => true}};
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
    const actor = {type:"hero", name:"Test Hero", limited:false, isOwner:true, system, items:[], getFlag:()=>[]};
    const context = await new CharacterSheet(actor).getData({});
    const render = hb.compile(await read("templates/sheets/heroCharacter-sheet.hbs"));
    const html = render(context);
    assert.match(html, /name="system.wounds.value"[^>]*value="17"/);
    assert.match(html, /name="system.costume"/);
    assert.match(html, /value="d10" selected/);
    assert.match(html, /value="yellow" selected/);
    assert.match(html, /value="green1"\s+selected[^>]*>Night Form/);
    assert.match(html, /data-tab="summons"/);
    const item = {name:"Test Ability", type:"ability", system:{...MODEL_DEFAULTS.Item.ability, aux:"yellow", type:"R"}};
    const ability = hb.compile(await read("templates/sheets/ability-sheet.hbs"))({item,config:SCRPG,editable:true});
    assert.match(ability, /value="R"\s+selected/);
    assert.match(ability, /name="system.gameText"/);
    const mod = hb.compile(await read("templates/sheets/mod-sheet.hbs"))({
        item:{name:"Test Mod",system:{...MODEL_DEFAULTS.Item.mod,value:2}}, config:SCRPG, editable:true
    });
    assert.match(mod, /value="\+2"\s+selected/);
});
