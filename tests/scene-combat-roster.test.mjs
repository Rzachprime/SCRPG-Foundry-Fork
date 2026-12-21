import assert from "node:assert/strict";
import {test} from "node:test";
import {combatantInitiativeRef,planCombatantImport,planSceneParticipantProjection} from "../module/scene-combat-roster.js";

const actor=(id,type="hero")=>({id,name:id,uuid:"Actor."+id,type,img:id+".png",documentName:"Actor",testUserPermission:()=>true});
const token=(id,base,map="Map",hidden=false)=>({id,actorId:base.id,name:id,documentName:"Token",
    uuid:"Scene."+map+".Token."+id,actor:base,hidden,texture:{src:id+".png"}});
const combatant=(id,doc,hidden=false)=>({id,actor:doc.documentName==="Token"?doc.actor:doc,
    token:doc.documentName==="Token"?doc:null,tokenId:doc.documentName==="Token"?doc.id:null,hidden});
const row=(id,ref,acted=false)=>({id,type:"initiativeActor",system:{actorUuid:ref,acted}});
const encounter=(combatants,turns=combatants)=>({scene:{id:"Map"},combatants:new Map(combatants.map(item=>[item.id,item])),turns});
const sc=(items,active="")=>({...actor("SceneActor","scene"),items:new Map(items.map(item=>[item.id,item])),
    system:{activeInitiativeId:active}});

test("Foundry combat imports exact tokens, promotes old world entries and ensures the Scene row",()=>{
    const hero=actor("Hero"), hero2=actor("Other"), npc=actor("Npc");
    const first=token("First",hero), second=token("Second",hero), hidden=token("Masked",npc,"Map",true);
    const elsewhere=token("Elsewhere",hero2,"OtherMap");
    const prior=sc([row("existing",hero.uuid,true),row("exact",first.uuid+".Actor."+hero.id)]);
    const native=encounter([combatant("plain-duplicate",hero),combatant("first",first),combatant("second",second),
        combatant("other-map",elsewhere),combatant("other",hero2),combatant("masked",hidden),
        {...combatant("was-there",hero2),tokenId:"Deleted",sceneId:"Map"}]);
    const {additions,updates}=planCombatantImport(prior,native);
    assert.deepEqual(updates,[{_id:"existing","system.actorUuid":second.uuid}]);
    assert.deepEqual(additions.map(item=>[item.name,item.system.actorUuid]),[
        ["Hidden participant",hidden.uuid],["Other",hero2.uuid],["SceneActor",prior.uuid]
    ]);
    assert.equal(prior.items.get("existing").system.acted,true);
    assert.equal(combatantInitiativeRef({...combatant("removed",hero),tokenId:"Deleted"}),"");
    assert.equal(combatantInitiativeRef({...combatant("removed",hero),tokenId:"Deleted",sceneId:"Map"}),"Scene.Map.Token.Deleted");
    assert.equal(combatantInitiativeRef({...combatant("removed",hero),tokenId:"Deleted",parent:native}),"Scene.Map.Token.Deleted");
    assert.equal(combatantInitiativeRef(combatant("second",second)),second.uuid);
    assert.equal(combatantInitiativeRef(combatant("tokenless",npc)),npc.uuid);
    const after=sc([row("second",second.uuid),row("exact",first.uuid),...additions.map((item,index)=>({...item,id:String(index)}))]);
    assert.deepEqual(planCombatantImport(after,native),{additions:[],updates:[]});
});

test("distinct unlinked copies stay distinct, hidden import does not disclose its labels",()=>{
    const base=actor("Template");
    const a=token("First",base), b=token("Second",base);
    a.actor={...base,isToken:true,uuid:a.uuid+".Actor.Template"};
    b.actor={...base,isToken:true,uuid:b.uuid+".Actor.Template"};
    const scene=sc([row("generic",base.uuid)]);
    const plan=planCombatantImport(scene,encounter([combatant("one",a,true),combatant("two",b)]));
    assert.equal(plan.updates[0]["system.actorUuid"],a.uuid);
    assert.equal(plan.updates[0].name,"Hidden participant");
    assert.notEqual(plan.updates[0].img,a.texture.src);
    assert.equal(plan.additions[0].system.actorUuid,b.uuid);
    assert.equal(plan.additions[1].system.actorUuid,scene.uuid);
});

test("Scene projection is map-scoped, preserves existing combatants and uses native turn order",async()=>{
    const va=actor("Villain","villain"), h=actor("Hero"), mm=actor("Minion","minion"), ch=actor("Challenge","challenge");
    const a=token("A",h), b=token("B",h), x=token("X",h,"SideMap"), y=token("Y",mm,"Map",true);
    const source={...actor("Compendium"),uuid:"Compendium.rules.Actor.Entry"};
    const scene=sc([row("generic",h.uuid),row("exactA",a.uuid),row("exactB",b.uuid+".Actor.Hero"),row("outside",x.uuid),
        row("missing","Actor.Missing"),row("minion",y.uuid),row("challenge",ch.uuid),row("compendium",source.uuid),row("self","Actor.SceneActor")],"exactA");
    const docs=new Map([va,h,a,b,x,y,ch,source].map(doc=>[doc.uuid,doc]));
    const resolve=async ref=>docs.get(ref);
    const user={isGM:true};
    const vaNative=combatant("va",va), bNative=combatant("b",b), aNative=combatant("a",a);
    const prep=encounter([vaNative,bNative]);
    assert.deepEqual(await planSceneParticipantProjection(scene,prep,resolve,user),{
        additions:[
            {tokenId:"A",sceneId:"Map",actorId:"Hero",hidden:false},
            {tokenId:"Y",sceneId:"Map",actorId:"Minion",hidden:true},
            {actorId:"Challenge"},{actorId:"SceneActor"}
        ],turn:null});
    const running=encounter([vaNative,bNative,aNative],[aNative,vaNative,bNative]);
    assert.equal((await planSceneParticipantProjection(scene,running,resolve,user)).turn,0);
    scene.system.activeInitiativeId="exactB";
    assert.equal((await planSceneParticipantProjection(scene,running,resolve,user)).turn,2);
    scene.system.activeInitiativeId="generic";
    assert.equal((await planSceneParticipantProjection(scene,running,resolve,user)).turn,null,"do not select among two tokens by guess");
    assert.equal((await planSceneParticipantProjection(scene,prep,resolve,user)).turn,1,"a sole map token can represent a generic row");
    scene.system.activeInitiativeId="outside";
    assert.equal((await planSceneParticipantProjection(scene,running,resolve,user)).turn,null);
});
