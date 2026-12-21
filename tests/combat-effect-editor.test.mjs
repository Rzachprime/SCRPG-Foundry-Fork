import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {test} from "node:test";

const root=process.env.FOUNDRY_APP_ROOT;
const read = file=>readFile(new URL("../"+file,import.meta.url),"utf8");

test("editor uses native per-part exclusive rank controls and disables excluded inputs",{skip:!root},async()=>{
    const hb=createRequire(join(root,"package.json"))("handlebars").create();
    hb.registerHelper("eq",(a,b)=>a===b);
    const render=hb.compile(await read("templates/chat/combat-effect-editor.hbs"));
    const ranks=[["min","Min",2],["mid","Mid",5],["max","Max",10]].map(([value,label,amount])=>({value,label,amount}));
    const damageParts=[["primary","Primary Damage","mid"],["secondary","Secondary Damage","min"],["tertiary","Tertiary Damage","max"]]
        .map(([key,label,rank])=>({key,label,primary:key==="primary",enabled:key==="primary",amount:ranks.find(row=>row.value===rank).amount,
            ranks:ranks.map(row=>({...row,selected:row.value===rank}))}));
    const model={kind:"damage",attackMode:"multiple",singleAmount:5,kinds:[{value:"damage",label:"Damage",selected:true},{value:"boost",label:"Boost"}],ranks,
        damageParts,modifierAmount:2,label:"Strike <target>",persistent:true};
    const damage=render(model);
    assert.match(damage,/Strike &lt;target&gt;/);
    assert.doesNotMatch(damage,/name="primaryEnabled"/);
    for (const part of damageParts) {
        assert.equal((damage.match(new RegExp(`name="${part.key}Rank"`, "g"))??[]).length,3);
        assert.match(damage,new RegExp(`name="${part.key}Rank" value="${part.ranks.find(rank=>rank.selected).value}"[^>]+checked`));
    }
    assert.match(damage,/name="primaryAmount" value="5" data-effect-part-amount\s+required/);
    assert.match(damage,/name="secondaryAmount" value="2" data-effect-part-amount\s+disabled/);
    assert.match(damage,/name="tertiaryAmount" value="10" data-effect-part-amount\s+disabled/);
    assert.match(damage,/name="amount" value="2"\s+disabled/);
    const single=render({...model,attackMode:"single"});
    assert.match(single,/data-effect-multiple hidden/);
    assert.match(single,/type="checkbox" name="singleMid"[^>]+checked/);
    assert.doesNotMatch(single,/type="checkbox" name="single(?:Min|Max)"[^>]+checked/);
    assert.match(single,/name="singleAmount" value="5" data-effect-single-amount\s+required/);
    assert.match(single,/name="primaryAmount" value="5" data-effect-part-amount\s+disabled/);
    const builder=render({...model,attackMode:"builder",modifiers:[{id:"boost-1",name:"Test bonus",value:2,display:"+2"}]});
    assert.doesNotMatch(builder,/<template\b/);
    assert.match(builder,/<div data-attack-row-template hidden>\s*<fieldset[^>]*data-attack-row/);
    assert.match(builder,/<span draggable="true" data-attack-chip-handle[^>]+>[\s\S]*?<select data-attack-assign/);
    const boost=render({...model,kind:"boost"});
    assert.match(boost,/data-effect-damage hidden/);
    assert.match(boost,/name="amount" value="2"\s+required/);
    assert.match(boost,/name="primaryAmount" value="5" data-effect-part-amount\s+disabled/);
    assert.match(boost,/name="persistent" type="checkbox"\s+checked/);
    if (process.env.SCRPG_EFFECT_EDITOR_PREVIEW) await writeFile(process.env.SCRPG_EFFECT_EDITOR_PREVIEW,
        '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="'+pathToFileURL(resolve("dist/combat-effect-editor.css")).href+'">'+
        '<style>body{max-width:500px;margin:1rem auto;background:#344154;font:15px system-ui;}h1{color:#fff;font-size:1.4rem;margin:.4rem}input,select{padding:.25em}</style>'+
        '<h1>Post a combat effect</h1><form>'+render({...model,damageParts:damageParts.map(p=>({...p,enabled:true}))})+'</form>');
});
