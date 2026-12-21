import assert from "node:assert/strict";
import {test} from "node:test";
import {sceneTrackerScope,setSceneTrackerMap,updateSceneParticipantStatus} from "../module/scene-participant-status.js";
import {initiativeEntry,readSceneInitiative} from "../module/scene-initiative.js";

const entry=(uuid,id=uuid)=>({id,type:"initiativeActor",system:{actorUuid:uuid,acted:false}});
const makeHero=(id,{token,owner=true,health=30,fail=false}={})=>({
    documentName:"Actor", id,name:id,type:"hero",uuid:token ? token.uuid+".Actor."+id : "Actor."+id,
    isOwner:owner,isToken:Boolean(token),token,testUserPermission:()=>true,
    system:{wounds:{value:health},health:{redHigh:5,yellowHigh:12},statusDie:{green:"d6",yellow:"d8",red:"d10"}},
    updates:[],
    async update(patch) {
        if (fail) throw Error("Save refused");
        this.updates.push(patch);
    }
});
const makeMap=id=>({documentName:"Scene",id,uuid:"Scene."+id,name:id,tokens:new Map()});
function makeToken(map,id,actorId,actor) {
    const token={documentName:"Token",uuid:map.uuid+".Token."+id,id,actorId,parent:map,actor};
    map.tokens.set(id,token);
    return token;
}
function testWorld({link=true}={}) {
    const docks=makeMap("docks"), towers=makeMap("towers");
    const core=makeHero("rowan"), cloneBase=makeHero("clone"), extra=makeHero("extra"), elsewhere=makeHero("elsewhere");
    const otherToken=makeToken(towers,"clone-towers","clone");
    otherToken.actor=makeHero("clone",{token:otherToken});
    const dockToken=makeToken(docks,"clone-docks","clone");
    dockToken.actor=makeHero("clone",{token:dockToken,health:2});
    makeToken(docks,"base1",core.id,core);
    makeToken(docks,"base2",core.id,core);
    makeToken(docks,"extra",extra.id,extra);
    makeToken(towers,"elsewhere",elsewhere.id,elsewhere);
    let flag=link ? docks.uuid : undefined;
    const scene={type:"scene",isOwner:true,items:[entry(core.uuid),entry(cloneBase.uuid),entry(dockToken.uuid),
        entry(elsewhere.uuid),entry(otherToken.actor.uuid)],
        system:{},getFlag:()=>flag,async setFlag(_scope,_key,value){flag=value;},async unsetFlag(){flag=undefined;}};
    const session={user:{isGM:true},scenes:new Map([[docks.id,docks],[towers.id,towers]])};
    const docs=[core,cloneBase,extra,elsewhere,dockToken,dockToken.actor,otherToken,otherToken.actor];
    const resolve=async uuid=>docs.find(doc=>doc.uuid===uuid);
    return {scene,session,docks,towers,resolve,core,cloneBase, extra, elsewhere,dockToken,otherToken};
}

test("Scene Status writes only Initiative Heroes on the linked map; shared Actors dedupe and token Actors keep independent health",async()=>{
    const {scene,session,resolve,core,cloneBase,extra,elsewhere,dockToken,otherToken}=testWorld();
    assert.deepEqual(await updateSceneParticipantStatus(scene,"yellow",{session,resolve}),{updated:2,failed:0});
    assert.deepEqual(core.updates,[{"system.scene":"yellow","system.thirdDieName":"yellow","system.thirdDie":"d8"}]);
    assert.deepEqual(dockToken.actor.updates,[{"system.scene":"yellow","system.thirdDieName":"red","system.thirdDie":"d10"}]);
    for (const actor of [cloneBase,extra,elsewhere,otherToken.actor]) assert.deepEqual(actor.updates,[]);
});

test("without a map explicit roster refs still work, and a deleted linked map never falls back to world Heroes",async()=>{
    const {scene,session,resolve,core,docks,dockToken,elsewhere}=testWorld({link:false});
    scene.items=[entry(core.uuid),entry(dockToken.uuid),entry(dockToken.actor.uuid),entry("Actor.Missing")];
    assert.deepEqual(await updateSceneParticipantStatus(scene,"red",{session,resolve}),{updated:2,failed:0});
    assert.equal(dockToken.actor.updates.length,1);
    assert.equal(core.updates.length,1);
    assert.equal(elsewhere.updates.length,0);
    const sheet={actor:scene,canEditSceneTracker:true};
    await setSceneTrackerMap(sheet,true,{session,map:docks});
    session.scenes.delete(docks.id);
    assert.equal(sceneTrackerScope(sheet,{session}).missing,true);
    assert.deepEqual(await updateSceneParticipantStatus(scene,"green",{session,resolve}),{updated:0,failed:0});
    assert.equal(core.updates.length,1);
});

test("map binding requires a GM, and absent initiative never updates a Hero just because it is on the map",async()=>{
    const {scene,session,docks,towers,resolve,core}=testWorld();
    const sheet={actor:scene,canEditSceneTracker:true};
    assert.equal(sceneTrackerScope(sheet,{session,map:towers}).mapName,"docks");
    const player={...session,user:{isGM:false}};
    assert.equal(sceneTrackerScope(sheet,{session:player,map:towers}).mapName,"the linked map");
    await setSceneTrackerMap(sheet,true,{session:player,map:towers});
    assert.equal(sceneTrackerScope(sheet,{session,map:towers}).mapName,"docks");
    await setSceneTrackerMap(sheet,true,{session,map:towers});
    assert.equal(sceneTrackerScope(sheet,{session,map:docks}).mapName,"towers");
    scene.items=[];
    assert.deepEqual(await updateSceneParticipantStatus(scene,"green",{session,resolve}),{updated:0,failed:0});
    assert.equal(core.updates.length,0);
    await setSceneTrackerMap(sheet,false,{session});
    assert.equal(sceneTrackerScope(sheet,{session,map:docks}).linked,false);
});

test("token drops round trip through Initiative; skipped writes do not block other members or count as success",async()=>{
    const {scene,session,resolve,core,dockToken}=testWorld({link:false});
    const hidden=makeHero("hidden",{owner:false}), failed=makeHero("failed",{fail:true});
    scene.items=[{...initiativeEntry(core),id:"base"},entry(dockToken.uuid,"token"),entry(hidden.uuid),entry(failed.uuid)];
    const read=uuid=>[hidden,failed].find(hero=>hero.uuid===uuid) ?? resolve(uuid);
    const view=await readSceneInitiative(scene,read,session.user);
    assert.equal(view.available.find(row=>row.id==="token").name,dockToken.actor.name);
    assert.equal(view.available.find(row=>row.id==="token").canOpen,true);
    assert.deepEqual(await updateSceneParticipantStatus(scene,"yellow",{session,resolve:read}),{updated:2,failed:1});
    assert.equal(hidden.updates.length,0);
});
