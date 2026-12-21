import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {pathToFileURL} from "node:url";
import {promisify} from "node:util";
import {sceneTrackerBands} from "../module/scene-tracker.js";

const app=process.env.FOUNDRY_APP_ROOT, browser=process.env.SCRPG_CHROMIUM_PATH;
const repo=new URL("../",import.meta.url);
const read=path=>readFile(new URL(path,repo),"utf8");

function checkSplash() {
    const assert=(value,message)=>{if(!value) throw Error(message);};
    for(const id of ["sheet","chat"]){
        const card=document.querySelector(`#${id} .scrpg-scene-splash`);
        const spent=card.querySelector('[data-zone="green"] [data-marked="true"]');
        const open=card.querySelector('[data-zone="yellow"] [data-marked="false"]');
        const mark=spent.querySelector(".scrpg-scene-splash-mark");
        const number=cell=>getComputedStyle(cell.querySelector(".scrpg-scene-splash-number"));
        assert(number(spent).opacity==="0"&&number(open).opacity==="1",id+" numbers are incorrectly visible");
        assert(Number(getComputedStyle(mark).zIndex)>Number(number(spent).zIndex),id+" claw isn't above the number");
        assert(getComputedStyle(mark).maskImage.includes("scene-tracker-claw.svg"),id+" claw art missing");
        assert(spent.getAttribute("aria-label").includes("green step 1")&&mark.getAttribute("aria-hidden")==="true",id+" loses the accessible step label");
        assert(id==="sheet" ? spent.getAttribute("aria-pressed")==="true" : spent.getAttribute("aria-label").endsWith(", marked"),id+" loses the accessible spent state");
        assert(card.querySelectorAll(".scrpg-scene-splash-space").length===30&&card.scrollWidth<=card.clientWidth+1,id+" needs room for 30 cells");
    }
}

test("Scene and posted chat splash paint claws over spent numbers without losing the accessible state",{skip:!app||!browser,timeout:13000},async()=>{
    const hb=createRequire(join(app,"package.json"))("handlebars").create();
    hb.registerHelper({localize:k=>k.split(".").at(-1),eq:(a,b)=>a===b,scrpgSelected:(a,b)=>a===b?"selected":"",scrpgDieLabel:rating=>rating});
    for(const name of ["scene-tracker-splash","planning-difficulty","encounter-roster"]){
        const path=`templates/partials/${name}.hbs`;
        hb.registerPartial("systems/scrpg/"+path,await read(path));
    }
    const system={greenSpace:{setting:10,current:10},yellowSpace:{setting:10,current:1},redSpace:{setting:10,current:0}};
    const bands=sceneTrackerBands(system);
    const sheet=hb.compile(await read("templates/sheets/scene-sheet.hbs"))({actor:{name:"Test Scene",system},sceneTracker:bands,editable:true});
    const chat=hb.compile(await read("templates/chat/scenestatus.hbs"))({bands});
    const css=[pathToFileURL(join(app,"public","css","foundry2.css")).href,
        ...JSON.parse(await read("system.json")).styles.map(path=>new URL(path,repo).href)]
        .map(url=>`<link rel="stylesheet" href="${url}">`).join("");
    const dir=await mkdtemp(join(tmpdir(),"scrpg-scene-splash-"));
    try{
        for(const theme of ["theme-light","theme-dark"]){
            const file=join(dir,theme+".html");
            await writeFile(file,`<!doctype html>${css}<body class="${theme}">
                <article id="sheet" class="SCRPG sheet actor" style="width:660px">${sheet}</article>
                <article id="chat" style="width:218px">${chat}</article><output>RUNNING</output>
                <script>window.onload=()=>{try{(${checkSplash.toString()})();document.querySelector("output").textContent="OK";}
                catch(e){document.querySelector("output").textContent=e.message;}};</script></body>`);
            const {stdout}=await promisify(execFile)(browser,["--headless","--disable-gpu","--allow-file-access-from-files","--no-first-run","--dump-dom",pathToFileURL(file).href],{timeout:5500});
            assert.equal(stdout.match(/<output>([^<]*)<\/output>/)?.[1],"OK",theme);
        }
    }finally{await rm(dir,{recursive:true,force:true});}
});
