import assert from "node:assert/strict";
import {readFile,mkdtemp,writeFile,rm} from "node:fs/promises";
import {createRequire} from "node:module";
import {execFile} from "node:child_process";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {promisify} from "node:util";
import {test} from "node:test";

const repo=new URL("../",import.meta.url);
const app=process.env.FOUNDRY_APP_ROOT, browser=process.env.SCRPG_CHROMIUM_PATH;

test("sheet modifiers use small named or numeric faces with readable, accessible details",
    {skip:!app||!browser,timeout:10000},async()=>{
    const hb=createRequire(join(app,"package.json"))("handlebars").create();
    hb.registerHelper({
        eq:(a,b)=>a===b,gt:(a,b)=>a>b,gte:(a,b)=>a>=b,lte:(a,b)=>a<=b,
        localize:key=>key.split(".").at(-1), checked:()=>"",multiple:()=>""
    });
    const render=async(file,data)=>hb.compile(await readFile(new URL(file,repo),"utf8"))(data);
    const long="Reflective Field Generator <Alpha>";
    const mods=await render("templates/partials/mod.hbs",{actor:{type:"hero",system:{},mod:[
        {_id:"long",name:long,system:{value:2,named:true,selected:true,persistent:true,exclusive:true}},
        {_id:"short",name:"New Item",system:{value:-1,named:false}}
    ]}});
    const npc=await render("templates/partials/npc-compact-combat.hbs",{compactCombat:{chipTrays:[
        {id:"pool",chips:[{id:"chat",label:long,signed:"+2",positive:true,persistent:true}]}
    ]},system:{}});
    assert.match(mods,/Reflective Field Generator &lt;Alpha&gt;: \+2, persistent, exclusive/);
    assert.match(mods,/data-item-id="long" aria-pressed="true"/);
    assert.match(npc,/data-npc-chip-id="chat" draggable="true"/);
    assert.match(npc,/data-npc-chip-move="chat"/);

    const sheetCSS=["dist/SCRPG.css","dist/npc-compact-combat.css","dist/compact-modifiers.css"];
    const includes=sheetCSS.map(p=>'<link rel="stylesheet" href="'+new URL(p,repo).href+'">').join("");
    const html='<!doctype html><meta charset="utf-8">'+includes+
        '<div class="SCRPG sheet actor">'+mods+'</div><div class="scrpg-npc">'+npc+'</div>'+
        '<output id="results">waiting</output><script>window.onload=()=>{'+
        'const selected=document.querySelector("[data-item-id=long]"), bare=document.querySelector("[data-item-id=short]");'+
        'const named=selected.querySelector(".scrpg-mod-chip-name"),stats=selected.querySelector(".scrpg-mod-chip-stats");'+
        'const a=named.getBoundingClientRect(),b=stats.getBoundingClientRect(),fail=[];'+
        'if(a.bottom>b.top||Math.abs(a.x+a.width/2-b.x-b.width/2)>1)fail.push("name not centered above value");'+
        'if(named.scrollWidth<=named.clientWidth||getComputedStyle(named).textOverflow!=="ellipsis")fail.push("long name not truncated");'+
        'if(bare.offsetWidth>=selected.offsetWidth||bare.offsetWidth>42||bare.textContent.trim()!=="-1")fail.push("anonymous chip not compact");'+
        'if(getComputedStyle(selected).outlineStyle!=="solid")fail.push("selection not shown");'+
        'if(!document.querySelector("[data-npc-chip-move]").offsetWidth)fail.push("NPC move hidden");'+
        'document.querySelector("#results").textContent=fail.join("; ")||"OK";};</script>';
    const dir=await mkdtemp(join(tmpdir(),"scrpg-compact-mods-"));
    try{
        const file=join(dir,"fixture.html");
        await writeFile(file,html);
        const {stdout}=await promisify(execFile)(browser,["--headless","--disable-gpu","--no-first-run","--dump-dom",
            "--virtual-time-budget=4000",pathToFileURL(file).href],{timeout:7500});
        assert.equal(stdout.match(/<output id="results">([^<]*)<\/output>/)?.[1],"OK");
    }finally{await rm(dir,{recursive:true,force:true});}
});

