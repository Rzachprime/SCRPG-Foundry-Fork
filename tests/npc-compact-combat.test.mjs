import {test} from "node:test";
import assert from "node:assert/strict";
import {adjustedNpcSave, cleanNpcChip, npcChipTotal, npcCombatView, spentNpcChipPatch} from "../module/npcs/compact-combat.js";

const chip=(id,tray,value,persistent=false)=>({id,tray,value,persistent,label:id});
const badge= (actions) => ({actionIcons:actions.map(name=>({name,key:name.toLowerCase()}))});
const model = (chips) => ({
    type:"singleMinion",name:"Minion",id:"minion-id",uuid:"Actor.minion-id",isOwner:true,
    items:[],system:{dieType:"d6",knockedOut:false,commandedAction:"Attack",saveModifier:0},
    getFlag:()=>({self:chips})
});

test("adjustment signs are independent, and unrelated/persistent chips are not spent",()=>{
    const chips=[chip("B","damage",2),chip("H","damage",-1),chip("SB","save",4,true),chip("A","action",2),chip("Pool","pool",9)];
    const actor=model(chips);
    assert.deepEqual(adjustedNpcSave(chips,6,-1),{raw:6,damage:5,damageMod:1,saveMod:3});
    assert.equal(adjustedNpcSave(chips,0).damage,0);
    assert.equal(adjustedNpcSave([chip("R","damage",8)],3).damage,0);
    assert.equal(cleanNpcChip(chip("bad.scope","save",2)),null);
    assert.equal(cleanNpcChip(chip("bad","save",100)),null);
    assert.equal(npcChipTotal(chips,"action"),2);
    assert.deepEqual(spentNpcChipPatch(actor,"self",chips,["damage","save"])["flags.scrpg.npcCombatChips.self"],chips.slice(2));
    assert.deepEqual(npcCombatView(actor,["Attack"]).actionIcons,badge(["Attack"]).actionIcons);
});

