import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {join} from "node:path";
import {test} from "node:test";
import {GROUP_CAPACITY} from "../module/npcs/rules.js";

class ActorSheet {
    static defaultOptions = {};
    constructor(actor) {this.actor=actor;this.isEditable=true;}
    async getData() {return {actor:this.actor};}
    activateListeners() {}
    _disableFields(form) {for (const control of form.controls) control.disabled = true;}
    render() {this.renderings=(this.renderings ?? 0)+1;}
    async close() {}
}
const hooks=new Map(), warnings=[];
let dropAllowed=true, chipCounter=0;
globalThis.Hooks={
    call:(event)=>event==="dropActorSheetData" && dropAllowed,
    on:(event,fn)=>{hooks.set(event,fn);return event;},
    off:event=>hooks.delete(event)
};
globalThis.ui={notifications:{warn:text=>warnings.push(text)}};
globalThis.foundry={
    utils:{mergeObject:(old,next)=>({...old,...next}),escapeHTML:x=>x,randomID:()=>"npcChip"+(++chipCounter)},
    appv1:{sheets:{ActorSheet}},
    applications:{ux:{TextEditor:{implementation:{
        getDragEventData:event=>JSON.parse(event.dataTransfer.getData("text/plain")),
        enrichHTML:async (text,{secrets})=> secrets ? text : text.replace(/<section class="secret">.*?<\/section>/g,"")
    }}}}
};
const {SCRPGSummonsRosterSheet,readableSummon}=await import("../module/sheets/SCRPGSummonsRosterSheet.js");
const makeSummon=(n,extra={})=>({
    uuid:"Actor.summon"+n,id:"summon"+n,documentName:"Actor", type:"summon",name:"Summon "+n,
    system:{dieType:"d8",saveModifier:0,commandedAction:"Attack",turnTiming:"summoner-start",durationMode:"scene"},
    items:[],testUserPermission:(_user,level)=>level==="OBSERVER",...extra
});
function fixture(sources) {
    const updates=[];
    const roster={id:"roster",uuid:"Actor.roster",name:"Field Summons",type:"summonsRoster",isOwner:true,
        system:{summonUuids:[]},async update(patch) {
            updates.push(patch);
            await Promise.resolve();
            this.system.summonUuids=patch["system.summonUuids"];
        }};
    globalThis.game={user:{},actors:new Map([...sources,roster].map(actor=>[actor.id,actor]))};
    let sheet=new SCRPGSummonsRosterSheet(roster);
    return {sheet,roster,updates};
}
const drop=(sheet,uuid,type="Actor")=>sheet._onDrop({dataTransfer:{getData:()=>JSON.stringify({type,uuid})}});
const flush=()=>new Promise(resolve=>setImmediate(resolve));

test("Actors directory drops use the actual sheet router, de-duplicate, and exceed ordinary Minion Control's twelve slots",async()=>{
    const sources=Array.from({length:20},(_,i)=>makeSummon(i+1));
    const {sheet,roster,updates}=fixture(sources);
    assert.equal(GROUP_CAPACITY,12);
    assert.equal(SCRPGSummonsRosterSheet.defaultOptions.dragDrop[0].dropSelector,"[data-summon-roster-drop]");
    assert.ok((await Promise.all(sources.map(source=>drop(sheet,source.uuid)))).every(success=>success===true));
    assert.equal(updates.length,20);
    assert.equal(roster.system.summonUuids.length,20);
    assert.equal(await drop(sheet,sources[0].uuid),false);
    assert.equal(updates.length,20);
    const {members,detail}=await sheet.getData();
    assert.equal(members.length,20);
    assert.equal(detail.name,"Summon 1");
    assert.equal(detail.status,"Active");
    assert.equal(detail.actions,"Attack");
});

