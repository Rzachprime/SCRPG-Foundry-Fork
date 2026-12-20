import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile,writeFile,mkdtemp,rm} from "node:fs/promises";
import {execFile} from "node:child_process";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {promisify} from "node:util";
import {createRequire} from "node:module";

const root=process.env.FOUNDRY_APP_ROOT;
const browser=process.env.SCRPG_CHROMIUM_PATH;
test("Book ability rows reserve the same column geometry across empty and populated tiers",{
    skip:!root || !browser,timeout:20000
},async()=>{
    const hb=createRequire(join(root,"package.json"))("handlebars").create();
    hb.registerHelper("eq",(a,b)=>a===b);
    hb.registerHelper("or",(...v)=>v.slice(0,-1).some(Boolean));
    hb.registerHelper("color",mode=>mode);
    for(const key of ["localize","getLocalizeAbilityTypeTooltip","getLocalizeAbilityTypeDescription"]) hb.registerHelper(key,v=>v);
    hb.registerHelper("getAbilitiesEnabledFromStatusClass",()=> "");
    const rootURL=new URL("../",import.meta.url);
    const render=hb.compile(await readFile(new URL("templates/partials/abilitiestable.hbs",rootURL),"utf8"));
    const icons={attack:true,defend:true,boost:true,hinder:true,overcome:true,recover:true};
    const character={type:"hero",system:{},ability:[
        {_id:"active",name:"All icons",system:{aux:"green",type:"A",icon:icons,gameText:"Example"}},
        {_id:"passive",name:"One icon",system:{aux:"red",type:"I",icon:{defend:true},gameText:"Example"}}
    ]};
    const tierMarkup=["green","yellow","red"].map(mode=>render({mode,heroSheetLayout:"book",heroSheetStyled:true,
        bookAbilityBlanks:{green:[1],yellow:[1,2],red:[1]},actor:character,bookCanEdit:true,editable:true})).join("");
    const manifest=JSON.parse(await readFile(new URL("system.json",rootURL),"utf8"));
    const css=manifest.styles.map(path=>'<link rel="stylesheet" href="'+new URL(path,rootURL).href+'">').join("");
    const html='<!doctype html>'+css+'<style>body{display:block}main{margin:12px;width:760px}main.narrow{width:375px}</style>'+
        ['wide','narrow'].map(className=>'<main class="SCRPG sheet actor '+className+'"><div class="scrpg-hero-book scrpg-hero-layout">'+
        '<div class="tab powerabilities"><section class="scrpg-combat-abilities">'+tierMarkup+'</section></div></div></main>').join("")+
        '<p id="result">PENDING</p><script>window.onload=()=>{const errors=[];for(const main of document.querySelectorAll("main")){'+
        'const rows=[...main.querySelectorAll(".ability-table :is(.ability-title,.ability-item,.scrpg-book-ability-blank)")];'+
        'const grids=new Set(rows.map(row=>getComputedStyle(row).gridTemplateColumns));'+
        'if(!main.querySelector(".scrpg-effect-roll")||rows.length!==9||grids.size!==1||grids.has("none")) errors.push(main.className+":"+[...grids]);'+
        '}document.querySelector("#result").textContent=errors.join("; ")||"OK";};</script>';
    const dir=await mkdtemp(join(tmpdir(),"scrpg-ability-align-"));
    try {
        const file=join(dir,"test.html");
        await writeFile(file,html);
        const {stdout}=await promisify(execFile)(browser,["--headless","--disable-gpu","--no-first-run","--dump-dom",
            "--virtual-time-budget=5000",pathToFileURL(file).href],{timeout:14000});
        assert.equal(stdout.match(/<p id="result">([^<]*)<\/p>/u)?.[1],"OK");
    } finally { await rm(dir,{recursive:true,force:true}); }
});
