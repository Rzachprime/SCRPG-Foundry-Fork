import {sceneTrackerBands,sceneTrackerSelection,sceneTrackerSettings} from "../module/scene-tracker.js";
import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile,writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {sceneQuickReference,sceneTurnTransition,addEncounterLink,encounterGroups} from "../module/encounter-planning.js";
import {createDataModels} from "../module/data/models.js";
import {campaignCategory} from "../module/campaign-journal.js";
import {initiativeEntry, readSceneInitiative} from "../module/scene-initiative.js";
import {doomsdayTurnPatch,isDoomsdayDevice,sceneClockZone} from "../module/doomsday-initiative.js";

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

test("Adventure Scene row can preview and activate separately without unlinking",async()=>{
    globalThis.foundry={appv1:{sheets:{ActorSheet:class{}}}};
    const {bindEncounterRoster}=await import("../module/sheets/SCRPGEncounterSheets.js");
    const uuid="Scene.Docks";
    const actor={type:"adventure",isOwner:true,system:{encounterLinks:[{uuid,count:1}]}};
    const sheet={actor,isEditable:true};
    const callbacks={};
    const root={addEventListener(name,fn){callbacks[name]=fn;}};
    const control={dataset:{encounterCommand:"activate",uuid,foundrySceneActivate:uuid}};
    let views=0,activations=0,resolve;
    const scene={uuid,name:"Docks",documentName:"Scene",active:false,testUserPermission:()=>true,
        view:()=>{views++;resolve();},activate:()=>{activations++;scene.active=true;resolve();}};
    globalThis.game={user:{isGM:true}};
    globalThis.ui={notifications:{warn:error=>{throw Error(error);}}};
    globalThis.fromUuid=async()=>scene;
    globalThis.document={querySelectorAll:()=>[control]};
    const groups=await encounterGroups(actor,fromUuid,game.user);
    const row=groups.find(group=>group.title==="Foundry Scenes").entries[0];
    assert.equal(row.activatable,true);
    if (root) {
        const hb=createRequire(join(process.env.FOUNDRY_APP_ROOT,"package.json"))("handlebars").create();
        hb.registerHelper("eq",(a,b)=>a===b);
    hb.registerHelper("localize",s=>({green:"Green",yellow:"Yellow",red:"Red"})[s.split(".").at(-1)] ?? s);
        const source=await readFile(new URL("../templates/partials/encounter-roster.hbs",import.meta.url),"utf8");
        const html=hb.compile(source)({groups,editable:true,gm:true});
        assert.match(html,/data-encounter-command="open" data-uuid="Scene.Docks"/);
        assert.match(html,/data-foundry-scene-activate="Scene.Docks"/);
        assert.match(html,/data-encounter-command="remove" data-uuid="Scene.Docks"/);
    }
    bindEncounterRoster(sheet,root);
    const click=target=>new Promise(done=>{
        resolve=done;
        callbacks.click({target:{closest:()=>target},preventDefault(){},stopImmediatePropagation(){}});
    });
    await click({dataset:{encounterCommand:"open",uuid}});
    assert.deepEqual([views,activations],[1,0]);
    await click(control);
    assert.deepEqual([views,activations],[1,1]);
    assert.equal(actor.system.encounterLinks.length,1);
    const player=await encounterGroups(actor,fromUuid,{isGM:false});
    assert.equal(player.find(group=>group.title==="Foundry Scenes").entries[0].activatable,false);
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
    assert.equal(challenge.challengeType,"complex");
    const old=new Actor.challenge({complication:"The bridge collapses.",consequences:"The convoy crosses."},{strict:true});
    assert.equal(old.trigger,"The bridge collapses.");
    assert.equal(old.outcome,"The convoy crosses.");
    const custom=new Actor.challenge({...old.toObject(),challengeType:"doomsday",outcome:"",resolutionRows:[
        {id:"step",kind:"success",label:"Disable the regulator",count:3,checked:2},
        {id:"separator",kind:"or",label:"",count:0,checked:0},
        {id:"timer",kind:"timer",label:"Lockdown",count:2,checked:0}
    ],nextChallengeUuid:"Actor.followUp",visualization:"worlds/test/diagram.png"},{strict:true});
    assert.equal(custom.outcome,"");
    assert.equal(custom.resolutionRows[2].kind,"timer");
    assert.equal(custom.nextChallengeUuid,"Actor.followUp");
    assert.equal(custom.visualization,"worlds/test/diagram.png");
    assert.equal(new Actor.scene({advancedDoomsdayIds:["device"]},{strict:true}).advancedDoomsdayIds[0],"device");
    const {Item}=createDataModels(core);
    assert.equal(new Item.initiativeActor({challengeUuid:"Actor.device"},{strict:true}).challengeUuid,"Actor.device");
    const adventure=new Actor.adventure({journalUuid:"JournalEntry.one",summary:"Follow the courier."},{strict:true});
    assert.equal(adventure.toObject().journalUuid,"JournalEntry.one");
});

