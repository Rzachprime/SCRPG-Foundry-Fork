import {test} from "node:test";
import assert from "node:assert/strict";
import {applyVillainSelection, bindVillainCreationDialog, villainCreationKind, villainCreationCatalog} from "../module/villain-creation.js";
test("Villain categories exclude Hero traits and private packs", async () => {
 assert.equal(villainCreationKind({type:"principles"}), null);
 assert.equal(villainCreationKind({type:"ability",system:{aux:"hero"}}), null);
 assert.equal(villainCreationKind({type:"ability", flags:{scrpg:{villainGroup:"Upgrade"}}}), "Upgrade");
 globalThis.game={packs:[{visible:false,documentName:"Item",getIndex(){throw Error("private");}}]};
 assert.deepEqual(await villainCreationCatalog(), []);
});
test("selection delegates Health, keeps duplicate names, copies Items and checks permissions", async () => {
 const copied=[],builds=[];
 const sheet={isEditable:true,actor:{isOwner:true,type:"villain",createEmbeddedDocuments:async (_,rows)=>copied.push(...rows)},applyVillainBuild:async data=>builds.push(data)};
 const doc=type=>({type,visible:true,system:{aux:"villain"},toObject:()=>({_id:"source",name:"Same",type,system:{}})});
 await applyVillainSelection(sheet,[doc("villainApproach"),doc("ability"),doc("ability")]);
 assert.equal(builds.length,1); assert.equal(copied.length,2); assert.equal(copied[0]._id,undefined);
 await assert.rejects(applyVillainSelection(sheet,[{...doc("ability"),visible:false}]));
 await assert.rejects(applyVillainSelection(sheet,[doc("villainArchetype"),doc("villainArchetype")]));
 sheet.actor.isOwner=false; assert.equal(await applyVillainSelection(sheet,[doc("ability")]),false);
});

test("native Villain source drop and sheet button open the V2 helper without writing", async () => {
 let opened=0;
 globalThis.foundry={appv1:{sheets:{ActorSheet:class {get isEditable(){return true;}}}}, utils:{escapeHTML:String},applications:{api:{DialogV2:{wait:async options=>{opened++;assert.match(options.content,/checked/);return null;}}}}};
 globalThis.game={packs:[]};
 const source={uuid:"Item.example",type:"villainApproach",name:"Example",visible:true};
 globalThis.Item={implementation:{fromDropData:async()=>source}};
 const {SCRPGVillainSheet}=await import("../module/sheets/SCRPGNPCSheets.js");
 const sheet=new SCRPGVillainSheet();sheet.actor={isOwner:true,type:"villain",name:"Test",update(){throw Error("unexpected write");}};
 await sheet._onDropItem({},{});assert.equal(opened,1);
 foundry.applications.api.DialogV2.wait=async()=>{opened++;return null;};
 await sheet.handleNPCAction("villain-creation",{dataset:{}});assert.equal(opened,2);
});


test("Villain helper exports native Items and compatible named trait and dice drags",async()=>{
 const callbacks=new Map();
 const control=(key,dataset={})=>({dataset,addEventListener:(event,fn)=>callbacks.set(key+":"+event,fn)});
 const item=control("item",{villainDragItem:"Compendium.local.pack.Item.ab"});
 const die=control("die",{villainDieDrag:"d8"});
 const name={value:"Quick Study"};
 const prop={
    "[data-villain-options]":{querySelectorAll:()=>[item]},
    "[data-villain-trait-name]":name,
    "[data-villain-trait-type]":{value:"quality"},
    "[data-villain-drag-trait]":control("trait"),
    "[data-villain-create-trait]":control("add")
 };
 const root={querySelector:s=>prop[s],querySelectorAll:()=>[die]};
 const added=[];
 globalThis.ui={notifications:{info(){},warn(){}}};
 const sheet={isEditable:true,actor:{isOwner:true,type:"villain",createEmbeddedDocuments:async(_type,data)=>added.push(...data)}};
 bindVillainCreationDialog(root,sheet);
 const payloads=[];
 const event={dataTransfer:{setData:(type,text)=>{assert.equal(type,"text/plain");payloads.push(JSON.parse(text));}}};
 for(const key of ["item","die","trait"]) callbacks.get(key+":dragstart")(event);
 await callbacks.get("add:click")();
 assert.deepEqual(payloads,[
  {type:"Item",uuid:"Compendium.local.pack.Item.ab"},{type:"scrpgHeroDie",die:"d8"},
  {type:"scrpgHeroTrait",traitType:"quality",name:"Quick Study"}
 ]);
 assert.deepEqual(added,[{type:"quality",name:"Quick Study",system:{dieType:"d4"}}]);
});
