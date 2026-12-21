import assert from "node:assert/strict";
import {test} from "node:test";
import {createSceneInitiativeController,withSceneInitiativeWrite} from "../module/scene-initiative-controller.js";

const getable=rows=>Object.assign(rows,{get:id=>rows.find(row=>row.id===id)});

test("shared controllers serialize competing native and sheet writes; exact token enrollment keeps its identity",async()=>{
    const world={id:"hero",uuid:"Actor.hero",name:"World Hero",documentName:"Actor",testUserPermission:()=>true};
    const token={uuid:"Scene.world.Token.hero",name:"Map Hero",documentName:"Token",actor:world};
    const items=getable([]);
    let committed=0, release;
    const blocked=new Promise(resolve=>release=resolve);
    const scene={id:"scene",uuid:"Actor.scene",name:"Scene",type:"scene",isOwner:true,items,system:{},
        async createEmbeddedDocuments(type,rows){
            assert.equal(type,"Item");
            await blocked;
            committed++;
            const result=rows.map((row,i)=>({...row,id:String(i)}));
            items.push(...result);
            return result;
        }};
    let syncMods=0;
    const opts={session:{user:{isGM:true}}, resolve:async ref=>ref===token.uuid ? token : world,
        syncMods:()=>syncMods++};
    const native=createSceneInitiativeController(scene,opts);
    const sheet=createSceneInitiativeController(scene,opts);
    const pending=native.add(token.uuid,{exactToken:true});
    assert.equal(await sheet.add(world.uuid),false);
    assert.equal(await withSceneInitiativeWrite(scene,()=>assert.fail("tracker must share this lock")),false);
    release();
    const [accepted]=await pending;
    assert.equal(accepted.system.actorUuid,token.uuid);
    assert.equal(accepted.name,token.name);
    await assert.rejects(native.add(token.uuid,{exactToken:true}),/already on/);
    assert.equal(committed,1);
    assert.equal(syncMods,1);
    assert.equal(await withSceneInitiativeWrite(scene,()=>true),true);
});

test("the Scene sheet routes a drop and initiative commands through the shared controller",async()=>{
    globalThis.foundry={appv1:{sheets:{ActorSheet:class {}}}};
    globalThis.game={user:{isGM:true}};
    globalThis.ui={notifications:{warn:message=>assert.fail(message)}};
    const {default:Sheet}=await import("../module/sheets/SCRPGCharacterSheet.js");
    let opened=0;
    const minion={uuid:"Actor.minion",name:"Minion",documentName:"Actor",
        testUserPermission:()=>true,sheet:{render(flag){assert.equal(flag,true);opened++;}}};
    globalThis.fromUuid=async ref=>ref===minion.uuid ? minion : null;
    const items=getable([]);
    const state={activeInitiativeId:"",advancedDoomsdayIds:["done"],initiativeStarted:false};
    const scene={uuid:"Actor.scene",name:"Scene",documentName:"Actor",isOwner:true,type:"scene",items,system:state,
        testUserPermission:()=>true,
        async createEmbeddedDocuments(type,rows){
            assert.equal(type,"Item");
            const created=rows.map(row=>({...row,id:String(items.length),async update(patch){this.system.acted=patch["system.acted"];}}));
            items.push(...created);
            return created;
        },
        async update(patch){
            for (const [key,value] of Object.entries(patch)) state[key.split(".").at(-1)]=value;
            return this;
        },
        async updateEmbeddedDocuments(type,rows){
            assert.equal(type,"Item");
            for (const row of rows) items.get(row._id).system.acted=row["system.acted"];
        },
        async deleteEmbeddedDocuments(type,ids){
            assert.equal(type,"Item");
            for (const id of ids) items.splice(items.findIndex(row=>row.id===id),1);
        }};
    const sheet=Object.assign(Object.create(Sheet.prototype),{actor:scene,isEditable:true});
    const click=(name,id)=>sheet.useSceneInitiative({dataset:{sceneInitiativeCommand:name},closest:()=>({dataset:{sceneInitiativeId:id}})});
    await sheet._onDropActor({target:{closest:selector=>selector==="[data-scene-initiative-drop]"}},{uuid:minion.uuid});
    assert.equal(items[0].system.actorUuid,minion.uuid);
    await click("add-scene");
    assert.equal(items[1].system.actorUuid,scene.uuid);
    await click("active","0");
    assert.equal(state.activeInitiativeId,"0");
    await click("open","0");
    assert.equal(opened,1);
    await click("done","0");
    assert.equal(items[0].system.acted,true);
    assert.equal(state.activeInitiativeId,"");
    await click("return","0");
    assert.equal(items[0].system.acted,false);
    await click("active","1");
    await click("remove","1");
    assert.equal(items.length,1);
    await click("done","0");
    await click("reset");
    assert.equal(items[0].system.acted,false);
    assert.deepEqual(state,{activeInitiativeId:"",advancedDoomsdayIds:[],initiativeStarted:false});
});
