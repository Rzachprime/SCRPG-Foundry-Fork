import {test} from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFile,mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {execFileSync} from "node:child_process";
import {distinctVillainEntries, villainCreationRow} from "../module/villain-creation-catalog.js";
import {villainUpgradeHealthSummary,villainHealthExtra} from "../module/villain-upgrade-health.js";
import {VILLAIN_STEPS} from "../module/villain-creation-steps.js";
import {applyVillainSelection, bindVillainCreationPanel, villainCreationKind, villainCreationCatalog, villainHealthPatch} from "../module/villain-creation.js";
test("Villain categories exclude Hero traits and private packs", async () => {
 assert.equal(villainCreationKind({type:"principles"}), null);
 assert.equal(villainCreationKind({type:"ability",system:{aux:"hero"}}), null);
 assert.equal(villainCreationKind({type:"ability", flags:{scrpg:{villainGroup:"Upgrade"}}}), "Upgrade");
 globalThis.game={packs:[{visible:false,documentName:"Item",getIndex(){throw Error("private");}}]};
 assert.deepEqual(await villainCreationCatalog(), []);
});
test("selection delegates Health, keeps duplicate names, copies Items and checks permissions", async () => {
 const copied=[],builds=[];
 const sheet={isEditable:true,actor:{isOwner:true,type:"villain",createEmbeddedDocuments:async (_,rows)=>copied.push(...rows)},applyVillainBuild:async data=>builds.push(data)};
 const doc=type=>({type,visible:true,system:{aux:"villain"},toObject:()=>({_id:"source",name:"Same",type,system:{}})});
 await applyVillainSelection(sheet,[doc("villainApproach"),doc("ability"),doc("ability")]);
 assert.equal(builds.length,1); assert.equal(copied.length,2); assert.equal(copied[0]._id,undefined);
 await assert.rejects(applyVillainSelection(sheet,[{...doc("ability"),visible:false}]));
 await assert.rejects(applyVillainSelection(sheet,[doc("villainArchetype"),doc("villainArchetype")]));
 sheet.actor.isOwner=false; assert.equal(await applyVillainSelection(sheet,[doc("ability")]),false);
});

test("native Villain source drop, toolbar and Dossier Browse buttons open the wizard without writing", async () => {
 let opened=0;
 class MockApplication {
    async _prepareContext() {return {};}
    async render() { opened++; return {app:this, context:await this._prepareContext({})}; }
 }
 globalThis.foundry={appv1:{sheets:{ActorSheet:class {get isEditable(){return true;}}}},
    applications:{api:{ApplicationV2:MockApplication,HandlebarsApplicationMixin:base=>base}}};
 globalThis.game={packs:[]};
 const source={uuid:"Item.example",type:"villainApproach",name:"Example",system:{health:20},visible:true,toObject(){return this;}};
 globalThis.Item={implementation:{fromDropData:async()=>source}};
 globalThis.fromUuid=async()=>source;
 globalThis.ui={notifications:{warn(message){throw new Error(message);}}};
 const {SCRPGVillainSheet}=await import("../module/sheets/SCRPGNPCSheets.js");
 const sheet=new SCRPGVillainSheet();
 sheet.actor={id:"Test",isOwner:true,type:"villain",name:"Test",system:{},items:[],
    update(){throw Error("unexpected write");}};
 const loaded=await sheet._onDropItem({},{});
 assert.equal(opened,1);
 assert.equal(loaded.context.step.id,"approach");
 assert.equal(loaded.context.profile.uuid,source.uuid);
 assert.equal(loaded.context.options[0].active,true);
 const archetype=await sheet.handleNPCAction("villain-creation",{dataset:{villainCreationStep:"archetype"}});
 assert.equal(opened,2);
 assert.equal(archetype.app,loaded.app);
 assert.equal(archetype.context.step.id,"archetype");
 assert.equal((await sheet.handleNPCAction("villain-creation",{dataset:{villainCreationStep:"concept"}})).context.step.id,"concept");
 const writes=[];
 sheet.actor.update=async patch=>writes.push(patch);
 await loaded.app.switchStep("approach");
 await loaded.app.apply(source.uuid);
 assert.deepEqual(writes[0],{"system.approach":"Example","system.villainBuild.approachHealth":20});
 await loaded.app.switchStep("health");
 sheet.actor.system.wounds={value:12,max:30};
 const upgrade=(id,name,category)=>({id,name,type:"ability",flags:{scrpg:{villainGroup:"Upgrade",source:"Core Rulebook",category}}});
 sheet.actor.items=[upgrade("a","Villainous Vehicle","Villainous Vehicle"),upgrade("b","Bombard","Villainous Vehicle")];
 assert.equal((await loaded.app.render()).context.upgradeTotal,15);
 const inputs={approachHealth:"20",archetypeHealth:"-5",heroCount:"4"};
 loaded.app.element={querySelector(selector){
    if(selector==="[data-health-extra]") return {value:"5"};
    return selector==="[data-health-fill]" ? {checked:false} : {value:inputs[selector.split("'")[1]]};
 }};
 await loaded.app.saveHealth();
 assert.equal(writes[1]["system.wounds.max"],55);
 assert.equal(writes[1]["system.villainBuild.upgradeHealth"],20);
 assert.equal(writes[1]["flags.scrpg.villainHealthExtra"],5);
 assert.equal(writes[1]["system.wounds.value"],12);
 const template=await readFile(new URL("../templates/sheets/villain-npc.hbs",import.meta.url),"utf8");
 for(const [label,step] of [["Alias","concept"],["Approach","approach"],["Archetype","archetype"],["Status Basis","archetype"]])
    assert.ok(template.includes('data-villain-creation-step="'+step+'" title="Browse '+label+'"'));
});

