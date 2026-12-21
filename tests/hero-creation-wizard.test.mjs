import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {join} from "node:path";
import {test} from "node:test";
import {distinctHeroCreationOptions} from "../module/hero-creation-catalog.js";
import {readHeroCreationDrag,applyCreationDrag,bindHeroCreationSheet} from "../module/hero-creation-drag.js";
import {bindHeroCreationDiceCard,heroCreationDragData,openHeroCreationWizard} from "../module/sheets/SCRPGHeroCreationWizard.js";

for (const flag of ["powerSourceAssignmentDice","archetypeAssignmentDice"]) {
test("a visible "+flag+" card assigns the exact die rating",async()=>{
    let dragged, listener, changed;
    const option={dataset:{powerSourceDieIndex:"1"}};
    const card={querySelectorAll:()=>[option],addEventListener:(type,fn)=>listener=fn};
    const message={isContentVisible:true,getFlag:(namespace,key)=>key===flag ? ["d6","d10"] : undefined};
    bindHeroCreationDiceCard(message,{querySelector:()=>card});
    assert.equal(option.draggable,true);
    listener({target:{closest:()=>option},dataTransfer:{setData:(mime,data)=>{assert.equal(mime,"text/plain");dragged=data;}}});
    const data=readHeroCreationDrag({dataTransfer:{getData:()=>dragged}});
    assert.deepEqual(data,{die:"d10"});
    const sheet={isEditable:true,actor:{type:"hero",isOwner:true,items:new Map([["trait",{id:"trait",type:"power"}]])},
        async _updateBookTraitDie(id,die){changed={id,die};}};
    assert.equal(await applyCreationDrag(sheet,{closest:()=>({closest:()=>({dataset:{itemId:"trait"}})})},data),true);
    assert.deepEqual(changed,{id:"trait",die:"d10"});
    const concealed={querySelector:()=>assert.fail("Hidden dice card should not bind")};
    bindHeroCreationDiceCard({isContentVisible:false},concealed);
});
}

test("creation presentation deduplicates imports and mirrored books, not distinct printed entries",()=>{
    const native={uuid:"Compendium.mod.personality.Item.n",name:"Curious",type:"personality",sourceKey:"core rulebook",page:101,packId:"mod.personality"};
    const mirror={...native,uuid:"Compendium.other.personality.Item.m",packId:"other.personality"};
    const imported={uuid:"Item.i",name:"Curious",type:"personality",originUuid:native.uuid};
    const custom={...imported,uuid:"Item.custom",originUuid:null};
    const supplement={...native,uuid:"Compendium.mod.personality.Item.s",sourceKey:"another book"};
    const variant={...native,uuid:"Compendium.mod.personality.Item.v",page:105};
    assert.deepEqual(distinctHeroCreationOptions([imported,native,mirror,custom,supplement,variant]),[native,custom,supplement,variant]);
    assert.deepEqual(distinctHeroCreationOptions([mirror,native,imported],imported.uuid),[imported]);
});

function item(id,name,type, flags={}, system={}) {
    const uuid="Item."+id;
    return {id,uuid,name,type,flags:{scrpg:flags},system,documentName:"Item",testUserPermission:()=>true,
        toObject:()=>({_id:id,name,type,flags:{scrpg:flags},system:{...system}})};
}

test("native Items and typed trait and die chips use the agreed Foundry drag contract",()=>{
    assert.deepEqual(heroCreationDragData("trait",{name:"Strength",traitType:"power",uuid:"Item.power"}),{type:"Item",uuid:"Item.power"});
    assert.deepEqual(heroCreationDragData("trait",{name:"Custom",traitType:"quality"}),{type:"scrpgHeroTrait",name:"Custom",traitType:"quality"});
    assert.deepEqual(heroCreationDragData("die","d8"),{type:"scrpgHeroDie",die:"d8"});
    assert.equal(heroCreationDragData("die","d100"),null);
    assert.equal(heroCreationDragData("trait",{name:"Bad",traitType:"actor"}),null);
});

