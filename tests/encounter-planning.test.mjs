import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile,writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {sceneQuickReference,sceneTurnTransition,addEncounterLink,encounterGroups} from "../module/encounter-planning.js";
import {createDataModels} from "../module/data/models.js";
import {campaignCategory} from "../module/campaign-journal.js";

const root=process.env.FOUNDRY_APP_ROOT;
const mock=(type,name,documentName="Actor",visible=true)=>({
    type,name,documentName,uuid:documentName+"."+name.replaceAll(" ",""),testUserPermission:()=>visible
});

test("the Scene guide matches the dice and counts on Core p. 186, without changing duration",()=>{
    const e=sceneQuickReference("easy",5),m=sceneQuickReference("moderate",5),d=sceneQuickReference("difficult",5);
    assert.deepEqual([e.minionDie,m.minionDie,d.minionDie],["d6","d8","d10"]);
    assert.deepEqual([e.lieutenantDie,m.lieutenantDie,d.lieutenantDie],["d8","d10","d12"]);
    assert.equal(e.heroCount,5);assert.equal(e.lieutenantCount,3);
    assert.equal(m.environment,"Standard");assert.equal(d.environment,"Hostile");
    assert.deepEqual(sceneQuickReference("unknown",5),e);
});

test("scenes link reusable Actors and Adventures can link independent challenges and maps",async()=>{
    const scene=mock("scene","The Docks"),challenge=mock("challenge","A Burning Crane"),
        villain=mock("villain","The Harbormaster"),env=mock("environment","Floodwaters"),
        map=mock("map","Docks Map","Scene"),adventure=mock("adventure","Storm Warning");
    let links=addEncounterLink("scene",[],challenge,"Challenges");
    assert.deepEqual(links,[{uuid:challenge.uuid,count:1}]);
    assert.equal(addEncounterLink("scene",links,challenge,"Challenges"),null);
    assert.equal(addEncounterLink("scene",links,villain,"Minions"),null);
    links=addEncounterLink("scene",links,env,"Environments");
    scene.system={encounterLinks:links};
    const groups=await encounterGroups(scene,async uuid=>[challenge,env].find(doc=>doc.uuid===uuid),{});
    assert.equal(groups.find(group=>group.title==="Challenges").entries[0].name,challenge.name);
    let direct=addEncounterLink("adventure",[],villain,"Villains");
    direct=addEncounterLink("adventure",direct,challenge,"Challenges");
    direct=addEncounterLink("adventure",direct,map,"Foundry Scenes");
    assert.equal(direct.length,3);
    assert.deepEqual([campaignCategory(adventure),campaignCategory(challenge)],["Adventures","Challenges"]);
});

test("initiative hand-off makes one available participant active and marks the previous one done",()=>{
    const entries=["one","two","three"].map(id=>({id,type:"initiativeActor",system:{acted:id==="three"}}));
    assert.deepEqual(sceneTurnTransition(entries,"","one"),{activeId:"one",done:null});
    assert.deepEqual(sceneTurnTransition(entries,"one","two"),{activeId:"two",done:"one"});
    assert.equal(sceneTurnTransition(entries,"one","one"),null);
    assert.equal(sceneTurnTransition(entries,"one","three"),null);
});

test("real Foundry schemas persist scene roster, challenges, and adventure journal references",{skip:!root},async()=>{
    const core=await import(pathToFileURL(join(root,"common/server.mjs")).href);
    const {Actor}=createDataModels(core);
    const scene=new Actor.scene({difficulty:"difficult",heroCount:5,encounterLinks:[{uuid:"Actor.test",count:3}]},{strict:true});
    assert.equal(scene.greenSpace.setting,2);
    assert.deepEqual(scene.toObject().encounterLinks,[{uuid:"Actor.test",count:3}]);
    const challenge=new Actor.challenge({difficulty:"moderate",objective:"Hold the bridge",requiredSuccesses:3,successes:2},{strict:true});
    assert.equal(new Actor.challenge(challenge.toObject(),{strict:true}).successes,2);
    const adventure=new Actor.adventure({journalUuid:"JournalEntry.one",summary:"Follow the courier."},{strict:true});
    assert.equal(adventure.toObject().journalUuid,"JournalEntry.one");
});

