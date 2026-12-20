import assert from "node:assert/strict";
import {test} from "node:test";
import {MODEL_DEFAULTS} from "../module/data/definitions.js";
import { applyHeroCreationOption, applyHeroCreationSource, applyHeroCreationPrinciple, appendHeroCreationAbilities,
    heroCreationAbilitySource, planHeroCreationOption } from "../module/hero-creation-apply.js";

const personality=(name,qualityDie,out="<p>Use your Out ability.</p>",dice={green:"d6",yellow:"d8",red:"d10"})=>
    ({type:"personality",name,system:{out,statusDie:dice},flags:{scrpg:{customQualityDie:qualityDie}}});

function heroFixture() {
    let count=0;
    const updates=[],qualities=[],creates=[];
    function patch(target, update) {
        for(const [path,value] of Object.entries(update)) {
            const parts=path.split(".");
            const leaf=parts.pop();
            const parent=parts.reduce((object,key)=>object[key] ??= {},target);
            parent[leaf]=value;
        }
    }
    const actor={id:"world-hero",type:"hero",isOwner:true,system:structuredClone(MODEL_DEFAULTS.Actor.hero),items:[],
        async update(changes){updates.push(changes);patch(actor,changes);return actor;},
        async createEmbeddedDocuments(type, rows, options={}){
            assert.equal(type,"Item");creates.push(rows);
            const made=rows.map(row=>({...structuredClone(row),id:options.keepId ? row._id : `owned-${++count}`}));
            actor.items.push(...made); return made;
        },
        async updateEmbeddedDocuments(type, rows){assert.equal(type,"Item");qualities.push(rows);for(const row of rows){
            const {_id,...change}=row; patch(actor.items.find(item=>item.id===_id),change);
        }} };
    return {actor,updates,qualities,creates};
}

test("apply Personality to G/Y/R, Out and exactly one generated backstory Quality",async()=>{
    const {actor,updates,qualities,creates}=heroFixture();
    actor.system.statusDie.civilianGreen="d12";
    actor.system.scene="green";
    actor.system.wounds.value=15;
    const custom={id:"owned-custom",type:"quality",name:"Backstory Quality",system:{dieType:"d12"}};
    const unrelated={id:"ScrpgBackstory01",type:"power",name:"Backstory Quality",system:{dieType:"d6"}};
    actor.items.push(custom,unrelated);
    const first=await applyHeroCreationOption(actor,personality("First Choice","d8"));
    assert.equal(first.qualityId,"ScrpgBackstory02");
    assert.equal(actor.system.personality,"First Choice");
    assert.equal(actor.system.out,"<p>Use your Out ability.</p>");
    assert.deepEqual(["green","yellow","red"].map(zone=>actor.system.statusDie[zone]),["d6","d8","d10"]);
    assert.equal(actor.system.thirdDie,"d6");assert.equal(actor.system.statusDie.civilianGreen,"d12");
    const generated=actor.items.find(row=>row.id===first.qualityId);
    assert.equal(generated.name,"Backstory Quality");assert.equal(generated.system.dieType,"d8");
    generated.name="Search and Rescue";generated.system.selected="chosen";generated.system.description="Player notes";
    const replacement=personality("New Choice","d10","<p>New Out.</p>",{green:"d8",yellow:"d10",red:"d12"});
    await applyHeroCreationOption(actor,replacement);
    await applyHeroCreationOption(actor,replacement);
    assert.equal(creates.length,1);assert.equal(qualities.length,1);assert.equal(updates.length,3);
    assert.equal(actor.items.length,3);assert.equal(generated.name,"Search and Rescue");
    assert.equal(generated.system.description,"Player notes");assert.equal(generated.system.selected,"chosen");
    assert.equal(generated.system.dieType,"d10");assert.equal(custom.system.dieType,"d12");assert.equal(unrelated.system.dieType,"d6");
    assert.equal(actor.system.out,"<p>New Out.</p>");
});

test("reject incomplete source before touching Hero; non-Hero, non-owner and compendium mutations are denied",async()=>{
    const {actor,updates,creates}=heroFixture();
    await assert.rejects(applyHeroCreationOption(actor,personality("Incomplete",null)),/printed Backstory Quality/);
    await assert.rejects(applyHeroCreationOption(actor,personality("Invalid","d20")),/printed Backstory Quality/);
    assert.equal(updates.length+creates.length,0);
    for(const changes of [{isOwner:false},{type:"villain"},{pack:"pack.actors"},{isToken:true},{parent:{}}]){
        await assert.rejects(applyHeroCreationOption({...actor,...changes},personality("No","d8")),/owned world Hero/);
    }
    const denied={...personality("Unreadable","d8"),testUserPermission:()=>false};
    globalThis.game={user:{}};
    try { await assert.rejects(applyHeroCreationOption(actor,denied),/not available/); }
    finally { delete globalThis.game; }
});

