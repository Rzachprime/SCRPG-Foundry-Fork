import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile,writeFile,mkdtemp,rm} from "node:fs/promises";
import {execFile} from "node:child_process";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {promisify} from "node:util";
import {createRequire} from "node:module";
import {abilityAutomationEditorView} from "../module/sheets/ability-automation-editor.js";

const core=process.env.FOUNDRY_APP_ROOT,browser=process.env.SCRPG_CHROMIUM_PATH,nativeCSS=process.env.SCRPG_FOUNDRY_CSS;
test("Ability sheet uses modern action SVGs and legible light panels in both Foundry themes",{
    skip:!core || !browser || !nativeCSS,timeout:20000
},async()=>{
    const root=new URL("../",import.meta.url);
    const hb=createRequire(join(core,"package.json"))("handlebars").create();
    const en=JSON.parse(await readFile(new URL("lang/en.json",root),"utf8"));
    hb.registerHelper({eq:(a,b)=>a===b,
        localize:key=>key?.split(".").reduce((value,part)=>value?.[part],en)??key,
        scrpgSelected:(a,b)=>a===b ? "selected" : "",color:()=> "yellow",selectOptions:()=>""});
    const template=hb.compile(await readFile(new URL("templates/sheets/ability-sheet.hbs",root),"utf8"));
    const item={id:"demo",type:"ability",name:"Sample ability",isOwner:true,actor:{},
        system:{type:"A",aux:"yellow",icon:{attack:true},gameText:"Attack with Max."}};
    const render=(editable,theme,width)=>{
        const markup=template({item,editable,config:{abilityType:[{type:"A",desc:"Action"}]},
            enrichedAbilityGameText:'<div class="editor-content"><p>Rules preview.</p></div>',
            abilityAutomation:abilityAutomationEditorView({item,isEditable:editable})})
            .replace(/src="systems\/scrpg\//g,'src="'+root.href)
            .replace('</prose-mirror>','<div class="editor-container"><div class="ProseMirror" contenteditable="true">Rules input.</div></div></prose-mirror>');
        return '<main class="application sheet item SCRPG '+theme+'" style="width:'+width+'px"><div class="window-content">'+markup+'</div></main>';
    };
    const manifest=JSON.parse(await readFile(new URL("system.json",root),"utf8"));
    const urls=[pathToFileURL(nativeCSS),...manifest.styles.map(file=>new URL(file,root))];
    const html='<!doctype html>'+urls.map(url=>'<link rel="stylesheet" href="'+url.href+'">').join("")+
        '<style>body{display:block;overflow:auto}main.application{position:relative;margin:12px}main .window-content{overflow:visible}</style>'+
        render(true,"theme-dark",390)+render(false,"theme-light",520)+'<p id="result">PENDING</p><script>'+
        'window.onload=()=>{const fail=[];const ink="rgb(36, 28, 29)";for(const main of document.querySelectorAll("main")){'+
        'const q=s=>main.querySelector(s);const check=(ok,msg)=>{if(!ok)fail.push(main.className+":"+msg)};'+
        'for(const selector of [".editor-content p",".ProseMirror","select[name=\'system.type\']","input[name=name]",".scrpg-ability-item-rules h3"])'+
        'check(getComputedStyle(q(selector)).color===ink,selector+" ink");'+
        'check(getComputedStyle(q(".ProseMirror")).backgroundColor==="rgb(255, 254, 250)","editor paper");'+
        'const actions=[...main.querySelectorAll("[data-item-action-icon]")];'+
        'check(actions.length===6 && actions.every(b=>b.title && b.querySelector("img")?.naturalWidth>0),"six labeled loaded SVGs");'+
        'check(q("[data-item-action-icon=attack]").getAttribute("aria-pressed")==="true" && q("[data-item-action-icon=defend]").getAttribute("aria-pressed")==="false","selected state");'+
        'check(actions.every(b=>b.disabled===main.classList.contains("theme-light")),"owner control state");'+
        'check(getComputedStyle(q("[data-item-action-icon=attack]")).backgroundColor!==getComputedStyle(q("[data-item-action-icon=defend]")).backgroundColor,"selected fill");'+
        'const panel=q(".scrpg-ability-item-meta");check(panel.scrollWidth<=panel.clientWidth+1,"control clipping");'+
        'q("details").open=true;check(getComputedStyle(q("[data-ability-auto-mode]")).color===ink,"automation contrast");'+
        '}document.querySelector("#result").textContent=fail.join("; ")||"OK";};</script>';
    const path=await mkdtemp(join(tmpdir(),"scrpg-ability-item-"));
    try{
        const page=join(path,"index.html");
        await writeFile(page,html);
        const {stdout}=await promisify(execFile)(browser,["--headless","--disable-gpu","--no-first-run","--dump-dom",
            "--virtual-time-budget=5000",pathToFileURL(page).href],{timeout:14000});
        assert.equal(stdout.match(/<p id="result">([^<]*)<\/p>/u)?.[1],"OK");
    }finally{await rm(path,{recursive:true,force:true});}
});

test("native Ability Game Text opens with a separate toolbar and accepts replacement text before saving", {
    skip:!core || !browser, timeout:20000
}, async () => {
    const root=new URL("../",import.meta.url);
    const read=(file)=>readFile(new URL(file,root),"utf8");
    const hb=createRequire(join(core,"package.json"))("handlebars").create();
    hb.registerHelper({eq:(a,b)=>a===b, localize:key=>key, scrpgSelected:()=>"", color:()=>"green",selectOptions:()=>""});
    const render=hb.compile(await read("templates/sheets/ability-sheet.hbs"));
    const item={id:"new",uuid:"Item.new",name:"New Ability",actor:null,system:{gameText:"",icon:{}}};
    const nativeDir=join(core,"public","scripts");
    const native=await readFile(join(nativeDir,"foundry.mjs"),"utf8");
    const excerpt=className=>{
        const start=native.indexOf("class "+className+" extends ");
        const end=native.slice(start).search(/\r?\n\}\r?\n/);
        assert.ok(start>=0&&end>0,className);
        return native.slice(start,start+end).trimEnd()+"\n}";
    };
    const wrap=native.match(/^[ \t]+_wrapEditor\(\) \{[\s\S]*?^  \}/m)?.[0];
    assert.ok(wrap,"Foundry native ProseMirror menu wrapper");
    const baseCSS=pathToFileURL(join(core,"public","css","foundry2.css")).href;
    const manifest=JSON.parse(await read("system.json"));
    const links=[baseCSS,...manifest.styles.map(path=>new URL(path,root).href)].map(url=>'<link rel="stylesheet" href="'+url+'">').join("");
    const source=[
        'import {K as Schema,M as DOMParser,N as DOMSerializer,X as EditorState,Y as EditorView,o as Plugin,T as TextSelection} from '+JSON.stringify(pathToFileURL(join(nativeDir,"vendor.mjs")).href)+';',
        'import {wireAbilityEditor} from '+JSON.stringify(new URL("module/sheets/ability-editor.js",root).href)+';',
        ...["AdoptableHTMLElement","AbstractFormInputElement","HTMLProseMirrorElement","ProseMirrorPluginsEvent"].map(excerpt),
        'class NativeMenuLayout { '+wrap+' }',
        'const foundry={utils:{fromUuid:async()=>({}), logCompatibilityWarning(){}}};',
        'const schema=new Schema({nodes:{doc:{content:"paragraph+"},paragraph:{content:"text*",toDOM:()=>["p",0],parseDOM:[{tag:"p"}]},text:{}}});',
        'const ProseMirror={dom:{serializeString(fragment){const container=document.createElement("div");container.append(DOMSerializer.fromSchema(schema).serializeFragment(fragment));return container.innerHTML;}},defaultSchema:schema,ProseMirrorMenu:{build:()=>null},ProseMirrorKeyMaps:{build:()=>null}};',
        'let live;',
        'const TextEditor$1={implementation:{async create(options,raw){',
        ' const parent=options.target.parentNode; options.target.remove();',
        ' const place=document.createElement("div");parent.append(place);',
        ' const doc=DOMParser.fromSchema(schema).parse(new window.DOMParser().parseFromString(raw,"text/html").body);',
        ' const view=new EditorView(place,{state:EditorState.create({doc,plugins:Object.values(options.plugins).filter(Boolean)}),editable:options.props.editable,attributes:{class:"editor-content"}});',
        ' const layout=new NativeMenuLayout();layout.view=view;layout.id="native-menu";layout._wrapEditor();',
        ' const menu=document.createElement("menu"), save=document.createElement("button");save.type="button";save.textContent="Save";menu.append(save);parent.querySelector(".menu-container").append(menu);',
        ' save.addEventListener("click",()=>parent.save());live=view;',
        ' return {view,destroy:()=>view.destroy(),isDirty:()=>true};',
        '}}};',
        'function check(condition,message){if(!condition)throw new Error(message);}',
        'try{',
        ' customElements.define(HTMLProseMirrorElement.tagName,HTMLProseMirrorElement);',
        ' const editor=document.querySelector("prose-mirror"), tags=document.querySelector("[data-ability-tag-toolbar]");',
        ' wireAbilityEditor(editor,tags,()=>true,Plugin);',
        ' const opened=new Promise(resolve=>editor.addEventListener("open",resolve,{once:true}));',
        ' const button=editor.querySelector("button.toggle");check(getComputedStyle(button).display!=="none","Edit button is hidden");',
        ' button.click();await opened;',
        ' const text=live.dom, menu=editor.querySelector("menu");',
        ' text.scrollIntoView({block:"center"});',
        ' const box=text.getBoundingClientRect(), bar=menu.getBoundingClientRect();',
        ' check(bar.height>20 && box.top>=bar.bottom-1,"Toolbar overlaps writing box: "+JSON.stringify([bar.toJSON(),box.toJSON()]));',
        ' check(box.height>=125,"Writable area is too short: "+box.height);',
        ' check(text.contains(document.elementFromPoint(box.left+12,box.top+14)),"First line is not clickable");',
        ' check(text.contains(document.activeElement),"Editor did not keep keyboard focus");',
        ' live.dispatch(live.state.tr.insertText("first word"));',
        ' live.dispatch(live.state.tr.setSelection(TextSelection.create(live.state.doc,1,11)));',
        ' live.dispatch(live.state.tr.insertText("Attack with "));',
        ' tags.querySelector("[data-ability-tag=Power]").click();',
        ' check(text.contains(document.activeElement),"Placeholder did not restore focus");',
        ' live.dispatch(live.state.tr.insertText("."));',
        ' menu.querySelector("button").click();',
        ' check(editor.value==="<p>Attack with [Power].</p>" && !editor.open,"Saved text or closing state was incorrect: "+editor.value);',
        ' document.querySelector("#proof").textContent="PASS";',
        '}catch(error){document.querySelector("#proof").textContent=error.message;}'
    ].join("\n");
    const dir=await mkdtemp(join(tmpdir(),"scrpg-ability-native-editor-"));
    try {
        const page=join(dir,"index.html");
        await writeFile(page,'<!doctype html>'+links+
            '<style>body{overflow:auto}form.application{position:relative;width:390px}.window-content{overflow:visible!important}</style>'+
            '<form class="application SCRPG sheet item theme-dark"><div class="window-content">'+render({item,editable:true,config:{}})+'</div></form>'+
            '<output id="proof">PENDING</output><script type="module">'+source+'</script>');
        const {stdout,stderr}=await promisify(execFile)(browser,["--headless","--disable-gpu","--no-first-run","--allow-file-access-from-files",
            "--dump-dom","--virtual-time-budget=5000",pathToFileURL(page).href],{timeout:15000});
        assert.equal(stdout.match(/<output id="proof">([^<]*)<\/output>/u)?.[1],"PASS",stderr);
    } finally { await rm(dir,{recursive:true,force:true}); }
});
