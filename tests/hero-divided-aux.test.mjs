import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {join} from "node:path";
import {test} from "node:test";
import {bindDividedAuxFilters} from "../module/sheets/divided-aux-ui.js";

const slot=(key,type)=>({key,label:type,selectedDie:"d8",options:[{id:key+"-test",name:"Test "+type,die:"d8",selected:true}]});
const identities=[{id:"heroic",name:"Heroic",active:true},{id:"civilian",name:"Civilian",active:false}];
const choices=[{id:"dividedPsyche",name:"Divided Psyche",checked:true},{id:"splitForm",name:"Split Form",checked:false}];
const psyche={mode:"psyche",show:true,editable:true,identities,choices,
    groups:[{id:"heroic",label:"Heroic Powers",active:true,slots:[slot("first","Power"),slot("second","Power")]},
        {id:"civilian",label:"Civilian Qualities",active:false,slots:[slot("first","Quality"),slot("second","Quality")]}]};
const split={...psyche,mode:"split",choices:choices.map(row=>({...row,checked:row.id==="splitForm"})),
    rollSlots:[slot("first","Power"),slot("second","Quality")],
    groups:[{id:"shared",label:"Shared Traits",active:true,editable:true,traitRows:[{name:"Awareness",die:"d8"}]},
        {id:"heroic",label:"Heroic Traits",active:true,editable:true,traitRows:[{name:"Strength",die:"d10"}]},
        {id:"civilian",label:"Civilian Traits",active:false,editable:true,traitRows:[{name:"History",die:"d6"}]}],
    assignmentRows:[{id:"trait-id",name:"History",type:"Quality",die:"d6",assignments:[{id:"shared",name:"Shared",selected:false},{id:"civilian",name:"Civilian",selected:true}]}]};

function counts(markup,matcher) { return [...markup.matchAll(matcher)].length; }

test("assignment search filters this view only and gives an empty state",()=>{
    let active;
    const row = val=>({dataset:{dividedFilterRow:val}});
    const rows=[row("Strength Power"),row("Investigation Quality")];
    const empty={hidden:true};
    const scope={querySelectorAll:()=>rows,querySelector:()=>empty};
    const root={addEventListener:(key,callback)=>{assert.equal(key,"input");active=callback;}};
    bindDividedAuxFilters({0:root});
    const input={value:" quality ",closest:()=>scope};
    active({target:{closest:()=>input}});
    assert.deepEqual(rows.map(entry=>entry.hidden),[true,false]);
    assert.equal(empty.hidden,true);
    input.value="not-present";
    active({target:{closest:()=>input}});
    assert.deepEqual(rows.map(entry=>entry.hidden),[true,true]);
    assert.equal(empty.hidden,false);
});

test("installed Handlebars renders exclusive mechanics, Psyche selection lock and Split setup",{
    skip:!process.env.FOUNDRY_APP_ROOT
},async()=>{
    const load=path=>readFile(new URL("../"+path,import.meta.url),"utf8");
    const hb=createRequire(join(process.env.FOUNDRY_APP_ROOT,"package.json"))("handlebars").create();
    hb.registerHelper("eq",(a,b)=>a===b);
    hb.registerHelper("not",value=>!value);
    hb.registerHelper("and",(...args)=>args.slice(0,-1).every(Boolean)); hb.registerHelper("or",(...args)=>args.slice(0,-1).some(Boolean));
    hb.registerHelper("scrpgDieLabel",d=>d);
    hb.registerHelper("scrpgStatusDiceLabel",(mode,zone)=>mode+" "+zone);
    hb.registerHelper("checked",v=>v?"checked":"");
    hb.registerHelper("localize",s=>s);
    hb.registerHelper("selectOptions",()=> "");
    for (const file of ["book-die-picker.hbs","die-picker-options.hbs"]) {
        const path="templates/partials/"+file;
        if (await load(path).catch(()=>null)) hb.registerPartial("systems/scrpg/"+path,await load(path));
    }
    const layout=await load("templates/partials/hero-divided-combat.hbs");
    hb.registerPartial("systems/scrpg/templates/partials/hero-divided-combat.hbs",layout);
    const wrap=hb.compile('{{> "systems/scrpg/templates/partials/hero-divided-combat.hbs" heroDivided}}');
    const draw=heroDivided=>wrap({heroDivided});
    const both=draw(psyche);
    assert.equal(counts(both,/data-divided-mechanic=/g),2);
    assert.equal(counts(both,/data-divided-mechanic="dividedPsyche" checked/g),1);
    assert.equal(counts(both,/data-divided-trait-drop=/g),2);
    assert.equal(counts(both,/data-divided-slot[^>]+disabled/g),2);
    assert.match(both,/data-divided-identity="heroic" aria-pressed="true"/);
    assert.match(both,/data-divided-identity="civilian" aria-pressed="false"/);
    const configured={...psyche,groups:psyche.groups.map(group=>({...group,configureIdentity:group.id}))};
    const full=wrap({heroDivided:configured,sharedCombat:true});
    assert.equal(counts(full,/data-divided-slot=/g),4);
    assert.equal(counts(full,/data-divided-slot-identity="heroic"/g),4);
    assert.equal(counts(full,/data-divided-slot-identity="civilian"/g),4);
    assert.equal(counts(full,/data-divided-slot[^>]+disabled/g),0);
    const inactive=draw({...psyche,editable:false});
    assert.equal(counts(inactive,/data-divided-trait-drop=/g),0);
    assert.equal(counts(inactive,/data-divided-slot[^>]+disabled/g),4);
    const visible=draw(split);
    assert.equal(counts(visible,/data-divided-assignment-drop=/g),3);
    assert.equal(counts(visible,/data-divided-trait-drop=/g),2);
    assert.match(visible,/Inactive for Rolls/);
    assert.match(visible,/data-divided-assignment="trait-id" data-scrpg-local/);
    assert.match(visible,/data-divided-filter-row="History Quality"/);
    assert.match(draw({...psyche,mode:null,choices:choices.map(row=>({...row,checked:false}))}),/Choose either of the two Green Inherent abilities/);
    assert.doesNotMatch(draw({...split,conflict:true}),/data-divided-slot=/);
    const aux=hb.compile(await load("templates/partials/auxiliary.hbs"));
    for(const heroSheetLayout of ["book","beta","classic"]) {
        const view=aux({heroSheetLayout,editable:true,config:{dieTypes:["d4","d6","d8","d10","d12"]},heroDivided:psyche,actor:{system:{divided:true,dividedPsyche:true,dividedStatus:true}}});
        assert.match(view,/data-divided-combat/);
        assert.doesNotMatch(view,/name="system.dividedPsyche"/);
        assert.match(view,/data-book-status-key="civilianGreen"/);
    }
    if (process.env.SCRPG_DIVIDED_PREVIEW) {
        const css=await load("dist/hero-divided-combat.css");
        await writeFile(process.env.SCRPG_DIVIDED_PREVIEW,`<!doctype html><meta charset="utf-8"><style>body{background:#3b2c46;font:15px system-ui}main{margin:auto;max-width:780px}button,input,select{font:inherit}${css}</style><main>${visible}${full}</main>`);
    }
});