test("Villain helper exports native Items and compatible named trait and dice drags",async()=>{
 const callbacks=new Map();
 const control=(key,dataset={})=>({dataset,addEventListener:(event,fn)=>callbacks.set(key+":"+event,fn)});
 const item=control("item",{villainDragItem:"Compendium.local.pack.Item.ab"});
 const die=control("die",{villainDieDrag:"d8"});
 const name={value:"Quick Study"};
 const prop={
    "[data-villain-options]":{querySelectorAll:()=>[item]},
    "[data-villain-trait-name]":name,
    "[data-villain-trait-type]":{value:"quality"},
    "[data-villain-drag-trait]":control("trait"),
    "[data-villain-create-trait]":control("add")
 };
 const root={querySelector:s=>prop[s],querySelectorAll:s=>s==="[data-villain-drag-item]"?[item]:[die]};
 const added=[];
 globalThis.ui={notifications:{info(){},warn(){}}};
 const sheet={isEditable:true,actor:{isOwner:true,type:"villain",createEmbeddedDocuments:async(_type,data)=>added.push(...data)}};
 bindVillainCreationPanel(root,sheet);
 const payloads=[];
 const event={dataTransfer:{setData:(type,text)=>{assert.equal(type,"text/plain");payloads.push(JSON.parse(text));}}};
 for(const key of ["item","die","trait"]) callbacks.get(key+":dragstart")(event);
 await callbacks.get("add:click")();
 assert.deepEqual(payloads,[
  {type:"Item",uuid:"Compendium.local.pack.Item.ab"},{type:"scrpgHeroDie",die:"d8"},
  {type:"scrpgHeroTrait",traitType:"quality",name:"Quick Study"}
 ]);
 assert.deepEqual(added,[{type:"quality",name:"Quick Study",system:{dieType:"d4"}}]);
});

test("catalog hides imported copies without merging distinct printed or homebrew options", () => {
 const item=(uuid,page,source,origin)=>villainCreationRow({type:"villainApproach",name:"Same Name",
     flags:{scrpg:{page,source,category:"Approach"}},_stats:{compendiumSource:origin}},uuid);
 const base=item("Compendium.test.approaches.Item.base",210,"Core Rulebook");
 const copy=item("Item.copy",210,"Core Rulebook",base.uuid);
 const imported=item("Item.imported",210,"Sentinel Comics RPG Core Rulebook");
 const variant=item("Compendium.test.approaches.Item.variant",211,"Core Rulebook");
 const custom=item("Item.custom");
 const entries=[base,copy,imported,variant,custom];
 assert.deepEqual(new Set(distinctVillainEntries(entries).map(row=>row.uuid)),new Set([base.uuid,variant.uuid,custom.uuid]));
 assert.deepEqual(new Set(distinctVillainEntries(entries,copy.uuid).map(row=>row.uuid)),new Set([copy.uuid,variant.uuid,custom.uuid]));
});

