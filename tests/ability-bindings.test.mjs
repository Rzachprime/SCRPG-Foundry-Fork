import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { traitBindingTags } from "../module/ability-bindings.js";
import { createDataModels } from "../module/data/models.js";

let messages=[];
let requests=[];
let responses=[];
let outputNames=[];
const dom={createTreeWalker:()=>({nextNode:()=>null}),createElement:()=>({content:{childNodes:[],ownerDocument:dom}})};
globalThis.document=dom;
const rollEngine = class {
    constructor(formula) { this.formula=formula; }
    async evaluate() {
        this.dice=this.formula.match(/d\d+/g).map((d,i)=>({faces:Number(d.slice(1)),total:i+2}));
        return this;
    }
    async toMessage(message) { messages.push({formula:this.formula,message,names:outputNames}); return message; }
};
globalThis.foundry = {appv1:{sheets:{ActorSheet:class {
    constructor(actor) {this.actor=actor;this.isEditable=true;}
    _onDropItemCreate(data) { this.actor.drop=data; return data; }
    _onSortItem() { this.actor.sorted=true; return true; }
}}},applications:{api:{DialogV2:{async input(data){requests.push(data); return responses.shift();}},
    HandlebarsApplicationMixin:base=>base},sheets:{ItemSheetV2:class{
        _attachPartListeners(){}
        _prepareContext(){return {editable:this.isEditable};}
    }}, ux:{TextEditor:{implementation:{enrichHTML:async text=>text}}},handlebars:{renderTemplate:(path,data)=>{if(path.endsWith("/mainroll.hbs")) outputNames=data.names;return "<article></article>";}}},
    dice:{Roll:rollEngine},documents:{ChatMessage:{getSpeaker:()=>({})}},utils:{escapeHTML:s=>s}};
globalThis.game={settings:{get:()=>false}};
globalThis.CONFIG={SCRPG:{}};
globalThis.ui={notifications:{warn:()=>{}}};
const {default:HeroSheet}=await import("../module/sheets/SCRPGCharacterSheet.js");
const {default:AbilitySheet}=await import("../module/sheets/SCRPGItemSheet.js");
const {SCRPGVillainSheet}=await import("../module/sheets/SCRPGNPCSheets.js");
const sample="<p>Use [Po<strong>wer</strong>] and [Quality], not [energy/element] or [Boost or Hinder].</p>";
const power1={id:"FirstPower000001",name:"Fire <spark>",type:"power",system:{dieType:"d8"}};
const power2={...power1,id:"OtherPower000002",system:{dieType:"d12"}};
const quality1={id:"QualityItem00001",name:"Science",type:"quality",system:{dieType:"d10"}};
const quality2={...quality1,id:"QualityItem00002",name:"History",system:{dieType:"d4"}};
const ownedId="FixtureAbility01";

function fixture(source=sample, bindings=[]) {
    messages=[]; requests=[]; responses=[];
    const actor={type:"hero",uuid:"Actor.FixtureHero00001",isOwner:true,items:[power1,power2,quality1,quality2],
        system:{firstDie:"d4",secondDie:"d4",thirdDie:"d6",firstDieName:"Old Power",secondDieName:"Old Quality",thirdDieName:"Green"}};
    const item={type:"ability",id:ownedId, name:"Bind This",isOwner:true,actor,parent:actor,
        system:{type:"A",gameText:source,traitBindings:bindings,icon:{attack:true}},
        async update(data){this.system.traitBindings=data["system.traitBindings"]; return this;}};
    actor.items.push(item);
    actor.items.get=id=>actor.items.find(i=>i.id===id);
    return {actor,item,sheet:new HeroSheet(actor)};
}
function itemEvent(id=ownedId) {
    return {type:"contextmenu", preventDefault(){},stopPropagation(){},target:{closest:()=>null},
        currentTarget:{dataset:{heroEffectRoll:"ability"},closest:()=>({dataset:{itemId:id}})}};
}

