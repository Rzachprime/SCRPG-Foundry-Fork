import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {createDataModels} from "../module/data/models.js";
import {
    canTargetEnvironmentSpawnScene, canUseEnvironmentSpawnMinion, planEnvironmentSpawn, spawnEnvironmentMinion
} from "../module/environment-spawns.js";

function fixture(overrides={}) {
    const writes=[];
    const user={id:"gm",isGM:true};
    const world=(id,type)=>({documentName:"Actor",id,uuid:"Actor."+id,type,
        canUserModify: (u,action)=>u===user && action==="update",
        testUserPermission: (u,level)=>u===user && level==="LIMITED"});
    const minion=world("Minion001","singleMinion");
    const scene={...world("Scene001","scene"),system:{heroCount:4,encounterLinks:[]},
        async update(changes) {
            writes.push(changes); this.system.encounterLinks=changes["system.encounterLinks"]; return this;
        },...overrides};
    const actors=new Map([[scene.id,scene],[minion.id,minion]]);
    const context={user,actors};
    return {scene,minion,writes,user,actors,context};
}
const fixed=count=>({mode:"fixed",count});
const perHero=count=>({mode:"perHero",count});

test("pure preview appends one minion reference or increments existing reference without modifying other rows",()=>{
    const {scene,minion,writes,context}=fixture();
    scene.system.encounterLinks=[{uuid:"Actor.other",count:3}];
    const original=scene.system.encounterLinks;
    const plan=planEnvironmentSpawn(scene,minion,fixed(2),context);
    assert.deepEqual(plan,{ok:true,amount:2,previousCount:0,totalCount:2,changes:{"system.encounterLinks":[
        {uuid:"Actor.other",count:3},{uuid:minion.uuid,count:2}
    ]}});
    scene.system.encounterLinks=[...original,{uuid:minion.uuid,count:5}];
    const next=planEnvironmentSpawn(scene,minion,perHero(3),context);
    assert.deepEqual(next,{ok:true,amount:12,previousCount:5,totalCount:17,changes:{"system.encounterLinks":[
        {uuid:"Actor.other",count:3},{uuid:minion.uuid,count:17}
    ]}});
    assert.equal(scene.system.encounterLinks[1].count,5);
    assert.deepEqual(original,[{uuid:"Actor.other",count:3}]);
    assert.equal(writes.length,0);
});

test("requires genuine base world actors and permission to read the Minion and update the Scene Actor",async()=>{
    const {scene,minion,writes,actors,context}=fixture();
    assert.equal(canTargetEnvironmentSpawnScene(scene,context),true);
    assert.equal(canUseEnvironmentSpawnMinion(minion,context),true);
    for (const variant of [
        {type:"minionGroup"}, {type:"minion"}, {type:"summon"}, {type:"lieutenant"}, {type:"hero"},
        {documentName:"Item"}, {pack:"system.minions"}, {inCompendium:true}, {isToken:true},
        {isEmbedded:true}, {parent:{id:"parent"}}, {uuid:"Scene.S.Token.T.Actor.M"},
        {testUserPermission:()=>false}
    ]) {
        const invalid={...minion,...variant};
        actors.set(minion.id,invalid);
        assert.deepEqual(await spawnEnvironmentMinion(scene,invalid,fixed(1),context),{ok:false,reason:"invalid-minion",applied:false});
    }
    actors.set(minion.id,minion);
    assert.equal((await spawnEnvironmentMinion(scene,{...minion},fixed(1),context)).reason,"invalid-minion");
    for (const variant of [
        {type:"adventure"}, {documentName:"Scene"}, {pack:"world.scenes"}, {inCompendium:true}, {isToken:true},
        {isEmbedded:true}, {parent:{id:"parent"}}, {uuid:"Compendium.world.scenes.Actor.Scene001"},
        {canUserModify:()=>false}
    ]) {
        const invalid={...scene,...variant};
        actors.set(scene.id,invalid);
        assert.deepEqual(await spawnEnvironmentMinion(invalid,minion,fixed(1),context),{ok:false,reason:"invalid-scene",applied:false});
    }
    actors.set(scene.id,scene);
    assert.equal((await spawnEnvironmentMinion({...scene},minion,fixed(1),context)).reason,"invalid-scene");
    assert.equal((await spawnEnvironmentMinion(scene,minion,fixed(1),{...context,user:null})).reason,"invalid-scene");
    assert.equal(writes.length,0);
});