test("identity and explicit principle slot write only their target fields",async()=>{
    const {actor,updates}=heroFixture();
    actor.system.firstPrinciple.name="Original";
    for(const [type,name,field] of [["backgrounds","College","background"],["powerSources","Cosmos","powerSource"],["archetypes","Transporter","archetype"]]){
        await applyHeroCreationSource(actor,{type,name,system:{description:"Reference only"}});
        assert.deepEqual(updates.at(-1),{[`system.${field}`]:name});
    }
    const source={type:"principles",name:"Principle of Expertise",system:{roleplaying:"<p>Roleplay.</p>",minorTwist:"Small",majorTwist:"Major"}};
    assert.throws(()=>planHeroCreationOption(actor.system,source,{principleSlot:"__proto__"}),/first or second/);
    await applyHeroCreationPrinciple(actor,source,"second");
    assert.equal(actor.system.firstPrinciple.name,"Original");
    assert.deepEqual(actor.system.secondPrinciple,{name:source.name,...source.system});
    assert.deepEqual(actor.items,[]);
});

test("batch retains native content and provenance, permits same names, and never copies source bindings",async()=>{
    const {actor,creates}=heroFixture();
    const source={_id:"original",sort:100,folder:"source-folder",type:"ability",name:"Ambush",img:"images/example.svg",
        system:{type:"A",aux:"red",gameText:"Use [power].",traitBindings:[{key:"power",itemId:"foreign"}]},
        flags:{scrpg:{source:"Core",page:120}}};
    const native={type:"ability",toObject:()=>structuredClone(source)};
    const copies=await appendHeroCreationAbilities(actor,[native,native]);
    assert.equal(copies.length,2);assert.notEqual(copies[0].id,copies[1].id);
    assert.deepEqual(creates[0].map(row=>row.name),["Ambush","Ambush"]);
    assert.ok(creates[0].every(row=>!row._id&&!row.folder&&row.system.traitBindings.length===0));
    assert.deepEqual(copies[0].flags.scrpg,{source:"Core",page:120});
    assert.equal(copies[0].system.aux,"red");assert.equal(source.system.traitBindings[0].itemId,"foreign");
    assert.equal(heroCreationAbilitySource(source).system.gameText,"Use [power].");
    await assert.rejects(appendHeroCreationAbilities(actor,[native,{type:"quality",name:"Bad"}]),/named Ability/);
    assert.equal(creates.length,1);
});

test("partially saved Personality reports its recovery step and releases the guard",async()=>{
    const {actor}=heroFixture(),save=actor.createEmbeddedDocuments;
    actor.createEmbeddedDocuments=async()=>{throw Error("Storage error");};
    await assert.rejects(applyHeroCreationOption(actor,personality("First Choice","d8")),/fields were applied.*Reapply/);
    assert.equal(actor.system.personality,"First Choice");assert.equal(actor.items.length,0);
    actor.createEmbeddedDocuments=save;
    await applyHeroCreationOption(actor,personality("First Choice","d8"));
    assert.equal(actor.items.length,1);
});

test("native v14 Actor and Item models persist the Personality patch and generated Quality",{
    skip:!process.env.FOUNDRY_APP_ROOT
},async()=>{
    const {join}=await import("node:path"), {pathToFileURL}=await import("node:url"), {readFile}=await import("node:fs/promises");
    const {createDataModels}=await import("../module/data/models.js");
    const core=await import(pathToFileURL(join(process.env.FOUNDRY_APP_ROOT,"common","server.mjs")).href);
    const manifest=JSON.parse(await readFile(new URL("../system.json",import.meta.url),"utf8"));
    const models=createDataModels(core);
    globalThis.foundry=core;
    globalThis.CONFIG={Token:{},Actor:{dataModels:models.Actor},Item:{dataModels:models.Item}};
    globalThis.game={user:{id:"test-user",isGM:true,hasRole:()=>true},release:{version:"14.371"},system:{id:"scrpg",version:manifest.version,documentTypes:manifest.documentTypes},modules:new Map(),model:manifest.documentTypes};
    globalThis.getDocumentClass=name=>core.documents["Base"+name];
    try {
        const actorData=new core.documents.BaseActor({_id:"TestHeroActor001",name:"Test Hero",type:"hero"},{strict:true});
        const actor={id:actorData.id,type:"hero",isOwner:true,get system(){return actorData.system;},get items(){return actorData.items;},
            async update(patch){actorData.updateSource(patch);return actorData;},
            async createEmbeddedDocuments(type,sources){assert.equal(type,"Item");
                const valid=sources.map(source=>new core.documents.BaseItem(source,{strict:true}).toObject());
                actorData.updateSource({items:[...actorData.items.map(item=>item.toObject()),...valid]});
                return valid.map(source=>actorData.items.get(source._id));
            }};
        const item=new core.documents.BaseItem(personality("Native Guide","d8"),{strict:true});
        const result=await applyHeroCreationOption(actor,item);
        assert.equal(actorData.items.get(result.qualityId).system.dieType,"d8");
        assert.equal(actorData.items.get(result.qualityId).flags.scrpg.heroCreation.generated,"personality-backstory-quality");
        assert.equal(actorData.system.out,"<p>Use your Out ability.</p>");
        assert.equal(actorData.system.statusDie.green,"d6");
        assert.equal(actorData.system.statusDie.civilianGreen,"d8");
        assert.equal(actorData.system.personality,"Native Guide");
    } finally {delete globalThis.game;}
});
