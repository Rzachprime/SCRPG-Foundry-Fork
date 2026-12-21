import {combatEffectDraftView} from "../module/combat-effect-parts.js";
import {test} from "node:test";
import assert from "node:assert/strict";
import {attacksFromFields,effectsFromFields,effectRowLabels} from "../module/combat-attack-builder.js";
import {TaskCheck} from "../module/dice.js";

test("same rank can power multiple attacks but each signed modifier can be placed once",()=>{
    const draft={ranked:[8,5,3],modifiers:[{id:"bonus",value:3},{id:"penalty",value:-4}]};
    const row=(ranks,modifiers,adjustment=0)=>({ranks,modifiers,adjustment});
    const read=(rows)=>attacksFromFields({attackRows:JSON.stringify(rows)},draft);
    assert.deepEqual(read([row(["mid"],["bonus"]),row(["mid","min"],["penalty"],-3)]).map(r=>r.amount),[8,1]);
    assert.equal(read([row(["mid"],["bonus"]),row(["mid"],["bonus"])]),null);
    assert.equal(read([row(["mid"],["foreign"])]),null);
    assert.equal(read([row(["mid","mid"],[])]),null);
    assert.equal(read([row([],[])]),null);
    assert.equal(read(Array.from({length:13},()=>row(["mid"],[]))),null);
    assert.deepEqual(read([row(["min"],["penalty"])]).map(r=>r.amount),[0]);
});

test("the actual roll stores both selected and available signed modifiers before used ones are removed",async()=>{
    const one={id:"selected",type:"mod",name:"Spent",system:{value:3,selected:true}};
    const two={id:"available",type:"mod",name:"Not spent",system:{value:-2,selected:false}};
    const actor={type:"hero",system:{},items:[one,two],
        async deleteEmbeddedDocuments(_kind,[id]) {assert.equal(id,one.id);this.items.shift();}
    };
    globalThis.game={settings:{get:()=>false}};
    globalThis.foundry={dice:{Roll:class {
        dice=[{faces:10,total:9},{faces:8,total:6},{faces:6,total:2}];
        async evaluate(){return this;}
        async toMessage(data){return data;}
    }},applications:{handlebars:{renderTemplate:async()=>""}},documents:{ChatMessage:{getSpeaker:()=>({actor:"hero"})}}};
    try {
        const result=await TaskCheck(actor,{formula:"{d10,d8,d6}",effectKinds:["damage"]});
        assert.deepEqual(actor.items,[two]);
        assert.deepEqual(result.flags.scrpg.combatEffectDraft.modifiers.map(({id,value})=>[id,value]),[["selected",3],["available",-2]]);
        assert.deepEqual(result.flags.scrpg.combatEffectDraft.ranked,[9,6,2]);
    } finally {delete globalThis.game;delete globalThis.foundry;}
});

test("mixed rows calculate action amounts from one snapshot and reject reuse of a modifier",()=>{
    const draft={ranked:[10,6,2],modifiers:[{id:"bonus",value:2}]};
    const row=(kind,adjustment=0,modifiers=[])=>({kind,ranks:["mid"],adjustment,modifiers,persistent:true,exclusive:true});
    const read=rows=>effectsFromFields({attackRows:JSON.stringify(rows)},draft);
    assert.deepEqual(Object.keys(effectRowLabels),["damage","boost","hinder","defend","overcome","recover"]);
    assert.deepEqual(read([row("damage",0,["bonus"]),row("boost",6),row("hinder",2),row("defend"),row("overcome"),row("recover",-7)])
        .map(({kind,amount,persistent,exclusive})=>[kind,amount,persistent,exclusive]),[
        ["damage",8,false,false],["boost",4,true,true],["hinder",3,true,true],
        ["defend",6,false,false],["overcome",6,false,false],["recover",0,false,false]]);
    assert.equal(read([row("boost",0,["bonus"]),row("hinder",0,["bonus"])]),null);
    assert.equal(read([row("invalid")]),null);
    assert.equal(read([row(undefined)])[0].kind,"damage");
});

