import assert from "node:assert/strict";
import {readFile, writeFile, mkdtemp, rm} from "node:fs/promises";
import {createRequire} from "node:module";
import {execFile} from "node:child_process";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {promisify} from "node:util";
import {test} from "node:test";
import {sceneStatusUpdate} from "../module/scene.js";

const app=process.env.FOUNDRY_APP_ROOT, browser=process.env.SCRPG_CHROMIUM_PATH;
const repo=new URL("../",import.meta.url);
const read=(p)=>readFile(new URL(p,repo),"utf8");
async function renderFixtures() {
    const handlebars=createRequire(join(app,"package.json"))("handlebars").create();
    handlebars.registerHelper({
        eq:(a,b)=>a===b, gt:(a,b)=>a>b, lte:(a,b)=>a<=b, not:a=>!a,
        and:(...a)=>a.slice(0,-1).every(Boolean),or:(...a)=>a.slice(0,-1).some(Boolean),
        localize:key=>key.split(".").at(-1), scrpgDieLabel:rating=>rating, selectOptions:()=>"",
    });
    const template=name=>read("templates/partials/"+name+".hbs");
    for(const name of ["book-die-picker","hero-health-range","hero-status-current"]) {
        handlebars.registerPartial("systems/scrpg/templates/partials/"+name+".hbs",await template(name));
    }
    const book=handlebars.compile(await template("book-roll-grid"));
    const beta=handlebars.compile(await template("hero-status-dice"));
    const labels=["green","yellow","red"];
    const spread=(health,scene,options={})=>{
        const statusDie={green:"d6",yellow:"d8",red:"d10",civilianGreen:"d4",civilianYellow:"d6",civilianRed:"d8"};
        const system={wounds:{max:30,value:health},health:{greenLow:23,yellowHigh:22,yellowLow:12,redHigh:11,redLow:1},
            statusDie,scene,poweredMode:!options.civilian,dividedStatus:!!options.civilian,civilianMode:!!options.civilian};
        system.thirdDieName=sceneStatusUpdate(system,scene)["system.thirdDieName"];
        const context={actor:{system},heroSheetStyled:!options.classic,heroCanEditVital:true,bookCanEdit:!options.civilian,
            bookStatusDice:labels.map(zone=>({zone,label:zone,rating:statusDie[options.civilian ? "civilian"+zone[0].toUpperCase()+zone.slice(1) : zone]}))};
        return (options.beta||options.classic?beta:book)(context);
    };
    return {
        powers:spread(25,"red"),aux:spread(16,"red",{civilian:true}),
        beta:spread(16,"green",{beta:true}),out:spread(0,"red"),
        classic:spread(2,"green",{classic:true}),dividedBeta:spread(25,"yellow",{civilian:true,beta:true}),
    };
}

test("shared vitals templates keep personal health band distinct from effective Status including a civilian die and Out",
    {skip:!app},async()=>{
    const fixtures=await renderFixtures();
    const expected={powers:["green","red"],aux:["yellow","red"],beta:["yellow","yellow"],out:[],classic:["red","red"],dividedBeta:["green","yellow"]};
    for(const [key,html] of Object.entries(fixtures)){
        const [band,status]=expected[key];
        const matches=(attribute)=>[...html.matchAll(new RegExp(attribute+'="([^"]+)"',"g"))].map(m=>m[1]);
        assert.deepEqual(matches("data-current-health-band"),band ? [band] : [],key);
        assert.deepEqual(matches("data-effective-status"),status ? [status] : [],key);
    }
    assert.match(fixtures.powers,/data-effective-status="red" aria-current="true"[^>]*>[\s\S]*?d10<\/span>/);
    assert.match(fixtures.aux,/data-effective-status="red" aria-current="true"[^>]*>d8<\/span>/);
    assert.match(fixtures.dividedBeta,/data-effective-status="yellow" aria-current="true"[^>]*>\s*d6\s*<\/div>/);
    assert.match(fixtures.classic,/name="system.statusDie.red" data-effective-status="red"/);
});

test("Chromium paints the larger burst and glow on rendered Powers and Auxiliary vitals without recoloring adjacent rows",
    {skip:!app||!browser,timeout:18000},async()=>{
    const fixtures=await renderFixtures();
    const manifest=JSON.parse(await read("system.json"));
    const css=manifest.styles.map(path=>'<link rel="stylesheet" href="'+new URL(path,repo).href+'">').join("");
    const wrap=(id,html,layout,parent)=>`<main id="${id}" class="SCRPG sheet actor"><form class="${layout}"><div class="${parent}">${html}</div></form></main>`;
    const rendered=
        wrap("powers",fixtures.powers,"scrpg-hero-layout scrpg-hero-book","tab powerabilities active")
        +wrap("aux",fixtures.aux,"scrpg-hero-layout scrpg-hero-book","scrpg-hero-aux-combat")
        +wrap("out",fixtures.out,"scrpg-hero-layout scrpg-hero-book","tab powerabilities active")
        +wrap("beta",fixtures.beta,"scrpg-hero-layout scrpg-hero-beta","tab powerabilities active");
    const html='<!doctype html>'+css+'<style>main{container: scrpg-hero / inline-size; width:760px; position:relative; color-scheme:light}#aux,#beta{color-scheme:dark;background:#1c1b23}#aux{width:540px}</style>'+rendered+
        '<output id=result>RUNNING</output><script>window.onload=()=>{const fail=[];'
        +'for(const id of ["powers","aux","beta"]){const root=document.getElementById(id);const h=root.querySelector("[data-current-health-band]"),s=root.querySelector("[data-effective-status]");'
        +'const h0=root.querySelector(".scrpg-health-range:not([data-current-health-band])");'
        +'if(getComputedStyle(h,"::before").transform==="none"||getComputedStyle(h0,"::before").transform!=="none")fail.push(id+" incorrect burst");'
        +'if(getComputedStyle(s).boxShadow==="none"||!getComputedStyle(s).getPropertyValue("--scrpg-status-glow"))fail.push(id+" no glow");'
        +'if(!h.getBoundingClientRect().width||!s.getBoundingClientRect().width)fail.push(id+" hidden");}'
        +'if(document.querySelector("#out [aria-current=true]"))fail.push("Out incorrectly highlighted");'
        +'document.getElementById("result").textContent=fail.join("; ")||"OK";};</script>';
    const dir=await mkdtemp(join(tmpdir(),"scrpg-vitals-"));
    try{
        const file=join(dir,"fixture.html");
        await writeFile(file,html);
        const {stdout}=await promisify(execFile)(browser,["--headless","--disable-gpu","--no-first-run","--dump-dom","--virtual-time-budget=5000",pathToFileURL(file).href],{timeout:14000});
        assert.equal(stdout.match(/<output id="result">([^<]*)<\/output>/)?.[1],"OK");
    }finally{await rm(dir,{recursive:true,force:true});}
});
