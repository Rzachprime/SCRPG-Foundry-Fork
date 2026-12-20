import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {join} from "node:path";
import {SCRPG} from "../module/config.js";

test("compendium die changes honor ownership and refresh a selected Hero trait", async () => {
    class ItemSheet {
        getData() { return {item:this.item}; }
    }
    globalThis.foundry = {appv1:{sheets:{ItemSheet}},applications:{ux:{
        TextEditor:{implementation:{enrichHTML:s=>s}}}}};
    globalThis.CONFIG = {SCRPG};
    let layout = "book";
    globalThis.game = {settings:{get:()=>layout}};
    const {default: Sheet} = await import("../module/sheets/SCRPGItemSheet.js");
    const trace = [];
    const sheet = new Sheet();
    sheet.isEditable = true;
    const item = sheet.item = sheet.object = {
        id:"test", type:"power", isOwner:true, system:{dieType:"d6", selected:"power"},
        update:async change=>trace.push(change),
        actor:{type:"hero", update:async change=>trace.push(change)}
    };
    assert.equal((await sheet.getData()).bookItemStyles, true);
    layout = "classic";
    assert.equal((await sheet.getData()).bookItemStyles, false);
    const popup = {open:true, querySelector:()=>({focus:()=>{}})};
    const pick = die => sheet._onBookItemDieChoice({currentTarget:{dataset:{bookDie:die}, closest:()=>popup}});
    await pick("d8");
    assert.equal(popup.open, false);
    assert.deepEqual(trace, [{"system.dieType":"d8"},{"system.firstDie":"d8"}]);
    await pick("d20");
    item.isOwner = false;
    await pick("d12");
    assert.equal(trace.length, 2);
});

const root = process.env.FOUNDRY_APP_ROOT;
test("Power and Quality item forms use one Book die picker and keep Classic native select", {skip:!root}, async () => {
    const hb = createRequire(join(root,"package.json"))("handlebars").create();
    hb.registerHelper({localize:key=>key, eq:(a,b)=>a===b, selectOptions:()=>"", editor:()=>"",
        scrpgDieLabel:die=>new hb.SafeString('<span class="scrpg-polymath-die">'+die+'</span>')});
    hb.registerPartial("systems/scrpg/templates/partials/book-die-picker.hbs",
        await readFile(new URL("../templates/partials/book-die-picker.hbs", import.meta.url),"utf8"));
    for (const type of ["power","quality"]) {
        const render = hb.compile(await readFile(new URL("../templates/sheets/"+type+"-sheet.hbs",import.meta.url),"utf8"));
        const data = {item:{name:"Test "+type, system:{dieType:"d8"}}, config:SCRPG, bookItemStyles:true, bookItemCanEdit:true};
        const html = render(data);
        assert.equal([...html.matchAll(/data-book-die=/g)].length,5);
        assert.match(html,/data-book-die="d8"[\s\S]*?aria-pressed="true"/);
        assert.doesNotMatch(html,/<select name="system.dieType"/);
        assert.doesNotMatch(render({...data,bookItemCanEdit:false}),/data-book-die=/);
        assert.match(render({...data,bookItemStyles:false}),/<select name="system.dieType"/);
    }
});
