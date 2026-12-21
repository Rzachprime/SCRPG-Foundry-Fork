import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {pathToFileURL} from "node:url";
import {promisify} from "node:util";

const app=process.env.FOUNDRY_APP_ROOT, browser=process.env.SCRPG_CHROMIUM_PATH;
const repo=new URL("../",import.meta.url);
const read=path=>readFile(new URL(path,repo),"utf8");
const all={id:"all",label:"All Actions",selected:true};
const attack={id:"attack",label:"Attack",selected:true};
const mods={editable:true,mapName:"Retro Station",active:false,canActivate:true,canDeactivate:true,rows:[
    {id:"good",name:"Best Lighting",signed:"+2",value:2,enabled:true,everyone:true,actions:[all],targets:[],canRemove:true},
    {id:"bad",name:"Rough Terrain",signed:"-1",value:-1,enabled:false,everyone:false,actions:[{...all,selected:false},attack],
        targets:[{name:"Wraith <Friend>",uuid:"Actor.wraith"}],canRemove:true},
]};

async function render(sceneMods){
    const hb=createRequire(join(app,"package.json"))("handlebars").create();
    hb.registerHelper({localize:k=>k.split(".").at(-1),eq:(a,b)=>a===b,scrpgSelected:(a,b)=>a===b?"selected":"",scrpgDieLabel:rating=>rating});
    for(const name of ["scene-tracker-splash","scene-initiative","planning-difficulty","encounter-roster"]){
        const path=`templates/partials/${name}.hbs`;
        hb.registerPartial("systems/scrpg/"+path,await read(path));
    }
    return hb.compile(await read("templates/sheets/scene-sheet.hbs"))({actor:{name:"Test Scene",system:{}},editable:true,sceneTracker:[],sceneMods});
}

test("Scene Mods render only when the GM view is supplied and distinguish activation from saved rows",{skip:!app},async()=>{
    assert.doesNotMatch(await render(undefined),/data-scene-mods/);
    const staged=await render(mods);
    assert.match(staged,/data-scene-mods-command="activate"\s*>Use Mods on This Map/);
    assert.doesNotMatch(staged,/data-scene-mods-command="deactivate"/);
    assert.match(staged,/Wraith &lt;Friend&gt;/);
    assert.match(await render({...mods,active:true}),/data-scene-mods-command="deactivate"\s*>Stop Using Mods/);
    assert.match(await render({...mods,canActivate:false}),/data-scene-mods-command="activate" disabled/);
    const readOnly=await render({...mods,editable:false});
    assert.doesNotMatch(readOnly,/data-scene-mods-command=|data-scene-mod-drop|data-scene-mod-effect-drop/);
    assert.match(readOnly,/data-scene-mod-field="name" data-scrpg-local disabled/);
});

function checkSceneMods(){
    const assert=(value,message)=>{if(!value) throw Error(message);};
    const row=(id,root)=>root.querySelector(`[data-scene-mod-row="${id}"]`);
    for(const id of ["wide","narrow"]){
        const root=document.getElementById(id), good=row("good",root), bad=row("bad",root);
        const cols=getComputedStyle(good).gridTemplateColumns.split(" ").length;
        assert(cols===(id==="wide"?2:1),id+" layout");
        assert(good.querySelector('[data-scene-mod-field="scope"]').value==="everyone"&&bad.querySelector('[data-scene-mod-field="scope"]').value==="targets",id+" scopes lost");
        assert(good.querySelector('[data-scene-mod-field="enabled"]').checked&&!bad.querySelector('[data-scene-mod-field="enabled"]').checked,id+" enable state lost");
        assert(bad.querySelector('[data-scene-mod-field="action"]').value==="attack",id+" action missing");
        assert(bad.querySelector('[data-scene-mods-command="unlink"]').dataset.sceneModTarget==="Actor.wraith",id+" target missing");
        let targetDrop=false,effectDrop=false;
        root.addEventListener("drop",event=>{
            if(event.target.closest("[data-scene-mod-drop]")?.closest("[data-scene-mod-row]")===bad)targetDrop=true;
            if(event.target.closest("[data-scene-mod-effect-drop]")?.closest("[data-scene-mod-row]")===bad)effectDrop=true;
        });
        bad.querySelector("[data-scene-mod-drop] h4").dispatchEvent(new Event("drop",{bubbles:true}));
        bad.querySelector("[data-scene-mod-effect-drop] h4").dispatchEvent(new Event("drop",{bubbles:true}));
        assert(targetDrop&&effectDrop,id+" drop delegation cannot identify the row");
        assert(bad.scrollWidth<=bad.clientWidth+1,id+" fields overflow their row");
    }
}

test("Foundry Scene template lays out the rows responsively and identifies both drop areas",{skip:!app||!browser,timeout:10000},async()=>{
    const content=await render(mods);
    const styles=[pathToFileURL(join(app,"public","css","foundry2.css")).href,
        ...["hero-book-lettering","encounter-planning"].map(name=>new URL(`dist/${name}.css`,repo).href)]
        .map(url=>`<link rel="stylesheet" href="${url}">`).join("");
    const dir=await mkdtemp(join(tmpdir(),"scrpg-scene-mods-"));
    try{
        const fixture=join(dir,"fixture.html");
        await writeFile(fixture,`<!doctype html>${styles}
          <article id="wide" class="SCRPG sheet actor" style="width:680px">${content}</article>
          <article id="narrow" class="SCRPG sheet actor" style="width:350px">${content}</article><output>RUNNING</output>
          <script>window.onload=()=>{try{(${checkSceneMods})();document.querySelector("output").textContent="OK";}
          catch(e){document.querySelector("output").textContent=e.message;}};</script>`);
        const {stdout}=await promisify(execFile)(browser,["--headless","--disable-gpu","--no-first-run","--dump-dom",pathToFileURL(fixture).href],{timeout:8500});
        assert.equal(stdout.match(/<output>([^<]*)<\/output>/)?.[1],"OK");
    }finally{await rm(dir,{recursive:true,force:true});}
});