test("scene conditions seed once into the matching effect and cannot be copied or used for another action",()=>{
    const draft={kinds:["damage","boost"],ranked:[10,7,3],modifiers:[],
        sceneMods:[{id:"scene-all",name:"Wind",action:"all",value:-2},{id:"scene-boost",name:"Morale",action:"boost",value:1}]};
    const view=combatEffectDraftView(draft,effectRowLabels,null);
    assert.deepEqual(JSON.parse(view.initialEffectKinds),["damage","boost"]);
    assert.deepEqual(JSON.parse(view.initialModifierRows),[["scene-all"],["scene-boost"]]);
    assert.equal(view.attackMode,"builder");
    const fields=(first,second)=>({attackRows:JSON.stringify([
        {kind:"damage",ranks:["mid"],adjustment:0,modifiers:first},
        {kind:"boost",ranks:["mid"],adjustment:0,modifiers:second}])});
    assert.deepEqual(effectsFromFields(fields(["scene-all"],["scene-boost"]),draft).map(row=>row.amount),[5,3]);
    assert.equal(effectsFromFields(fields(["scene-boost"],[]),draft),null);
    assert.equal(effectsFromFields(fields(["scene-all"],["scene-all"]),draft),null);
});

test("TaskCheck adds matching Scene conditions to Basic Attack once without making them character items",async()=>{
    const actor={id:"hero",uuid:"Actor.hero",type:"hero",system:{},items:[],
        deleteEmbeddedDocuments:()=>assert.fail("Scene mods are not embedded items")};
    const row=(id,value,action)=>({id,name:id,value,action,enabled:true,scope:"everyone"});
    globalThis.canvas={scene:{id:"map",getFlag:()=>({sourceUuid:"Actor.scene",participants:[actor.uuid],
        rows:[row("Wind",-1,"all"),row("High ground",2,"attack"),row("unused",9,"boost")].map((mod,i)=>({...mod,id:"mod"+i}))})}};
    globalThis.game={settings:{get:()=>false}};
    let shown=[];
    globalThis.foundry={dice:{Roll:class {
        dice=[{faces:10,total:9},{faces:8,total:6},{faces:6,total:2}];
        async evaluate(){return this;}
        async toMessage(data){return data;}
    }},applications:{handlebars:{renderTemplate:async(_path,data)=>{shown=data.sceneMods;return "";}}},documents:{ChatMessage:{getSpeaker:()=>({actor:"hero"})}}};
    try {
        const {flags}=await TaskCheck(actor,{formula:"{d10,d8,d6}",basicAction:"Attack"});
        const {combatEffect,combatEffectDraft}=flags.scrpg;
        assert.equal(combatEffect.amount,7);
        assert.deepEqual(combatEffectDraft.modifiers,[]);
        assert.deepEqual(shown.map(mod=>[mod.action,mod.signed]),[["all","-1"],["attack","+2"]]);
        const view=combatEffectDraftView(combatEffectDraft,effectRowLabels,combatEffect);
        const attackRows=JSON.stringify([{kind:"damage",ranks:["mid"],adjustment:0,modifiers:JSON.parse(view.initialModifierRows)[0]}]);
        assert.equal(effectsFromFields({attackRows},combatEffectDraft)[0].amount,7);
    } finally {delete globalThis.canvas;delete globalThis.game;delete globalThis.foundry;}
});

test("Attack-only Scene Hinder applies once to a mixed card, never to its Boost",()=>{
    const draft={kinds:["damage","boost"],ranked:[9,5,3],modifiers:[],
        sceneMods:[{id:"scene-smoke",name:"Smoke",action:"attack",value:-2}]};
    const rows=[
        {kind:"damage",ranks:["mid"],adjustment:0,modifiers:[]},
        {kind:"boost",ranks:["min"],adjustment:0,modifiers:[]},
        {kind:"damage",ranks:["mid"],adjustment:0,modifiers:[]}
    ];
    const result=(rows,draft)=>effectsFromFields({attackRows:JSON.stringify(rows)},draft).map(row=>row.amount);
    assert.deepEqual(result(rows,draft),[3,1,5],"the Boost still uses raw 3 (a +1 Boost)");
    assert.deepEqual(result(rows,{...draft,sceneMods:[]}),[5,1,5]);
    assert.deepEqual(result(rows.map((row,i)=>({...row,modifiers:i===2?["scene-smoke"]:[]})),draft),[5,1,3]);
});
