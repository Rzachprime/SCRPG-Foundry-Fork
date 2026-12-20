import assert from "node:assert/strict";
import {test} from "node:test";
import {heroSummonData,createHeroSummon} from "../module/npcs/hero-summon-create.js";

const source={id:"Abcdefghij012345",name:"Call Wisps",type:"ability"};
const levels={NONE:0,OWNER:3};

test("manual Summon data preserves ownership and links a validated Hero source",()=>{
 const hero={id:"HeroOne",items:new Map([[source.id,source]]),testUserPermission:user=>user.id==="owner"};
 const fields={name:" Wisp ",die:"d10",action:"Hinder",source:source.id,inactive:true};
 const summoning=heroSummonData(hero,fields,[{id:"owner"},{id:"other"},{id:"gm",isGM:true}],levels);
 assert.deepEqual(summoning.ownership,{default:0,owner:3});
 assert.equal(summoning.type,"summon");
 assert.equal(summoning.system.summonOrigin,source.name);
 assert.equal(summoning.system.summonerId,hero.id);
 assert.equal(summoning.system.dismissed,true);
 assert.equal(heroSummonData(hero,{...fields,action:"Recover"},[],levels),null);
 assert.equal(heroSummonData(hero,{...fields,source:"OtherHeroAbility"},[],levels),null);
});

test("Create Summon opens a dialog, creates a native Actor, and links it to the Hero",async()=>{
 const writes=[],records=[],opened=[];
 const hero={id:"HeroOne",type:"hero",isOwner:true,items:new Map([[source.id,source]]),testUserPermission:()=>true,
     getFlag:()=>[],setFlag:async(_ns,_flag,links)=>writes.push(links)};
 hero.items.filter=fn=>[...hero.items.values()].filter(fn);
 const summon={id:"NewSummon0000001",sheet:{render:force=>opened.push(force)}};
 globalThis.CONST={DOCUMENT_OWNERSHIP_LEVELS:levels};
 globalThis.game={user:{id:"owner"},users:[{id:"owner"}],folders:[{id:"folder",name:"Summons",type:"Actor"}]};
 globalThis.ui={notifications:{warn(){}}};
 let accepted=null;
 globalThis.foundry={utils:{escapeHTML:s=>s},applications:{api:{DialogV2:{input:async()=>accepted}}},
     documents:{Actor:{implementation:{canUserCreate:()=>true,create:async data=>{records.push(data);return summon;}}}}};
 const sheet={isEditable:true,actor:hero,_queueSummonLinkWrite:fn=>fn()};
 assert.equal(await createHeroSummon(sheet),false);
 assert.equal(records.length,0);
 accepted={name:"Briar Sprite",die:"d6",action:"Boost",source:source.id};
 assert.equal(await createHeroSummon(sheet),summon);
 assert.equal(records[0].folder,"folder");
 assert.deepEqual(writes,[[{actorId:summon.id,abilityId:source.id}]]);
 assert.deepEqual(opened,[true]);
 assert.equal(await createHeroSummon({...sheet,isEditable:false}),false);
 assert.equal(records.length,1);
});
