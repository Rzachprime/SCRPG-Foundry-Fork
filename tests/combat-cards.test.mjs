import assert from "node:assert/strict";
import {test} from "node:test";
import {basicCombatEffect,effectKindsForAbility,applyChatEffect,bindCombatEffectDrop,targetEffectActors,EFFECT_MIME} from "../module/combat-cards.js";

const message = (id,effect,source,visible=true) => ({id,isContentVisible:visible,getFlag:(_,key)=>key==="combatEffect" ? effect : source});
const actor = (type="hero",value=22) => {
    const doc={type,name:"Test",uuid:"Actor."+type,isOwner:true,items:[],receipt:[],updates:[],
        system:{wounds:{value,max:30},health:{redHigh:5,yellowHigh:15},scene:"green",statusDie:{green:"d6",yellow:"d8",red:"d10"}},
        getFlag:()=>doc.receipt,
        async update(patch) {
            doc.updates.push(patch);
            doc.receipt=patch["flags.scrpg.appliedCombatEffects"];
            const next=patch["system.wounds.value"];
            if (next!==undefined) doc.system.wounds.value=next;
        },
        async createEmbeddedDocuments(_kind,[item]) {
            doc.items.push({...item,getFlag:(_scope,key)=>item.flags.scrpg[key]});
        }};
    return doc;
};

test("basic Attack uses modified Mid; Boost and Hinder use the published result bands",()=>{
    const dice=[{total:12},{total:8},{total:1}];
    const current=[{system:{value:-1}}];
    assert.equal(basicCombatEffect("Attack",dice,current).amount,7);
    assert.equal(basicCombatEffect("Boost",dice,current).amount,2);
    assert.equal(basicCombatEffect("Hinder",dice).amount,3);
    assert.equal(basicCombatEffect("Hinder",dice,[{system:{value:4}}]).amount,4);
    assert.equal(basicCombatEffect("Boost",[{total:6},{total:1},{total:1}],[{system:{value:-1}}]),null);
    assert.equal(basicCombatEffect("Defend",dice),null);
    assert.deepEqual(effectKindsForAbility({type:"ability",system:{type:"A",icon:{attack:true,hinder:true}}}),["damage","hinder"]);
    assert.deepEqual(effectKindsForAbility({type:"ability",system:{type:"R",icon:{attack:true}}}),[]);
});

test("the same damage card can hit separate recipients, never the same actor twice",async()=>{
    const hero=actor(), villain=actor("villain",7), dmg=message("abc",{kind:"damage",amount:8});
    assert.deepEqual(await applyChatEffect(hero,dmg),{kind:"damage",amount:8,health:14});
    assert.equal(hero.updates[0]["system.thirdDieName"],"yellow");
    assert.equal(hero.updates[0]["system.thirdDie"],"d8");
    assert.deepEqual(await applyChatEffect(hero,dmg),{reason:"already"});
    assert.deepEqual(await applyChatEffect(hero,message("def",{kind:"damage",amount:2},"abc")),{reason:"already"});
    assert.deepEqual(await applyChatEffect(villain,dmg),{kind:"damage",amount:7,health:0});
    assert.equal(villain.updates[0]["system.thirdDie"],undefined);
});

test("mod drops create unselected signed cards and still reject repeats after a mod is consumed",async()=>{
    const hero=actor(), boost=message("boost",{kind:"boost",amount:2,label:"Careful setup",persistent:true});
    const hinder=message("hinder",{kind:"hinder",amount:3,exclusive:true});
    assert.equal((await applyChatEffect(hero,boost)).kind,"boost");
    assert.equal((await applyChatEffect(hero,hinder)).kind,"hinder");
    assert.deepEqual(hero.items.map(item=>item.system),[
        {value:2,named:true,selected:false,persistent:true,exclusive:false},
        {value:-3,named:true,selected:false,persistent:false,exclusive:true}
    ]);
    hero.items.length=0;
    assert.deepEqual(await applyChatEffect(hero,boost),{reason:"already"});
});

test("drop gate rejects hidden rolls, unsupported actors and invalid data",async()=>{
    const hero=actor();
    assert.deepEqual(await applyChatEffect(hero,message("x",{kind:"healing",amount:2})),{reason:"unavailable"});
    assert.deepEqual(await applyChatEffect(hero,message("x",{kind:"damage",amount:2},null,false)),{reason:"unavailable"});
    hero.isOwner=false;
    assert.deepEqual(await applyChatEffect(hero,message("x",{kind:"damage",amount:2})),{reason:"not-owner"});
    assert.deepEqual(await applyChatEffect(actor("singleMinion"),message("x",{kind:"damage",amount:2})),{reason:"not-owner"});
    assert.equal(hero.updates.length,0);
});

test("target wizard deduplicates linked tokens and shows only editable eligible targets",()=>{
    const hero=actor(), villain=actor("villain"), lieutenant=actor("lieutenant");
    const tokens=[{actor:hero},{actor:hero},{actor:villain,document:{hidden:true}},{actor:lieutenant}];
    assert.deepEqual(targetEffectActors(tokens),[hero]);
    assert.deepEqual(targetEffectActors(tokens,true),[hero,villain]);
});

test("sheet's actual drop event reads a stored message, not a payload-provided damage number",async()=>{
    const hero=actor(), stored=message("roll",{kind:"damage",amount:5});
    const listeners=new Map(), notices=[];
    const sheet={actor:hero,isEditable:true};
    const root={addEventListener:(name,cb)=>listeners.set(name,cb)};
    globalThis.game={messages:new Map([["roll",stored]])};
    globalThis.ui={notifications:{info:x=>notices.push(x),warn:x=>notices.push(x)}};
    bindCombatEffectDrop(sheet,root);
    listeners.get("drop")({dataTransfer:{types:[EFFECT_MIME],getData:()=>"roll"},preventDefault(){},stopImmediatePropagation(){}});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(hero.system.wounds.value,17);
    assert.match(notices[0],/5 Damage applied/);
});
