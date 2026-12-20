import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {join} from "node:path";
import {SCRPG} from "../module/config.js";

test("compendium die changes honor ownership and refresh a selected Hero trait", async () => {
    class ItemSheetV2 {
        _prepareContext() { return {item:this.item}; }
        async _preClose() {}
        get item() { return this.document; }
        _attachPartListeners() {}
    }
    globalThis.foundry = {applications:{api:{HandlebarsApplicationMixin:Base=>Base},sheets:{ItemSheetV2},
        ux:{TextEditor:{implementation:{enrichHTML:s=>s}}}}};
    globalThis.CONFIG = {SCRPG};
    let layout = "book";
    globalThis.game = {settings:{get:()=>layout}};
    const {default: Sheet} = await import("../module/sheets/SCRPGItemSheet.js");
    const trace = [];
    const sheet = new Sheet();
    sheet.isEditable = true;
    const item = sheet.document = {
        id:"test", type:"power", isOwner:true, system:{dieType:"d6", selected:"power"},
        update:async change=>trace.push(change),
        actor:{type:"hero", update:async change=>trace.push(change)}
    };
    assert.equal((await sheet._prepareContext()).bookItemStyles, true);
    layout = "classic";
    assert.equal((await sheet._prepareContext()).bookItemStyles, false);
    const popup = {open:true, querySelector:()=>({focus:()=>{}})};
    const pick = die => sheet._onBookItemDieChoice({currentTarget:{dataset:{bookDie:die}, closest:()=>popup}});
    await pick("d8");
    assert.equal(popup.open, false);
    assert.deepEqual(trace, [{"system.dieType":"d8"},{"system.firstDie":"d8"}]);
    await pick("d20");
    item.isOwner = false;
    await pick("d12");
    assert.equal(trace.length, 2);
    assert.equal(Sheet.DEFAULT_OPTIONS.form.submitOnChange,true);
    assert.equal(Sheet.DEFAULT_OPTIONS.form.closeOnSubmit,false);
    assert.match(sheet._configureRenderParts().body.template,/power-sheet\.hbs$/);
    sheet.form={isConnected:true};
    sheet.submit=async options=>trace.push(options);
    await sheet._preClose({});
    assert.equal(trace.length,2,"non-owners do not submit on close");
    item.isOwner=true;
    await sheet._preClose({});
    assert.deepEqual(trace.at(-1),{render:false});
    item.type="ability";
    item.system.icon={boost:false};
    await sheet._toggleActionIcon({preventDefault(){},currentTarget:{dataset:{itemActionIcon:"boost"}}});
    assert.deepEqual(trace.at(-1),{"system.icon.boost":true});
    item.isOwner=false;
    await sheet._toggleActionIcon({preventDefault(){},currentTarget:{dataset:{itemActionIcon:"hinder"}}});
    assert.deepEqual(trace.at(-1),{"system.icon.boost":true});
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
        const data = {item:{name:"Test "+type, uuid:"Item.Example", system:{dieType:"d8", description:"<p>@UUID[Item.Link]</p>"}},
            config:SCRPG, editable:true, bookItemStyles:true, bookItemCanEdit:true,
            enrichedPowerDescription:"<p>Preview only</p>", enrichedQualityDescription:"<p>Preview only</p>"};
        const html = render(data);
        assert.doesNotMatch(html,/<form|<\/form>/);
        assert.match(html,/<prose-mirror name="system.description" toggled data-document-uuid="Item.Example" value="&lt;p&gt;@UUID\[Item.Link\]&lt;\/p&gt;"><p>Preview only<\/p><\/prose-mirror>/);
        const readOnly = render({...data,editable:false});
        assert.match(readOnly,/<prose-mirror name="system.description" toggled data-document-uuid="Item.Example" disabled><p>Preview only<\/p>/);
        assert.doesNotMatch(readOnly, /@UUID\[Item.Link\]/);
        assert.equal([...html.matchAll(/data-book-die=/g)].length,5);
        assert.match(html,/data-book-die="d8"[\s\S]*?aria-pressed="true"/);
        assert.doesNotMatch(html,/<select name="system.dieType"/);
        assert.doesNotMatch(render({...data,bookItemCanEdit:false}),/data-book-die=/);
        assert.match(render({...data,bookItemStyles:false}),/<select name="system.dieType"/);
    }
});
