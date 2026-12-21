import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {join} from "node:path";
import {SIDEKICK_ACTIONS,SIDEKICK_REWARD_COSTS,sidekickCard,sidekickCreateData,sidekickEligible,sidekickStatePatch}
    from "../module/npcs/hero-sidekicks.js";
import {bindHeroSidekicks,heroSidekickData,linkDroppedSidekick} from "../module/npcs/hero-sidekick-controls.js";

const hero={id:"one",uuid:"Actor.one",name:"Beacon",type:"hero",isOwner:true,
    canUserModify:user=>user.id==="owner" || user.isGM,
    testUserPermission:(user,right)=>user.id==="owner" && ["OWNER","OBSERVER"].includes(right)};
const owner={id:"owner",isGM:false};
const gm={id:"gm",isGM:true};

test("the Sidekick reward uses the rulebook die prices, starts inactive, and copies only Hero owners",()=>{
    globalThis.CONST={DOCUMENT_OWNERSHIP_LEVELS:{NONE:0,OWNER:3}};
    assert.deepEqual(SIDEKICK_REWARD_COSTS,{d4:2,d6:3,d8:4,d10:5});
    const data=sidekickCreateData(hero,{die:"d8",description:"Quick learner",appearance:"Red scarf"},[owner,gm,{id:"outsider"}]);
    assert.equal(data.name,"Sidekick (Beacon)");
    assert.equal(data.system.heroUuid,hero.uuid);
    assert.equal(data.system.startingDie,"d8");
    assert.equal(data.system.active,false);
    assert.deepEqual(data.ownership,{default:0,owner:3});
    assert.equal(data.prototypeToken.actorLink,true);
    assert.equal(sidekickCreateData(hero,{die:"d12"},[owner]),null);
});

test("KO deactivates and blocks acting; only GM can restore at the next issue",()=>{
    const state={active:true,knockedOut:false,startingDie:"d8",dieType:"d4"};
    assert.deepEqual(sidekickStatePatch(state,"knockedOut",true,false),{"system.knockedOut":true,"system.active":false});
    const ko={...state,active:false,knockedOut:true};
    assert.equal(sidekickStatePatch(ko,"active",true,true),null);
    assert.equal(sidekickStatePatch(ko,"knockedOut",false,false),null);
    assert.deepEqual(sidekickStatePatch(ko,"knockedOut",false,true),
        {"system.knockedOut":false,"system.active":false,"system.dieType":"d8"});
    assert.deepEqual(SIDEKICK_ACTIONS,["Attack","Boost","Hinder","Defend","Overcome","Recover"]);
});

test("Hero sheet routes an active linked Sidekick roll but rejects inactive, KO, and foreign Actors",async()=>{
    const rolled=[];
    const actor={id:"linked",type:"sidekick",name:"Runner",isOwner:true,system:{heroUuid:hero.uuid,active:true},
        testUserPermission:()=>true,items:[],sheet:{rollSidekickAction:x=>rolled.push(x)}};
    const other={...actor,id:"other",system:{...actor.system,heroUuid:"Actor.other"}};
    const actors=[hero,actor,other]; actors.get=id=>actors.find(x=>x.id===id);
    globalThis.game={user:owner,actors};
    globalThis.foundry={documents:{Actor:{implementation:{canUserCreate:()=>false}}}};
    globalThis.ui={notifications:{warn:()=>{}}};
    const callbacks=new Map();
    const html={find:key=>({on:(_event,handler)=>callbacks.set(key,handler)})};
    const sheet={actor:hero,isEditable:true,render(){}};
    assert.equal(sidekickEligible(hero,other,owner),false);
    assert.equal(heroSidekickData(sheet).sidekicks.length,1);
    bindHeroSidekicks(sheet,html);
    const click=(id,action)=>callbacks.get("[data-sidekick-command]")({preventDefault(){},
        currentTarget:{dataset:{sidekickCommand:"roll",sidekickAction:action},closest:()=>({dataset:{sidekickId:id}})}});
    click(actor.id,"Recover");
    actor.system.knockedOut=true;
    click(actor.id,"Attack");
    actor.system.knockedOut=false;
    actor.system.active=false;
    click(actor.id,"Attack");
    click(other.id,"Attack");
    await new Promise(setImmediate);
    assert.deepEqual(rolled,["Recover"]);
});