test("matches corpus trait selectors and ignores non-trait brackets and markup attributes",()=>{
    const text='<p title="[Power]"> [Energy/Element] [signature vehicle] [any Physical or Mental quality] &#91;POWER/&nbsp; QUALITY&#93; [Power/Quality] [anything quality]</p>';
    assert.deepEqual(traitBindingTags(text).map(x=>x.key),["signature-vehicle","physical-or-mental-quality","power-or-quality"]);
    assert.deepEqual(traitBindingTags(sample).map(x=>x.key),["power","quality"]);
});

test("drop prompts for the owning actor's trait IDs, disambiguates duplicate names, and never edits the source",async()=>{
    const {actor,sheet}=fixture();
    const source={_id:"CompendiumTest01",type:"ability",name:"Imported",system:{type:"A",gameText:sample,
        traitBindings:[{key:"power",itemId:power2.id}]}};
    globalThis.Item={implementation:{fromDropData:async()=>({toObject:()=>source})}};
    responses.push({power:power1.id,quality:""});
    await sheet._onDropItem(itemEvent(),{type:"Item",uuid:"Compendium.scrpg.hero.Item.CompendiumTest01"});
    assert.match(requests[0].content,/name="power"/);
    assert.match(requests[0].content,/name="quality"/);
    assert.doesNotMatch(requests[0].content,/Energy\/Element/);
    assert.match(requests[0].content,/Fire &lt;spark&gt; \(Power d8 · FirstPower000001\)/);
    assert.match(requests[0].content,/Fire &lt;spark&gt; \(Power d12 · OtherPower000002\)/);
    assert.doesNotMatch(requests[0].content,/ selected/);
    assert.deepEqual(actor.drop.system.traitBindings,[{key:"power",itemId:power1.id}]);
    assert.equal(actor.drop.system.gameText,source.system.gameText);
    assert.deepEqual(source.system.traitBindings,[{key:"power",itemId:power2.id}]);
    assert.equal(source._id,"CompendiumTest01");
    assert.ok(!("_id" in actor.drop));
});

test("same-hero sorting skips the wizard and closing a foreign drop cancels creation",async()=>{
    const {actor,item,sheet}=fixture();
    item.toObject=()=>({name:item.name,type:item.type,system:item.system});
    globalThis.Item={implementation:{fromDropData:async()=>item}};
    await sheet._onDropItem(itemEvent(),{type:"Item"});
    assert.equal(actor.sorted,true);
    assert.equal(requests.length,0);
    globalThis.Item.implementation.fromDropData=async()=>({toObject:item.toObject});
    responses.push(null);
    assert.equal(await sheet._onDropItem(itemEvent(),{type:"Item"}),false);
    assert.equal(actor.drop,undefined);
});

test("actual hero context menu and item editor permit rebinding, and track an item renamed after binding",async()=>{
    const {actor,item,sheet}=fixture(sample,[{key:"power",itemId:power1.id}]);
    foundry.applications.api.DialogV2.wait=async config=>{
        assert.ok(config.buttons.some(b=>b.action==="rebind"));
        return "rebind";
    };
    responses.push({power:power2.id,quality:quality1.id});
    await sheet._onManageItem(itemEvent());
    assert.deepEqual(item.system.traitBindings,[{key:"power",itemId:power2.id},{key:"quality",itemId:quality1.id}]);
    actor.items[1]={...power2,name:"Retconned Power"};
    const itemSheet=new AbilitySheet();
    itemSheet.item=item;
    itemSheet.isEditable=true;
    const context=await itemSheet._prepareContext({});
    assert.deepEqual(context.traitBindings.map(b=>b.trait),["Retconned Power","Science"]);
    let listener;
    itemSheet._attachPartListeners("body",{querySelectorAll:()=>[],querySelector:sel=>sel==="[data-rebind-ability]" ? {addEventListener:(_evt,fn)=>{listener=fn;}}:null},{});
    responses.push({power:power1.id,quality:quality2.id});
    listener(); await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(item.system.traitBindings,[{key:"power",itemId:power1.id},{key:"quality",itemId:quality2.id}]);
    assert.equal(item.system.gameText,sample);
});