test("Doomsday advances exactly one scene space per round and never changes a local timer",()=>{
    const actor={...mock("challenge","Frozen Day"),system:{challengeType:"doomsday"}};
    assert.equal(isDoomsdayDevice(actor,{}),true);
    assert.equal(isDoomsdayDevice({...actor,pack:"from.core"},{}),false);
    assert.equal(isDoomsdayDevice({...actor,type:"villain"},{}),false);
    assert.equal(initiativeEntry(actor).system.actorUuid,actor.uuid);
    const system={greenSpace:{setting:2,current:1},yellowSpace:{setting:2,current:0},
        redSpace:{setting:1,current:0},advancedDoomsdayIds:[]};
    const turn={id:"device"};
    assert.deepEqual(doomsdayTurnPatch(system,turn,false),
        {"system.advancedDoomsdayIds":["device"],"system.greenSpace.current":2});
    const crossed={...system,greenSpace:{setting:2,current:2},advancedDoomsdayIds:["device"]};
    assert.equal(sceneClockZone(crossed),"yellow");
    assert.equal(doomsdayTurnPatch(crossed,turn,false),null);
    assert.equal(doomsdayTurnPatch(system,turn,true),null);
    assert.deepEqual(doomsdayTurnPatch(crossed,{id:"other"},false),
        {"system.advancedDoomsdayIds":["device","other"],"system.yellowSpace.current":1});
    const finished={...crossed,yellowSpace:{setting:2,current:2},redSpace:{setting:1,current:1}};
    assert.equal(doomsdayTurnPatch(finished,{id:"other"},false),null);
});