test("rejects invalid counts, a zero-hero per-Hero spawn, and combined overflow without partial apply",async()=>{
    const {scene,minion,writes,context}=fixture();
    for (const bad of [null,{},fixed(0),fixed(-1),fixed(1.5),fixed("2"),fixed(Infinity),fixed(100),{mode:"other",count:1}]) {
        assert.equal((await spawnEnvironmentMinion(scene,minion,bad,context)).reason,"invalid-count");
    }
    scene.system.heroCount=0;
    assert.equal((await spawnEnvironmentMinion(scene,minion,perHero(1),context)).reason,"no-heroes");
    scene.system.heroCount=-1;
    assert.equal((await spawnEnvironmentMinion(scene,minion,perHero(1),context)).reason,"invalid-hero-count");
    scene.system.heroCount=34;
    assert.equal((await spawnEnvironmentMinion(scene,minion,perHero(3),context)).reason,"count-limit");
    scene.system.encounterLinks=[{uuid:minion.uuid,count:98}];
    assert.equal((await spawnEnvironmentMinion(scene,minion,fixed(2),context)).reason,"count-limit");
    assert.equal(writes.length,0);
    const result=await spawnEnvironmentMinion(scene,minion,fixed(1),context);
    assert.equal(result.applied,true);
    assert.equal(scene.system.encounterLinks[0].count,99);
});

test("full roster can increment an existing valid row; malformed roster does not get silently rewritten",async()=>{
    const {scene,minion,writes,context}=fixture();
    const roster=Array.from({length:100},(_,i)=>({uuid:"Actor.existing"+i,count:1}));
    scene.system.encounterLinks=roster;
    assert.equal((await spawnEnvironmentMinion(scene,minion,fixed(1),context)).reason,"link-limit");
    scene.system.encounterLinks=[...roster.slice(0,-1),{uuid:minion.uuid,count:3}];
    assert.equal((await spawnEnvironmentMinion(scene,minion,fixed(1),context)).totalCount,4);
    assert.equal(scene.system.encounterLinks.length,100);
    scene.system.encounterLinks=[{uuid:minion.uuid,count:2},{uuid:minion.uuid,count:1}];
    assert.equal((await spawnEnvironmentMinion(scene,minion,fixed(1),context)).reason,"invalid-roster");
    scene.system.encounterLinks=[{uuid:"Actor.other",count:0}];
    assert.equal((await spawnEnvironmentMinion(scene,minion,fixed(1),context)).reason,"invalid-roster");
    assert.equal(writes.length,1);
});

test("same-client overlapping clicks do not double apply; later clicks see the new total",async()=>{
    const {scene,minion,writes,context}=fixture();
    let release;
    const oldUpdate=scene.update;
    const latch=new Promise(resolve=>{release=resolve;});
    scene.update=async function(data){await latch; return oldUpdate.call(this,data);};
    const pending=spawnEnvironmentMinion(scene,minion,perHero(2),context);
    assert.deepEqual(await spawnEnvironmentMinion(scene,minion,fixed(1),context),{ok:false,reason:"busy",applied:false});
    assert.equal(writes.length,0);
    release();
    assert.equal((await pending).totalCount,8);
    assert.equal((await spawnEnvironmentMinion(scene,minion,fixed(2),context)).totalCount,10);
    assert.equal(writes.length,2);
});

test("failed updates release the lock; a veto or missing update result is not reported as success",async()=>{
    const f=fixture();
    const update=f.scene.update;
    f.scene.update=async()=>undefined;
    assert.deepEqual(await spawnEnvironmentMinion(f.scene,f.minion,fixed(1),f.context),{ok:false,reason:"update-unverified",applied:false});
    f.scene.update=async()=>{throw Error("offline");};
    await assert.rejects(spawnEnvironmentMinion(f.scene,f.minion,fixed(1),f.context),/offline/);
    f.scene.update=update;
    assert.equal((await spawnEnvironmentMinion(f.scene,f.minion,fixed(1),f.context)).applied,true);
});

const root=process.env.FOUNDRY_APP_ROOT;
test("spawn plan conforms to the installed Foundry Scene Actor data model", {skip:!root},async()=>{
    const native=await import(pathToFileURL(join(root,"common","server.mjs")).href);
    const {scene,minion,context}=fixture();
    const model=createDataModels(native).Actor.scene;
    scene.system = new model({heroCount:3,encounterLinks:[]},{strict:true});
    const plan=planEnvironmentSpawn(scene,minion,perHero(2),context);
    assert.equal(plan.ok,true);
    const persisted=new model({...scene.system.toObject(),encounterLinks:plan.changes["system.encounterLinks"]},{strict:true});
    assert.deepEqual(persisted.toObject().encounterLinks,[{uuid:minion.uuid,count:6}]);
});