test("clicking hero roll uses live IDs and prompts only for a deleted binding",async()=>{
    const {actor,item,sheet}=fixture(sample,[{key:"power",itemId:power2.id},{key:"quality",itemId:"DeletedQuality01"}]);
    responses.push({quality:quality1.id});
    await sheet._onCombatEffectRoll(itemEvent());
    assert.equal(requests.length,1);
    assert.match(requests[0].content,/name="quality"/);
    assert.doesNotMatch(requests[0].content,/name="power"/);
    assert.deepEqual(messages[0].names,[power2.name,quality1.name,"Green"]);
    assert.equal(messages[0].formula,"{d12,d10,d6}");
    assert.equal(actor.system.firstDie,"d4");
    assert.equal(item.system.traitBindings[1].itemId,quality1.id);
    requests.length=0;
    actor.items[1]={...power2,system:{dieType:"d8"},name:"New Power"};
    await sheet._onCombatEffectRoll(itemEvent());
    assert.equal(requests.length,0);
    assert.equal(messages[1].formula,"{d8,d10,d6}");
    assert.equal(messages[1].names[0],"New Power");
});

test("a Villain ability keeps its same-name trait identity through reorder and rating changes, then prompts after deletion",async()=>{
    const {actor,item}=fixture(sample,[{key:"power",itemId:power2.id},{key:"quality",itemId:quality1.id}]);
    actor.type="villain";
    actor.system={powerRowId:power1.id,qualityRowId:quality2.id,wounds:{value:18,max:25},statusSource:"manual",manualStatusDie:"d6"};
    const villainSheet=new SCRPGVillainSheet(actor);
    const control={dataset:{itemId:item.id}};
    await villainSheet.handleNPCAction("ability-pool",control);
    assert.equal(messages[0].formula,"{d12,d10,d6}");
    const retconned={...power2,name:"Starfire",system:{dieType:"d10"}};
    actor.items.splice(0,2,retconned,power1);
    await villainSheet.handleNPCAction("ability-pool",control);
    assert.equal(messages[1].formula,"{d10,d10,d6}");
    assert.equal(messages[1].names[0],"Starfire");
    actor.items.shift();
    responses.push(null);
    await villainSheet.handleNPCAction("ability-pool",control);
    assert.equal(messages.length,2);
    assert.match(requests[0].content,/name="power"/);
    assert.doesNotMatch(requests[0].content,/name="quality"/);
    assert.equal(item.system.traitBindings[0].itemId,power2.id);
});

test("mixed trait selector can fill Quality and roll asks only for the complementary Power",async()=>{
    const {sheet,item}=fixture("<p>Use [Power/ Quality].</p>",[{key:"power-or-quality",itemId:quality2.id}]);
    responses.push({power:power1.id});
    await sheet._onCombatEffectRoll(itemEvent());
    assert.equal(requests.length,1);
    assert.match(requests[0].content,/name="power"/);
    assert.doesNotMatch(requests[0].content,/name="quality"/);
    assert.equal(messages[0].formula,"{d8,d4,d6}");
    assert.equal(item.system.traitBindings.length,1);
});

test("cancelling or forging a choice does not roll or save a binding",async()=>{
    const {sheet,item}=fixture(sample,[]);
    responses.push(null,{power:quality1.id,quality:quality1.id});
    await sheet._onCombatEffectRoll(itemEvent());
    await sheet._onCombatEffectRoll(itemEvent());
    assert.deepEqual(messages,[]);
    assert.deepEqual(item.system.traitBindings,[]);
});

