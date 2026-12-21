import assert from "node:assert/strict";
import {test} from "node:test";
import {createSceneInitiativeController} from "../module/scene-initiative-controller.js";
import {advanceLinkedSceneRound,linkedCombatScene,prepareSceneCombatUpdate,readCombatSceneInitiative,
    registerSceneCombatSync,sceneCombatForScene,selectSceneCombatSheet} from "../module/scene-combat.js";
import {sceneCombatView} from "../module/scene-combat-tracker.js";

const list=()=>new class extends Map {
    filter(fn){return [...this.values()].filter(fn);}
    some(fn){return [...this.values()].some(fn);}
    [Symbol.iterator](){return this.values();}
};

function fixture() {
    const handlers=new Map(), actors=list(), combats=list(), scenes=list(), refs=new Map(), warnings=[];
    const session={actors,combats,scenes,user:{id:"gm",isGM:true}};
    const hooks={on:(event,fn)=>handlers.set(event,fn)};
    const fire=(event,...args)=>handlers.get(event)?.(...args);
    const resolve=async uuid=>refs.get(uuid) ?? null;
    // Foundry mutates operation options for embedded writes to include the parent.
    function attachParent(options,parent) {
        assert.equal(Object.hasOwn(options,"parent"),false,"database operation options were reused");
        options.parent=parent;
    }
    registerSceneCombatSync({hooks,getSession:()=>session,resolve,warn:message=>warnings.push(message)});
    const map={id:"Map",uuid:"Scene.Map",documentName:"Scene",name:"Downtown"};
    const otherMap={id:"Other",uuid:"Scene.Other",documentName:"Scene"};
    scenes.set(map.id,map); scenes.set(otherMap.id,otherMap); scenes.current=map;
    let itemSeq=0, combatantSeq=0;
    function actor(id,type="villain",linked=map) {
        const a={id,uuid:"Actor."+id,name:id,documentName:"Actor",img:"art.webp",type,isOwner:true,
            testUserPermission:()=>true,canUserModify:()=>true,
            getFlag:(_scope,key)=>key==="trackerMapUuid" ? linked?.uuid : null,
            items:list(),system:{activeInitiativeId:"",initiativeStarted:false,advancedDoomsdayIds:[]},
            async createEmbeddedDocuments(_type,inputs,options={}) {
                attachParent(options,this);
                return inputs.map(input=>{
                    const item={...structuredClone(input),id:"i"+(++itemSeq),parent:this,
                        update:async (change,options={})=>{
                            patch(item,change); fire("updateItem",item,change,options,session.user.id);return item;
                        }};
                    this.items.set(item.id,item); fire("createItem",item,options,session.user.id);return item;
                });
            },
            async updateEmbeddedDocuments(_type,inputs,options={}) {
                attachParent(options,this);
                return Promise.all(inputs.map(({_id,...changes})=>this.items.get(_id).update(changes,options)));
            },
            async deleteEmbeddedDocuments(_type,ids,options={}) {
                attachParent(options,this);
                for (const id of ids) {
                    const item=this.items.get(id); this.items.delete(id); fire("deleteItem",item,options,session.user.id);
                }
            },
            async update(changes,options={}) {patch(this,changes);fire("updateActor",this,changes,options,session.user.id);return this;}
        };
        actors.set(id,a); refs.set(a.uuid,a); return a;
    }
    function token(id,source,mapDoc=map) {
        const t={id,uuid:mapDoc.uuid+".Token."+id,documentName:"Token",name:id,actor:source,actorId:source.id,texture:{src:"token.webp"}};
        refs.set(t.uuid,t); return t;
    }
    function encounter(id,location=null) {
        const c={id,scene:location,round:0,turn:null,flags:{scrpg:{}},combatants:list(),
            get turns() {return [...this.combatants.values()];},
            getFlag:(scope,key)=>c.flags[scope]?.[key],
            canUserModify:()=>true,
            async createEmbeddedDocuments(_type,inputs,options={}) {
                attachParent(options,this);
                return inputs.map(input=>{
                    const token=input.tokenId ? refs.get("Scene."+input.sceneId+".Token."+input.tokenId) : null;
                    const doc={...input,id:"c"+(++combatantSeq), parent:this,token,actor:token?.actor ?? actors.get(input.actorId),
                        visible:!input.hidden};
                    this.combatants.set(doc.id,doc); fire("createCombatant",doc,options,session.user.id);return doc;
                });
            },
            async deleteEmbeddedDocuments(_type,ids,options={}) {
                attachParent(options,this);
                for (const id of ids) {
                    const doc=this.combatants.get(id);
                    this.combatants.delete(id); if(doc) fire("deleteCombatant",doc,options,session.user.id);
                }
            },
            async update(changes,options={}) {
                if (fire("preUpdateCombat",this,changes,options,session.user.id)===false) return;
                if (typeof changes.scene==="string") this.scene=scenes.get(changes.scene);
                patch(this,Object.fromEntries(Object.entries(changes).filter(([key])=>key!=="scene")));
                fire("updateCombat",this,changes,options,session.user.id);
                return this;
            }
        };
        combats.set(id,c);return c;
    }
    function patch(document,changes){
        for (const [key,value] of Object.entries(changes)) {
            const parts=key.split(".");
            const target=parts.slice(0,-1).reduce((obj,part)=>obj[part] ??= {},document);
            if (key==="flags") Object.assign(target.flags.scrpg,value.scrpg);
            else target[parts.at(-1)]=value;
        }
    }
    return {session,map,otherMap,actor,token,encounter,resolve,warnings};
}