test("Scene and Adventure templates render linked sections and the selected difficulty",{skip:!root},async()=>{
    const require=createRequire(join(root,"package.json"));
    const hb=require("handlebars").create();
    hb.registerHelper("eq",(a,b)=>a===b);
    hb.registerHelper("gte",(a,b)=>a>=b);
    hb.registerHelper("scrpgSelected",(a,b)=>a===b?"selected":"");
    hb.registerHelper("scrpgDieLabel",value=>new hb.SafeString('<span class="scrpg-polymath-die" data-die="'+value+'">'+value+'</span>'));
    hb.registerHelper("multiple",function(count,options){
        return Array.from({length:Number(count)},(_,i)=>options.fn(i,{data:{...options.data,index:i+1}})).join("");
    });
    const template=async name=>readFile(new URL("../templates/"+name,import.meta.url),"utf8");
    hb.registerPartial("systems/scrpg/templates/partials/encounter-roster.hbs",await template("partials/encounter-roster.hbs"));
    hb.registerPartial("systems/scrpg/templates/partials/planning-difficulty.hbs",await template("partials/planning-difficulty.hbs"));
    const renderScene=hb.compile(await template("sheets/scene-sheet.hbs"));
    const renderAdventure=hb.compile(await template("sheets/adventure-planner.hbs"));
    const arena=mock("scene","Storm at the Viaduct");
    const docs=[mock("challenge","Open the floodgate"),mock("singleMinion","Mirror Construct"),mock("lieutenant","Brass Captain"),
        mock("villain","Glass Regent"),mock("environment","Rising Water")];
    arena.system={difficulty:"moderate",heroCount:5,description:"The heroes reach the viaduct as the floodwater rises. One route remains open.",
        options:false,greenSpace:{setting:2,current:2},yellowSpace:{setting:4,current:1},redSpace:{setting:2,current:0},
        activeInitiativeId:"hero",encounterLinks:docs.map(actor=>({uuid:actor.uuid,count:actor.type==="singleMinion"?5:1}))};
    arena.initiativeActor=[{_id:"hero",name:"Beacon",system:{acted:false}},{_id:"villain",name:"Glass Regent",system:{acted:false}},
        {_id:"environment",name:"Rising Water",system:{acted:true}}];
    const resolve=async uuid=>[...docs,arena].find(actor=>actor.uuid===uuid);
    const scene=renderScene({actor:arena,sceneDifficulty:"moderate",sceneGuide:sceneQuickReference("moderate",5),
        roster:await encounterGroups(arena,resolve,{}),activeTurn:"Beacon",editable:true,gm:true});
    assert.match(scene,/data-difficulty="moderate"/);
    assert.match(scene,/data-value="moderate"[\s\S]*scrpg-difficulty-badge" aria-hidden="true">Moderate/);
    assert.match(scene,/<option value="moderate" selected>/);
    assert.equal([...scene.matchAll(/class="set-scene"/g)].length,8);
    assert.match(scene,/data-color="green" data-num="1"/);
    assert.match(scene,/data-handoff-turn="villain"/);
    assert.match(scene,/Challenges[\s\S]*Open the floodgate[\s\S]*Minions[\s\S]*Mirror Construct[\s\S]*Environments[\s\S]*Rising Water/);
    assert.match(scene,/data-die="d8"/);
    const adventure=mock("adventure","The Glass War");
    adventure.system={summary:"Find out who opened the floodgate.",journalUuid:"JournalEntry.test",
        encounterLinks:[{uuid:arena.uuid,count:1},{uuid:docs[0].uuid,count:1},{uuid:docs[3].uuid,count:1}]};
    const adventureMarkup=renderAdventure({actor:adventure,plan:adventure.system,roster:await encounterGroups(adventure,resolve,{}),editable:true,gm:true});
    assert.match(adventureMarkup,/Open Adventure Pages[\s\S]*Scene Actors[\s\S]*Storm at the Viaduct[\s\S]*Open the floodgate/);
    if (process.env.SCRPG_SCENE_PREVIEW) {
        const css=["hero-book-lettering.css","fonts/polymath/polymath.css","encounter-planning.css"]
            .map(name=>'<link rel="stylesheet" href="'+new URL("../dist/"+name,import.meta.url).href+'">').join("");
        await writeFile(process.env.SCRPG_SCENE_PREVIEW,'<!DOCTYPE html><meta charset="utf-8">'+css+
            '<style>*{box-sizing:border-box}body{margin:0;background:#342b35;font:14px system-ui}main{width:min(96%,820px);margin:16px auto}textarea,input,button,select{font:inherit;padding:.2rem}</style><main class="SCRPG">'+scene+'</main>');
    }
});
