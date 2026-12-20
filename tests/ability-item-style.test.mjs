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