async function until(check) {
    for (let i=0;i<40;i++) {
        if (check()) return;
        await new Promise(resolve=>setTimeout(resolve,2));
    }
    assert.fail("Timed out waiting for the encounter projection");
}

test("native Start on a linked map syncs exact tokens, shared commands, deletions and rounds",async()=>{
    const {session,map,actor,token,encounter,resolve,warnings}=fixture();
    const scene=actor("Rooftops","scene");
    const guard=actor("Guard"), t1=token("GuardOne",guard), t2=token("GuardTwo",guard);
    // A generic row should be promoted without losing its identity.
    const controller=createSceneInitiativeController(scene,{session,resolve,syncMods:async()=>{}});
    const [prior]=await controller.add(guard.uuid);
    const combat=encounter("First"); // Native Create Encounter is not always map-scoped.
    await combat.createEmbeddedDocuments("Combatant",[t1,t2].map(token=>({actorId:guard.id,tokenId:token.id,sceneId:map.id})));
    await combat.update({round:1,turn:0});
    assert.equal(combat.scene,map);
    assert.equal(combat.turn,null);
    assert.equal(linkedCombatScene(combat,session),scene);
    await until(()=>scene.items.size===3 && combat.combatants.size===3);
    assert.equal(prior.system.actorUuid,t1.uuid);
    assert.equal(new Set([...scene.items].map(x=>x.system.actorUuid)).size,3);
    await controller.command("active",prior.id);
    await until(()=>combat.turns[combat.turn]?.tokenId===t1.id);
    const other=[...scene.items].find(item=>item.system.actorUuid===t2.uuid);
    await controller.command("active",other.id);
    await until(()=>combat.turns[combat.turn]?.tokenId===t2.id);
    const fromScene=await readCombatSceneInitiative(scene,resolve,session.user,session);
    assert.equal(fromScene.active,"GuardTwo");
    assert.equal(fromScene.done[0].name,"GuardOne");
    await controller.command("done",other.id);
    await until(()=>combat.turn===null);
    await controller.command("return",prior.id);
    assert.equal(prior.system.acted,false);
    const late=actor("Reinforcement"), lateToken=token("LateToken",late);
    const [nativeLate]=await combat.createEmbeddedDocuments("Combatant",[{actorId:late.id,tokenId:lateToken.id,sceneId:map.id}]);
    await until(()=>[...scene.items].some(item=>item.system.actorUuid===lateToken.uuid));
    await combat.deleteEmbeddedDocuments("Combatant",[nativeLate.id]);
    await until(()=>![...scene.items].some(item=>item.system.actorUuid===lateToken.uuid));
    assert.ok(session.actors.get(late.id));
    await controller.remove(other.id);
    await until(()=>!combat.turns.some(doc=>doc.tokenId===t2.id));
    await Promise.all([
        advanceLinkedSceneRound(scene,()=>controller.reset(),session),
        advanceLinkedSceneRound(scene,()=>controller.reset(),session)
    ]);
    assert.equal(combat.round,2);
    assert.equal(combat.turn,null);
    assert.ok([...scene.items].every(item=>!item.system.acted));
    const sceneBeforeEnd=[...scene.items].map(item=>item.id);
    session.combats.delete(combat.id);
    await combat.deleteEmbeddedDocuments("Combatant",[...combat.combatants.keys()]);
    assert.deepEqual([...scene.items].map(item=>item.id),sceneBeforeEnd);
    assert.deepEqual(warnings,[]);
});