test("source and roster permissions are checked on drop, embed, and actual Open Source; no source mutation",async()=>{
    const opens=[];
    const first=makeSummon(1,{sheet:{render:force=>opens.push(force)},items:[
        {name:"Street Smarts",type:"ability",system:{type:"A",gameText:'<b>Rules</b><section class="secret">GM only</section>'}}
    ]});
    const hidden=makeSummon(2,{name:"Private name", testUserPermission:()=>false});
    const wrong=makeSummon(3,{type:"singleMinion"});
    const {sheet,roster,updates}=fixture([first,hidden,wrong]);
    const snapshot=structuredClone(first.system);
    assert.equal(readableSummon(hidden.uuid,game,game.user),null);
    assert.equal(await drop(sheet,hidden.uuid),false);
    assert.equal(await drop(sheet,wrong.uuid),false);
    assert.equal(await drop(sheet,"Compendium.test.Actor.summon4"),false);
    assert.equal(await drop(sheet,"Scene.scene.Token.summon4"),false);
    assert.equal(await drop(sheet,first.uuid,"Item"),false);
    dropAllowed=false;
    assert.equal(await drop(sheet,first.uuid),false);
    dropAllowed=true;
    assert.equal(await drop(sheet,first.uuid),true);
    roster.isOwner=false;
    const navigation={disabled:false}, nameControl={disabled:false};
    sheet._disableFields({controls:[nameControl,navigation],querySelectorAll:()=>[navigation]});
    assert.equal(navigation.disabled,false);
    assert.equal(nameControl.disabled,true);
    assert.equal(await sheet.changeLink(first.uuid,false),false);
    assert.equal(await drop(sheet,first.uuid),false);
    const {detail}=await sheet.getData();
    assert.equal(detail.abilities[0].text,"<b>Rules</b>");
    assert.equal(detail.name,first.name);
    sheet.openSource(first.uuid);
    assert.deepEqual(opens,[true]);
    first.testUserPermission=()=>false;
    assert.equal(sheet.openSource(first.uuid),false);
    const inaccessible=await sheet.getData();
    assert.equal(inaccessible.detail,null);
    assert.equal(inaccessible.members[0].name,"Unavailable Summon");
    assert.deepEqual(first.system,snapshot);
    assert.equal(updates.length,1);
});

test("real rendered sheet exposes Overview/Combat, opens the actual selected Actor, refreshes state, and unlinks without deletion",
    {skip:!process.env.FOUNDRY_APP_ROOT},async()=>{
    const hb=createRequire(join(process.env.FOUNDRY_APP_ROOT,"package.json"))("handlebars").create();
    hb.registerHelper("eq",(a,b)=>a===b);
    const compactPath="templates/partials/npc-compact-combat.hbs";
    hb.registerPartial("systems/scrpg/"+compactPath,await readFile(new URL("../"+compactPath,import.meta.url),"utf8"));
    const render=hb.compile(await readFile(new URL("../templates/sheets/summons-roster.hbs",import.meta.url),"utf8"));
    const opens=[];
    const calls=[], chipWrites=[], listeners=new Map();
    let chipFlags;
    const first=makeSummon(1);
    const second=makeSummon(2,{isOwner:true,getFlag:()=>chipFlags,async update(patch) {
        chipWrites.push(patch);
        chipFlags={self:patch["flags.scrpg.npcCombatChips.self"]};
    },sheet:{isV2:true,isEditable:true,render:options=>opens.push(options),
        runRosterCombat:(cmd,data)=>calls.push([cmd,data])},items:[
        {name:"Blazing Volley",type:"ability",system:{type:"A",gameText:"<p>Spell effect.</p>"}},
        {name:"Mirror Spirit",type:"minionForm",system:{description:"<p>Mirrors foes.</p>"}}
    ]});
    const {sheet,roster}=fixture([first,second]);
    await drop(sheet,first.uuid);await drop(sheet,second.uuid);
    const handlers=new Map();
    sheet.activateListeners({find:selector=>({on:(_event,fn)=>handlers.set(selector,fn)})});
    const click=async (selector,dataset,button={})=>{
        handlers.get(selector)({preventDefault(){},currentTarget:{dataset,...button}});
        await flush();
    };
    const overview=render(await sheet.getData());
    assert.match(overview,/Mirror Spirit/);
    assert.doesNotMatch(overview,/Blazing Volley/);
    assert.match(overview,/data-summon-select="Actor.summon2" aria-pressed="true"/);
    await click("[data-summon-page]",{summonPage:"combat"});
    const combat=render(await sheet.getData());
    assert.match(combat,/Blazing Volley/);
    assert.match(combat,/<p>Spell effect.<\/p>/);
    assert.doesNotMatch(combat,/Mirror Spirit/);
    assert.match(combat,/data-summon-combat-card="Actor.summon2"/);
    assert.match(combat,/data-npc-action="roll-action" data-action-name="Attack"/);
    assert.match(combat,/data-npc-action="save"/);
    assert.match(combat,/data-npc-chip-action="boost"/);
    assert.doesNotMatch(combat,/data-action-name="Boost"|name="system.saveModifier"/);
    const roll={npcAction:"roll-action",actionName:"Attack"};
    const damage={npcAction:"save"};
    const panel={
        dataset:{summonCombatCard:second.uuid},
        querySelector:key=>({
            "[data-npc-combat-damage]":{value:"3",checkValidity:()=>true},
            "[data-npc-combat-twice]":{checked:true},
            "[data-npc-chip-amount]":{value:"2"},
            "[data-npc-chip-persistent]":{checked:true}
        })[key],
        addEventListener:(event,fn)=>listeners.set(event,fn)
    };
    const nested={closest:selector=>{
        assert.equal(selector,"[data-summon-combat-card]");
        return panel;
    }};
    const combatSelector="[data-summon-combat-card] [data-npc-action]";
    sheet.activateListeners({0:{querySelector:()=>panel,querySelectorAll:()=>[]},find:selector=>({on:(_event,fn)=>handlers.set(selector,fn)})});
    const addChip=()=>listeners.get("click")({preventDefault(){},target:{closest:()=>({
        dataset:{npcChipAction:"boost"},closest:selector=>selector==="[data-npc-combat]" ? panel : null
    })}});
    addChip();await flush();
    assert.equal(chipWrites.length,1);
    assert.deepEqual(chipFlags.self,[{id:"npcChip1",tray:"pool",value:2,persistent:true,label:"Boost"}]);
    assert.match(render(await sheet.getData()),/data-npc-chip-id="npcChip1"/);
    await click(combatSelector,roll,nested);
    await click(combatSelector,{...roll,actionName:"Boost"},nested);
    await click(combatSelector,damage,nested);
    assert.deepEqual(calls,[["roll-action",{action:"Attack"}],["save",{damage:"3",twice:true}]]);
    second.isOwner=false;
    await click(combatSelector,roll,nested);
    addChip();await flush();
    assert.equal(chipWrites.length,1);
    assert.doesNotMatch(render(await sheet.getData()),/data-npc-chip-action=/);
    second.isOwner=true;
    await click("[data-summon-open]",{summonOpen:second.uuid});
    assert.deepEqual(opens,[{force:true}]);
    const before=sheet.renderings ?? 0;
    second.system.dismissed=true;
    hooks.get("updateActor")(second);
    assert.equal(sheet.renderings,before+1);
    assert.match(render(await sheet.getData()),/Dismissed/);
    await click(combatSelector,damage,nested);
    assert.equal(calls.length,2);
    await click("[data-summon-select]",{summonSelect:first.uuid});
    assert.match(render(await sheet.getData()),/data-summon-open="Actor.summon1"/);
    await click("[data-summon-unlink]",{summonUnlink:first.uuid});
    assert.deepEqual(roster.system.summonUuids,[second.uuid]);
    assert.equal(game.actors.get(first.id),first);
    await sheet.close();
    assert.equal(hooks.size,0);
});

