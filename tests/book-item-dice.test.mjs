import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {join} from "node:path";
import {SCRPG} from "../module/config.js";

test("trait item editors submit for owners without exposing a separate die handler", async () => {
    class ItemSheetV2 {
        _prepareContext() { return {item:this.item}; }
        async _preClose() {}
        get item() { return this.document; }
        _attachPartListeners() {}
    }
    globalThis.foundry = {applications:{api:{HandlebarsApplicationMixin:Base=>Base},sheets:{ItemSheetV2},
        ux:{TextEditor:{implementation:{enrichHTML:s=>s}}}}};
    globalThis.CONFIG = {SCRPG};
    globalThis.game = {settings:{get:()=>"book"}};
    const {default: Sheet} = await import("../module/sheets/SCRPGItemSheet.js");
    const trace = [];
    const sheet = new Sheet();
    sheet.isEditable = true;
    const item = sheet.document = {
        id:"test", type:"power", isOwner:true, system:{dieType:"d6", selected:"power"},
        update:async change=>trace.push(change),
        actor:{type:"hero", update:async change=>trace.push(change)}
    };
    assert.equal((await sheet._prepareContext()).item.system.dieType, "d6");
    assert.equal(typeof sheet._onBookItemDieChoice, "undefined");
    assert.equal(Sheet.DEFAULT_OPTIONS.form.submitOnChange,true);
    assert.equal(Sheet.DEFAULT_OPTIONS.form.closeOnSubmit,false);
    assert.match(sheet._configureRenderParts().body.template,/power-sheet\.hbs$/);
    sheet.form={isConnected:true};
    sheet.submit=async options=>trace.push(options);
    item.isOwner=false;
    await sheet._preClose({});
    assert.equal(trace.length,0,"non-owners do not submit on close");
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
test("Power and Quality editor forms show name and an optional full-width description, not a die control", {skip:!root}, async () => {
    const hb = createRequire(join(root,"package.json"))("handlebars").create();
    hb.registerHelper({localize:key=>key, eq:(a,b)=>a===b, selectOptions:()=>"", editor:()=>"",
        scrpgDieLabel:die=>new hb.SafeString('<span class="scrpg-polymath-die">'+die+'</span>')});
    hb.registerPartial("systems/scrpg/templates/partials/book-die-picker.hbs",
        await readFile(new URL("../templates/partials/book-die-picker.hbs", import.meta.url),"utf8"));
    for (const type of ["power","quality"]) {
        const render = hb.compile(await readFile(new URL("../templates/sheets/"+type+"-sheet.hbs",import.meta.url),"utf8"));
        const data = {item:{name:"Test "+type, uuid:"Item.Example", system:{dieType:"d8", description:"<p>@UUID[Item.Link]</p>"}},
            config:SCRPG, editable:true,
            enrichedPowerDescription:"<p>Preview only</p>", enrichedQualityDescription:"<p>Preview only</p>"};
        const html = render(data);
        assert.doesNotMatch(html,/<form|<\/form>/);
        assert.match(html,/<prose-mirror name="system.description" aria-labelledby="Item.Example-description" toggled data-document-uuid="Item.Example" value="&lt;p&gt;@UUID\[Item.Link\]&lt;\/p&gt;"><p>Preview only<\/p><\/prose-mirror>/);
        const readOnly = render({...data,editable:false});
        assert.match(readOnly,/<prose-mirror name="system.description" aria-labelledby="Item.Example-description" toggled data-document-uuid="Item.Example" disabled><p>Preview only<\/p>/);
        assert.doesNotMatch(readOnly, /@UUID\[Item.Link\]/);
        assert.match(html, /name="name"/);
        assert.doesNotMatch(html, /data-book-die|name="system\.dieType"/);
        assert.doesNotMatch(readOnly, /data-book-die|name="system\.dieType"/);
    }
});

const browser = process.env.SCRPG_CHROMIUM_PATH;
test("rendered Hero and Villain trait menus fit d10/d12 and the resized description scrolls", {
    skip:!root || !browser, timeout:20000
}, async () => {
    const {writeFile,mkdtemp,rm} = await import("node:fs/promises");
    const {execFile} = await import("node:child_process");
    const {tmpdir} = await import("node:os");
    const {pathToFileURL} = await import("node:url");
    const {promisify} = await import("node:util");
    const repo = new URL("../",import.meta.url);
    const read = path => readFile(new URL(path,repo),"utf8");
    const template = name => "systems/scrpg/templates/partials/"+name+".hbs";
    const hb = createRequire(join(root,"package.json"))("handlebars").create();
    hb.registerHelper({
        localize:k=>k.split(".").at(-1), eq:(a,b)=>a===b, or:(...args)=>args.slice(0,-1).some(Boolean),
        and:(...args)=>args.slice(0,-1).every(Boolean),not:x=>!x,gt:(a,b)=>a>b,lte:(a,b)=>a<=b,selectOptions:()=>"",checked:()=>"",
        scrpgDieLabel:d=>new hb.SafeString('<span class="scrpg-polymath-die" data-die="'+d+'">'+d+'</span>')
    });
    for (const name of ["book-die-picker","hero-health-range","hero-status-current","npc-abilities","npc-portrait"]) {
        hb.registerPartial(template(name),await read("templates/partials/"+name+".hbs"));
    }
    const hero = hb.compile(await read("templates/partials/book-roll-grid.hbs"))({
        config:SCRPG, bookCanEdit:true, traitColumns:["power","quality"].map(type=>({
            type,title:type,traits:[{_id:type,name:"Watchful and Ready",system:{dieType:"d8"}}]
        }))
    });
    const villain = hb.compile(await read("templates/sheets/villain-npc.hbs"))({
        config:SCRPG, editable:true, villainPage:"back", system:{},
        powers:[{id:"power",name:"Flight",dieType:"d10"}], qualities:[{id:"quality",name:"Command",dieType:"d8"}]
    });
    const description = '<div class="editor-container"><div class="editor-content" contenteditable="true">'
        +'<p>A long description typed into the rich text editor.</p>'.repeat(25)+'</div></div>';
    const editor = await Promise.all(["power","quality"].map(async type=>{
        const render=hb.compile(await read("templates/sheets/"+type+"-sheet.hbs"));
        return render({editable:true,item:{name:type,actor:{},uuid:"Actor.test.Item."+type,system:{description:""}},
            enrichedPowerDescription:description,enrichedQualityDescription:description});
    }));
    const manifest=JSON.parse(await read("system.json"));
    const css='<link rel="stylesheet" href="'+pathToFileURL(join(root,"public","css","foundry2.css")).href+'">'
        +manifest.styles.map(path=>'<link rel="stylesheet" href="'+new URL(path,repo).href+'">').join("");
    const html='<!doctype html>'+css
        +'<style>.fixture{position:relative;display:block}.hero-fixture{container:scrpg-hero / inline-size;width:520px} .npc-fixture{width:580px} .trait-window{position:relative;width:310px;height:235px}.trait-window form{flex:1;min-height:0;display:flex;flex-direction:column}</style>'
        +'<main class="fixture hero-fixture SCRPG sheet actor"><div class="scrpg-hero-layout scrpg-hero-book"><div class="tab powerabilities active">'+hero+'</div></div></main>'
        +'<main class="fixture npc-fixture scrpg-npc">'+villain+'</main>'
        +editor.map(markup=>'<form class="application SCRPG sheet item trait-window"><header class="window-header">Item editor</header><div class="window-content">'+markup+'</div></form>').join("")
        +'<output id="result">RUNNING</output><script>addEventListener("load",async()=>{ await document.fonts.ready; const fail=[];'
        +'const picks=[...document.querySelectorAll("[data-hero-creation-trait-type] .scrpg-book-die-picker")];'
        +'if(picks.length!==4)fail.push("missing rendered menus: "+picks.length);'
        +'for(const picker of picks){const trigger=picker.querySelector("summary");trigger.click();'
        +'const menu=picker.querySelector(".scrpg-book-die-options"), m=menu.getBoundingClientRect();'
        +'const row=picker.closest(".item"), column=picker.closest(".villain-rating")??row;'
        +'const c=column.getBoundingClientRect();'
        +'if(!picker.open||!m.width||m.right>c.right+1||m.left<c.left-1)fail.push("menu overflow "+picker.outerHTML.slice(0,130));'
        +'for(const die of ["d10","d12"]){const option=picker.querySelector("[data-book-die="+die+"]");'
        +'option.scrollIntoView({block:"nearest"});const o=option.getBoundingClientRect(), bounds=menu.getBoundingClientRect();for(const s of option.children){const r=s.getBoundingClientRect();'
        +'if(r.right>o.right+1||r.right>bounds.right+1||r.left<o.left-1)fail.push(die+" clips: "+r.right+" / "+o.right);}'
        +'if(!option.contains(document.elementFromPoint(o.x+o.width/2,o.y+o.height/2)))fail.push("obscured "+die);'
        +'option.addEventListener("click",()=>option.dataset.clicked="yes",{once:true});option.click();if(option.dataset.clicked!=="yes")fail.push("unclickable "+die);}'
        +'trigger.click();}'
        +'for(const win of document.querySelectorAll(".trait-window")){const prose=win.querySelector("prose-mirror"), content=prose.querySelector(".editor-content");'
        +'const short=prose.clientHeight;content.scrollTop=40;if(!content.scrollTop)fail.push("description does not scroll");'
        +'win.style.height="330px";if(prose.clientHeight<short+70)fail.push("editor does not grow with window");'
        +'if(prose.getBoundingClientRect().bottom>win.getBoundingClientRect().bottom)fail.push("editor overflows");}'
        +'document.getElementById("result").textContent=fail.join("; ")||"OK";});</script>';
    const dir=await mkdtemp(join(tmpdir(),"scrpg-trait-editor-"));
    try {
        const file=join(dir,"fixture.html");
        await writeFile(file,html);
        const {stdout}=await promisify(execFile)(browser,["--headless","--disable-gpu","--no-first-run","--dump-dom",
            "--virtual-time-budget=5000",pathToFileURL(file).href],{timeout:15000});
        assert.equal(stdout.match(/<output id="result">([^<]*)<\/output>/u)?.[1],"OK");
    } finally { await rm(dir,{recursive:true,force:true}); }
});
