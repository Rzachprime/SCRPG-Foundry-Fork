import assert from "node:assert/strict";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { MODEL_DEFAULTS } from "../module/data/definitions.js";
import { SCRPG } from "../module/config.js";

const root = process.env.FOUNDRY_APP_ROOT;
const source = path => new URL("../" + path, import.meta.url);
const read = path => readFile(source(path), "utf8");
const modeNames = ["main","green1","green2","yellow1","yellow2","red1"];

test("Book Auxiliary renders native archetype, mode, trait and divided-status hooks exactly once", {skip:!root}, async () => {
    const hb = createRequire(join(root,"package.json"))("handlebars").create();
    const lang = JSON.parse(await read("lang/en.json"));
    const localize = key => key.split(".").reduce((value, part) => value?.[part], lang) ?? key;
    globalThis.Handlebars = hb;
    globalThis.Hooks = {once(){}};
    globalThis.foundry = {appv1:{sheets:{ActorSheet:class{}}},
        applications:{api:{HandlebarsApplicationMixin:Base=>Base},sheets:{ItemSheetV2:class{}}}};
    globalThis.game = {i18n:{localize}, settings:{get:()=>false}};
    await import(source("SCRPG.js"));
    hb.registerHelper("localize",localize);
    hb.registerHelper("eq",(left,right)=>left===right);
    hb.registerHelper('and',(...values)=>values.slice(0,-1).every(Boolean));
    hb.registerHelper("or",(...options)=>options.slice(0,-1).some(Boolean));
    hb.registerHelper("checked",value=>value?"checked":"");
    hb.registerHelper("selectOptions",(choices,{hash:{selected}})=>new hb.SafeString(Object.entries(choices)
        .map(([value,label])=>`<option value="${value}"${selected===value?" selected":""}>${label}</option>`).join("")));
    hb.registerHelper("editor",(content,{hash:{target}})=>new hb.SafeString(`<textarea name="${target}">${content ?? ""}</textarea>`));
    for (const name of await readdir(source("templates/partials/"))) {
        hb.registerPartial("systems/scrpg/templates/partials/"+name, await read("templates/partials/"+name));
    }
    const render = hb.compile(await read("templates/partials/auxiliary.hbs"));
    const system = structuredClone(MODEL_DEFAULTS.Actor.hero);
    Object.assign(system,{formchanger:true,modular:true,powerless:true,divided:true,dividedPsyche:true,dividedStatus:true,mode:"green1"});
    for (const mode of modeNames) system.modeDisplayed[mode] = true;
    system.modeName.green1 = "Night Form";
    system.statusDie.green = "d10";
    system.statusDie.civilianGreen = "d6";
    const actor = {system,power:[{_id:"power-one",name:"Night Vision",system:{aux:"green1",dieType:"d8"}}],
        ability:[{_id:"ability-one",name:"Seen in the Dark",system:{aux:"green1",type:"A",icon:{overcome:true,hinder:true},gameText:"Look around."}}]};
    const ctx = {actor,config:SCRPG,editable:true,bookCanEdit:true};
    const book = render({...ctx,heroSheetLayout:"book"});
    const matchCount = (markup,value)=>(markup.match(new RegExp(value,"g"))??[]).length;
    for (const mode of modeNames) {
        assert.equal(matchCount(book,`name="system.modeName.${mode}"`),1,mode);
        assert.equal(matchCount(book,`name="system.modeDescription.${mode}"`),1,mode);
        assert.equal(matchCount(book,`class="show-${mode} mode-item"`),1,mode);
        assert.match(book,new RegExp(`class="set-mode mode-item" data-aux="${mode}"`));
    }
    for (const zone of ["green","yellow","red","civilianGreen","civilianYellow","civilianRed"]) {
        assert.equal(matchCount(book,"data-book-status-key="+JSON.stringify(zone)),5,zone);
    }
    assert.doesNotMatch(book,/<select[^>]*name="system.statusDie.civilianGreen"/);
    assert.match(book,/scrpg-book-die-trigger[^>]+Civilian Green, d6/);
    assert.match(book,/modeName.green1"\s+value="Night Form"/);
    assert.match(book,/aria-pressed="true"/);
    assert.match(book,/data-type="power" data-aux="green1"/);
    assert.match(book,/data-type="ability"\s+data-aux="green1"/);
    assert.match(book,/data-item-id="power-one"[\s\S]*Night Vision[\s\S]*data-die="d8"/);
    assert.match(book,/data-item-id="ability-one"[\s\S]*Seen in the Dark/);
    assert.match(book, /data-action-kind="overcome"[\s\S]{0,135}alt="Overcome"/);
    assert.match(book, /data-action-kind="hinder"[\s\S]{0,135}alt="Hinder"/);
    assert.doesNotMatch(book,/>SCRPG\./);
    for (const layout of ["beta","classic"]) {
        const other = render({...ctx,heroSheetLayout:layout});
        assert.match(other,/auxiliary-table/);
        assert.match(other,/data-book-status-key="civilianGreen"/);
        assert.doesNotMatch(other,/<select[^>]*name="system.statusDie.civilianGreen"/);
        assert.doesNotMatch(other,/scrpg-book-aux|scrpg-aux-mode-heading|data-action-kind=/);
    }
    const viewOnly = render({...ctx,editable:false,bookCanEdit:false,heroSheetLayout:"book"});
    assert.doesNotMatch(viewOnly,/<button[^>]*(class="set-mode|class="show-|data-type="power"|data-type="ability")/);
    const bare = render({...ctx,actor:{system:MODEL_DEFAULTS.Actor.hero},heroSheetLayout:"book"});
    assert.doesNotMatch(bare,/scrpg-aux-modes|scrpg-aux-status-line/);
    const {default:CharacterSheet} = await import(source("module/sheets/SCRPGCharacterSheet.js"));
    const changes = [];
    const event = {preventDefault(){},currentTarget:{dataset:{aux:"green1"}}};
    const sheet = Object.create(CharacterSheet.prototype);
    sheet.actor = {system, items:[], update:patch=>changes.push(patch)};
    sheet._onShowGreen1(event);
    sheet._onSetMode(event);
    assert.deepEqual(changes.slice(0,2),[{"system.modeDisplayed.green1":false},{"system.mode":"green1"}]);
    system.civilianMode=true;
    system.scene="green";
    system.wounds.value=system.wounds.max=40;
    await sheet._updateDividedStatusDie("civilianGreen","d8");
    assert.equal(changes.at(-1)["system.statusDie.civilianGreen"],"d8");
    assert.equal(changes.at(-1)["system.thirdDie"],"d8");
    assert.equal(Object.hasOwn(changes.at(-1),"system.statusDie.green"),false);
    if (process.env.SCRPG_AUX_PREVIEW_HTML) {
        const styles = ["dist/SCRPG.css","dist/hero-layouts.css","dist/hero-book-lettering.css",
            "dist/fonts/polymath/polymath.css","dist/book-hero-auxiliary.css"].map(file=>
            `<link rel="stylesheet" href="${pathToFileURL(resolve(file)).href}">`).join("");
        const layout = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">${styles}
        <style>body{margin:0;background:#efeadf;font:13px system-ui}main{margin:8px auto;max-width:920px}textarea{font:inherit}</style>
        <title>Book Auxiliary visual fixture</title><main class="SCRPG sheet actor"><div class="scrpg-hero-book"><div class="tab auxiliary active">${book}</div></div></main>`;
        await writeFile(process.env.SCRPG_AUX_PREVIEW_HTML,layout,"utf8");
    }
});