test("Hero creation window wires real catalog and native apply entry points with optional-only rolls", {
    skip:!process.env.FOUNDRY_APP_ROOT
},async()=>{
    const hb=createRequire(join(process.env.FOUNDRY_APP_ROOT,"package.json"))("handlebars").create();
    hb.registerHelper("scrpgDieLabel",d=>d);
    const load=f=>readFile(new URL("../"+f,import.meta.url),"utf8");
    const render=hb.compile(await load("templates/apps/hero-creation.hbs"));
    const choose=hb.compile(await load("templates/apps/hero-creation-principle.hbs"));
    const diceCard=hb.compile(await load("templates/chat/hero-creation-dice.hbs"));
    const power=item("power","Strength","power",{category:"Athletic"},{dieType:"d4"});
    const quality=item("quality","History","quality",{category:"Information"},{dieType:"d4"});
    const duplicatePower=item("power-copy","Strength","power",{category:"Athletic",source:"Core Rulebook"},{dieType:"d4"});
    const duplicateQuality=item("quality-copy","History","quality",{category:"Information",source:"Core Rulebook"},{dieType:"d4"});
    const baseline={source:"Sentinel Comics RPG Core Rulebook",page:51,referenceChartPage:48,rollIndex:18};
    const background=item("bg","Upper Class","backgrounds",{...baseline,page:49,rollIndex:1,eligibility:"Fitness, Persuasion, any Mental",
        assignmentDice:["d10","d8"],nextStepDice:["d10","d8","d8"],principleCategory:"Responsibility"});
    const struggling=item("struggling","Struggling","backgrounds",{...baseline,page:50,rollIndex:3,
        eligibility:"Banter, Criminal Underworld Info, any Physical",assignmentDice:["d8","d6","d6"]});
    const medical=item("medical","Medical","backgrounds",{...baseline,page:52,rollIndex:13,
        eligibility:"Medicine (Required), Finesse, Science, Technology, any Mental",assignmentDice:["d10","d8","d6"]});
    const military=item("military","Military","backgrounds",{...baseline,page:52,rollIndex:10,
        eligibility:"Leadership, Self-Discipline, any Physical",assignmentDice:["d10","d8"]});
    const nonCore=item("supplement","Custom Background","backgrounds",{...baseline,source:"A Supplement",rollIndex:13});
    const archetype=item("arch","Guardian","archetypes",{...baseline,referenceChartPage:72});
    const pairMatch=item("pair","Pair Match","archetypes",{...baseline,referenceChartPage:72,rollIndex:8});
    const singleMatch=item("single","Single Match","archetypes",{...baseline,referenceChartPage:72,rollIndex:3});
    const tripleMatch=item("triple","Triple Match","archetypes",{...baseline,referenceChartPage:72,rollIndex:13});
    const supplementalMatch=item("supplement-arch","Supplemental Match","archetypes",
        {...baseline,source:"A Supplement",referenceChartPage:72,rollIndex:8});
    const personality=item("pers","Curious","personality",{...baseline,referenceChartPage:100,customQualityDie:"d8"},
        {statusDie:{green:"d6",yellow:"d8",red:"d10"},out:"<p>Assist.</p>"});
    const duplicatePersonality=item("pers-copy","Curious","personality",{...baseline,referenceChartPage:100,page:101},personality.system);
    personality.flags.scrpg.page=101;
    const principle=item("pr","Principle of Responsibility","principles",{category:"Responsibility"},{roleplaying:"<p>Protect.</p>"});
    const unrelated=item("other","Unrelated Principle","principles",{category:"Expertise"});
    const red1=item("red1","Rally","ability",{category:"Athletic",audience:"hero"},{aux:"red",type:"A",gameText:"<p>First effect.</p>"});
    const red2=item("red2","Rally","ability",{category:"Mental",audience:"hero"},{aux:"red",type:"A",gameText:"<p>Second effect.</p>"});
    const custom=item("my-custom","My Custom Move","ability",{custom:true},{aux:"green",type:"A",gameText:"<p>Custom text.</p>"});
    const source=item("src","Training","powerSources",{...baseline,referenceChartPage:56,nextStepDice:["d10","d6","d6"],abilityIds:[red1.id]});
    const sourceVariant=item("src-variant","Training","powerSources",
        {...baseline,source:"A Supplement",referenceChartPage:56,nextStepDice:["d12"]});
    const worldItems=new Map([sourceVariant,power,quality,duplicatePower,duplicateQuality,background,struggling,medical,military,nonCore,archetype,pairMatch,singleMatch,tripleMatch,supplementalMatch,personality,duplicatePersonality,principle,unrelated,red1,red2,custom,source].map(i=>[i.id,i]));
    const hero={id:"OwnedHero",name:"Preview Hero",type:"hero",isOwner:true,canUserModify:()=>true,
        getFlag(namespace,key){return this.creationFlags?.[key];},
        system:{personality:"Former",statusDie:{green:"d4",yellow:"d4",red:"d4"}},items:[],
        async update(data){
            updates.push(data);
            for(const [k,v] of Object.entries(data)) {
                if(k.startsWith("flags.scrpg.")) (this.creationFlags ??= {})[k.split(".").at(-1)]=v;
                else this.system[k.split(".").at(-1)]=v;
            }
        },
        async createEmbeddedDocuments(type,docs) {
            assert.equal(type,"Item");
            const result=docs.map(data=>({...data,id:"created"+(++counter),getFlag:()=>null}));
            this.items.push(...result);return result;
        },async deleteEmbeddedDocuments(type,ids){
            assert.equal(type,"Item");
            const old=this.items.filter(item=>ids.includes(item.id));
            this.items=this.items.filter(item=>!ids.includes(item.id)); return old;
        }};
    const updates=[],rolls=[],posts=[];
    let counter=0, confirmed=false, popup="", faces=[10,3];
    globalThis.game={actors:new Map([[hero.id,hero]]),items:worldItems,packs:new Map(),user:{}};
    globalThis.ui={notifications:{warn(message){assert.fail(message);}}};
    globalThis.fromUuid=async uuid=>worldItems.get(uuid.split(".").at(-1));
    class App {
        constructor(config){this.config=config;this.rendered=true;}
        _prepareContext(){return {};}
        async render(){this.context=await this._prepareContext({});return this;}
        _onClose(){}
    }
    globalThis.foundry={applications:{api:{ApplicationV2:App,HandlebarsApplicationMixin:Base=>Base,
        DialogV2:{async confirm(){return confirmed;},async input({content}) {popup=content;return {uuid:principle.uuid,slot:"2"};}}},
        ux:{TextEditor:{implementation:{async enrichHTML(value,options){assert.equal(options.secrets,false);return value;}}}},
        handlebars:{async renderTemplate(path,data){return path.endsWith("hero-creation-dice.hbs")?diceCard(data):choose(data);}}},
        dice:{Roll:class {constructor(formula){this.formula=formula;}
            async evaluate(){this.total=faces.reduce((a,b)=>a+b);this.dice=faces.map(result=>({results:[{result}]}));return this;}
            async toMessage({speaker,flavor}){rolls.push({formula:this.formula,speaker,flavor});}}},
        documents:{ChatMessage:{getSpeaker:()=>({actor:hero.id}),async create(data){posts.push(data);return data;}}},utils:{escapeHTML:s=>s}};
    try {
        let app=await openHeroCreationWizard(hero,{source:background});
        assert.equal(app.context.profile.name,"Upper Class");
        const token={id:hero.id,type:"hero",isOwner:true,isToken:true,token:{baseActor:hero},
            update(){assert.fail("The token-local copy must never be changed");}};
        let click;
        bindHeroCreationSheet({actor:token,isEditable:true},{addEventListener(type,fn){if(type==="click")click=fn;}},
            openHeroCreationWizard);
        click({preventDefault(){},target:{closest(){return {dataset:{heroCreationOpen:"archetypes"}};}}});
        await new Promise(setImmediate);
        assert.equal(app.context.currentField,"Archetype");
        assert.match(render(app.context),/This wizard edits Preview Hero in the Actors sidebar/);
        assert.equal(updates.length,0);
        await app.switchTab("backgrounds");
        assert.match(render(app.context),/This wizard edits Preview Hero in the Actors sidebar/);
        await openHeroCreationWizard(hero,{source:background});
        assert.doesNotMatch(render(app.context),/This wizard edits Preview Hero in the Actors sidebar/);
        const actions=app.constructor.DEFAULT_OPTIONS.actions;
        const dispatch=async tab=>actions.heroCreationTab.call(app,{}, {dataset:{creationTab:tab}});
        await dispatch("personalities");
        assert.equal(app.context.currentField,"Personality");
        assert.equal(app.context.options.filter(row=>row.name==="Curious").length,1);
        assert.match(render(app.context),/data-action="heroCreationTab" data-creation-tab="personalities" aria-pressed="true"/);
        assert.doesNotMatch(render(app.context),/data-action="tab"/);
        await dispatch("archetypes");
        assert.equal(app.context.currentField,"Archetype");
        await dispatch("backgrounds");
        assert.equal(app.context.profile.name,"Upper Class");
        assert.equal(updates.length,0);
        const html=render(app.context);
        assert.match(html,/Choose a Responsibility Principle/);
        assert.match(html,/data-creation-drag="die" data-creation-drag-key="d8"/);
        assert.equal(app.context.traits.quality.filter(row=>row.name==="History").length,1);
        const history=app.context.traits.quality.find(row=>row.name==="History");
        assert.ok(html.includes('data-creation-trait-key="'+history.uuid+'"'));
        assert.match(html,/class="hero-create-source-label">Upper Class - Core Rulebook page 49<\/span>/);
        assert.doesNotMatch(html,/<summary>Manual Dice<\/summary>|Suggested assignment dice/);
        assert.match(html,/Roll Background \(2d10\)[\s\S]*class="hero-create-source-list"/);
        assert.match(html,/Printed Quality Choices[\s\S]*Fitness[\s\S]*Persuasion[\s\S]*Mental Quality[\s\S]*Assign Dice to Selections[\s\S]*Choose 2 eligible Qualities[\s\S]*Core Rulebook/);
        const section=html.match(/aria-label="Background Quality assignment">([\s\S]*?)<\/div>\s*<p class="hero-create-rulebook-ref"/)?.[1];
        assert.ok(section);
        assert.deepEqual([...section.matchAll(/data-creation-drag-key="(d\d+)"/g)].map(m=>m[1]),["d10","d8"]);
        assert.match(html,/Post Power Source Dice to Chat/);
        assert.doesNotMatch(html,/Optional Roll: Power Source/);
        assert.doesNotMatch(html,/Manual die chips/);
        await app.applyProfile();
        assert.equal(updates[0]["system.background"],"Upper Class");
        await app.choosePrinciple();
        assert.match(popup,/Principle of Responsibility/);
        assert.doesNotMatch(popup,/Unrelated Principle/);
        assert.equal(updates[1]["system.secondPrinciple.name"],principle.name);
        await app.addTrait(history.uuid);
        await app.addTrait(history.uuid);
        assert.equal(hero.items.filter(i=>i.name==="History").length,2);
        const before=updates.length;
        await actions.roll.call(app,{}, {dataset:{creationRoll:"background"}});
        assert.equal(updates.length,before);
        assert.equal(rolls[0].formula,"2d10");
        assert.equal(app.context.profile.name,"Medical");
        assert.equal(hero.system.background,"Upper Class");
        assert.match(rolls[0].flavor,/13: Medical; 10: Military; 3: Struggling/);
        assert.doesNotMatch(rolls[0].flavor,/Custom Background/);
        assert.match(render(app.context),/Medicine[\s\S]*required[\s\S]*Choose 3 eligible Qualities/);
        await actions.source.call(app,{}, {dataset:{creationUuid:struggling.uuid}});
        assert.equal(app.context.profile.name,"Struggling");
        assert.match(render(app.context),/Choose 3 eligible Qualities/);
        assert.equal(updates.length,before);
        await actions.source.call(app,{}, {dataset:{creationUuid:background.uuid}});
        const post=mode=>actions.postAssignmentDice.call(app,{}, {dataset:{creationDice:mode}});
        await post();
        assert.equal(rolls.length,1);
        assert.equal(updates.length,before);
        assert.deepEqual(posts[0].flags.scrpg.powerSourceAssignmentDice,["d10","d8","d8"]);
        assert.match(posts[0].content,/data-power-source-die-index="0"[\s\S]*data-power-source-die-index="1"/);
        await app.switchTab("powerSources");
        await post("incoming");
        assert.deepEqual(posts[1].flags.scrpg.powerSourceAssignmentDice,["d10","d8","d8"]);
        await actions.source.call(app,{}, {dataset:{creationUuid:source.uuid}});
        assert.match(render(app.context),/<summary>Manual Dice<\/summary>/);
        assert.match(render(app.context),/Post Archetype Dice to Chat/);
        await post();
        assert.deepEqual(posts[2].flags.scrpg.archetypeAssignmentDice,["d10","d6","d6"]);
        assert.match(posts[2].content,/Archetype Assignment Dice[\s\S]*From Training[\s\S]*No roll was made/);
        assert.equal(rolls.length,1);
        assert.equal(updates.length,before);

        await dispatch("archetypes");
        assert.deepEqual(app.context.assignmentDice,[]);
        await dispatch("powerSources");
        await actions.apply.call(app);
        const afterSource=updates.length;
        assert.equal(hero.system.powerSource,"Training");
        faces=[5,5,3];
        await actions.roll.call(app,{}, {dataset:{}});
        assert.equal(rolls[1].formula,"1d10 + 1d6 + 1d6");
        assert.match(rolls[1].flavor,/3: Single Match/);
        assert.match(rolls[1].flavor,/8: Pair Match/);
        assert.doesNotMatch(rolls[1].flavor,/Triple Match|Supplemental Match/);
        assert.equal(hero.system.archetype,undefined);
        assert.equal(updates.length,afterSource);
        assert.equal(posts.length,3);
        app._onClose();
        const reopened=await openHeroCreationWizard(hero,{initialTab:"powerSources"});
        assert.notEqual(reopened,app);
        assert.equal(reopened.context.profile.uuid,source.uuid);
        assert.deepEqual(reopened.context.assignmentTransfer.dice.map(row=>row.die),["d10","d6","d6"]);
        app=reopened;
        await dispatch("archetypes");
        assert.equal(app.context.hasProfile,false);
        assert.deepEqual(app.context.assignmentDice.map(row=>row.die),["d10","d6","d6"]);
        assert.match(render(app.context),/applied Power Source: <strong>Training<\/strong>/);
        await post("incoming");
        assert.deepEqual(posts[3].flags.scrpg.archetypeAssignmentDice,["d10","d6","d6"]);
        assert.equal(rolls.length,2);
        assert.equal(updates.length,afterSource);
        const personalityApp=await openHeroCreationWizard(hero,{source:personality});
        assert.equal(personalityApp,app);
        assert.match(render(app.context),/Backstory Quality/);
        await app.applyProfile();
        assert.equal(updates.length,afterSource);
        confirmed=true;
        await app.applyProfile();
        assert.equal(hero.system.personality,"Curious");
        assert.equal(hero.items.filter(i=>i.name==="Backstory Quality").length,1);
        await app.switchTab("red");
        const redHtml=render(app.context);
        assert.match(redHtml,/Red Abilities by Category/);
        assert.match(redHtml,/Athletic/);
        assert.match(redHtml,/Mental/);
        assert.doesNotMatch(redHtml,/First effect|Second effect/);
        assert.doesNotMatch(redHtml,/data-creation-ability/);
        assert.match(redHtml,/Hallmark[\s\S]+My Custom Move[\s\S]+Custom/);
        await app.previewRedAbility(red1.uuid);
        const preview=render(app.context);
        assert.match(preview,/First effect/);
        assert.doesNotMatch(preview,/Second effect/);
        await app.applyRedAbility(red1.uuid);
        await app.applyRedAbility(red1.uuid);
        let copies=hero.items.filter(i=>i.name==="Rally");
        assert.equal(copies.length,2);
        assert.match(render(app.context),/data-creation-owned-id=/);
        await app.removeRedAbility(red1.uuid,copies[0].id);
        copies=hero.items.filter(i=>i.name==="Rally");
        assert.equal(copies.length,1);
        assert.equal(copies[0].flags.scrpg.heroCreation.sourceUuid,red1.uuid);
        await app.previewRedAbility(custom.uuid);
        await app.applyRedAbility(custom.uuid);
        const green=hero.items.find(row=>row.name==="My Custom Move");
        assert.equal(green.system.aux,"green");
        assert.equal(green.flags.scrpg.custom,true);
        assert.equal(app.context.redGroups.find(group=>group.category==="Hallmark").entries.filter(row=>row.name==="My Custom Move").length,1);
        const archetypeApp=await openHeroCreationWizard(hero,{source:archetype});
        assert.equal(archetypeApp.context.roll.label,"Personality");
        assert.equal(archetypeApp.context.traits.power.filter(row=>row.name==="Strength").length,1);
        assert.equal(archetypeApp.context.traits.quality.filter(row=>row.name==="History").length,1);
        assert.equal(archetypeApp.context.roll.formula,"1d10 + 1d10");
        if(process.env.SCRPG_HERO_CREATION_PREVIEW) {
            const css=await load("dist/hero-creation.css");
            await writeFile(process.env.SCRPG_HERO_CREATION_PREVIEW,`<!doctype html><meta charset="utf-8"><style>body{background:#352733;font:15px system-ui}main{margin:auto;max-width:940px}button,input{font:inherit}${css}</style><main class="scrpg-hero-creation">${html}</main>`);
        }
    } finally {for(const key of ["game","ui","foundry","fromUuid"]) delete globalThis[key];}
});
