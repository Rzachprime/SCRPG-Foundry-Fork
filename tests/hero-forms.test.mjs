import assert from "node:assert/strict";
import {test} from "node:test";
import {
    heroFormAbilityKind, heroFormMechanics, heroFormRollTraits, heroFormTraitActive,
    heroFormTraitGroups, canAssignHeroFormTrait, heroFormSlotSelection, heroFormAbilityAvailability
} from "../module/hero-forms.js";

const mechanic = (name,id="special",overrides={})=>({type:"ability",id,name,system:{aux:"green",type:"I"},...overrides});
const trait = (type,id,group,aux)=>({
    id,type,name:id,system:{dieType:"d8",...(aux ? {aux} : {})}, flags:{scrpg:{heroForm:group}}
});
const hero = (items,system={},flags={})=>({type:"hero",items,system,flags:{scrpg:flags}});
const names = docs=>docs.map(item=>item.id);

test("identifies only Green Inherent named or explicitly typed Divided mechanics",()=>{
    assert.equal(heroFormAbilityKind(mechanic("  Divided   Psyche  ")),"dividedPsyche");
    assert.equal(heroFormAbilityKind(mechanic("Split Form","a",{flags:{scrpg:{category:"Divided",audience:"hero"}}})),"splitForm");
    assert.equal(heroFormAbilityKind(mechanic("Renamed special","a",{flags:{scrpg:{heroFormMechanic:"splitForm"}}})),"splitForm");
    assert.equal(heroFormAbilityKind(mechanic("Split Form","a",{system:{aux:"yellow",type:"I"}})),null);
    assert.equal(heroFormAbilityKind(mechanic("Split Form","a",{system:{aux:"green",type:"A"}})),null);
    assert.equal(heroFormAbilityKind(mechanic("Something Else","a",{system:{aux:"green",type:"I",gameText:"Split Form"}})),null);
    assert.equal(heroFormAbilityKind(mechanic("Split Form","a",{flags:{scrpg:{category:"Unrelated"}}})),null);
});

test("Psyche civilian has two distinct quality slots and heroic has two distinct power slots",()=>{
    const q1=trait("quality","q1"),q2=trait("quality","q2"),p1=trait("power","p1"),p2=trait("power","p2");
    const actor=hero([mechanic("Divided Psyche"),q1,q2,p1,p2,{...q1}],{divided:true,civilianMode:true,dividedStatus:true});
    let roster=heroFormRollTraits(actor);
    assert.equal(roster.separateStatus,true);
    assert.deepEqual(roster.slotTypes,["quality","quality"]);
    assert.deepEqual(roster.slots.map(slot=>names(slot.traits)),[["q1","q2"],["q1","q2"]]);
    assert.deepEqual(names(roster.inactive),["p1","p2"]);
    assert.equal(heroFormSlotSelection(actor,{first:"q1",second:"q2"}).valid,true);
    assert.equal(heroFormSlotSelection(actor,{power:"q1",quality:"q1"}).duplicate,true);
    assert.equal(heroFormSlotSelection(actor,{power:"p1",quality:"q2"}).valid,false);
    actor.system.civilianMode=false;
    actor.system.poweredMode=true;
    roster=heroFormRollTraits(actor);
    assert.deepEqual(roster.slotTypes,["power","power"]);
    assert.deepEqual(names(roster.active),["p1","p2"]);
    assert.equal(heroFormSlotSelection(actor,{power:"p1",quality:"p2"}).valid,true);
    assert.equal(heroFormTraitActive(actor,q1),false);
});