test("sheet selection rolls the current trait IDs, then rejects an old die after deletion",async()=>{
    const {actor,sheet}=fixture("<p>Defend an ally.</p>");
    const warnings=[];
    const oldWarning=ui.notifications.warn;
    const oldConfirm=foundry.applications.api.DialogV2.confirm;
    try {
        ui.notifications.warn=msg=>warnings.push(msg);
        foundry.applications.api.DialogV2.confirm=async()=>true;
        actor.update=async patch=>{actor.flags={scrpg:{heroRollPicks:patch["flags.scrpg.heroRollPicks"]}};return actor;};
        actor.deleteEmbeddedDocuments=async (name,ids)=>{
            assert.equal(name,"Item");
            return ids.map(id=>actor.items.splice(actor.items.findIndex(i=>i.id===id),1)[0]);
        };
        await sheet._onSetPower(itemEvent(power2.id));
        await sheet._onSetQuality(itemEvent(quality1.id));
        assert.deepEqual(actor.flags.scrpg.heroRollPicks,{first:power2.id,second:quality1.id});
        await sheet._onMakeRoll(itemEvent());
        assert.equal(messages[0].formula,"{d12,d10,d6}");
        assert.deepEqual(messages[0].names,[power2.name,quality1.name,"Green"]);

        actor.items[1]={...power2,name:"Retconned Power",system:{dieType:"d8"}};
        await sheet._onMakeRoll(itemEvent());
        await sheet._onRollPower(itemEvent());
        assert.equal(messages[1].formula,"{d8,d10,d6}");
        assert.equal(messages[1].names[0],"Retconned Power");
        assert.equal(messages[2].formula,"d8");
        assert.equal(actor.system.firstDie,"d4","legacy snapshot is not changed or read");

        await sheet._confirmItemDelete(power2.id);
        actor.items.push({...power1,id:"NewPower00000001",name:"Retconned Power",system:{dieType:"d8",selected:"power"}});
        await sheet._onMakeRoll(itemEvent());
        await sheet._onRollPower(itemEvent());
        assert.equal(messages.length,3,"do not silently substitute a same-name Item or its selected legacy flag");
        assert.equal(warnings.length,2);
        await sheet._onSetPower(itemEvent(power1.id));
        await sheet._onMakeRoll(itemEvent());
        assert.equal(messages[3].formula,"{d8,d10,d6}");
        await sheet._onSetPower(itemEvent(power1.id));
        await sheet._onMakeRoll(itemEvent());
        assert.equal(actor.flags.scrpg.heroRollPicks.first,"");
        assert.equal(messages.length,4,"a second click clears the slot");
    } finally {
        ui.notifications.warn=oldWarning;
        foundry.applications.api.DialogV2.confirm=oldConfirm;
    }
});

test("legacy selection requires a unique owned Item and cannot restore cached ratings",async()=>{
    const {actor,sheet}=fixture();
    actor.items[0]={...power1,system:{...power1.system,selected:"power"}};
    actor.items[2]={...quality1,system:{...quality1.system,selected:"quality"}};
    await sheet._onMakeRoll(itemEvent());
    assert.equal(messages[0].formula,"{d8,d10,d6}");
    actor.items[1]={...power2,system:{...power2.system,selected:"power"}};
    await sheet._onMakeRoll(itemEvent());
    assert.equal(messages.length,1,"ambiguous legacy selections require an explicit choice");
    actor.items[0].system.aux="green1";
    await sheet._onMakeRoll(itemEvent());
    assert.equal(messages[1].formula,"{d12,d10,d6}","off-mode Power cannot win a legacy selection");
});

test("installed Foundry model round-trips a binding using a Document ID", {skip:!process.env.FOUNDRY_APP_ROOT}, async()=>{
    const native=await import(pathToFileURL(join(process.env.FOUNDRY_APP_ROOT,"common","server.mjs")).href);
    const {Item}=createDataModels(native);
    const stored=[{key:"power",itemId:power1.id}];
    const ability=new Item.ability({gameText:sample,traitBindings:stored},{strict:true});
    assert.equal(ability.gameText,sample);
    assert.deepEqual(ability.toObject().traitBindings,stored);
    assert.throws(()=>new Item.ability({traitBindings:[{key:"alien",itemId:power1.id}]},{strict:true}));
    assert.throws(()=>new Item.ability({traitBindings:[{key:"power",itemId:"foreign.uuid"}]},{strict:true}));
    const hbs=await readFile(new URL("../templates/sheets/ability-sheet.hbs",import.meta.url),"utf8");
    assert.match(hbs,/data-rebind-ability/);
});