test("Health adds the four book inputs and does not heal by default",()=>{
 const build={approachHealth:"15",archetypeHealth:"-5",heroCount:"4",upgradeHealth:"10"};
 assert.equal(villainHealthPatch(build,{value:21})["system.wounds.max"],40);
 assert.equal(villainHealthPatch(build,{value:21})["system.wounds.value"],21);
 assert.equal(villainHealthPatch(build,{value:44})["system.wounds.value"],40);
 assert.equal(villainHealthPatch(build,{value:3},true)["system.wounds.value"],40);
 assert.throws(()=>villainHealthPatch({...build,heroCount:""},{value:10}));
});

test("Upgrade Health counts packages once, distinguishes zero from unknown, and removes deleted upgrades",()=>{
 const make=(id,name,flags={},extra={})=>({id,name,type:"ability",system:{aux:"villain"},...extra,
     flags:{scrpg:{villainGroup:"Upgrade",source:"Core Rulebook",...flags}}});
 const rows=[
    make("vehicle","Villainous Vehicle",{category:"Villainous Vehicle"}),
    make("bombard","Bombard",{category:"Villainous Vehicle"}),
    make("shield","Defense Shield",{category:"Defense Shield"}),
    make("repair","Reestablish Shield",{category:"Defense Shield"}),
    make("power","Power Upgrade",{category:"Power Upgrade"}),
    make("quality","Quality Upgrade",{category:"Quality Upgrade"}),
    make("archive","Vampiric Aura",{upgradeHealth:10,upgradePackage:"Drudge: Vampiric Aura"}),
    make("archive-copy","Vampiric Aura",{upgradeHealth:10,upgradePackage:"Drudge: Vampiric Aura"}),
    make("star","Star Field",{source:"Supplement",upgradeHealth:6}),
    make("home","Homebrew",{upgradeHealth:null}),
    make("unknown","Rules saying 40 Health",{upgradeHealth:-10}),
    make("master","Mastery",{villainGroup:"Mastery",upgradeHealth:90})
 ];
 const full=villainUpgradeHealthSummary(rows);
 assert.equal(full.tracked,6);
 assert.equal(full.total,71);
 assert.deepEqual(full.untracked,["Homebrew","Rules saying 40 Health"]);
 assert.equal(villainUpgradeHealthSummary(rows.slice(1)).total,71);
 assert.equal(villainUpgradeHealthSummary(rows.slice(2)).total,56);
 const conflicts=villainUpgradeHealthSummary([...rows,make("conflict","Collision",{upgradeHealth:12,upgradePackage:"Drudge: Vampiric Aura"})]);
 assert.equal(conflicts.total,61);
 assert.ok(conflicts.untracked.includes("Drudge: Vampiric Aura (conflicting values)"));
 assert.equal(villainHealthExtra({system:{villainBuild:{upgradeHealth:20}}},full),0);
 assert.equal(villainHealthExtra({system:{villainBuild:{upgradeHealth:20}}},villainUpgradeHealthSummary([])),20);
 assert.equal(villainHealthExtra({flags:{scrpg:{villainHealthExtra:5}},system:{villainBuild:{upgradeHealth:20}}},villainUpgradeHealthSummary([])),5);
});

