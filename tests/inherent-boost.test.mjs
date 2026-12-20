import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {join} from "node:path";
import {createInherentBoost,inherentBoostEditorView,inherentBoostSetup,wireInherentBoostEditor} from "../module/inherent-boost.js";

const grant={kind:"boost",amount:1,onlyWithoutBonuses:true,timing:"At the start of your turn"};
function fixture() {
    const item={id:"ability",isOwner:true,type:"ability",name:"Power Supply",system:{type:"I"},flags:{scrpg:{abilityGrant:grant}}};
    const items=[item,{type:"mod",system:{value:-2,selected:false}}];
    items.get=id=>items.find(i=>i.id===id);
    const actor={type:"hero",isOwner:true,items,isOut:false,createEmbeddedDocuments:async(type,[data])=>{
        assert.equal(type,"Item");items.push(data);return [data];
    }};
    return {actor,item};
}

test("no-bonus requirement counts every positive bonus, not Hinders; creates an unselected ordinary named Boost",async()=>{
    const {actor,item}=fixture();
    assert.match(inherentBoostSetup(item).hint,/At the start of your turn · Only if you have no bonuses/);
    const result=await createInherentBoost(actor,item);
    assert.deepEqual(result.created,{type:"mod",name:"Power Supply",
        system:{value:1,named:true,selected:false,persistent:false,exclusive:false}});
    assert.deepEqual(await createInherentBoost(actor,item),{reason:"hasBonus"});
    result.created.system.selected=true;
    assert.deepEqual(await createInherentBoost(actor,item),{reason:"hasBonus"});
    actor.items.pop();
    assert.equal((await createInherentBoost(actor,item)).amount,1);
});

test("buttons cannot grant unconfigured, invalid, non-Inherent, or someone else's traits; duplicate clicks are blocked",async()=>{
    const {actor,item}=fixture();
    assert.equal(inherentBoostSetup({...item,system:{type:"A"}}),null);
    assert.equal(inherentBoostSetup({...item,flags:{scrpg:{abilityGrant:{...grant,amount:12}}}}),null);
    assert.deepEqual(await createInherentBoost({...actor,isOwner:false},item),{reason:"unavailable"});
    assert.deepEqual(await createInherentBoost(actor,{...item}),{reason:"unavailable"});
    let finish;
    actor.createEmbeddedDocuments=()=>new Promise(resolve=>{finish=resolve;});
    const first=createInherentBoost(actor,item);
    assert.deepEqual(await createInherentBoost(actor,item),{reason:"busy"});
    finish([{id:"new"}]);assert.equal((await first).amount,1);
});

test("Inherent Boost editor saves only explicit setup and can remove it",async()=>{
    const {item}=fixture();
    const fake={checked:true};const options={};const save=new EventTarget();const status={};const updates=[];
    item.setFlag=async (...args)=>updates.push(args);item.unsetFlag=async (...args)=>updates.push(args);
    const byKey={"[data-grant-boost-enabled]":fake,"[data-grant-boost-options]":options,
        "[data-grant-boost-save]":save,"[data-grant-boost-status]":status,"[data-grant-boost-amount]":{value:"1"},
        "[data-grant-boost-empty]":{checked:true},"[data-grant-boost-timing]":{value:grant.timing}};
    const node=Object.assign(new EventTarget(),{querySelector:key=>byKey[key]});
    wireInherentBoostEditor({item,isEditable:true},node);
    assert.equal(inherentBoostEditorView({item,isEditable:true}).enabled,true);
    node.dispatchEvent(new Event("change"));
    assert.equal(updates.length,0);
    save.dispatchEvent(new Event("click"));await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(updates,[["scrpg","abilityGrant",grant]]);
    fake.checked=false;save.dispatchEvent(new Event("click"));await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(updates[1],["scrpg","abilityGrant"]);
});

test("Foundry hero Ability row exposes the click action in the Inherent row only with verified metadata",{
    skip:!process.env.FOUNDRY_APP_ROOT
},async()=>{
    const hb=createRequire(join(process.env.FOUNDRY_APP_ROOT,"package.json"))("handlebars").create();
    hb.registerHelper({eq:(a,b)=>a===b,localize:x=>x,color:()=> "yellow",getAbilitiesEnabledFromStatusClass:()=>"",
        getLocalizeAbilityTypeTooltip:x=>x,getLocalizeAbilityTypeDescription:x=>x});
    const render=hb.compile(await readFile(new URL("../templates/partials/abilitiestable.hbs",import.meta.url),"utf8"));
    const {item}=fixture();
    const html=render({editable:true,mode:"yellow",actor:{type:"hero",system:{},ability:[
        {...item,_id:item.id,system:{aux:"yellow",type:"I",gameText:"Rules."},inherentBoost:inherentBoostSetup(item)}
    ]}});
    assert.match(html, /data-item-id="ability"[\s\S]+data-hero-create-inherent-boost[\s\S]+Create \+1 Boost/);
    assert.doesNotMatch(html,/data-hero-effect-roll="ability"/);
});
