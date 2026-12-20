import assert from "node:assert/strict";
import { test } from "node:test";
import {
    heroCreationProfile, loadHeroCreationCatalog, resolveHeroCreationItem, heroCreationOffers,
    heroCreationRollTable, heroCreationPrinciples, heroCreationTraits, isCustomHeroAbility, distinctHeroCreationOptions
} from "../module/hero-creation-catalog.js";

const user={id:"User",isGM:false};
const source="Example Source";
const raw=(type,name,id,meta={},system={})=>({_id:id,type,name,flags:{scrpg:{source,...meta}},system});
const uuid=(pack,id)=>`Compendium.${pack}.Item.${id}`;
const asProfile=(raw,pack="fixture.examples")=>heroCreationProfile(raw,{packId:pack,uuid:uuid(pack,raw._id)});
const ability=(name,id,zone,category="Mobile",meta={})=>raw("ability",name,id,{category,...meta},{aux:zone,type:"A"});
const world=(raw,allowed=true)=>({...raw,documentName:"Item",uuid:"Item."+raw._id,
    testUserPermission:(u,p)=>u===user && p==="OBSERVER" && allowed});
const foundryPack=(name,rows,extra={})=>({
    visible:true,documentName:"Item",collection:name,title:name,getUuid:id=>uuid(name,id),
    async getIndex({fields}){
        assert.ok(fields.includes("flags.scrpg.abilityIds"));
        assert.ok(!fields.includes("system.gameText"));
        assert.ok(!fields.includes("system.description"));
        return new Map(rows.map(row=>[row._id,row]));
    },...extra
});

test("indexes only visible Item packs and eligible world Items, excluding villain and embedded entries",async()=>{
    const choice=raw("backgrounds","Test Background","one",{rollIndex:2,referenceChartPage:23,assignmentDice:["d10","d8"],nextStepDice:["d10","d8","d8"]});
    const hidden=foundryPack("fixture.hidden",[],{visible:false,getIndex(){throw Error("hidden must not be read");}});
    const revoked=foundryPack("fixture.revoked",[],{async getIndex(){this.visible=false;return new Map([["one",choice]]);}});
    const broken=foundryPack("fixture.unavailable",[],{async getIndex(){throw Error("transient");}});
    const actorPack=foundryPack("fixture.actors",[],{documentName:"Actor",getIndex(){throw Error("wrong type");}});
    const denied=foundryPack("fixture.denied",[],{testUserPermission:()=>false,getIndex(){throw Error("permission denied");}});
    const entries=[ability("Eligible Red","yes","red"),ability("Not Hero","villain","green","", {audience:"villain"}),
        ability("Wrong Zone","wrong","villain"),choice];
    const local=world(raw("quality","World Quality","trade",{category:"Social quality"},{dieType:"d8"}));
    const catalog=await loadHeroCreationCatalog([hidden,revoked,broken,actorPack,denied,foundryPack("fixture.catalog",entries)],
        [local,world(raw("quality","Restricted","locked"),false),{...local,parent:{id:"Hero"}}],user);
    assert.deepEqual(catalog.backgrounds.map(x=>x.name),["Test Background"]);
    assert.deepEqual(catalog.backgrounds[0].nextStepDice,["d10","d8","d8"]);
    assert.deepEqual(catalog.qualities.map(x=>x.name),["World Quality"]);
    assert.equal(catalog.qualities[0].traitDie,"d8");
    assert.deepEqual(catalog.redGroups.map(g=>[g.category,g.entries[0].name]),[["Mobile","Eligible Red"]]);
    assert.deepEqual(catalog.warnings,["Unable to read fixture.unavailable."]);
    assert.equal(catalog.failedPacks,1);
});

test("resolves a live Item only if its identity, doc type and access still match",async()=>{
    const power=world(raw("power","Power","power",{}, {dieType:"d6"}));
    const row=heroCreationProfile(power);
    assert.equal(await resolveHeroCreationItem(row,async()=>power,user),power);
    assert.equal(await resolveHeroCreationItem(row,async()=>({...power,type:"quality"}),user),null);
    assert.equal(await resolveHeroCreationItem(row,async()=>({...power,testUserPermission:()=>false}),user),null);
    assert.equal(await resolveHeroCreationItem(row,async()=>({...power,uuid:"Item.other"}),user),null);
    const pack=foundryPack("fixture.catalog",[]);
    globalThis.game={packs:new Map([[pack.collection,pack]])};
    try {
        const source=raw("power","Pack Power","xyz",{}, {dieType:"d6"});
        const ref=asProfile(source,pack.collection);
        const doc={...world(source),pack:pack.collection,uuid:ref.uuid};
        assert.equal(await resolveHeroCreationItem(ref,async()=>doc,user),doc);
        assert.equal(await resolveHeroCreationItem(ref,async()=>{pack.visible=false; return doc;},user),null);
        await resolveHeroCreationItem(ref,async()=>assert.fail("revoked pack queried"),user);
    } finally { delete globalThis.game; }
});