test("the correct map and explicit choice win; unlinked encounters keep native initiative",async()=>{
    const {session,map,otherMap,actor,encounter,warnings}=fixture();
    const other=encounter("Ordinary",otherMap);
    const ordinary={round:1,turn:0};
    assert.equal(prepareSceneCombatUpdate(other,ordinary,{},session.user.id,{session,warn:()=>assert.fail()}),undefined);
    assert.deepEqual(ordinary,{round:1,turn:0});
    assert.equal(sceneCombatView(other,session),null);
    const a=actor("First","scene"), b=actor("Second","scene");
    const combat=encounter("Tracked",map);
    assert.deepEqual(sceneCombatView(combat,session).choices.map(choice=>choice.name),["First","Second"]);
    assert.equal(await combat.update({round:1,turn:0}),undefined);
    assert.equal(combat.round,0);
    await selectSceneCombatSheet(combat,b.uuid,session);
    assert.equal(linkedCombatScene(combat,session),b);
    await combat.update({round:1,turn:0});
    assert.equal(sceneCombatForScene(b,session),combat);
    assert.equal(sceneCombatForScene(a,session),null);
    const simultaneous=encounter("Simultaneous",map);
    await selectSceneCombatSheet(simultaneous,b.uuid,session);
    assert.equal(await simultaneous.update({round:1,turn:0}),undefined);
    assert.equal(simultaneous.round,0);
    assert.equal(await combat.update({round:2,turn:0}),undefined);
    assert.equal(combat.round,1);
    assert.equal(warnings.length,3);
});

test("hidden native combatants are not exposed to non-GMs even if the map token is visible",async()=>{
    const {session,map,actor,token,encounter,resolve}=fixture();
    const scene=actor("SceneSheet","scene");
    const foe=actor("Secret");
    const target=token("SecretToken",foe);
    const combat=encounter("Fight",map);
    await combat.createEmbeddedDocuments("Combatant",[{actorId:foe.id,tokenId:target.id,sceneId:map.id,hidden:true}]);
    await combat.update({round:1,turn:0});
    await until(()=>scene.items.size===2);
    assert.equal((await readCombatSceneInitiative(scene,resolve,{isGM:false},session)).available.some(row=>row.name===target.name),false);
    assert.equal((await readCombatSceneInitiative(scene,resolve,{isGM:true},session)).available.some(row=>row.name===target.name),true);
    scene.testUserPermission=()=>false;
    const playerSession={...session,user:{isGM:false}};
    const view=sceneCombatView(combat,playerSession);
    assert.equal(view.sceneName,null);
    assert.equal(view.editable,false);
    assert.equal(view.unavailable,true);
});