test("real single-die sheet passes adjusted damage/save into existing policies and spends only used one-use chips", async()=>{
    const writes=[],rolls=[],messages=[];
    class ActorSheet {
        constructor(actor){this.actor=actor;this.isEditable=true;}
        getData(){return {};}
    }
    globalThis.foundry={appv1:{sheets:{ActorSheet}},utils:{escapeHTML:String},
        dice:{Roll:class {
            constructor(formula){this.formula=formula;this.total=6;}
            async evaluate(){rolls.push(this.formula);return this;}
            async toMessage(data){messages.push(data);}
        }},
        documents:{ChatMessage:{getSpeaker:()=>({}),create:async data=>messages.push(data)}}};
    try {
        const {SCRPGMinionSheet,SCRPGLieutenantSheet}=await import("../module/sheets/SCRPGNPCSheets.js");
        const chips=[chip("B","damage",2),chip("H","damage",-1,true),chip("SB","save",3),chip("AH","action",-1)];
        const actor={...model(chips),async update(patch){writes.push(patch);}};
        const npc=new SCRPGMinionSheet(actor);
        let incoming="6";
        npc.form={querySelector:selector=>selector.includes("damage") ? {value:incoming} : {checked:true}};
        await npc.handleNPCAction("save",{dataset:{}});
        assert.deepEqual(rolls,["2d6kh + 3"]);
        assert.equal(writes[0]["system.dieType"],"d4");
        assert.deepEqual(writes[0]["flags.scrpg.npcCombatChips.self"],[chips[1],chips[3]]);
        assert.match(messages[0].flavor,/6 incoming → 5/);
        globalThis.canvas={scene:{id:"test-map",getFlag:()=>({sourceUuid:"Actor.scene",participants:[actor.uuid],rows:[
            {id:"cover",name:"Smoke",value:-2,scope:"everyone",action:"attack",enabled:true},
            {id:"unrelated",name:"Training",value:10,scope:"everyone",action:"boost",enabled:true}
        ]})}};
        await npc.handleNPCAction("roll-action",{dataset:{actionName:"Attack"}});
        assert.equal(rolls.at(-1),"d6 - 3");
        assert.match(messages.at(-1).flavor,/Scene Mods: Smoke \(-2\)/);
        assert.doesNotMatch(messages.at(-1).flavor,/Training/);
        delete globalThis.canvas;
        assert.deepEqual(writes[1]["flags.scrpg.npcCombatChips.self"],chips.slice(0,3));
        const lieutenant=new SCRPGLieutenantSheet({...actor,type:"lieutenant"});
        lieutenant.form=npc.form;
        incoming="13"; // 12 adjusted, at a d6 Lieutenant's immediate KO threshold
        await lieutenant.handleNPCAction("save",{dataset:{}});
        assert.equal(rolls.length,2);
        assert.equal(writes[2]["system.knockedOut"],true);
        assert.deepEqual(writes[2]["flags.scrpg.npcCombatChips.self"],chips.slice(1));
        incoming="0";
        await lieutenant.handleNPCAction("save",{dataset:{}});
        assert.equal(writes.length,3);
    } finally {delete globalThis.foundry;delete globalThis.canvas;}
});
test("compact entry handlers create a signed chip, move it to the chosen tray, and reject cross-NPC drags", async()=>{
    const {bindCompactNpcCombat}=await import("../module/npcs/compact-combat.js");
    const {EFFECT_MIME}=await import("../module/combat-cards.js");
    let chips=[];
    const actor={...model([]),getFlag:()=>({self:chips}),
        async update(patch){chips=patch["flags.scrpg.npcCombatChips.self"];}};
    const listener={};
    const root={addEventListener:(key,fn)=>listener[key]=fn};
    const noop=()=>{};
    const cmd={dataset:{npcChipAction:"hinder"},closest(selector){
        return selector==="[data-npc-combat]" ? {querySelector:field=>field.includes("persistent") ? {checked:true} : {value:"2"}}
            : selector==="[data-npc-chip-action]" ? this : null;
    }};
    const drag={dataset:{npcChipId:"comp001"},closest(selector){return selector.includes("[draggable]") ? this : null;}};
    const tray={dataset:{npcChipTray:"damage"},closest(selector){return selector==="[data-npc-chip-tray]" ? this : null;}};
    const data=new Map();
    const dataTransfer={get types(){return [...data.keys()];},getData:key=>data.get(key) ?? "",setData:(key,val)=>data.set(key,val)};
    const event={dataTransfer,preventDefault:noop,stopImmediatePropagation:noop};
    globalThis.foundry={utils:{randomID:()=>"comp001"}};
    globalThis.game={messages:new Map([["m1",{id:"m1",isContentVisible:true,getFlag:(_scope,key)=>key==="combatEffect"?
        {kind:"boost",amount:3,label:"Charm"}:null}],[ "m2",{id:"m2",isContentVisible:false,getFlag:()=>assert.fail("Hidden chat effect read")} ]])};
    globalThis.game.messages.set("mixed",{
        id:"mixed",isContentVisible:true,getFlag:(_scope,key)=>key==="combatAttackRows" ? [
            {number:1,effect:{kind:"damage",amount:6}},
            {number:2,effect:{kind:"hinder",amount:2,label:"Suppressive fire"}},
            {number:3,effect:{kind:"boost",amount:0}}
        ] : key==="combatEffectRoll" ? "origin" : null
    });
    globalThis.ui={notifications:{warn:message=>assert.fail(message)}};
    try {
        bindCompactNpcCombat({actor,isEditable:true},root);
        listener.click({...event,target:cmd});
        await Promise.resolve();
        assert.equal(chips[0].value,-2);
        assert.equal(chips[0].persistent,true);
        assert.equal(chips[0].tray,"pool");
        listener.dragstart({...event,target:drag});
        listener.drop({...event,target:tray});
        await Promise.resolve();
        assert.equal(chips[0].tray,"damage");
        const [key]=data.keys();
        data.set(key,JSON.stringify({actor:"Actor.other",scope:"self",id:"comp001"}));
        listener.drop({...event,target:{...tray,dataset:{npcChipTray:"save"}}});
        await Promise.resolve();
        assert.equal(chips[0].tray,"damage");
        data.clear();
        data.set(EFFECT_MIME,"m2");
        listener.drop({...event,target:tray});
        await Promise.resolve();
        assert.equal(chips.length,1);
        data.set(EFFECT_MIME,"m1");
        listener.drop({...event,target:tray});
        await Promise.resolve();
        assert.equal(chips[1].value,3);
        assert.equal(chips[1].tray,"damage");
        data.set(EFFECT_MIME,JSON.stringify({messageId:"mixed",number:2,amount:10000}));
        listener.drop({...event,target:tray});
        await Promise.resolve();
        assert.deepEqual(chips[2],{id:"chat-origin-hinder-secondary",tray:"damage",value:-2,label:"Suppressive fire",persistent:false});
        listener.drop({...event,target:tray});
        await Promise.resolve();
        data.set(EFFECT_MIME,JSON.stringify({messageId:"mixed",number:3}));
        listener.drop({...event,target:tray});
        await Promise.resolve();
        assert.equal(chips.length,3,"the same row and an inert row cannot create new modifiers");
    } finally {for(const key of ["foundry","game","ui"]) delete globalThis[key];}
});
