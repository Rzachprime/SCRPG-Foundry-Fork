import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile} from "node:fs/promises";
import {attackDiceParts} from "../module/combat-cards.js";
import {TaskCheck} from "../module/dice.js";
import {attackModifiers,attacksFromFields,initialAttackModifierRows} from "../module/combat-attack-builder.js";
import {combatEffectDraftView} from "../module/combat-effect-parts.js";
import {heroAddAllModifierUpdates,heroRollModifiers,borneOfConflictExtraAttacks} from "../module/hero-roll-modifiers.js";

const mod = (id,value, selected=false, persistent=false, exclusive=false) => ({type:"mod",id,name:id,system:{value,selected,persistent,exclusive}});
const ids = result => result.selected.map(item=>item.id);

test("bulk selects only available, eligible Items; requires a choice among exclusive penalties",()=>{
 const items=[mod("one",1,true),mod("two",2),mod("ex1",3,false,true,true),mod("ex2",4,false,false,true),
  mod("pen",-2),mod("pers",-1,false,true),mod("pex1",-3,false,false,true),mod("pex2",-4,false,true,true)];
 assert.deepEqual(heroAddAllModifierUpdates(items,1).map(i=>i._id),["two"]);
 assert.deepEqual(heroAddAllModifierUpdates(items,-1).map(i=>i._id),["pen","pers"]);
 assert.equal(heroRollModifiers(items).requiresChoice,-1);
 items.at(-1).system.selected=true;
 assert.deepEqual(ids(heroRollModifiers(items)),["one","pen","pers","pex2"]);
 assert.deepEqual(ids(heroRollModifiers(items,{manualPenalties:true})),["one","pex2"]);
});

test("native Basic Attack spends chosen and compulsory modifiers once and excludes unspent chips from adjustments",async()=>{
 let rendered, posted; const updates=[], deletions=[];
 globalThis.game={settings:{get:(_,key)=>key==="mod"}};
 globalThis.foundry={dice:{Roll:class {async evaluate(){return this;} dice=[{total:9,faces:10},{total:6,faces:8},{total:2,faces:6}]; async toMessage(data){posted=data;return {id:"test"};}}},
   applications:{handlebars:{renderTemplate:async (_,ctx)=>{rendered=ctx;return "";}}},documents:{ChatMessage:{getSpeaker:()=>({})}}};
 const items=[mod("used",2,true),mod("unused",3),mod("penalty",-1),mod("persistent",-1,false,true)];
 const actor={system:{},type:"hero",items,deleteEmbeddedDocuments:async (_, list)=>deletions.push(...list),
  updateEmbeddedDocuments:async (_,rows)=>updates.push(...rows)};
 await TaskCheck(actor,{formula:"{d10,d8,d6}",basicAction:"Attack"});
 assert.deepEqual(rendered.selectedmods.map(item=>item.id),["used","penalty","persistent"]);
 assert.deepEqual(deletions,["used","penalty"]);
 assert.deepEqual(updates,[{_id:"persistent","system.selected":false}]);
 const {combatEffectDraft:draft,combatEffect}=posted.flags.scrpg;
 const data=combatEffectDraftView(draft,{damage:"Damage"},combatEffect);
 assert.equal(data.singleAmount,6); assert.equal(data.attackMode,"builder");
 assert.equal(data.modifiers.length,3);
 assert.deepEqual(draft.rankedFaces,[10,8,6]);
 const [assigned]=JSON.parse(data.initialModifierRows);
 assert.deepEqual(assigned,["used","penalty","persistent"]);
 const attacks=attacksFromFields({attackRows:JSON.stringify([{ranks:["mid"],modifiers:assigned,adjustment:0}])},draft);
 assert.equal(attacks[0].amount,6);
});

test("Borne of Conflict counts held bonuses, assigns distinct selected bonuses and never duplicates chips",()=>{
 const modifiers=attackModifiers([mod("a",1),mod("b",2),mod("c",3),mod("p",-1)]);
 // Synthetic trigger text, not copied source material.
 const item={name:"Borne of Conflict",system:{gameText:"Attack one extra target for each bonus held. Give a different bonus to each attack."}};
 const extra=borneOfConflictExtraAttacks(item,modifiers);
 assert.equal(extra,3);
 const initial=initialAttackModifierRows(modifiers,["a","b","p"],extra);
 assert.deepEqual(initial,[["p"],["a"],["b"],[]]);
 const attacked=attacksFromFields({attackRows:JSON.stringify(initial.map(modifiers=>({ranks:["mid"],modifiers,adjustment:0})))},
  {ranked:[9,6,2],modifiers});
 assert.deepEqual(attacked.map(row=>row.amount),[5,7,8,6]);
});


test("single modifier effect applies the adjusted tier once; compound defaults remain manual",()=>{
 const draft={kinds:["boost"],ranked:[9,5,2],modifiers:[{id:"m",value:3}],selectedModifierIds:["m"]};
 assert.equal(combatEffectDraftView(draft,{boost:"Boost"},null).modifierAmount,3);
 assert.equal(combatEffectDraftView({...draft,kinds:["boost","damage"]},{boost:"Boost",damage:"Damage"},null).modifierAmount,2);
});

test("grouped effects show exact stored die faces; old and invalid faces fall back to rank text",async()=>{
 assert.deepEqual(attackDiceParts(["max","min"],[12,8,6]),[{rank:"max",faces:12},{rank:"min",faces:6}]);
 assert.deepEqual(attackDiceParts(["mid"],[12,20,6]),[{rank:"mid",faces:null}]);
 assert.deepEqual(attackDiceParts(["mid"],undefined),[{rank:"mid",faces:null}]);
 const source=await readFile(new URL("../module/combat-cards.js",import.meta.url),"utf8");
 assert.ok(!source.includes(String.fromCodePoint(0xfffd)));
});
