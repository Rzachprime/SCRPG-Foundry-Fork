import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {createDataModels} from "../module/data/models.js";
import {
    canTargetEnvironmentSpawnScene, canUseEnvironmentSpawnMinion, environmentMinionControlData, planEnvironmentSpawn, spawnEnvironmentMinion
} from "../module/environment-spawns.js";

function fixture(overrides={}) {
    const writes=[], created=[];
    const user={id:"gm",isGM:true};
    const world=(id,type)=>({documentName:"Actor",id,uuid:"Actor."+id,type,
        canUserModify: (u,action)=>u===user && action==="update",
        testUserPermission: (u,level)=>u===user && level==="LIMITED"});
    const minion={...world("Minion001","singleMinion"),name:"Nuke Ghost",img:"ghost.webp",
        prototypeToken:{texture:{src:"ghost-token.webp"}},system:{dieType:"d8",commandedAction:"Attack"}};
    const scene={...world("Scene001","scene"),system:{heroCount:4,encounterLinks:[]},
        async update(changes) {
            writes.push(changes); this.system.encounterLinks=changes["system.encounterLinks"]; return this;
        },...overrides};
    const actors=new Map([[scene.id,scene],[minion.id,minion]]);
    let n=0;
    const context={user,actors,randomID:()=>String(++n).padStart(16,"A"),actorClass:{
        canUserCreate:u=>u===user,
        async create(data) {
            const group={...world("Group"+(created.length+1),"minionGroup"),...data};
            created.push(group);
            actors.set(group.id,group);
            return group;
        }
    }};
    return {scene,minion,writes,user,actors,context,created};
}
const fixed=count=>({mode:"fixed",count});
const perHero=count=>({mode:"perHero",count});

test("pure preview creates no group for a single send and plans a distinct group for a larger send",()=>{
    const {scene,minion,writes,context}=fixture();
    scene.system.encounterLinks=[{uuid:"Actor.other",count:3}];
    const original=scene.system.encounterLinks;
    const plan=planEnvironmentSpawn(scene,minion,fixed(1),context);
    assert.deepEqual(plan,{ok:true,kind:"individual",amount:1,previousCount:0,totalCount:1,changes:{"system.encounterLinks":[
        {uuid:"Actor.other",count:3},{uuid:minion.uuid,count:1}
    ]}});
    scene.system.encounterLinks=[...original,{uuid:minion.uuid,count:5}];
    assert.deepEqual(planEnvironmentSpawn(scene,minion,perHero(3),context),
        {ok:false,reason:"scene-minion-limit",onScene:5,amount:12});
    const next=planEnvironmentSpawn(scene,minion,fixed(7),context);
    assert.deepEqual(next,{ok:true,kind:"group",amount:7,links:[
        {uuid:"Actor.other",count:3},{uuid:minion.uuid,count:5}
    ]});
    assert.equal(scene.system.encounterLinks[1].count,5);
    assert.deepEqual(original,[{uuid:"Actor.other",count:3}]);
    assert.equal(writes.length,0);
});