test("Split Form has shared P+Q access and keeps civilian, heroic, unassigned, and saved backstory quality distinct",()=>{
    const p1=trait("power","p1","shared"),p2=trait("power","p2","shared"), civilian=trait("power","p3","civilian"),
        heroic=trait("power","p4","heroic"),q1=trait("quality","q1","shared"),q2=trait("quality","q2","shared"),
        unknown=trait("quality","q3"),backstory=trait("quality","q4","heroic");
    backstory.flags.scrpg.heroCreation={generated:"personality-backstory-quality"};
    const actor=hero([mechanic("Split Form"),p1,p2,civilian,heroic,q1,q2,unknown,backstory,{...q1}],{civilianMode:true});
    const groups=heroFormTraitGroups(actor);
    assert.deepEqual(names(groups.shared),["p1","p2","q1","q2","q4"]);
    assert.deepEqual(names(groups.unassigned),["q3"]);
    assert.deepEqual(names(groups.roleplaying),["q4"]);
    assert.equal(groups.sharedQualities,2);
    assert.equal(groups.splitReady,false);
    assert.deepEqual(heroFormRollTraits(actor).slots.map(slot=>names(slot.traits)),[["p1","p2","p3"],["q1","q2","q4"]]);
    assert.equal(canAssignHeroFormTrait(actor,civilian,"shared"),false);
    assert.equal(canAssignHeroFormTrait(actor,p2,"shared"),true);
    assert.equal(canAssignHeroFormTrait(actor,unknown,"heroic"),true);
    assert.equal(canAssignHeroFormTrait(actor,backstory,"heroic"),false);
    assert.equal(canAssignHeroFormTrait(actor,{...heroic},"civilian"),false);
    assert.equal(canAssignHeroFormTrait(actor,heroic,null),true);
    unknown.flags.scrpg.heroForm="heroic";
    assert.equal(heroFormTraitGroups(actor).splitReady,true);
    actor.system.civilianMode=false;
    assert.deepEqual(heroFormRollTraits(actor).slots.map(slot=>names(slot.traits)),[["p1","p2","p4"],["q1","q2","q3","q4"]]);
    assert.equal(heroFormTraitActive(actor,"p3"),false);
});

test("legacy psyche is inferred only in the absence of an explicit mechanic and conflicts fail closed",()=>{
    const p=trait("power","p1");
    const legacy=hero([p],{divided:true,dividedPsyche:true});
    assert.equal(heroFormMechanics(legacy).mechanic,"dividedPsyche");
    const explicit=hero([p],{divided:true,dividedPsyche:true},{dividedMechanic:"splitForm"});
    assert.equal(heroFormMechanics(explicit).mechanic,"splitForm");
    const mixed=hero([p,mechanic("Split Form","split"),mechanic("Divided Psyche","psyche")],{});
    assert.deepEqual(heroFormRollTraits(mixed).slots,[]);
    assert.equal(heroFormMechanics(mixed).conflict,true);
    assert.equal(heroFormTraitActive(mixed,p),false);
    assert.equal(heroFormMechanics(hero([mechanic("Split Form")],{civilianMode:true,poweredMode:true})).conflict,true);
    assert.equal(heroFormMechanics(hero([],{divided:true})).configured,false);
});

test("Modular suppresses Divided and keeps Power choices in the active mode; no ability items are changed",()=>{
    const split=mechanic("Split Form"),p1=trait("power","p1","shared","main"),p2=trait("power","p2","civilian","yellow1");
    const q=trait("quality","q","heroic");
    const actor=hero([split,p1,p2,q],{divided:true,modular:true,mode:"yellow1",civilianMode:true,dividedStatus:true});
    const roster=heroFormRollTraits(actor);
    assert.equal(roster.mechanic,"modular");
    assert.equal(roster.suppressedDivided,true);
    assert.equal(roster.form,null);
    assert.equal(roster.separateStatus,false);
    assert.deepEqual(roster.slots.map(slot=>names(slot.traits)),[["p2"],["q"]]);
    assert.equal(actor.items[0],split);
    assert.equal(actor.system.divided,true);
    assert.equal(heroFormTraitActive(hero([p1,p2,q]),p2),false);
});

test("ability eligibility distinguishes currently unavailable bindings from stale bindings",()=>{
    const p=trait("power","p"),q=trait("quality","q");
    const actor=hero([p,q,mechanic("Divided Psyche")],{civilianMode:true});
    const ability={system:{traitBindings:[{itemId:"p"},{itemId:"q"},{itemId:"gone"},{itemId:"p"}]}};
    assert.deepEqual(heroFormAbilityAvailability(actor,ability),{available:false,inactiveIds:["p"],staleIds:["gone"]});
    assert.deepEqual(heroFormAbilityAvailability(actor,{system:{traitBindings:[{itemId:"gone"}]}}),{available:true,inactiveIds:[],staleIds:["gone"]});
});
