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
        gte:(a,b)=>a>=b, checked:value=>value ? "checked" : "",
        multiple:(count,options)=>Array.from({length:count},(_,i)=>options.fn({}, {data:{...options.data,index:i+1}})).join(""),
        color(options){return options.fn(this).replace(/\d+$/, "");},
        getAbilitiesEnabledFromStatusClass:mode=>mode==="red1" ? "--scrpg-muted-ability-paper: #eedfe1; background-color: var(--scrpg-muted-ability-paper);" : "",
        getLocalizeAbilityTypeTooltip:type=>type,getLocalizeAbilityTypeDescription:type=>type,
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
        panels:Object.fromEntries(await Promise.all(["green","yellow1","red1"].map(async mode=>{
            const mods=handlebars.compile(await template("mod"));
            const abilities=handlebars.compile(await template("abilitiestable"));
            const context={mode,editable:true,heroSheetStyled:true,heroSheetLayout:"book",bookCanEdit:true,bookAbilityBlanks:{[mode]:[1,2]},
                actor:{type:"hero",system:{modeName:{yellow1:"Wraith",red1:"Overdrive"}},
                    mod:[{_id:"bonus",name:"Clear View",system:{named:true,selected:true,value:2}},{_id:"penalty",system:{value:-1}}],
                    ability:[{_id:mode,name:"Sample Ability",system:{aux:mode,type:"A",gameText:"<p>Attack a target. This long book-style rules text should stay readable.</p>"}}]}};
            return [mode,{mods:mods(context),abilities:abilities(context)}];
        })))
    };
}

test("shared vitals templates keep personal health band distinct from effective Status including a civilian die and Out",
    {skip:!app},async()=>{
    const fixtures=await renderFixtures();
    const expected={powers:["green","red"],aux:["yellow","red"],beta:["yellow","yellow"],out:[],classic:["red","red"],dividedBeta:["green","yellow"]};
    for(const [key,[band,status]] of Object.entries(expected)){
        const html=fixtures[key];
        const matches=(attribute)=>[...html.matchAll(new RegExp(attribute+'="([^"]+)"',"g"))].map(m=>m[1]);
        assert.deepEqual(matches("data-current-health-band"),band ? [band] : [],key);
        assert.deepEqual(matches("data-effective-status"),status ? [status] : [],key);
    }
    assert.match(fixtures.powers,/data-effective-status="red" aria-current="true"[^>]*>[\s\S]*?d10<\/span>/);
    assert.match(fixtures.aux,/data-effective-status="red" aria-current="true"[^>]*>d8<\/span>/);
    assert.match(fixtures.dividedBeta,/data-effective-status="yellow" aria-current="true"[^>]*>\s*d6\s*<\/div>/);
    assert.match(fixtures.classic,/name="system.statusDie.red" data-effective-status="red"/);
});

