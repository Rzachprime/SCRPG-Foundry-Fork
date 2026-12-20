import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {join} from "node:path";
import {test} from "node:test";
import {normalizeAbilityAutomation,abilityAutomationEditorView,readAbilityAutomationEditor,wireAbilityAutomationEditor} from "../module/sheets/ability-automation-editor.js";

const setup={mode:"custom",die:"pool",effects:[{kind:"damage",ranks:["min","max"]},{kind:"hinder",ranks:["mid"]}]};

test("normalizes setup, keeps independent combined ranks, and uses raw single-die results",()=>{
    assert.deepEqual(normalizeAbilityAutomation(undefined),{mode:"auto",die:"pool",effects:[]});
    assert.deepEqual(normalizeAbilityAutomation(setup),setup);
    assert.deepEqual(normalizeAbilityAutomation({...setup,die:"status"}).effects,
        [{kind:"damage",ranks:[]},{kind:"hinder",ranks:[]}]);
    const state=abilityAutomationEditorView({isEditable:true,item:{isOwner:true,flags:{scrpg:{abilityAutomation:setup}}}});
    assert.equal(state.slots.length,3);
    assert.deepEqual(state.slots[0].ranks.filter(row=>row.selected).map(row=>row.value),["min","max"]);
    assert.equal(state.slots[2].enabled,false);
});

function fixture() {
    const slot=(kind,rankValues)=>({
        querySelector:key=>key.includes("enable") ? {checked:true} : {value:kind},
        querySelectorAll:()=>rankValues.map(value=>({value}))
    });
    const fields={"[data-ability-auto-mode]":{value:"custom"},"[data-ability-auto-die]":{value:"pool"},
        "[data-ability-auto-save]":new EventTarget(), "[data-ability-auto-status]":{textContent:""},
        "[data-ability-auto-custom]":{}, "[data-ability-auto-raw]":{}};
    const slots=[slot("damage",["min","max"]),slot("hinder",["mid"])];
    const root=Object.assign(new EventTarget(),{querySelector:key=>fields[key],querySelectorAll:()=>slots});
    return {root,fields,slots,slot};
}

test("explicit Save writes the ability flag only, rejects incomplete pool choices and honors ownership",async()=>{
    const {root,fields,slots,slot}=fixture();
    const button=fields["[data-ability-auto-save]"];
    const updates=[];
    const item={type:"ability",isOwner:true,update:async (...args)=>updates.push(args)};
    wireAbilityAutomationEditor({isEditable:true,item},root);
    assert.deepEqual(readAbilityAutomationEditor(root),setup);
    button.dispatchEvent(new Event("click"));
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(updates,[[{"flags.scrpg.abilityAutomation":setup},{render:false}]]);
    slots.push(slot("boost",[]));
    button.dispatchEvent(new Event("click"));
    await new Promise(resolve=>setImmediate(resolve));
    assert.match(fields["[data-ability-auto-status]"].textContent,/Choose at least one/);
    assert.equal(updates.length,1);
    item.isOwner=false;
    button.dispatchEvent(new Event("click"));
    assert.equal(updates.length,1);
});

test("Foundry Ability template renders the saved setup without adding form field names", {skip:!process.env.FOUNDRY_APP_ROOT},async()=>{
    const hb=createRequire(join(process.env.FOUNDRY_APP_ROOT,"package.json"))("handlebars").create();
    hb.registerHelper({eq:(a,b)=>a===b,localize:key=>key,scrpgSelected:()=>"",color:opts=>opts.fn?.()||"green"});
    const source=await readFile(new URL("../templates/sheets/ability-sheet.hbs",import.meta.url),"utf8");
    const render=hb.compile(source);
    const item={type:"ability",name:"Flare",isOwner:true,system:{},flags:{scrpg:{abilityAutomation:setup}}};
    const html=render({item,editable:true,abilityAutomation:abilityAutomationEditorView({isEditable:true,item})});
    assert.match(html,/data-ability-auto-mode[^>]*>[\s\S]*?value="custom" selected/);
    assert.match(html,/data-ability-auto-rank value="max"\s+checked/);
    assert.match(html,/data-ability-auto-save/);
    const automation=html.split('data-ability-automation-editor>')[1];
    assert.doesNotMatch(automation,/\bname=/);
    assert.doesNotMatch(render({item,abilityAutomation:abilityAutomationEditorView({isEditable:false,item})}),/data-ability-auto-save/);
});

test("custom editor saves a choice between combined damage and single-rank damage",()=>{
    const {root,slots}=fixture();
    const available=["min+max","mid"];
    const original=slots[0];
    slots[0]={
        querySelector:key=>key==="[data-ability-auto-rank-mode]" ? {value:"choose"} : original.querySelector(key),
        querySelectorAll:key=>key==="[data-ability-auto-choice]:checked" ? available.map(value=>({value})) : original.querySelectorAll(key)
    };
    const saved=readAbilityAutomationEditor(root);
    assert.deepEqual(saved.effects,[{kind:"damage",ranks:[],choices:[["min","max"],["mid"]]},{kind:"hinder",ranks:["mid"]}]);
    available.pop();
    assert.throws(()=>readAbilityAutomationEditor(root),/two or three/);
});
