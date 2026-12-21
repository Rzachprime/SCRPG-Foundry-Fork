import assert from "node:assert/strict";
import {test} from "node:test";
import {TaskCheck} from "../module/dice.js";
import {combatEffectFromMessage,produceEffect} from "../module/combat-cards.js";

const mod=(id,value,selected=false,persistent=false,exclusive=false) =>
    ({id,type:"mod",name:id,system:{value,selected,persistent,exclusive}});
const submit=(...rows)=>({kind:"damage",attackMode:"builder",attackRows:JSON.stringify(rows)});
const row=(modifiers=[],ranks=["mid"],kind="damage")=>({modifiers,ranks,kind,adjustment:0});

function harness(t,{items=[],dice=[{total:9,faces:10},{total:6,faces:8},{total:2,faces:6}]}={}) {
    const original=new Map(["foundry","game","ui","document","fromUuid"].map(key=>[key,globalThis[key]]));
    t.after(()=>{for (const [key,value] of original) {
        if (value===undefined) delete globalThis[key]; else globalThis[key]=value;
    }});
    const calls={deleted:[],updates:[],warn:[],info:[],created:[], dialogs:0, rendered:null};
    let reservationError=false, missingAfterReserve=null, selectionError=false, answer=null, counter=0;
    const actor={type:"hero",id:"base",uuid:"Scene.map.Token.onMap.Actor.base",isOwner:true,system:{},items,
        canUserModify:()=>true,
        async deleteEmbeddedDocuments(_kind,ids) {
            calls.deleted.push(...ids);
            this.items=this.items.filter(item=>!ids.includes(item.id));
        },
        async updateEmbeddedDocuments(_kind,patches) {
            if (selectionError) throw Error("Selection update failed");
            calls.updates.push(...patches);
            for (const patch of patches) this.items.find(item=>item.id===patch._id).system.selected=patch["system.selected"];
        }
    };
    const docs=new Map();
    const store=(id,data)=> {
        const flag=structuredClone(data.flags?.scrpg ?? {});
        const message={id,flag,speaker:data.speaker,whisper:data.whisper,blind:data.blind,isAuthor:true,isContentVisible:true,
            content:data.content, getFlag(_scope,key){return this.flag[key];},
            async update(changes) {
                for (const [key,value] of Object.entries(changes)) {
                    if (key==="content") this.content=value;
                    else if (key==="flags.scrpg.-=pendingEffectCommit") delete this.flag.pendingEffectCommit;
                    else if (key==="flags.scrpg.pendingEffectCommit.spendingStarted") this.flag.pendingEffectCommit.spendingStarted=value;
                    else this.flag[key.split(".").at(-1)]=value;
                }
                return this;
            },
            async delete(){docs.delete(id);}
        };
        docs.set(id,message);
        return message;
    };
    globalThis.game={settings:{get:(_scope,key)=>key==="mod"},user:{isGM:false},messages:docs};
    globalThis.ui={notifications:{warn:s=>calls.warn.push(s),info:s=>calls.info.push(s)}};
    globalThis.document={createTreeWalker:()=>({nextNode:()=>null}),createElement(tag){if(tag==="template") return {content:{ownerDocument:this}};return {textContent:"",append(){},get outerHTML(){return "<p>"+this.textContent+"</p>";}};}};
    globalThis.fromUuid=async uuid=>{assert.equal(uuid,actor.uuid,"resolve the exact synthetic Actor, not the world Actor");return actor;};
    globalThis.foundry={
        utils:{randomID:()=>("fixedEffect"+String(++counter).padStart(5,"0"))},
        dice:{Roll:class {
            async evaluate(){this.dice=structuredClone(dice);return this;}
            async toMessage(data){return store("roll"+String(counter),{...data,whisper:["gm"],blind:true});}
        }},
        applications:{ux:{TextEditor:{implementation:{enrichHTML:async text=>text}}},handlebars:{renderTemplate:async (path,model)=>{
            if (path.includes("combat-effect-editor")) calls.rendered=model;
            return "";
        }},api:{DialogV2:{async input(){calls.dialogs++;return typeof answer==="function" ? answer() : answer;},confirm:async()=>true}}},
        documents:{ChatMessage:{
            getSpeaker:()=>({actor:actor.id,token:"onMap"}),
            async create(data,options) {
                if (reservationError) throw Error("Posting unavailable");
                const id=data._id ?? "manual"+String(++counter);
                if (data._id) assert.deepEqual(options,{keepId:true});
                assert.ok(!docs.has(id),"Foundry reserve is unique");
                calls.created.push(data);
                const card=store(id,data);
                if (missingAfterReserve) actor.items=actor.items.filter(item=>item.id!==missingAfterReserve);
                return card;
            }
        }}
    };
    const skill={type:"ability",name:"Synthetic Move",system:{type:"A",gameText:""}};
    return {actor,docs,calls,setAnswer:v=>answer=v,setReserveError:v=>reservationError=v,
        setMissingAfterReserve:v=>missingAfterReserve=v,setSelectionError:v=>selectionError=v,
        async roll(options={}) {return TaskCheck(actor,{formula:"{d10,d8,d6}",effectKinds:["damage","boost"],abilityItem:skill,
            effectLabel:skill.name,...options});}
    };
}
const draft=message=>message.getFlag("scrpg","combatEffectDraft");
const post=message=>produceEffect(message,draft(message));
const held=actor=>actor.items.map(item=>item.id);

