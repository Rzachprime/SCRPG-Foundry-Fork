import assert from "node:assert/strict";
import {test} from "node:test";
import {bindSceneMods,sceneModRows,sceneModsForRoll,sceneModsView} from "../module/scene-mods.js";
import {EFFECT_MIME} from "../module/combat-cards.js";

const sceneUuid="Actor.Plan";
const base={id:"one",name:"Smoke",value:-2,enabled:true,scope:"everyone",action:"all",targets:[]};
const actor=(id,type="hero")=>({id,uuid:"Actor."+id,type});
const map=(id="current",body=null,tokens=[])=>({id,name:id,tokens:new Map(tokens.map(token=>[token.id,token])),
    getFlag:()=>body,canUserModify:()=>true});
const plan=rows=>({sourceUuid:sceneUuid,rows});

test("only the current activated map, participant and action match; untagged actions get only All",()=>{
    const hero=actor("A"), spectator=actor("B"), environment=actor("C","environment"), onlyAttack={...base,id:"two",
        name:"Tailwind",value:2,scope:"targets",targets:[hero.uuid],action:"attack"};
    const live=map("current",{...plan([base,onlyAttack,{...base,id:"disabled",enabled:false}]),participants:[environment.uuid]},
        [{id:"t1",actorId:hero.id}]);
    assert.equal(sceneModsForRoll(hero,["Attack"],{map:live}).length,2);
    assert.deepEqual(sceneModsForRoll(hero,["Defend"],{map:live}),[{id:"scene-one",name:"Smoke",value:-2,action:"all"}]);
    assert.equal(sceneModsForRoll(hero,[],{map:live}).length,1);
    assert.equal(sceneModsForRoll(hero,["damage","Boost","Attack"],{map:live}).length,2);
    assert.equal(sceneModsForRoll(environment,[],{map:live}).length,1);
    assert.deepEqual(sceneModsForRoll(spectator,["Attack"],{map:live}),[]);
    assert.deepEqual(sceneModsForRoll(hero,["Attack"],{map:map("off")}),[]);
});

test("an unlinked token uses its own map identity, while a world Actor target covers its roster entries",()=>{
    const T=(id,mapId)=>({id,uuid:"Scene."+mapId+".Token."+id,parent:{id:mapId},actorId:"Base"});
    const one=T("one","current"),two=T("two","current"),elsewhere=T("one","off");
    const synthetic=token=>({...actor("Base"),uuid:token.uuid+".Actor.Base",isToken:true,token});
    const live=map("current",plan([
        {...base,id:"target",scope:"targets",targets:[one.uuid+".Actor.Base"],action:"boost"},
        {...base,id:"group",scope:"targets",targets:["Actor.Base"],action:"boost"}
    ]),[one,two]);
    assert.deepEqual(sceneModsForRoll(synthetic(one),"Boost",{map:live}).map(r=>r.id),["scene-target","scene-group"]);
    assert.deepEqual(sceneModsForRoll(synthetic(two),"Boost",{map:live}).map(r=>r.id),["scene-group"]);
    assert.deepEqual(sceneModsForRoll(synthetic(elsewhere),"Boost",{map:live}),[]);
    assert.deepEqual(sceneModsForRoll(actor("Base"),"Boost",{map:live}).map(r=>r.id),["scene-group"]);
    assert.deepEqual(sceneModRows([{...base,value:0},{...base,value:1.5},{...base,action:"surprise"}]),[]);
});