test("the Scene sheet activates a dropped device once and does not advance a completed device",async()=>{
    const device=mock("challenge","Frozen Day");
    device.system={challengeType:"doomsday",requiredSuccesses:2,successes:0};
    globalThis.foundry={appv1:{sheets:{ActorSheet:class{}}}};
    const hero=mock("hero","Local Hero"),outlier=mock("hero","Off Map Hero");
    for (const actor of [hero,outlier]) {
        actor.isOwner=true;
        actor.system={wounds:{value:22},health:{yellowHigh:10,redHigh:4},statusDie:{yellow:"d8"}};
        actor.updates=[];
        actor.update=async patch=>actor.updates.push(patch);
    }
    globalThis.game={user:{isGM:true},actors:[hero,outlier]};
    globalThis.fromUuid=async uuid=>[device,hero,outlier].find(candidate=>candidate.uuid===uuid);
    const {default:Sheet}=await import("../module/sheets/SCRPGCharacterSheet.js");
    globalThis.ui={notifications:{warn(){}}};
    const system={activeInitiativeId:"",greenSpace:{setting:1,current:0},yellowSpace:{setting:2,current:0},
        redSpace:{setting:1,current:0},advancedDoomsdayIds:[]};
    const items=[];
    items.get=id=>items.find(item=>item.id===id);
    items.push({id:"hero",type:"initiativeActor",system:{acted:false,actorUuid:hero.uuid}});
    const actor={...mock("scene","Current scene"),isOwner:true,system,items,
        createEmbeddedDocuments:async (_type,[entry])=>{
            const id=entry.name===device.name ? "device" : "scene-entry";
            items.push({id,...entry,update:async patch=>{items.get(id).system.acted=patch["system.acted"];}});
        },
        deleteEmbeddedDocuments:async(_type,[id])=>items.splice(items.findIndex(item=>item.id===id),1),
        updateEmbeddedDocuments:async (_type,patches)=>{
            for (const patch of patches) items.get(patch._id).system.acted=patch["system.acted"];
        },
        update:async patch=>{
            for (const [key,value] of Object.entries(patch)) {
                const path=key.split(".").slice(1);
                const target=path.slice(0,-1).reduce((container,segment)=>container[segment],system);
                target[path.at(-1)]=value;
            }
        }};
    const sheet=Object.assign(Object.create(Sheet.prototype),{actor,isEditable:true});
    await sheet.addSceneParticipant(device.uuid);
    await sheet.addSceneParticipant(actor.uuid);
    assert.equal(items.get("scene-entry").system.actorUuid,actor.uuid);
    await assert.rejects(sheet.addSceneParticipant(device.uuid),/already on/);
    await sheet.handoffSceneTurn("hero");
    assert.equal(system.greenSpace.current,0);
    await sheet.handoffSceneTurn("device");
    await sheet.handoffSceneTurn("device");
    assert.equal(system.greenSpace.current,1);
    assert.equal(system.activeInitiativeId,"device");
    assert.equal(items.get("hero").system.acted,true);
    assert.deepEqual(hero.updates,[{"system.scene":"yellow","system.thirdDieName":"yellow","system.thirdDie":"d8"}]);
    assert.deepEqual(outlier.updates,[]);
    await sheet.setSceneParticipantActed("device",true);
    assert.equal(system.activeInitiativeId,"");
    assert.equal(system.initiativeStarted,true);
    await sheet.setSceneParticipantActed("device",false);
    assert.equal(items.get("device").system.acted,false);
    await sheet.removeSceneParticipant("scene-entry");
    assert.equal(items.get("scene-entry"),undefined);
    assert.equal(items.get("device").system.actorUuid,device.uuid);
    await sheet.resetSceneInitiative();
    assert.equal(system.initiativeStarted,false);
    device.system.successes=2;
    await sheet.handoffSceneTurn("device");
    assert.equal(system.greenSpace.current,1);
});

