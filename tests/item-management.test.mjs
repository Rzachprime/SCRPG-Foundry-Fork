import assert from "node:assert/strict";
import {test} from "node:test";

globalThis.foundry = {
    appv1:{sheets:{ActorSheet:class {
        constructor(actor) {this.actor=actor; this.isEditable=actor.isOwner;}
    }}},
    utils:{escapeHTML:text=>text.replaceAll("<","&lt;").replaceAll(">","&gt;")},
    applications:{api:{DialogV2:{}}}
};
globalThis.ui={notifications:{warn(){}}};
const {default:Sheet}=await import("../module/sheets/SCRPGCharacterSheet.js");

function fixture() {
    const calls={open:[],delete:[],update:[],create:[]};
    const actor={type:"hero",isOwner:true,uuid:"Actor.hero",items:[],
        async deleteEmbeddedDocuments(type,ids){calls.delete.push([type,ids]);},
        async createEmbeddedDocuments(type,docs){
            calls.create.push([type,docs]);
            const saved=docs.map(doc=>({...doc,uuid:"Actor.hero.Item.copied",
                getFlag:(scope,key)=>doc.flags?.[scope]?.[key]}));
            this.items.push(...saved);
            return saved;
        }};
    const form={id:"form",uuid:"Actor.hero.Item.form",type:"minionForm",name:"<Shield> Drone",parent:actor,
        sheet:{render(value){calls.open.push(value);}},toObject(){return {_id:this.id,name:this.name,type:this.type,system:{}};}};
    const minion={id:"minion",type:"heroMinion",async update(data){calls.update.push(data);return data;}};
    actor.items.push(form,minion);
    actor.items.get=id=>actor.items.find(item=>item.id===id);
    const sheet=new Sheet(actor);
    return {actor,calls,form,minion,sheet};
}
const event=(id)=>({type:"contextmenu",preventDefault(){},stopPropagation(){},target:{closest:()=>null},
    currentTarget:{closest:()=>({dataset:{itemId:id}})}});

test("Minion Form right-click opens an independent item picker and Edit opens its sheet",async()=>{
    const {sheet,calls}=fixture();
    foundry.applications.api.DialogV2.wait=async args=>{
        assert.equal(args.window.title,"Item Actions");
        assert.match(args.content,/&lt;Shield&gt; Drone/);
        assert.equal(args.buttons.find(button=>button.default).action,"cancel");
        return "edit";
    };
    await sheet._onManageItem(event("form"));
    assert.deepEqual(calls.open,[true]);
    assert.deepEqual(calls.delete,[]);
});

test("Delete asks for confirmation, does not delete on cancel, and requires ownership after confirmation",async()=>{
    const {sheet,calls,actor}=fixture();
    foundry.applications.api.DialogV2.wait=async ()=>"delete";
    foundry.applications.api.DialogV2.confirm=async args=>{
        assert.match(args.content,/&lt;Shield&gt; Drone/);
        return false;
    };
    await sheet._onManageItem(event("form"));
    assert.deepEqual(calls.delete,[]);
    foundry.applications.api.DialogV2.confirm=async()=>true;
    await sheet._onManageItem(event("form"));
    assert.deepEqual(calls.delete,[["Item",["form"]]]);
    foundry.applications.api.DialogV2.confirm=async()=>{actor.isOwner=false;return true;};
    await sheet._onManageItem(event("form"));
    assert.equal(calls.delete.length,1);
});

test("dropping an owned Minion Form updates only the targeted roster entry",async()=>{
    const {sheet,calls,form}=fixture();
    globalThis.Item={implementation:{fromDropData:async()=>form}};
    const drop={target:{closest:selector=>selector==="[data-minion-form-target]" ? {dataset:{itemId:"minion"}} : null}};
    await sheet._onDropItem(drop,{type:"Item",uuid:form.uuid});
    assert.deepEqual(calls.update,[{"system.form":"<Shield> Drone"}]);
    assert.deepEqual(calls.create,[]);
});

test("an external Minion Form is copied once and subsequent drops reuse it",async()=>{
    const {sheet,calls}=fixture();
    const worldForm={type:"minionForm",name:"Scouting Bat",uuid:"Item.bat",
        toObject(){return {_id:"bat",type:this.type,name:this.name,system:{description:"A scouting form"}};}};
    await sheet._assignDroppedMinionForm({dataset:{itemId:"minion"}},worldForm);
    await sheet._assignDroppedMinionForm({dataset:{itemId:"minion"}},worldForm);
    assert.equal(calls.create.length,1);
    assert.equal(calls.create[0][1][0]._id,undefined);
    assert.deepEqual(calls.update,[{"system.form":"Scouting Bat"},{"system.form":"Scouting Bat"}]);
});

test("Hero Add Ability marks authored moves as custom without affecting zone or other Actor types", async()=>{
    globalThis.game={i18n:{localize:()=> "New Ability"}};
    const {actor,sheet,calls}=fixture();
    for (const zone of ["green","yellow","red"]) {
        await sheet._onAddAbility({preventDefault(){},currentTarget:{dataset:{type:"ability",aux:zone}}});
        const item=calls.create.at(-1)[1][0];
        assert.equal(item.flags.scrpg.custom,true);
        assert.equal(item["system.aux"],zone);
    }
    actor.type="villain";
    await sheet._onAddAbility({preventDefault(){},currentTarget:{dataset:{type:"ability",aux:"villain"}}});
    assert.equal(calls.create.at(-1)[1][0].flags,undefined);
});