test("seven Minions yields one linked Minion Control with seven independent slots; one still links directly",async()=>{
    const {scene,minion,context,created}=fixture();
    const original=structuredClone(minion.system);
    const one=await spawnEnvironmentMinion(scene,minion,fixed(1),context);
    assert.equal(one.kind,"individual");
    assert.equal(created.length,0);
    const several=await spawnEnvironmentMinion(scene,minion,fixed(7),context);
    assert.deepEqual(several,{ok:true,kind:"group",applied:true,groupUuid:"Actor.Group1",
        groupName:"Nuke Ghost - Minion Control",amount:7});
    assert.deepEqual(scene.system.encounterLinks,[{uuid:minion.uuid,count:1},{uuid:several.groupUuid,count:1}]);
    const group=created[0];
    assert.equal(group.system.counts.d8,7);
    assert.equal(group.system.encounterMode,"7");
    assert.equal(group.system.memberCards.length,7);
    assert.equal(new Set(group.system.memberCards.map(c=>c.id)).size,7);
    assert.ok(group.system.memberCards.every(c=>c.sourceUuid===minion.uuid && !c.knockedOut && c.img==="ghost-token.webp"));
    assert.deepEqual(minion.system,original);
    const further=await spawnEnvironmentMinion(scene,minion,perHero(3),context);
    assert.deepEqual(further,{ok:false,reason:"scene-minion-limit",onScene:8,amount:12,applied:false});
    assert.equal(created.length,1);
    const atLimit=await spawnEnvironmentMinion(scene,minion,perHero(1),context);
    assert.equal(atLimit.applied,true);
    assert.equal(created[1].system.memberCards.length,4);
    assert.equal(group.system.memberCards.length,7);
    assert.equal((await spawnEnvironmentMinion(scene,minion,fixed(1),context)).reason,"scene-minion-limit");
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
    assert.equal((await spawnEnvironmentMinion(scene,minion,perHero(3),context)).reason,"group-limit");
    scene.system.encounterLinks=[{uuid:minion.uuid,count:99}];
    assert.equal((await spawnEnvironmentMinion(scene,minion,fixed(1),context)).reason,"scene-minion-limit");
    assert.equal(writes.length,0);
    assert.equal(scene.system.encounterLinks[0].count,99);
    scene.system.encounterLinks[0].count=11;
    const result=await spawnEnvironmentMinion(scene,minion,fixed(1),context);
    assert.equal(result.applied,true);
    assert.equal(scene.system.encounterLinks[0].count,12);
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
    assert.equal((await pending).amount,8);
    assert.equal((await spawnEnvironmentMinion(scene,minion,fixed(2),context)).amount,2);
    assert.deepEqual(scene.system.encounterLinks,[{uuid:"Actor.Group1",count:1},{uuid:"Actor.Group2",count:1}]);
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
    const {Actor}=createDataModels(native);
    const group=new Actor.minionGroup(environmentMinionControlData(scene,minion,plan.amount,context.randomID).system,{strict:true});
    assert.equal(group.memberCards.length,6);
    assert.equal(group.counts.d8,6);
    scene.system=scene.system.toObject();
    const changes=await spawnEnvironmentMinion(scene,minion,perHero(2),context);
    assert.equal(changes.applied,true);
    const persisted=new model(scene.system,{strict:true});
    assert.deepEqual(persisted.toObject().encounterLinks,[{uuid:"Actor.Group1",count:1}]);
});
test("denied group creation writes nothing; an uncertain Scene update leaves the created control recoverable",async()=>{
    const f=fixture();
    const denied=await spawnEnvironmentMinion(f.scene,f.minion,fixed(7),{
        ...f.context,actorClass:{canUserCreate:()=>false,create:()=>assert.fail("not allowed")}
    });
    assert.equal(denied.reason,"cannot-create-group");
    assert.equal(f.writes.length,0);
    f.scene.update=async()=>{throw Error("offline");};
    const outcome=await spawnEnvironmentMinion(f.scene,f.minion,fixed(7),f.context);
    assert.equal(outcome.reason,"group-link-unverified");
    assert.equal(f.created[0].uuid,outcome.groupUuid);
    assert.equal(f.created[0].system.memberCards.length,7);
    assert.equal(f.scene.system.encounterLinks.length,0);
});

test("a Scene edit while Actor creation is pending is preserved before linking the group",async()=>{
    const f=fixture();
    const create=f.context.actorClass.create;
    f.context.actorClass.create=async(...args)=>{
        const group=await create(...args);
        f.scene.system.encounterLinks.push({uuid:"Actor.new-link",count:1});
        return group;
    };
    const outcome=await spawnEnvironmentMinion(f.scene,f.minion,fixed(7),f.context);
    assert.equal(outcome.applied,true);
    assert.deepEqual(f.scene.system.encounterLinks,[
        {uuid:"Actor.new-link",count:1},{uuid:"Actor.Group1",count:1}
    ]);
});

test("same source UUID across linked mixed and legacy groups counts toward the Scene cap; equal names do not",async()=>{
    const {scene,minion,context,actors,created}=fixture();
    const other={...minion,id:"Minion002",uuid:"Actor.Minion002"};
    actors.set(other.id,other);
    // Six mixed slots include a knocked-out member of the source type.
    const mixed=await context.actorClass.create(environmentMinionControlData(scene,other,6,context.randomID));
    delete mixed.flags.scrpg.sceneMinionControl;
    for (const card of mixed.system.memberCards.slice(0,3)) card.sourceUuid=minion.uuid;
    mixed.system.memberCards[0].knockedOut=true;
    mixed.system.defeatedCount=1;
    mixed.system.counts.d8=5;
    // Seven older linked slots had no per-member identity, but the group recorded the source.
    const legacy=await context.actorClass.create(environmentMinionControlData(scene,minion,7,context.randomID));
    legacy.system.memberCards=[];
    scene.system.encounterLinks=[{uuid:minion.uuid,count:2},{uuid:mixed.uuid,count:1},{uuid:legacy.uuid,count:1}];
    const full=await spawnEnvironmentMinion(scene,minion,fixed(1),context);
    assert.deepEqual(full,{ok:false,reason:"scene-minion-limit",onScene:12,amount:1,applied:false});
    assert.equal((await spawnEnvironmentMinion(scene,other,fixed(9),context)).applied,true);
    assert.equal(created.at(-1).system.memberCards.length,9,"a same-name Actor has an independent count");
    assert.equal(mixed.system.memberCards.length,6);
    assert.equal(legacy.system.counts.d8,7);
});

test("a same-source roster addition during group creation can fill the cap without a partial Scene write",async()=>{
    const f=fixture();
    const create=f.context.actorClass.create;
    f.context.actorClass.create=async(...args)=>{
        const group=await create(...args);
        f.scene.system.encounterLinks.push({uuid:f.minion.uuid,count:6});
        return group;
    };
    const outcome=await spawnEnvironmentMinion(f.scene,f.minion,fixed(7),f.context);
    assert.equal(outcome.reason,"scene-minion-limit");
    assert.equal(outcome.applied,false);
    assert.equal(outcome.onScene,6);
    assert.equal(f.writes.length,0);
    assert.equal(outcome.groupUuid,f.created[0].uuid);
});