test("the real Summon sheet accepts inline commands without a separately open source form",async()=>{
    const {SCRPGSummonSheet}=await import("../module/sheets/SCRPGNPCSheets.js");
    const {MODEL_DEFAULTS}=await import("../module/data/definitions.js");
    const source=makeSummon(5,{isOwner:true,system:{...structuredClone(MODEL_DEFAULTS.Actor.summon),dieType:"d8"}});
    const updates=[], rollCalls=[];
    const chips=[{id:"saveBoost",tray:"save",value:2,persistent:false,label:"Save boost"}];
    source.getFlag=()=>({self:chips});
    source.update=async data=>{updates.push(data);};
    foundry.documents={ChatMessage:{getSpeaker:({actor})=>({actor:actor.id})}};
    foundry.dice={Roll:class {
        constructor(formula){this.formula=formula;}
        async evaluate(){this.total=4;return this;}
        async toMessage(message){rollCalls.push({formula:this.formula,...message});}
    }};
    const sheet=new SCRPGSummonSheet(source);
    Object.defineProperty(sheet,"form",{get(){throw Error("Source form is closed");}});
    assert.equal(await sheet.runRosterCombat("roll-action",{action:"Boost"}),false);
    await sheet.runRosterCombat("roll-action",{action:"Attack"});
    assert.deepEqual(rollCalls,[{formula:"d8",speaker:{actor:source.id},flags:{scrpg:{comicChat:true}},flavor:"Attack"}]);
    await sheet.runRosterCombat("save",{damage:"3",twice:true});
    assert.deepEqual(updates,[{"flags.scrpg.npcCombatChips.self":[],"system.dieType":"d6","system.knockedOut":false}]);
    assert.match(rollCalls[1].formula,/2d8kh \+ 2/);
    assert.equal(rollCalls[1].speaker.actor,source.id);
    source.system.knockedOut=true;
    assert.equal(await sheet.runRosterCombat("save",{damage:"3",twice:true}),false);
    assert.equal(updates.length,1);
});
