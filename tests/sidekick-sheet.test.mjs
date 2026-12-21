import assert from "node:assert/strict";
import {readFile,readdir,mkdtemp,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {pathToFileURL} from "node:url";
import {promisify} from "node:util";
import {execFile} from "node:child_process";
import {createRequire} from "node:module";
import {join} from "node:path";
import {test} from "node:test";
import {MODEL_DEFAULTS} from "../module/data/definitions.js";
import {SCRPG} from "../module/config.js";
import {registerActorAutoSort} from "../module/actor-auto-sort.js";
import {VALID_NPC_ITEMS} from "../module/npcs/rules.js";

const rollCalls=[];
const appRoot=process.env.FOUNDRY_APP_ROOT;
const href=name=>new URL(`../${name}`,import.meta.url);
globalThis.game={user:{id:"u",isGM:true}};
globalThis.CONFIG={SCRPG};
globalThis.foundry={
    appv1:{sheets:{ActorSheet:class {
        constructor(actor){this.actor=actor;this.isEditable=actor.isOwner;}
        async getData(){return {actor:this.actor};}
        async _updateObject(event,data){return this.actor.update(data);}
    },ItemSheet:class{}}},
    applications:{api:{HandlebarsApplicationMixin:B=>B,DialogV2:{confirm:async()=>true}},sheets:{ItemSheetV2:class{}},
        ux:{TextEditor:{implementation:{enrichHTML:async text=>text}}}},
    utils:{fromUuid:async()=>null, escapeHTML:x=>x},
    dice:{Roll:class { constructor(formula){this.formula=formula;} async evaluate(){return this;} async toMessage(data){rollCalls.push({formula:this.formula,...data});} }},
    documents:{ChatMessage:{getSpeaker:({actor})=>({actor:actor.id})}}
};
globalThis.ui={notifications:{warn(){}}};
const {SCRPGSidekickSheet,SCRPGMinionSheet}=await import("../module/sheets/SCRPGNPCSheets.js");

function actorFixture(type="sidekick") {
    const system=structuredClone(MODEL_DEFAULTS.Actor[type]);
    const updates=[];
    const items=[{id:"a",type:"ability",name:"Daring Rescue",system:{type:"A",gameText:"Act now."},getFlag(){}}];
    items.get=id=>items.find(row=>row.id===id);
    const actor={id:"a",type,name:"Sidekick Joe",img:"portrait.svg",prototypeToken:{texture:{src:"token.svg"}},isOwner:true,system,items,updates,
        async update(values){updates.push(values);for(const [key,v] of Object.entries(values))if(key.startsWith("system."))system[key.slice(7)]=v;}};
    return actor;
}

test("registered Sidekick model, manifest, item rules and normal Actor-folder route",async()=>{
    const manifest=JSON.parse(await readFile(href("system.json"),"utf8"));
    assert.ok(manifest.documentTypes.Actor.sidekick);
    const bootstrap=await readFile(href("SCRPG.js"),"utf8");
    assert.match(bootstrap,/registerSheet\(Actor, "SCRPG", SCRPGSidekickSheet, \{\s*types: \["sidekick"\]/);
    const sys=MODEL_DEFAULTS.Actor.sidekick;
    assert.equal(sys.heroUuid,"");assert.equal(sys.appearance,"");assert.equal(sys.active,false);assert.equal(sys.knockedOut,false);
    assert.equal(sys.startingDie,"d6");assert.equal(sys.dieType,"d6");assert.ok(!("commandedAction" in sys));assert.ok(VALID_NPC_ITEMS.sidekick.includes("ability"));
    let createActor;
    const actor=actorFixture();actor.canUserModify=()=>true;
    const matches=[],folders=[];
    folders.get=id=>folders.find(row=>row.id===id);
    const Folder={canUserCreate:()=>true,create:async ({name,type})=>{matches.push(name);const row={id:"sidekicks",name,type};folders.push(row);return row;}};
    registerActorAutoSort({hooks:{on:(event,cb)=>{assert.equal(event,"createActor");createActor=cb}},world:{user:game.user,actors:new Map([[actor.id,actor]]),folders},Folder});
    await createActor(actor,{},game.user.id);
    assert.deepEqual(matches,["Sidekicks"]);
    assert.deepEqual(actor.updates,[{folder:"sidekicks"}]);
});

test("native action routing gates rolls and maintains KO, starting die and GM recovery",async()=>{
    const actor=actorFixture(), sheet=new SCRPGSidekickSheet(actor);
    assert.deepEqual(sheet.allowedActions,["Attack","Boost","Hinder","Defend","Overcome","Recover"]);
    assert.equal((await sheet.getData({})).combatCanRoll,false);
    await sheet.rollSidekickAction("Recover");assert.equal(rollCalls.length,0);
    actor.system.active=true;
    await sheet.rollSidekickAction("Recover");await sheet.rollSidekickAbility("a");await sheet.rollSidekickAction("Invalid");
    assert.equal(rollCalls.length,2);assert.equal(rollCalls[0].flavor,"Recover");assert.equal(rollCalls[1].flavor,"Daring Rescue");
    await sheet.handleNPCAction("sidekick-ko",{});assert.equal(actor.system.knockedOut,true);assert.equal(actor.system.active,false);
    await sheet._updateObject({}, {"system.active":true,"system.knockedOut":false});
    assert.equal(actor.system.knockedOut,true);assert.equal(actor.system.active,false);
    actor.system.active=true;await sheet.rollSidekickAbility("a");assert.equal(rollCalls.length,2);assert.equal((await sheet.getData({})).combatCanRoll,false);
    game.user.isGM=false;
    await sheet.restoreSidekickAtIssueStart();assert.equal(actor.system.knockedOut,true);
    game.user.isGM=true;
    actor.system.startingDie="d8";
    await sheet.handleNPCAction("sidekick-restore",{});assert.equal(actor.system.knockedOut,false);assert.equal(actor.system.active,false);assert.equal(actor.system.dieType,"d8");
    actor.system.dieType="d4";
    for(const expected of ["d6","d8","d8"]) {await sheet.handleNPCAction("sidekick-scene-recovery",{});assert.equal(actor.system.dieType,expected);}
    const minion=actorFixture("singleMinion");minion.system.commandedAction="Attack";
    assert.deepEqual(new SCRPGMinionSheet(minion).allowedActions,["Attack"]);
});

test("v14 Handlebars renders Sidekick Overview and Combat through the real sheet template",{skip:!appRoot},async()=>{
    const hb=createRequire(join(appRoot,"package.json"))("handlebars").create();
    hb.registerHelper("eq",(a,b)=>a===b);hb.registerHelper("scrpgDieLabel",d=>d);hb.registerHelper("checked",v=>v?"checked":"");
    for(const name of await readdir(href("templates/partials/")))hb.registerPartial(`systems/scrpg/templates/partials/${name}`,await readFile(href(`templates/partials/${name}`),"utf8"));
    const sheet=new SCRPGSidekickSheet(actorFixture());
    const template=hb.compile(await readFile(href(sheet.template.replace("systems/scrpg/","")),"utf8"));
    let data=await sheet.getData({});
    assert.equal(data.productNPC,true);assert.equal(data.productMinion,false);assert.equal(data.productLabel,"Sidekick");
    const overview=template(data);assert.match(overview,/name="system.appearance"/);assert.match(overview,/portrait\.svg/);assert.match(overview,/token\.svg/);assert.match(overview,/Daring Rescue/);
    assert.match(overview,/npc-heroic-banner/);assert.match(overview,/Minion Forms/);
    const formData={name:"Glowing Scarf",type:"minionForm",system:{description:"<p>Illuminate the stair.</p>",bonus:"one"}};
    const form={...formData,id:"source",uuid:"Item.source",
        toObject:()=>structuredClone(formData),testUserPermission:()=>true,getFlag:()=>null};
    foundry.documents.Item={implementation:{fromDropData:async()=>form}};
    sheet.actor.canUserModify=()=>true;
    const formCopies=[];
    sheet.actor.createEmbeddedDocuments=async (type,docs)=>{
        assert.equal(type,"Item");
        const copies=docs.map(doc=>({...doc,id:"form-copy",getFlag:(scope,key)=>doc.flags[scope][key]}));
        formCopies.push(...copies);sheet.actor.items.push(...copies);
        return copies;
    };
    assert.equal((await sheet._onDropItem({},{}))?.name,form.name);
    assert.equal((await sheet._onDropItem({},{}))?.name,form.name);
    assert.equal(formCopies.length,1);
    assert.match(template(await sheet.getData({})),/Minion Forms[\s\S]*Glowing Scarf[\s\S]*Illuminate the stair/);
    assert.equal(sheet.actor.system.dieType,"d6");
    assert.equal(sheet.actor.system.active,false);
    sheet.actor.system.active=true;
    data=await sheet.getData({});
    const combat=template({...data,productBack:true});
    assert.equal((combat.match(/data-npc-action="roll-action"/g)??[]).length,6);assert.match(combat,/data-action-name="Recover"/);
    assert.doesNotMatch(combat,/name="system.commandedAction"|name="system.knockedOut"/);
    sheet.actor.system.knockedOut=true;
    assert.doesNotMatch(template({...await sheet.getData({}),productBack:true}),/data-npc-action="roll-(action|ability)"/);
});

test("Sidekick combat keeps its bold headers but quiets halftone under small controls",
    {skip:!appRoot||!process.env.SCRPG_CHROMIUM_PATH,timeout:10000},async()=>{
    const hb=createRequire(join(appRoot,"package.json"))("handlebars").create();
    hb.registerHelper({eq:(a,b)=>a===b,scrpgDieLabel:d=>d,checked:()=>""});
    for(const name of await readdir(href("templates/partials/")))hb.registerPartial("systems/scrpg/templates/partials/"+name,await readFile(href("templates/partials/"+name),"utf8"));
    const actor=actorFixture();
    actor.system.active=true;
    actor.getFlag=(_scope,key)=>key==="npcCombatChips" ? {self:[{id:"chip",tray:"action",label:"Cover the team",value:2,persistent:true}]} : undefined;
    const sheet=new SCRPGSidekickSheet(actor);
    const markup=hb.compile(await readFile(href(sheet.template.replace("systems/scrpg/","")),"utf8"))({...await sheet.getData({}),productBack:true});
    const manifest=JSON.parse(await readFile(href("system.json"),"utf8"));
    const styles=manifest.styles.map(p=>'<link rel="stylesheet" href="'+href(p).href+'">').join("");
    const html='<!doctype html><meta charset="utf-8">'+styles+'<main class="scrpg-npc" style="width:440px">'+markup+'</main>'+
        '<output id="results">waiting</output><script>addEventListener("load",()=>{'+
        'const style=s=>getComputedStyle(document.querySelector(s));'+
        'const heading=style(".npc-compact-tray h4"),chip=style(".npc-compact-chip"),small=style(".npc-compact-tray h4 small");'+
        'const ok=heading.backgroundImage.includes("radial-gradient")&&heading.fontFamily.includes("Bangers")&&'+
        'chip.backgroundImage.includes("0.64px")&&chip.backgroundImage.includes("radial-gradient")&&'+
        'heading.backgroundImage.includes("0.78px")&&chip.color==="rgb(39, 35, 42)"&&small.backgroundColor!=="rgba(0, 0, 0, 0)";'+
        'document.getElementById("results").textContent=ok?"OK":[heading.backgroundImage,chip.backgroundImage,chip.color,small.backgroundColor].join(";");});</script>';
    const dir=await mkdtemp(join(tmpdir(),"scrpg-sidekick-print-"));
    try{
        const file=join(dir,"fixture.html");
        await writeFile(file,html);
        const {stdout}=await promisify(execFile)(process.env.SCRPG_CHROMIUM_PATH,["--headless","--disable-gpu","--no-first-run",
            "--dump-dom","--virtual-time-budget=4000",pathToFileURL(file).href],{timeout:7500});
        assert.equal(stdout.match(/<output id="results">([^<]*)<\/output>/)?.[1],"OK");
    }finally{await rm(dir,{recursive:true,force:true});}
});
