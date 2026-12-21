import {test} from "node:test";
import assert from "node:assert/strict";
import {readHeroCreationDrag,applyCreationDrag,bindHeroCreationSheet} from "../module/hero-creation-drag.js";

const drag=data=>({dataTransfer:{getData:()=>JSON.stringify(data)}});
const target=(surface,kind,id)=>({closest:selector=>{
    if (selector==="[data-hero-trait-surface]") return surface ? {} : null;
    if (selector==="[data-hero-creation-trait-type]") return kind ? {dataset:{heroCreationTraitType:kind}} : null;
    if (selector==="[data-hero-creation-trait-die]") return id ? {closest:()=>({dataset:{itemId:id}})} : null;
    if (selector==="[data-hero-trait-surface],[data-hero-creation-trait-die]") return surface || id ? {} : null;
    return null;
}});

test("creation drag recognizes only wizard traits and supported dice; native drags stay native",()=>{
    assert.deepEqual(readHeroCreationDrag(drag({type:"scrpgHeroTrait",traitType:"quality",name:"  Good Advice  "})),
        {traitType:"quality",name:"Good Advice"});
    assert.deepEqual(readHeroCreationDrag(drag({type:"scrpgHeroDie",die:"d10"})),{die:"d10"});
    assert.equal(readHeroCreationDrag(drag({type:"scrpgHeroDie",die:"d20"})),null);
    assert.equal(readHeroCreationDrag(drag({type:"scrpgHeroTrait",traitType:"ability",name:"No"})),null);
    assert.equal(readHeroCreationDrag(drag({type:"Item",uuid:"Item.example"})),null);
});

test("trait and die drops preserve duplicate names, enforce target type, and refuse read-only or compendium actors",async()=>{
    const created=[],updated=[];
    const actor={type:"hero",isOwner:true,system:{mode:"yellow1"},items:new Map([
        ["one",{id:"one",type:"quality"}],["two",{id:"two",type:"ability"}]
    ]),createEmbeddedDocuments:async(_type,[entry])=>created.push(entry)};
    const sheet={actor,isEditable:true,_updateBookTraitDie:async(...args)=>updated.push(args)};
    const power={traitType:"power",name:"Flight"};
    assert.equal(await applyCreationDrag(sheet,target(true,"power"),power),true);
    assert.equal(await applyCreationDrag(sheet,target(true,"power"),power),true);
    assert.deepEqual(created,[...Array(2)].map(()=>({type:"power",name:"Flight",system:{dieType:"d4",aux:"yellow1"}})));
    assert.equal(await applyCreationDrag(sheet,target(true,"quality"),power),false);
    assert.equal(await applyCreationDrag(sheet,target(false,null,"two"),{die:"d8"}),false);
    assert.equal(await applyCreationDrag(sheet,target(true,"quality","one"),{die:"d12"}),true);
    assert.deepEqual(updated,[["one","d12"]]);
    assert.equal(await applyCreationDrag({...sheet,isEditable:false},target(true,"quality","one"),{die:"d8"}),false);
    actor.pack="scrpg.test";
    assert.equal(await applyCreationDrag(sheet,target(true,"power"),power),false);
});

test("Hero sheet listeners open the chosen tab and reserve only creation drags",async()=>{
    const handlers=new Map(), writes=[], opens=[];
    const root={addEventListener:(kind,callback)=>handlers.set(kind,callback)};
    const sheet={isEditable:true,actor:{id:"hero",type:"hero",isOwner:true,canUserModify:()=>true,system:{mode:"main"},
        createEmbeddedDocuments:async(...args)=>writes.push(args)}};
    globalThis.game={actors:new Map([[sheet.actor.id,sheet.actor]]),user:{}};
    bindHeroCreationSheet(sheet,root,async (actor,options)=>opens.push({actor,options}));
    handlers.get("click")({preventDefault(){}, target:{closest:()=>({dataset:{heroCreationOpen:"personalities"}})}});
    let stop=0;
    const drop=data=>handlers.get("drop")({...drag(data),target:target(true,"quality"),preventDefault(){},stopImmediatePropagation(){stop++;}});
    drop({type:"Item",uuid:"Item.base"});
    drop({type:"scrpgHeroTrait",traitType:"quality",name:"Teamwork"});
    await new Promise(setImmediate);
    assert.equal(stop,1);
    assert.equal(opens[0].options.initialTab,"personalities");
    assert.equal(writes.length,1);
});
