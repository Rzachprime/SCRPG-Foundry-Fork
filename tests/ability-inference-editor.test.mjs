import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {test} from "node:test";
import {createRequire} from "node:module";
import {join} from "node:path";
import {abilityAutomationEditorView,abilityInferencePreview,wireAbilityAutomationEditor} from "../module/sheets/ability-automation-editor.js";

const ability=(gameText,saved)=>({type:"ability",isOwner:true,system:{type:"A",gameText},
    flags:{scrpg:{abilityAutomation:saved}}});
const row=(key,label)=>({label,result:key});

test("preview describes only validated static action automation and does not drop inferred choices",()=>{
    const custom={mode:"custom",die:"d4",effects:[]};
    const info=abilityInferencePreview(ability("Attack with Min + Max. Boost with Mid.",custom));
    assert.equal(info.diceLabel,"Three dice: Power + Quality + Status pool");
    assert.deepEqual(info.effects,[row("Min + Max","Damage"),row("Mid","Boost")]);
    assert.deepEqual(info.seed,{mode:"custom",die:"pool",effects:[{kind:"damage",ranks:["min","max"]},{kind:"boost",ranks:["mid"]}]});
    const choice=abilityInferencePreview(ability("Attack using either Min or Max."));
    assert.deepEqual(choice.effects,[row("Choose Min or Max","Damage")]);
    assert.deepEqual(choice.seed.effects,[{kind:"damage",ranks:[],choices:[["min"],["max"]]}]);
    const single=abilityInferencePreview(ability("Roll only your Status die. Attack using the result."));
    assert.equal(single.diceLabel,"One die: Status die");
    assert.deepEqual(single.effects,[row("Result of that die","Damage")]);
    assert.deepEqual(single.seed.effects,[{kind:"damage",ranks:[]}]);
    assert.match(abilityInferencePreview(ability("If a rival falls, attack with Min.")).explanation,/resolve it manually/);
    const reaction=ability("Attack with Mid.");reaction.system.type="R";
    assert.match(abilityInferencePreview(reaction).explanation,/Only Action Abilities/);
});

test("Copy to Custom Setup fills the real control contract but does not save until the user clicks Save",async()=>{
    const makeSlot=()=>{
        const enable={checked:false},kind={value:""},options={},ranks={},rankInputs=["min","mid","max"].map(value=>({value,checked:false}));
        return {querySelector:key=>({"[data-ability-auto-enable]":enable,"[data-ability-auto-kind]":kind,
            "[data-ability-auto-options]":options,"[data-ability-auto-ranks]":ranks}[key]),
            querySelectorAll:key=>rankInputs.filter(input=>!key.endsWith(":checked") || input.checked)};
    };
    const fields={
        "[data-ability-auto-mode]":{value:"auto"}, "[data-ability-auto-die]":{value:"pool"},
        "[data-ability-auto-save]":new EventTarget(), "[data-ability-auto-seed]":new EventTarget(),
        "[data-ability-auto-status]":{}, "[data-ability-auto-custom]":{}, "[data-ability-auto-raw]":{}
    };
    const slots=[makeSlot(),makeSlot(),makeSlot()];
    const root=Object.assign(new EventTarget(),{querySelector:key=>fields[key],querySelectorAll:()=>slots});
    const item=ability("Attack with Min + Max. Boost with Mid.");
    const writes=[];
    item.update=async changes=>writes.push(changes);
    wireAbilityAutomationEditor({isEditable:true,item},root);
    fields["[data-ability-auto-seed]"].dispatchEvent(new Event("click"));
    assert.equal(writes.length,0);
    assert.equal(fields["[data-ability-auto-mode]"].value,"custom");
    assert.match(fields["[data-ability-auto-status]"].textContent,/click Save Roll Setup/);
    fields["[data-ability-auto-save]"].dispatchEvent(new Event("click"));
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(writes,[{"flags.scrpg.abilityAutomation":abilityInferencePreview(item).seed}]);
});

test("actual Foundry Ability sheet shows dice/effects, retains copy for choices and escapes previews",{skip:!process.env.FOUNDRY_APP_ROOT},async()=>{
    const hb=createRequire(join(process.env.FOUNDRY_APP_ROOT,"package.json"))("handlebars").create();
    hb.registerHelper({eq:(a,b)=>a===b,localize:key=>key,scrpgSelected:()=>"",color:opts=>opts.fn?.()||"green"});
    const source=await readFile(new URL("../templates/sheets/ability-sheet.hbs",import.meta.url),"utf8");
    const render=hb.compile(source);
    const show=(gameText,isEditable=true)=>{
        const item=ability(gameText);
        return render({item,editable:isEditable,abilityAutomation:abilityAutomationEditorView({isEditable,item})});
    };
    assert.match(show("Attack with Min. Boost with Max."),/Inferred from saved game text[\s\S]+Three dice:[\s\S]+Damage:<\/strong> Min[\s\S]+Boost:<\/strong> Max[\s\S]+data-ability-auto-seed/);
    assert.match(show("Attack with Min or Max."),/data-ability-auto-seed/);
    assert.match(show("If a rival falls, Attack with Min."),/resolve it manually/);
    assert.doesNotMatch(show("Attack with Min.",false),/data-ability-auto-seed/);
});
