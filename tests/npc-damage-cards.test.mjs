import {test} from "node:test";
import assert from "node:assert/strict";
import {applyTargetChatEffect, EFFECT_MIME,targetEffectActors} from "../module/combat-cards.js";
import {bindCompactNpcCombat,npcCombatView} from "../module/npcs/compact-combat.js";
import {npcDamageState} from "../module/npcs/damage-inbox.js";

const tick=()=>new Promise(resolve=>setImmediate(resolve));

test("a real Minion sheet stages visible damage, applies manual and auto saves, and blocks repeated cards",async()=>{
    const writes=[],rolls=[],notes=[];
    class ActorSheet {
        constructor(actor){this.actor=actor;this.isEditable=true;}
    }
    globalThis.foundry={appv1:{sheets:{ActorSheet}},utils:{escapeHTML:String},
        dice:{Roll:class {
            constructor(formula){this.formula=formula;this.total=12;}
            async evaluate(){rolls.push(this.formula);return this;}
            async toMessage(){}
        }},documents:{ChatMessage:{getSpeaker:()=>({}),create:async()=>{}}}};
    globalThis.ui={notifications:{warn:message=>notes.push(message)}};
    const actor={type:"singleMinion",name:"Minion",uuid:"Actor.minion",id:"minion",isOwner:true,
        system:{dieType:"d8",saveModifier:0},getFlag:(_,key)=>actor.flags[key],flags:{},
        async update(patch){
            writes.push(patch);
            for(const [key,value] of Object.entries(patch)){
                if(key==="system.dieType") actor.system.dieType=value;
                if(key==="system.knockedOut") actor.system.knockedOut=value;
                const match=key.match(/^flags\.scrpg\.(\w+)\.(\w+)$/);
                if(match) (actor.flags[match[1]]??={})[match[2]]=value;
            }
        }};
    const {SCRPGMinionSheet}=await import("../module/sheets/SCRPGNPCSheets.js");
    const sheet=new SCRPGMinionSheet(actor);actor.sheet=sheet;
    const card=(id,amount,kind="damage",visible=true)=>({id,isContentVisible:visible,
        getFlag:(_,key)=>key==="combatEffect" ? {kind,amount,label:kind} : undefined});
    const first=card("first",4),second=card("second",5),third=card("third",3);
    globalThis.game={messages:new Map([first,second,third,card("hidden",9,"damage",false),card("hinder",2,"hinder")].map(msg=>[msg.id,msg]))};
    const events={};
    const root={addEventListener:(key,fn)=>events[key]=fn};
    const panel={closest:()=>null,querySelector:key=>key==="[data-npc-combat-damage]" ? field : null};
    const field={value:"0",isConnected:true,dataset:{},matches:key=>key==="[data-npc-combat-damage]",
        closest(selector){return selector==="[data-npc-combat]" ? panel : null;}};
    sheet.form={querySelector:selector=>selector.includes("damage") ? field : {checked:false}};
    bindCompactNpcCombat(sheet,root);
    async function drop(id) {
        events.drop({target:field,dataTransfer:{types:[EFFECT_MIME],getData:()=>id},preventDefault(){},stopImmediatePropagation(){}});
        await tick();
    }
    await drop("hidden");assert.equal(npcDamageState(actor).pending,null);
    await drop("first");
    assert.equal(field.value,"4");assert.equal(rolls.length,0);
    assert.equal(npcCombatView(actor,[],"self",sheet).scratch,"4");
    await drop("second");assert.match(notes.at(-1),/Resolve or clear/);
    field.value="3";
    await sheet.handleNPCAction("save",{dataset:{}});
    assert.equal(rolls[0],"d8");assert.equal(field.value,"0");
    assert.equal(npcDamageState(actor).pending,null);
    assert.ok(writes.some(patch=>patch["system.dieType"]==="d6"&&patch["flags.scrpg.npcDamageInbox.self"]?.receipts.includes("first")));
    await drop("first");assert.equal(rolls.length,1);assert.equal(npcDamageState(actor).pending,null);
    await drop("hinder");assert.equal(actor.flags.npcCombatChips.self[0].tray,"pool");assert.equal(actor.flags.npcCombatChips.self[0].value,-2);
    const option=(name,checked)=>({checked,dataset:name ? {npcField:name} : {},
        closest(selector){return selector.includes("autoSaveDamage") ? this : null;}});
    events.change({target:option("autoSaveDamage",true)});await tick();
    events.change({target:option("",true)});await tick();
    await drop("second");
    assert.equal(rolls.at(-1),"2d6kh");
    assert.equal(npcDamageState(actor).pending,null);
    assert.equal(npcDamageState(actor).auto,true);
    assert.deepEqual(targetEffectActors([{actor},{actor}],false,"damage"),[actor]);
    assert.deepEqual(targetEffectActors([{actor}],false,"boost"),[]);
    const result=await applyTargetChatEffect(actor,third);
    assert.deepEqual(result,{kind:"npcSave",amount:3});
    assert.equal(rolls.at(-1),"2d4kh");
    assert.deepEqual(await applyTargetChatEffect(actor,third),{reason:"already"});
});