test("Chromium paints distinct vitals and scoped comic print on rendered light Powers and dark Auxiliary panels",
    {skip:!app||!browser,timeout:18000},async()=>{
    const fixtures=await renderFixtures();
    const manifest=JSON.parse(await read("system.json"));
    const foundryCss=pathToFileURL(join(app,"public","css","foundry2.css")).href;
    const css=`<link rel="stylesheet" href="${foundryCss}">`+manifest.styles.map(path=>'<link rel="stylesheet" href="'+new URL(path,repo).href+'">').join("");
    const wrap=(id,html,layout,parent)=>`<main id="${id}" class="SCRPG sheet actor application"><form class="${layout}"><div class="${parent}">${html}</div></form></main>`;
    const {panels}=fixtures;
    const shared=(panel)=>`<div class="scrpg-combat-mods">${panel.mods}</div><div class="scrpg-combat-abilities">${panel.abilities}</div>`;
    const auxModes=["yellow1","red1"].map(mode=>`<div class="scrpg-book-aux"><section class="scrpg-aux-mode scrpg-aux-mode-${mode.slice(0,-1)}"><div class="scrpg-aux-abilities"><h4>Abilities</h4>${panels[mode].abilities}</div></section></div>`).join("");
    const rendered=
        wrap("powers",fixtures.powers+shared(panels.green),"scrpg-hero-layout scrpg-hero-book","tab powerabilities active")
        +wrap("aux",`<section class="scrpg-hero-aux-combat">${fixtures.aux+shared(panels.yellow1)+auxModes}</section>`,"scrpg-hero-layout scrpg-hero-book","tab auxiliary active")
        +wrap("out",fixtures.out,"scrpg-hero-layout scrpg-hero-book","tab powerabilities active")
        +wrap("beta",fixtures.beta,"scrpg-hero-layout scrpg-hero-beta","tab powerabilities active");
    const html='<!doctype html>'+css+'<style>main.application{container: scrpg-hero / inline-size; width:760px; height:auto; position:relative}main#aux{width:540px}</style>'+rendered+
        '<output id=result>RUNNING</output><script>window.onload=()=>{const fail=[];'
        +'for(const id of ["powers","aux","beta"]){const root=document.getElementById(id);const h=root.querySelector("[data-current-health-band]"),s=root.querySelector("[data-effective-status]");'
        +'const h0=root.querySelector(".scrpg-health-range:not([data-current-health-band])");'
        +'if(getComputedStyle(h,"::before").transform==="none"||getComputedStyle(h0,"::before").transform!=="none")fail.push(id+" incorrect burst");'
        +'if(getComputedStyle(s).boxShadow==="none"||!getComputedStyle(s).getPropertyValue("--scrpg-status-glow"))fail.push(id+" no glow");'
        +'if(!h.getBoundingClientRect().width||!s.getBoundingClientRect().width)fail.push(id+" hidden");'
        +'const style=(selector,pseudo)=>getComputedStyle(root.querySelector(selector),pseudo);'
        +'if(!style(".scrpg-health-range",id==="beta"?"::after":"::before").backgroundImage.includes("radial-gradient"))fail.push(id+" no health print");'
        +'if(!getComputedStyle(s).backgroundImage.includes("radial-gradient"))fail.push(id+" no die print");'
        +'if(style(".scrpg-health-range.green-status-background",id==="beta"?"::after":"::before").backgroundImage===style(".scrpg-health-range.red-status-background",id==="beta"?"::after":"::before").backgroundImage)fail.push(id+" status palette lost");'
        +'if(id!=="beta"){'
        +'const head=style(".mods th:nth-child(2)"),book=style(".ability-item [data-scrpg-inline-dice]"),val=style(".scrpg-mod-chip-value");'
        +'if(!head.fontFamily.includes("Bangers")||!val.fontFamily.includes("Bangers")||!style(".mod-link h3").fontFamily.includes("Bangers"))fail.push(id+" missing comic letters");'
        +'if(head.backgroundImage===style(".mods th:nth-child(3)").backgroundImage)fail.push(id+" bonus and penalty same color");'
        +'const card=style(".ability-table");'
        +'if(!card.backgroundImage.includes("radial-gradient")||!card.backgroundImage.includes("to right")||book.fontFamily.includes("Bangers")||book.color!=="rgb(39, 35, 42)")fail.push(id+" unreadable ability rules or missing shared fade");'
        +'for(const sample of root.querySelectorAll(".ability-title,.ability-item,.scrpg-book-ability-blank")){const row=getComputedStyle(sample);if(row.backgroundImage!=="none"||row.backgroundColor!=="rgba(0, 0, 0, 0)")fail.push(id+" print interrupted at row");}'
        +'for(const heading of [".scrpg-book-status-title",".scrpg-book-health-title"]){if(!style(heading).backgroundImage.includes("to right")||!style(heading).backgroundImage.includes("radial-gradient"))fail.push(id+" missing status and health heading fade");}'
        +'if(style(".mod-item[aria-pressed=true].green-abilities").outlineStyle!=="solid"||!root.querySelector(".add-ability").offsetWidth)fail.push(id+" selection or controls lost");'
        +'if(id==="aux"&&(style(".scrpg-aux-mode-yellow .ability-table").backgroundImage===style(".scrpg-aux-mode-red .ability-table").backgroundImage||!style(".scrpg-aux-mode-red h4").backgroundImage.includes("radial-gradient")))fail.push(id+" in-frame print missing");}'
        +'if(id==="aux"&&(!style(".scrpg-aux-mode-red .ability-table").backgroundImage.includes("radial-gradient")||style(".scrpg-aux-mode-red .ability-table").backgroundColor!=="rgb(238, 223, 225)"))fail.push(id+" muted tier lost print or muted tint");'
        +'if(id==="aux"&&(style(".red-abilities .scrpg-tier-title").color!=="rgb(0, 0, 0)"||!style(".red-abilities .scrpg-tier-title").backgroundImage.includes("radial-gradient")||style(".red-abilities .ability-item-child:nth-child(2)").color!=="rgb(0, 0, 0)"))fail.push(id+" Red headings lose black ink or quiet print");'
        +'}'
        +'if(document.querySelector("#out [aria-current=true]"))fail.push("Out incorrectly highlighted");'
        +'document.getElementById("result").textContent=fail.join("; ")||"OK";};</script>';
    const dir=await mkdtemp(join(tmpdir(),"scrpg-vitals-"));
    try{
        for(const theme of ["theme-light","theme-dark"]){
            const file=join(dir,theme+".html");
            await writeFile(file,html.replace(rendered,`<body class="${theme}">${rendered}`));
            const {stdout}=await promisify(execFile)(browser,["--headless","--disable-gpu","--no-first-run","--dump-dom","--virtual-time-budget=5000",pathToFileURL(file).href],{timeout:7500});
            assert.equal(stdout.match(/<output id="result">([^<]*)<\/output>/)?.[1],"OK",theme);
        }
    }finally{await rm(dir,{recursive:true,force:true});}
});