test("real roll and Post Effect defer spending, enforce a compulsory Hinder, and retain Persistent Boosts",async t=>{
    const {actor,roll,docs,calls,setAnswer}=harness(t,{items:[
        mod("temporary",2),mod("persistent",1,true,true),mod("required-hinder",-3),mod("unused",2)
    ]});
    const message=await roll();
    assert.ok(draft(message).commitId);
    await post(message);  // Cancel
    assert.deepEqual(held(actor),["temporary","persistent","required-hinder","unused"]);
    assert.equal(docs.size,1);
    setAnswer(submit(row(["temporary","persistent"])));
    await post(message);
    assert.match(calls.warn.at(-1),/required Hinder.*required-hinder/);
    assert.equal(calls.created.length,0);
    setAnswer(submit(row(["temporary","required-hinder"]),row(["persistent"],["mid"],"boost")));
    const card=await post(message);
    assert.equal(combatEffectFromMessage(card,1).amount,5);
    assert.equal(combatEffectFromMessage(card,2).amount,2);
    assert.equal(card.blind,true);
    assert.deepEqual(card.whisper,["gm"]);
    assert.deepEqual(held(actor),["persistent","unused"]);
    assert.deepEqual(calls.deleted,["temporary","required-hinder"]);
    assert.deepEqual(calls.updates,[{_id:"persistent","system.selected":false}]);
    await post(message);
    await card.delete(); // A completed original cannot charge again if its output is removed.
    await post(message);
    assert.equal(calls.created.length,1);
    assert.equal(calls.dialogs,3);
    assert.match(calls.info.at(-1),/already posted/);
});

test("stale assignment aborts without spending and reopening reads current modifiers",async t=>{
    const {actor,roll,calls,setAnswer}=harness(t,{items:[mod("temporary",2),mod("hinder",-3)]});
    const message=await roll();
    setAnswer(()=>{actor.items[0].system.value=4;return submit(row(["temporary","hinder"]));});
    await assert.rejects(post(message),/modifiers changed/);
    assert.deepEqual(calls.deleted,[]);
    assert.equal(calls.created.length,0);
    setAnswer(submit(row(["temporary","hinder"])));
    const card=await post(message);
    assert.equal(combatEffectFromMessage(card,1).amount,7);
});

test("roll reservation failure never spends and a stale modifier before first spending stops",async t=>{
    const {actor,roll,calls,docs,setAnswer,setReserveError,setMissingAfterReserve}=harness(t,{items:[mod("temporary",2),mod("hinder",-3)]});
    const message=await roll();
    setAnswer(submit(row(["temporary","hinder"])));
    setReserveError(true);
    await assert.rejects(post(message),/Posting unavailable/);
    assert.deepEqual(held(actor),["temporary","hinder"]);
    setReserveError(false);
    setMissingAfterReserve("temporary");
    await assert.rejects(post(message),/modifiers changed/);
    assert.equal(docs.size,1,"stale reservation is removed without activating output");
    assert.deepEqual(held(actor),["hinder"]);
    assert.deepEqual(calls.deleted,[]);
});

test("after partial spending failure, the same inert card can resume without duplicate expenditure",async t=>{
    const {actor,roll,docs,calls,setAnswer,setSelectionError}=harness(t,{items:[mod("temporary",2),mod("persistent",-1,true,true)]});
    const message=await roll();
    setAnswer(submit(row(["temporary","persistent"])));
    setSelectionError(true);
    await assert.rejects(post(message),/Selection update failed/);
    const card=docs.get(draft(message).commitId);
    assert.ok(card.getFlag("scrpg","pendingEffectCommit"));
    assert.equal(combatEffectFromMessage(card,1),null,"an unfinished draft cannot apply damage");
    setSelectionError(false);
    assert.equal(await post(message),card);
    assert.equal(combatEffectFromMessage(card,1).amount,7);
    assert.deepEqual(calls.deleted,["temporary"]);
    assert.deepEqual(held(actor),["persistent"]);
    assert.equal(calls.created.length,1);
});

test("single-die abilities get a Result builder and respect mandatory and exclusive Hinders",async t=>{
    const {actor,roll,calls,setAnswer}=harness(t,{dice:[{total:6,faces:8}],
        items:[mod("Hinder that applies",-2,true,false,true),mod("unselected exclusive",-4,false,false,true)]});
    // Real embedded Item IDs are alphanumeric. Names remain user-facing labels.
    actor.items[0].id="chosen"; actor.items[1].id="other";
    const message=await roll({formula:"1d8",effectKinds:["damage"],abilityPlan:{die:"d8",effects:[{kind:"damage",ranks:[]}]}});
    await post(message);
    assert.deepEqual(calls.rendered.ranks,[{value:"result",label:"Result",amount:6,defaultRank:true}]);
    assert.equal(calls.rendered.builderOnly,true);
    setAnswer(submit(row(["chosen"],["mid"])));
    await post(message);
    assert.match(calls.warn.at(-1),/at least one die/);
    setAnswer(submit(row(["chosen"],["result"])));
    const card=await post(message);
    assert.equal(combatEffectFromMessage(card,1).amount,4);
    assert.deepEqual(card.getFlag("scrpg","combatAttackRows")[0].dice,[{rank:"result",faces:8}]);
    assert.deepEqual(held(actor),["other"]);
});

test("ability with a penalty exception can post without spending the unassigned Hinder",async t=>{
    const {actor,roll,setAnswer}=harness(t,{items:[mod("hinder",-3)]});
    const message=await roll({abilityItem:{type:"ability",name:"Exception",system:{type:"A",gameText:"Ignore one penalty."}}});
    setAnswer(submit(row()));
    const card=await post(message);
    assert.equal(combatEffectFromMessage(card,1).amount,6);
    assert.deepEqual(held(actor),["hinder"]);
});