test("ability offers use IDs across visible packs and imported provenance, not equal titles",()=>{
    const profile=asProfile(raw("archetypes","Test Archetype","profile",{abilityIds:["green","yellow","missing"],principleCategory:"Concept"}));
    const green=asProfile(ability("Same title","green","green"),"fixture.green");
    const distant=asProfile(ability("Same title","green","green","Mobile",{source:"Another Book"}),"other.green");
    const importedRaw=world(ability("A renamed import","local","yellow"));
    importedRaw._stats={compendiumSource:uuid("fixture.yellow","yellow")};
    const imported=heroCreationProfile(importedRaw);
    const result=heroCreationOffers({abilities:[distant,green,imported]},profile);
    assert.deepEqual(result.green,[green]);
    assert.deepEqual(result.yellow,[imported]);
    assert.deepEqual(result.unresolved,["missing"]);

    const ambiguous=asProfile(ability("Coincident ID","green","green"),"fixture.other-green");
    assert.deepEqual(heroCreationOffers({abilities:[green,ambiguous]},profile).unresolved,["green","yellow","missing"]);
    const fromPowerSource=asProfile(raw("powerSources","Vehicle Core","hook"));
    const supplement=asProfile(ability("Labels an offer","explicit","red","Special",{powerSource:"Vehicle Core"}));
    assert.deepEqual(heroCreationOffers({abilities:[supplement]},fromPowerSource).red,[supplement]);
    const p=asProfile(raw("principles","Test Principle","p",{abilityId:green.id}));
    assert.deepEqual(heroCreationOffers({abilities:[green]},p).green,[green]);
});

test("surfaces only real published table rows, no invented pools or guessed duplicate indexes",()=>{
    const build=(id,rollIndex,s=source,page=12)=>asProfile(raw("archetypes",id,id,
        {rollIndex,source:s,referenceChartPage:page,personalityDice:["d10","d10"]}));
    const a=build("a",2), b=build("b",1), c=build("c",1,"Another source"), d=build("d",null);
    assert.deepEqual(a.nextStepDice,["d10","d10"]);
    assert.equal(d.rollIndex,null);
    assert.equal(heroCreationRollTable([a,b,c,d]).length,2);
    assert.deepEqual(heroCreationRollTable([a,b,c,d],a)[0].rows.map(r=>r.name),["b","a"]);
    assert.deepEqual(heroCreationRollTable([d]),[]);
});

test("recognizes trait suggestions and principle categories without enforcing them",()=>{
    const profile=asProfile(raw("archetypes","Test","x",{eligibility:"Key Power (required), any Motion powers / any Social or Mental qualities",principleCategory:"Identity"}));
    const power=(n,id,cat)=>asProfile(raw("power",n,id,{category:cat}));
    const quality=(n,id,cat)=>asProfile(raw("quality",n,id,{category:cat}));
    const p1=power("Key Power","p1","Other"),p2=power("Ride","p2","Motion"),p3=power("Keyboard","p3","Amotion");
    const q1=quality("Humor","q1","Social quality"),q2=quality("Interests","q2","Mental quality"),q3=quality("Muscle","q3","Physical quality");
    const r1=asProfile(raw("principles","Test identity","r1",{category:"Identity"}));
    const r2=asProfile(raw("principles","Test expertise","r2",{category:"Expertise"}));
    const catalog={powers:[p1,p2,p3],qualities:[q1,q2,q3],principles:[r1,r2]};
    assert.deepEqual(heroCreationTraits(catalog,profile),{
        guided:true,eligibility:profile.eligibility,powers:[p1,p2],qualities:[q1,q2]
    });
    assert.equal(heroCreationTraits(catalog,{...profile,eligibility:"Varies"}).guided,false);
    assert.deepEqual(heroCreationPrinciples(catalog,profile),[r1]);
    assert.deepEqual(heroCreationPrinciples(catalog,null),[r1,r2]);
});