const appRoot=process.env.FOUNDRY_APP_ROOT, browser=process.env.SCRPG_CHROMIUM_PATH;
const nativeCss=process.env.SCRPG_FOUNDRY_CSS;
test("wizard renders every step with current native templates and reaches both ends of a long list", {
 skip: !appRoot || !browser || !nativeCss
},async()=>{
 const hb=createRequire(join(appRoot,"package.json"))("handlebars").create();
 hb.registerHelper("eq",(a,b)=>a===b);
 hb.registerHelper("scrpgDieLabel",die=>new hb.SafeString('<span class="scrpg-polymath-die" data-die="'+die+'">'+die+'</span>'));
 const href=file=>new URL("../"+file,import.meta.url);
 const render=hb.compile(await readFile(href("templates/apps/villain-creation.hbs"),"utf8"));
 const options=Array.from({length:75},(_,i)=>({name:"Option "+(i+1),reference:"Core Rulebook",uuid:"Item.x"+i}));
 const profile={name:"Example",uuid:"Item.x0",isTemplate:true,health:15,reference:"Core Rulebook · p. 210",
    assignment:true,powers:["d10","d8","d8","d6"],qualities:["d10","d8","d8"],statuses:[{name:"Red",die:"d10"}]};
 const steps=VILLAIN_STEPS.map(step=>render({
    actorName:"Example Villain",step,options,profile:step.kind ? profile : null,
    tabs:VILLAIN_STEPS.map(row=>({...row,active:row===step})),
    traits:step.id==="approach",concept:step.id==="concept",health:step.id==="health",finish:step.id==="finish",
    build:{heroCount:4},dice:["d4","d6","d8","d10","d12"],system:{dossier:{},wounds:{value:15,max:30}}
 }));
 assert.match(steps[0], /data-note="alias"/);
 assert.match(steps[1], /data-die="d12"/);
 assert.match(steps[2], /data-die="d10"/);
 assert.match(steps[3], /Upgrade Health/);
 assert.match(steps[4], /Villainous Mastery/);
 assert.match(steps[5], /Calculate &amp; Apply Health/);
 assert.match(steps[6], /data-note="appearance"/);
 for(const markup of steps) assert.match(markup, /Core Rulebook for the full character creation rules[\s\S]*not the complete rules\.<\/p>\s*<nav/);
 const heroTemplate=await readFile(href("templates/apps/hero-creation.hbs"),"utf8");
 assert.match(heroTemplate, /Core Rulebook for the full character creation rules[\s\S]*not the complete rules\.<\/p>\s*<nav/);
 const css=[pathToFileURL(nativeCss),...["dist/hero-creation.css","dist/villain-creation.css",
     "dist/fonts/polymath/polymath.css"].map(href)].map(url=>'<link rel="stylesheet" href="'+url.href+'">').join("");
 const dir=await mkdtemp(join(tmpdir(),"scrpg-villain-creation-"));
 try {
    const file=join(dir,"wizard.html");
    await writeFile(file,'<!doctype html><meta charset="utf-8">'+css+
        '<section class="application scrpg-hero-creation scrpg-villain-creation">'+
        '<header class="window-header">Villain Creation</header><section class="window-content">'+steps[1]+
        '</section></section><output id="proof">FAIL</output><script>('+String(checkWizard)+')()</script>');
    const stdout=execFileSync(browser,["--headless","--disable-gpu","--allow-file-access-from-files",
      "--virtual-time-budget=4500","--user-data-dir="+join(dir,"profile"),"--dump-dom",pathToFileURL(file).href],
      {encoding:"utf8",timeout:15000,maxBuffer:2**22,windowsHide:true});
    assert.equal(stdout.match(/<output id="proof">([^<]*)<\/output>/)?.[1],"PASS");
 } finally {await rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:150});}
});

async function checkWizard() {
 await document.fonts.load('25px "SCRPG Polymath"');
 const window=document.querySelector(".application");
 const list=document.querySelector("[data-villain-options]");
 const failures=[];
 for (const theme of ["light","dark"]) {
    document.body.className="theme-"+theme;
    for (const width of [435,850]) {
        window.style.width=width+"px";
        window.style.height="475px";
        list.scrollTop=0;
        const first=list.firstElementChild.querySelector("button");
        const last=list.lastElementChild.querySelector("button");
        if (first.getBoundingClientRect().top < list.getBoundingClientRect().top || !first.textContent.includes("Option 1"))
            failures.push(theme+width+" top");
        list.scrollTop=list.scrollHeight;
        if (list.scrollTop<=0 || last.getBoundingClientRect().bottom > list.getBoundingClientRect().bottom+1)
            failures.push(theme+width+" bottom");
        list.scrollTop=0;
        if (list.scrollTop!==0) failures.push(theme+width+" back to top");
        const icon=document.querySelector("[data-die='d12']");
        if (!getComputedStyle(icon).fontFamily.includes("SCRPG Polymath")) failures.push("font");
    }
 }
 document.querySelector("#proof").textContent=failures.join(",") || "PASS";
}