test("GM can draft privately, activate on one map, add targets, assign Boosts, and turn off without deleting",async()=>{
    const a=actor("Hero");
    const lookup=new Map([[a.uuid,{...a,documentName:"Actor",name:"Hero",testUserPermission:()=>true}]]);
    const live=map(), other=map("other");
    const persisted=new Map();
    const configs=new Map();
    for(const m of [live,other]) {
        m.getFlag=(_scope,key)=>persisted.get(m.id+":"+key);
        m.setFlag=async(_scope,key,value)=>persisted.set(m.id+":"+key,structuredClone(value));
        m.unsetFlag=async(_scope,key)=>persisted.delete(m.id+":"+key);
    }
    const source={uuid:sceneUuid,type:"scene",isOwner:true,items:[],
        getFlag:(_scope,key)=>configs.get(key),
        setFlag:async(_scope,key,value)=>configs.set(key,structuredClone(value))};
    const callbacks=new Map(), messages=new Map(), warnings=[];
    let renders=0;
    const sheet={actor:source,isEditable:true,render:()=>renders++};
    const root={addEventListener:(event,callback)=>callbacks.set(event,callback)};
    const session={user:{isGM:true},scenes:new Map([[live.id,live],[other.id,other]]),messages};
    globalThis.fromUuid=async uuid=>lookup.get(uuid);
    globalThis.canvas={scene:live};
    globalThis.ui={notifications:{warn:message=>warnings.push(message)}};
    globalThis.foundry={utils:{randomID:()=>"generated"},applications:{ux:{TextEditor:{implementation:{getDragEventData:e=>e.data}}}}};
    const click=async(command,row,uuid)=>{
       callbacks.get("click")({preventDefault(){},target:{closest:selector=>selector==="[data-scene-mods-command]" ?
           {dataset:{sceneModsCommand:command,sceneModTarget:uuid},closest:()=>({dataset:{sceneModRow:row}})} : null}});
       await new Promise(setImmediate);
    };
    const enter=async(field,value)=>{
        const elem={value,checked:value===true,dataset:{sceneModField:field},closest:()=>({dataset:{sceneModRow:"generated"}})};
        callbacks.get("change")({target:{closest:()=>elem},stopImmediatePropagation(){}});
        await new Promise(setImmediate);
    };
    const drop=async(type,data,payload="")=>{
        const targets=type==="target";
        const box={dataset:{sceneModRow:"generated"}};
        const el={closest:selector=>selector==="[data-scene-mod-row]" ? box :
            selector===(targets ? "[data-scene-mod-drop]" : "[data-scene-mod-effect-drop]") ? {} : null};
        callbacks.get("drop")({target:el,data,preventDefault(){},stopImmediatePropagation(){},
            dataTransfer:{getData:()=>payload,types:targets?["text/plain"]:[EFFECT_MIME]}});
        await new Promise(setImmediate);
    };
    try {
        assert.equal(await sceneModsView(sheet,{session:{user:{isGM:false}},map:live}),null);
        bindSceneMods(sheet,root,{session});
        await click("add");
        assert.deepEqual(sceneModsForRoll(a,"Attack",{map:live}),[]);
        await drop("target",{type:"Actor",uuid:a.uuid});
        let vm=await sceneModsView(sheet,{session,map:live,resolve:globalThis.fromUuid});
        assert.deepEqual(vm.rows[0].targets,[{uuid:a.uuid,name:"Hero"}]);
        assert.equal(vm.rows[0].actions.length,7);
        assert.equal(vm.active,false);
        await click("activate");
        vm=await sceneModsView(sheet,{session,map:live,resolve:globalThis.fromUuid});
        assert.equal(vm.active,true);
        assert.equal(sceneModsForRoll(a,"Boost",{map:live})[0].value,1);
        assert.deepEqual(sceneModsForRoll(a,"Boost",{map:other}),[]);
        await enter("action","hinder");
        await enter("value","-2");
        assert.deepEqual(sceneModsForRoll(a,"Boost",{map:live}),[]);
        assert.equal(sceneModsForRoll(a,"Hinder",{map:live})[0].value,-2);
        const publicCard={id:"mod",isContentVisible:true,blind:false,whisper:[],getFlag:(_,key)=>key==="combatAttackRows"
          ? [{number:2,effect:{kind:"boost",amount:3,label:"High ground"}}] : null};
        messages.set(publicCard.id,publicCard);
        await drop("effect",null,JSON.stringify({number:2,messageId:"mod"}));
        assert.equal(sceneModsForRoll(a,"Hinder",{map:live})[0].name,"High ground");
        publicCard.whisper=["gm"];
        await drop("effect",null,JSON.stringify({number:2,messageId:"mod"}));
        assert.match(warnings[0],/public Boost/);
        await enter("enabled",false);
        assert.deepEqual(sceneModsForRoll(a,"Hinder",{map:live}),[]);
        await click("deactivate");
        assert.equal(persisted.size,0);
        assert.equal(configs.get("sceneMods").length,1);
        session.user.isGM=false;
        await click("remove","generated");
        assert.equal(configs.get("sceneMods").length,1);
        assert.ok(renders>=7);
    } finally {for(const key of ["fromUuid","canvas","ui","foundry"]) delete globalThis[key];}
});