test("Scene and Adventure templates render linked sections and the selected difficulty",{skip:!root},async()=>{
    const require=createRequire(join(root,"package.json"));
    const hb=require("handlebars").create();
    hb.registerHelper("eq",(a,b)=>a===b);
    hb.registerHelper("localize",s=>({green:"Green",yellow:"Yellow",red:"Red"})[s.split(".").at(-1)] ?? s);
    hb.registerHelper("gte",(a,b)=>a>=b);
    hb.registerHelper("scrpgSelected",(a,b)=>a===b?"selected":"");
    hb.registerHelper("scrpgDieLabel",value=>new hb.SafeString('<span class="scrpg-polymath-die" data-die="'+value+'">'+value+'</span>'));
    hb.registerHelper("multiple",function(count,options){
        return Array.from({length:Number(count)},(_,i)=>options.fn(i,{data:{...options.data,index:i+1}})).join("");
    });
    const template=async name=>readFile(new URL("../templates/"+name,import.meta.url),"utf8");
    hb.registerPartial("systems/scrpg/templates/partials/encounter-roster.hbs",await template("partials/encounter-roster.hbs"));
    hb.registerPartial("systems/scrpg/templates/partials/planning-difficulty.hbs",await template("partials/planning-difficulty.hbs"));
    hb.registerPartial("systems/scrpg/templates/partials/scene-tracker-splash.hbs",await template("partials/scene-tracker-splash.hbs"));
    const initiativePartial="systems/scrpg/templates/partials/scene-initiative.hbs";
    hb.registerPartial(initiativePartial,await template("partials/scene-initiative.hbs"));
    const renderInitiative=hb.compile(`{{> "${initiativePartial}" initiative=initiative editable=canEdit}}`);
    const initiative={available:[{id:"first",name:"Example",entryExists:true}],done:[{id:"second",name:"Previous"}]};
    assert.match(renderInitiative({initiative,canEdit:true,editable:false}),/data-scene-initiative-command="active"[\s\S]*data-scene-initiative-command="return"/);
    assert.doesNotMatch(renderInitiative({initiative,canEdit:false,editable:true}),/data-scene-initiative-(?:command|drop)/);
    const renderScene=hb.compile(await template("sheets/scene-sheet.hbs"));
    const renderAdventure=hb.compile(await template("sheets/adventure-planner.hbs"));
    const arena=mock("scene","Storm at the Viaduct");
    const docs=[mock("challenge","Open the floodgate"),mock("singleMinion","Mirror Construct"),mock("lieutenant","Brass Captain"),
        mock("villain","Glass Regent"),mock("environment","Rising Water")];
    arena.system={difficulty:"moderate",heroCount:5,description:"The heroes reach the viaduct as the floodwater rises. One route remains open.",
        options:false,greenSpace:{setting:2,current:2},yellowSpace:{setting:4,current:1},redSpace:{setting:2,current:0},
        activeInitiativeId:"hero",encounterLinks:docs.map(actor=>({uuid:actor.uuid,count:actor.type==="singleMinion"?5:1}))};
    arena.isOwner=true;
    docs[0].system={challengeType:"easy"};
    let device={...mock("challenge","Collapse Ray"),system:{challengeType:"doomsday"}};
    const group={...mock("minionGroup","Nuke Ghost Control"),system:{counts:{d8:6},defeatedCount:1},
        flags:{scrpg:{sceneMinionControl:{sceneUuid:arena.uuid}}}};
    docs.push(device,group);
    arena.system.encounterLinks.push({uuid:device.uuid,count:1},{uuid:group.uuid,count:1});
    arena.isOwner=true;
    const hero=mock("hero","Beacon");
    arena.items=[{id:"hero",type:"initiativeActor",name:"Old Name",system:{acted:false,actorUuid:hero.uuid}},
        {id:"villain",type:"initiativeActor",name:"Glass Regent",system:{acted:false,actorUuid:docs[3].uuid}},
        {id:"self",type:"initiativeActor",name:arena.name,system:{acted:false,actorUuid:arena.uuid}},
        {id:"environment",type:"initiativeActor",name:"Rising Water",system:{acted:true,actorUuid:docs[4].uuid}}];
    const resolve=async uuid=>[...docs,arena,hero].find(actor=>actor.uuid===uuid);
    const scene=renderScene({actor:arena,sceneTracker:sceneTrackerBands(arena.system),sceneDifficulty:"moderate",sceneGuide:sceneQuickReference("moderate",5),
        roster:await encounterGroups(arena,resolve,{isGM:true}),initiative:await readSceneInitiative(arena,resolve,{}),
        sceneTrackerScope:{linked:true,mapName:"Viaduct Map",canImport:true,canUnlink:true},editable:true,gm:true});
    assert.match(scene,/Initiative Heroes on Viaduct Map/);
    assert.match(scene,/data-scene-status-map="unlink">Unlink Map/);
    assert.match(scene,/data-scene-status-map="link">Add Map Tokens/);
    assert.match(scene,/data-difficulty="moderate"/);
    assert.match(scene,/data-value="moderate"[\s\S]*scrpg-difficulty-badge" aria-hidden="true">Moderate/);
    assert.match(scene,/<option value="moderate" selected>/);
    assert.equal([...scene.matchAll(/class="set-scene"/g)].length,8);
    assert.match(scene,/data-color="green" data-num="1"/);
    assert.match(scene,/scrpg-scene-clock-controls[\s\S]+scrpg-scene-splash/);
    assert.equal([...scene.matchAll(/class="set-scene scrpg-scene-splash-space"/g)].length,8);
    assert.equal([...scene.matchAll(/data-marked="true"/g)].length,3);
    const chat=hb.compile(await template("chat/scenestatus.hbs"))({bands:sceneTrackerBands(arena.system)});
    assert.equal([...chat.matchAll(/data-marked="true"/g)].length,3);
    assert.equal([...chat.matchAll(/class="scrpg-scene-splash-space"/g)].length,8);
    assert.doesNotMatch(chat,/<button|data-color=/);
    const observer=renderScene({actor:arena,sceneTracker:sceneTrackerBands(arena.system),editable:false});
    assert.doesNotMatch(observer,/class="set-scene scrpg-scene-splash-space"|display-scene|scene-options/);
    assert.match(observer,/class="set-scene"[^>]+disabled/);
    assert.match(scene,/data-scene-initiative-drop/);
    assert.match(scene,/Current character: Beacon/);
    assert.match(scene,/Choose who goes next/);
    assert.match(scene,/Add Scene to Tracker/);
    assert.match(scene,/Open the floodgate<\/button>[\s\S]*?class="scrpg-encounter-challenge-type">Easy<\/small>/);
    assert.match(scene,/Collapse Ray<\/button>[\s\S]*?class="scrpg-encounter-challenge-type">Doomsday Device<\/small>/);
    assert.match(scene,/title="Add Collapse Ray to Initiative Tracker[^"]*"[^>]*>[\s\S]*?fa-plus/);
    assert.doesNotMatch(scene,/Add Open the floodgate to Initiative Tracker/);
    assert.match(scene,/Nuke Ghost Control<\/button>[\s\S]*?title="Minions in this Minion Control">7 Minions/);
    assert.doesNotMatch(scene,/aria-label="Count for Nuke Ghost Control"/);
    assert.equal(scene.match(/Current Scene and Environment/g)?.length,1);
    assert.match(scene,/data-scene-initiative-id="self"[^>]*>[\s\S]*?Current Scene and Environment/);
    assert.match(scene,/data-scene-initiative-command="active"[^>]+aria-label="Make Glass Regent active"/);
    assert.match(scene,/data-scene-initiative-command="return"/);
    assert.doesNotMatch(scene,/Old Name|inline-edit|Doomsday Device Challenge here/);
    assert.match(scene,/Challenges[\s\S]*Open the floodgate[\s\S]*Minions[\s\S]*Mirror Construct[\s\S]*Environments[\s\S]*Rising Water/);
    assert.match(scene,/data-die="d8"/);
    assert.match(scene,/data-encounter-command="initiative" data-uuid="Actor.MirrorConstruct"/);
    assert.match(scene,/aria-label="Already in Initiative: Glass Regent" disabled/);
    assert.doesNotMatch(scene,/data-encounter-command="initiative" data-uuid="Actor.RisingWater"/);
    assert.doesNotMatch(scene,/data-encounter-command="initiative" data-uuid="Actor.Openthefloodgate"/);
    const adventure=mock("adventure","The Glass War");
    adventure.system={summary:"Find out who opened the floodgate.",journalUuid:"JournalEntry.test",
        encounterLinks:[{uuid:arena.uuid,count:1},{uuid:docs[0].uuid,count:1},{uuid:docs[3].uuid,count:1}]};
    const adventureMarkup=renderAdventure({actor:adventure,plan:adventure.system,roster:await encounterGroups(adventure,resolve,{}),editable:true,gm:true});
    assert.match(adventureMarkup,/Open Adventure Pages[\s\S]*Scene Actors[\s\S]*Storm at the Viaduct[\s\S]*Open the floodgate/);
    if (process.env.SCRPG_SCENE_PREVIEW) {
        const css=["hero-book-lettering.css","fonts/polymath/polymath.css","encounter-planning.css","scene-tracker-comic.css"]
            .map(name=>'<link rel="stylesheet" href="'+new URL("../dist/"+name,import.meta.url).href+'">').join("");
        await writeFile(process.env.SCRPG_SCENE_PREVIEW,'<!DOCTYPE html><meta charset="utf-8">'+css+
            '<style>*{box-sizing:border-box}body{margin:0;background:#342b35;font:14px system-ui}main{width:min(96%,820px);margin:16px auto}textarea,input,button,select{font:inherit;padding:.2rem}</style><main class="SCRPG">'+scene+'</main>');
    }
});

test("Scene tracker selection skips zero bands, bounds options and rewinds or resets",()=>{
    const system={greenSpace:{setting:0,current:0},yellowSpace:{setting:2,current:1},redSpace:{setting:1,current:1}};
    const sequence=sceneTrackerSelection(system,"yellow",1);
    assert.deepEqual(sequence.patch,{"system.greenSpace.current":0,"system.yellowSpace.current":1,"system.redSpace.current":0});
    assert.equal(sequence.zone,"yellow");
    const reset=sceneTrackerSelection(sequence.system,"yellow",1);
    assert.deepEqual(Object.values(reset.patch),[0,0,0]);
    assert.equal(reset.zone,"yellow");
    assert.equal(sceneTrackerSelection(system,"green",1),null);
    assert.equal(sceneTrackerSelection(system,"red",2),null);
    assert.equal(sceneTrackerSettings(system,{zone:"red",number:11}),null);
    assert.equal(sceneTrackerSettings(system,{zone:"yellow",number:0}).zone,"red");
    assert.deepEqual(sceneTrackerBands(sceneTrackerSettings(system,{preset:"epic"}).system).map(x=>x.setting),[1,3,4]);
});

test("Scene sheet splash and number use the same atomic click handler and authoritatively post marks",async()=>{
    const {default:Sheet}=await import("../module/sheets/SCRPGCharacterSheet.js");
    const before=globalThis.game;
    const old=globalThis.foundry;
    const oldResolve=globalThis.fromUuid;
    const messages=[],writes=[],heroUpdates=[];
    const hero={...mock("hero","Participant"),isOwner:true,system:{wounds:{value:20},
        health:{yellowHigh:10,redHigh:4},statusDie:{green:"d10",red:"d6"}},async update(patch){heroUpdates.push(patch);}};
    const offMap={...hero,uuid:"Actor.OffMap",update(){assert.fail("Must not update a non-participant");}};
    const actor={type:"scene",isOwner:true,items:[{...initiativeEntry(hero),id:"participant"}],system:{greenSpace:{setting:2,current:0},yellowSpace:{setting:0,current:0},redSpace:{setting:2,current:0}},
        async update(patch){writes.push(patch); for(const [key,value] of Object.entries(patch)) {
            const [,band,field]=key.split(".");
            if(field) this.system[band][field]=value; else this.system[band]=value;
        }}};
    globalThis.game={actors:[hero,offMap],user:{isGM:true}};
    globalThis.fromUuid=async uuid=>[hero,offMap].find(candidate=>candidate.uuid===uuid);
    globalThis.foundry={...old,applications:{handlebars:{renderTemplate:async (_path,data)=>data}},
        documents:{ChatMessage:{getSpeaker:()=>({}),create:async data=>{messages.push(data.content.bands);}}}};
    const sheet=Object.assign(Object.create(Sheet.prototype),{actor,isEditable:true});
    const click=(className,color,num)=>sheet._onSetScene({preventDefault(){},currentTarget:{className,dataset:{color,num}}});
    try {
        await click("set-scene","green","2");
        assert.equal(writes.length,1);
        assert.equal(heroUpdates.at(-1)["system.scene"],"red");
        assert.deepEqual(messages.at(-1).map(b=>b.current),[2,0,0]);
        await click("set-scene scrpg-scene-splash-space","red","1");
        assert.equal(writes.length,2);
        assert.deepEqual(messages.at(-1).map(b=>b.current),[2,0,1]);
        await click("set-scene scrpg-scene-splash-space","red","1");
        assert.deepEqual(messages.at(-1).map(b=>b.current),[0,0,0]);
        assert.equal(heroUpdates.at(-1)["system.scene"],"green");
        await sheet._onUpdateScene({preventDefault(){},currentTarget:{value:"10",dataset:{color:"yellow"}}});
        assert.equal(actor.system.yellowSpace.setting,10);
        await sheet._onSceneTrackerSetting({preventDefault(){},currentTarget:{dataset:{type:"standard"}}});
        assert.equal(actor.system.yellowSpace.setting,4);
        await sheet._onDisplayScene();
        assert.deepEqual(messages.at(-1).map(b=>b.setting),[2,4,2]);
        assert.equal(writes.length,5);
        sheet.isEditable=false;
        await click("set-scene","green","1");
        await sheet._onDisplayScene();
        assert.equal(writes.length,5);
        assert.equal(messages.length,4);
    } finally {globalThis.game=before;globalThis.foundry=old;globalThis.fromUuid=oldResolve;}
});
test("Scene roster control adds a linked minion to Initiative without placing tokens or duplicating token rows",async()=>{
    globalThis.foundry={appv1:{sheets:{ActorSheet:class{}}}};
    const [{default:Sheet},{bindEncounterRoster}]=await Promise.all([
        import("../module/sheets/SCRPGCharacterSheet.js"),import("../module/sheets/SCRPGEncounterSheets.js")
    ]);
    const minion=mock("singleMinion","Created by the Environment");
    const existing={...mock("singleMinion","Already on map"),id:"Alreadyonmap"};
    const device={...mock("challenge","Doomsday"),system:{challengeType:"doomsday"}};
    const challenge={...mock("challenge","Normal Challenge"),system:{challengeType:"easy"}};
    const environment=mock("environment","Scene environment");
    const unlinked=mock("villain","Unlinked villain");
    const token={documentName:"Token",uuid:"Scene.A.Token.T",actorId:existing.id,actor:existing};
    const system={encounterLinks:[minion,existing,device,challenge,environment].map(actor=>({uuid:actor.uuid,count:3}))};
    const items=[{id:"token-row",...initiativeEntry(existing,token)}];
    const scene={...mock("scene","Active Scene"),isOwner:true,system,items,
        async createEmbeddedDocuments(type,entries){
            assert.equal(type,"Item");
            assert.equal(entries.length,1,"an encounter count never creates extra Initiative entries");
            items.push({id:"new-row",...entries[0]});
        }};
    const sheet=Object.assign(Object.create(Sheet.prototype),{actor:scene,isEditable:true});
    const hooks={};
    bindEncounterRoster(sheet,{addEventListener:(name,fn)=>hooks[name]=fn});
    const warnings=[];
    globalThis.ui={notifications:{warn:message=>warnings.push(message)}};
    globalThis.game={user:{isGM:true},scenes:[{
        createEmbeddedDocuments:()=>assert.fail("Roster controls must not place tokens")
    }]};
    globalThis.fromUuid=async uuid=>[minion,existing,token,device,challenge,environment,unlinked].find(actor=>actor.uuid===uuid);
    const row=async doc=>(await encounterGroups(scene,fromUuid,game.user)).flatMap(group=>group.entries).find(e=>e.uuid===doc.uuid);
    assert.equal((await row(minion)).canAddInitiative,true);
    assert.equal((await row(existing)).inInitiative,true);
    assert.equal((await row(device)).challengeTypeLabel,"Doomsday Device");
    assert.equal((await row(device)).canAddInitiative,true);
    assert.equal((await row(challenge)).challengeTypeLabel,"Easy");
    assert.equal((await row(challenge)).canAddInitiative,false);
    assert.equal((await row(environment)).canAddInitiative,false);
    const click=async (doc)=>{
        hooks.click({target:{closest:()=>({dataset:{encounterCommand:"initiative",uuid:doc.uuid}})},
            preventDefault(){},stopImmediatePropagation(){}});
        await new Promise(resolve=>setImmediate(resolve));
    };
    await click(existing);
    await click(challenge);
    await click(environment);
    await click(unlinked);
    game.user.isGM=false;
    await click(minion);
    assert.equal(items.length,1);
    game.user.isGM=true;
    await Promise.all([click(minion),click(minion)]);
    await click(minion);
    assert.equal(items.length,2);
    assert.equal(items[1].system.actorUuid,minion.uuid);
    assert.equal(items[1].system.acted,false);
    assert.equal((await row(minion)).inInitiative,true);
    await click(device);
    await click(device);
    assert.equal(items.length,3);
    assert.equal(items[2].system.actorUuid,device.uuid);
    assert.equal(system.encounterLinks[0].count,3);
    assert.deepEqual(warnings,[]);
});