test("Foundry Handlebars renders all six enabled actions only for an active Sidekick", {skip:!process.env.FOUNDRY_APP_ROOT},async()=>{
    const root=process.env.FOUNDRY_APP_ROOT;
    const hb=createRequire(join(root,"package.json"))("handlebars").create();
    hb.registerHelper("scrpgDieLabel",die=>die);
    const render=hb.compile(await readFile(new URL("../templates/partials/hero-sidekicks.hbs",import.meta.url),"utf8"));
    const actor={id:"one",name:"Runner (Beacon)",type:"sidekick",isOwner:true,items:[],
        system:{heroUuid:hero.uuid,active:true,knockedOut:false,dieType:"d6",description:"A scout.",appearance:"Red scarf."}};
    const active=render({sidekicks:[sidekickCard(actor,true,owner)]});
    assert.match(active,/Red scarf/);
    assert.equal([...active.matchAll(/data-sidekick-command="roll"/g)].length,6);
    assert.doesNotMatch(active,/data-sidekick-command="roll"[^>]+disabled/);
    const ko=render({sidekicks:[sidekickCard({...actor,system:{...actor.system,knockedOut:true}},true,owner)]});
    assert.equal([...ko.matchAll(/data-sidekick-command="roll"[^>]+disabled/g)].length,6);
});

test("Hero token sheet uses its readable world Hero and can create a separate Sidekick without folder privileges",async()=>{
    const actors=[hero];
    actors.get=id=>actors.find(actor=>actor.id===id);
    let created,openCount=0,refresh;
    const rendered=new Promise(resolve=>{refresh=resolve;});
    globalThis.game={user:owner,actors,folders:[],users:[owner,gm]};
    globalThis.CONST={DOCUMENT_OWNERSHIP_LEVELS:{NONE:0,OWNER:3}};
    globalThis.foundry={
        documents:{Actor:{implementation:{canUserCreate:()=>true,create:async data=>{
            created=data;
            const sidekick={...data,id:"new",isOwner:true,testUserPermission:()=>true,items:[],
                sheet:{render(){openCount++;}}};
            actors.push(sidekick);
            return sidekick;
        }}}},
        applications:{api:{DialogV2:{input:async()=>({name:"Runner",die:"d6",appearance:"Blue jacket"})}}}
    };
    globalThis.ui={notifications:{warn:m=>assert.fail(m)}};
    const token={...hero,isToken:true,uuid:"Scene.one.Token.two.Actor.one",token:{baseActor:hero}};
    const sheet={actor:token,isEditable:true,render:refresh};
    const handlers={};
    bindHeroSidekicks(sheet,{find:key=>({on:(_,fn)=>{handlers[key]=fn;}})});
    assert.equal(heroSidekickData(sheet).canCreateSidekick,true);
    handlers["[data-sidekick-command]"]({preventDefault(){},currentTarget:{dataset:{sidekickCommand:"create"}}});
    await rendered;
    assert.equal(openCount,1);
    assert.equal(created.system.heroUuid,hero.uuid);
    assert.equal(created.system.appearance,"Blue jacket");
    assert.equal(created.system.active,false);
    assert.deepEqual(heroSidekickData(sheet).sidekicks.map(row=>row.name),["Runner (Beacon)"]);
    const badToken={...token,token:{baseActor:{...hero}}};
    const noWorld=heroSidekickData({...sheet,actor:badToken});
    assert.equal(noWorld.sidekickWorldAvailable,false);
    assert.deepEqual(noWorld.sidekicks,[]);
});

test("an inaccessible, compendium, or another Hero's Sidekick cannot be linked",async()=>{
    const events=[];
    const existing={id:"Sidekick00000001",uuid:"Actor.Sidekick00000001",type:"sidekick",isOwner:true,
        system:{heroUuid:"Actor.other"},testUserPermission:()=>true,
        canUserModify:()=>true, update(){assert.fail("unexpected write");},sheet:{render(){assert.fail("unexpected open");}}};
    globalThis.game={user:owner,actors:new Map([[hero.id,hero],[existing.id,existing]])};
    globalThis.ui={notifications:{warn:m=>events.push(m)}};
    const sheet={actor:hero,isEditable:true};
    const packet={type:"Actor",uuid:existing.uuid};
    assert.equal(await linkDroppedSidekick(sheet,packet),false);
    assert.match(events.pop(),/no linked Hero/);
    existing.system.heroUuid="";
    assert.equal(await linkDroppedSidekick(sheet,{...packet,uuid:"Compendium.shared.pack."+existing.uuid}),false);
    assert.match(events.pop(),/world Sidekick/);
    existing.testUserPermission=()=>false;
    assert.equal(await linkDroppedSidekick(sheet,packet),false);
    assert.match(events.pop(),/world Sidekick/);
    assert.equal(await linkDroppedSidekick({...sheet,isEditable:false},packet),false);
});