test("personality native status, Out, and referenced quality die are extracted, not inferred",()=>{
    const p=asProfile(raw("personality","Fictitious","pers",{customQualityDie:"d8",outOriginal:"Take a breath."},
        {statusDie:{green:"d6",yellow:"d8",red:"d12"},out:"<p>Take a breath.</p>"}));
    assert.equal(p.customQualityDie,"d8");
    assert.deepEqual(p.statusDie,{green:"d6",yellow:"d8",red:"d12"});
    assert.equal(p.out,"<p>Take a breath.</p>");
    assert.equal(p.outOriginal,"Take a breath.");
    const manual=asProfile(raw("personality","Homebrew","manual",{},{}));
    assert.equal(manual.customQualityDie,null);
    assert.deepEqual(manual.statusDie,{green:null,yellow:null,red:null});
});

test("Hallmark includes custom Hero abilities across zones without changing their native zone",async()=>{
    const green=world({_id:"homemadeG",type:"ability",name:"A New Move",system:{aux:"green",type:"A"}});
    const yellow=world({_id:"homemadeY",type:"ability",name:"A New Move",system:{aux:"yellow",type:"A"},flags:{scrpg:{custom:true,source:"Homebrew"}}});
    const red=world({_id:"homemadeR",type:"ability",name:"A Red Move",system:{aux:"red",type:"A"}});
    const named=ability("Published Red","published","red","Hallmark");
    const other=ability("Another Red","another","red","Technology");
    const privatePack=foundryPack("fixture.printed",[named,other]);
    const catalog=await loadHeroCreationCatalog([privatePack],[green,yellow,red],user);
    const hallmark=catalog.redGroups.find(group=>group.category==="Hallmark");
    assert.deepEqual(hallmark.entries.map(({id,zone,custom})=>[id,zone,custom]),[
        ["homemadeY","yellow",true],["homemadeG","green",true],["homemadeR","red",true],["published","red",false]
    ]);
    assert.deepEqual(catalog.redGroups.find(group=>group.category==="Technology").entries.map(a=>a.id),["another"]);
    assert.deepEqual([green,yellow,red].map(i=>i.system.aux),["green","yellow","red"]);
    assert.equal(green.flags,undefined);
});

test("published/imported provenance and owned NPC content never enter the untagged custom fallback",()=>{
    const base=world({_id:"red",type:"ability",name:"Ability",system:{aux:"red",type:"A"}});
    const origin=uuid("fixture.printed","original");
    assert.equal(isCustomHeroAbility(base),true);
    assert.equal(isCustomHeroAbility({...base,_stats:{compendiumSource:origin}}),false);
    assert.equal(isCustomHeroAbility({...base,_source:{_stats:{compendiumSource:origin}}}),false);
    assert.equal(isCustomHeroAbility({...base,flags:{core:{sourceId:origin}}}),false);
    assert.equal(isCustomHeroAbility({...base,flags:{scrpg:{heroCreation:{sourceUuid:origin}}}}),false);
    assert.equal(isCustomHeroAbility({...base,flags:{scrpg:{source:"A Published Book",category:"Custom"}}}),false);
    assert.equal(isCustomHeroAbility({...base,flags:{scrpg:{source:"A Home Campaign",custom:true,heroCreation:{sourceUuid:"Item.original"}}}}),true);
    assert.equal(isCustomHeroAbility({...base,flags:{scrpg:{category:"Hallmark"}}}),false);
    assert.equal(isCustomHeroAbility({...base,uuid:origin,pack:"fixture.printed"}),false);
    for (const type of ["villain","lieutenant","summon","singleMinion","minionGroup","environment"]) {
        const parent={type};
        const evil={...base,parent,flags:{scrpg:{custom:true}}};
        assert.equal(isCustomHeroAbility(evil),false);
        assert.equal(heroCreationProfile(evil),null);
    }
    for (const audience of ["npc","villain","Minion Group","lieutenant","singleMinion"]) {
        const evil={...base,flags:{scrpg:{audience,custom:true}}};
        assert.equal(isCustomHeroAbility(evil),false);
        assert.equal(heroCreationProfile(evil),null);
    }
    assert.equal(isCustomHeroAbility({...base,uuid:"Actor.hero.Item.fake",parent:{type:"hero"},system:{aux:"red1"}}),true);
});

test("distinct list does not collapse unrelated custom abilities or turn authored items into printed mirrors",()=>{
    const row1=heroCreationProfile(world(ability("A Name","owned1","green","Hallmark",{source:"Homebrew",custom:true})));
    const row2=heroCreationProfile(world(ability("A Name","owned2","green","Hallmark",{source:"Homebrew",custom:true})));
    const imported=heroCreationProfile({...world(ability("A Name","mirror","red","Hallmark")),
        _stats:{compendiumSource:uuid("fixture.examples","printed")}});
    const printed=asProfile(ability("A Name","printed","red","Hallmark"));
    assert.deepEqual(distinctHeroCreationOptions([row1,row2,imported,printed]).map(row=>row.id),["owned1","owned2","printed"]);
});
