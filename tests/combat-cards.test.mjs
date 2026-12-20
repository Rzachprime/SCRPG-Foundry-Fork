import {damagePartsFromFields} from "../module/combat-effect-parts.js";
import assert from "node:assert/strict";
import {test} from "node:test";
import {basicCombatEffect,combatDamageCard,produceEffect,effectKindsForAbility,applyChatEffect,bindCombatEffectDrop,targetEffectActors,EFFECT_MIME} from "../module/combat-cards.js";

const message = (id,effect,source,visible=true) => ({id,isContentVisible:visible,getFlag:(_,key)=>key==="combatEffect" ? effect : source});
const actor = (type="hero",value=22) => {
    const doc={type,name:"Test",uuid:"Actor."+type,isOwner:true,items:[],receipt:[],updates:[],
        system:{wounds:{value,max:30},health:{redHigh:5,yellowHigh:15},scene:"green",statusDie:{green:"d6",yellow:"d8",red:"d10"}},
        getFlag:()=>doc.receipt,
        async update(patch) {
            doc.updates.push(patch);
            doc.receipt=patch["flags.scrpg.appliedCombatEffects"];
            const next=patch["system.wounds.value"];
            if (next!==undefined) doc.system.wounds.value=next;
        },
        async createEmbeddedDocuments(_kind,[item]) {
            doc.items.push({...item,getFlag:(_scope,key)=>item.flags.scrpg[key]});
        }};
    return doc;
};

test("basic Attack uses modified Mid; Boost and Hinder use the published result bands",()=>{
    const dice=[{total:12},{total:8},{total:1}];
    const current=[{system:{value:-1}}];
    assert.equal(basicCombatEffect("Attack",dice,current).amount,7);
    assert.equal(basicCombatEffect("Boost",dice,current).amount,2);
    assert.equal(basicCombatEffect("Hinder",dice).amount,3);
    assert.equal(basicCombatEffect("Hinder",dice,[{system:{value:4}}]).amount,4);
    assert.equal(basicCombatEffect("Boost",[{total:6},{total:1},{total:1}],[{system:{value:-1}}]),null);
    assert.equal(basicCombatEffect("Defend",dice),null);
    assert.deepEqual(effectKindsForAbility({type:"ability",system:{type:"A",icon:{attack:true,hinder:true}}}),["damage","hinder"]);
    assert.deepEqual(effectKindsForAbility({type:"ability",system:{type:"R",icon:{attack:true}}}),[]);
});

test("the same damage card can hit separate recipients, never the same actor twice",async()=>{
    const hero=actor(), villain=actor("villain",7), dmg=message("abc",{kind:"damage",amount:8});
    assert.deepEqual(await applyChatEffect(hero,dmg),{kind:"damage",amount:8,health:14});
    assert.equal(hero.updates[0]["system.thirdDieName"],"yellow");
    assert.equal(hero.updates[0]["system.thirdDie"],"d8");
    assert.deepEqual(await applyChatEffect(hero,dmg),{reason:"already"});
    assert.deepEqual(await applyChatEffect(hero,message("def",{kind:"damage",amount:2},"abc")),{reason:"already"});
    assert.deepEqual(await applyChatEffect(villain,dmg),{kind:"damage",amount:7,health:0});
    assert.equal(villain.updates[0]["system.thirdDie"],undefined);
});

test("mod drops create unselected signed cards and still reject repeats after a mod is consumed",async()=>{
    const hero=actor(), boost=message("boost",{kind:"boost",amount:2,label:"Careful setup",persistent:true});
    const hinder=message("hinder",{kind:"hinder",amount:3,exclusive:true});
    assert.equal((await applyChatEffect(hero,boost)).kind,"boost");
    assert.equal((await applyChatEffect(hero,hinder)).kind,"hinder");
    assert.deepEqual(hero.items.map(item=>item.system),[
        {value:2,named:true,selected:false,persistent:true,exclusive:false},
        {value:-3,named:true,selected:false,persistent:false,exclusive:true}
    ]);
    hero.items.length=0;
    assert.deepEqual(await applyChatEffect(hero,boost),{reason:"already"});
});

test("drop gate rejects hidden rolls, unsupported actors and invalid data",async()=>{
    const hero=actor();
    assert.deepEqual(await applyChatEffect(hero,message("x",{kind:"healing",amount:2})),{reason:"unavailable"});
    assert.deepEqual(await applyChatEffect(hero,message("x",{kind:"damage",amount:2},null,false)),{reason:"unavailable"});
    hero.isOwner=false;
    assert.deepEqual(await applyChatEffect(hero,message("x",{kind:"damage",amount:2})),{reason:"not-owner"});
    assert.deepEqual(await applyChatEffect(actor("singleMinion"),message("x",{kind:"damage",amount:2})),{reason:"not-owner"});
    assert.equal(hero.updates.length,0);
});

test("target wizard deduplicates linked tokens and shows only editable eligible targets",()=>{
    const hero=actor(), villain=actor("villain"), lieutenant=actor("lieutenant");
    const tokens=[{actor:hero},{actor:hero},{actor:villain,document:{hidden:true}},{actor:lieutenant}];
    assert.deepEqual(targetEffectActors(tokens),[hero]);
    assert.deepEqual(targetEffectActors(tokens,true),[hero,villain]);
});

test("sheet's actual drop event reads a stored message, not a payload-provided damage number",async()=>{
    const hero=actor(), stored=message("roll",{kind:"damage",amount:5});
    const listeners=new Map(), notices=[];
    const sheet={actor:hero,isEditable:true};
    const root={addEventListener:(name,cb)=>listeners.set(name,cb)};
    globalThis.game={messages:new Map([["roll",stored]])};
    globalThis.ui={notifications:{info:x=>notices.push(x),warn:x=>notices.push(x)}};
    bindCombatEffectDrop(sheet,root);
    listeners.get("drop")({dataTransfer:{types:[EFFECT_MIME],getData:()=>"roll"},preventDefault(){},stopImmediatePropagation(){}});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(hero.system.wounds.value,17);
    assert.match(notices[0],/5 Damage applied/);
});

test("any non-empty dice subset can be one attack; separate hits keep independent final amounts",()=>{
    const ranks=["Min","Mid","Max"], values=[2,5,9];
    for(let mask=1;mask<8;mask++) {
        const amount=values.reduce((sum,n,i)=>mask&(1<<i)?sum+n:sum,0);
        const fields={attackMode:"single",singleAmount:String(amount)};
        ranks.forEach((rank,i)=>fields["single"+rank]=Boolean(mask&(1<<i)));
        const [part]=damagePartsFromFields(fields);
        assert.equal(part.amount,amount);
        assert.equal(part.ranks.length,ranks.filter((_,i)=>mask&(1<<i)).length);
        assert.equal(part.part,null);
    }
    assert.equal(damagePartsFromFields({attackMode:"single",singleAmount:"1"}),null);
    assert.equal(damagePartsFromFields({attackMode:"single",singleMid:true,singleAmount:""}),null);
    assert.deepEqual(damagePartsFromFields({attackMode:"multiple",primaryRank:"mid",primaryAmount:4,
        secondaryEnabled:true,secondaryRank:"min",secondaryAmount:1,tertiaryEnabled:true,tertiaryRank:"max",tertiaryAmount:8})
        .map(({part,amount})=>[part,amount]),[["primary",4],["secondary",1],["tertiary",8]]);
});

test("one roll can post independent attack cards and preserve the original primary receipt",async()=>{
    const outputs=[];
    let form;
    globalThis.game={user:{isGM:true}};
    globalThis.ui={notifications:{warn:msg=>assert.fail(msg),info:()=>{}}};
    globalThis.document={createElement:tag=>({tag,textContent:"",append(){},get outerHTML(){return "<"+tag+">"+this.textContent+"</"+tag+">";}})};
    globalThis.foundry={applications:{handlebars:{renderTemplate:async (path,ctx)=>{
        assert.match(path,/combat-effect-editor.hbs/);
        assert.equal(ctx.singleAmount,6);
        return "Rendered editor";
    }},api:{DialogV2:{input:async()=>form}}},documents:{ChatMessage:{
        create:async data=>{outputs.push(data);return data;},
        createDocuments:async docs=>{outputs.push(...docs);return docs;}
    }}};
    const parent={...message("origin",null),isAuthor:true,whisper:["GM"],blind:false,speaker:{actor:"hero"}};
    const draft={kinds:["damage","boost"],ranked:[9,6,2],label:"Arcane Barrage"};
    try {
        form={kind:"damage",attackMode:"multiple",primaryRank:"max",primaryAmount:8,
            secondaryEnabled:true,secondaryRank:"mid",secondaryAmount:5,tertiaryEnabled:true,tertiaryRank:"min",tertiaryAmount:1};
        await produceEffect(parent,draft);
        assert.deepEqual(outputs.map(row=>row.flags.scrpg.combatEffect.amount),[8,5,1]);
        assert.ok(outputs.every(row=>row.whisper[0]==="GM"&&row.flags.scrpg.combatEffectRoll==="origin"));
        const posted=(id,row)=>({id,isContentVisible:true,getFlag:(_,key)=>row.flags.scrpg[key]});
        const [primary,secondary,tertiary]=outputs.map((row,i)=>posted("child"+i,row));
        const hero=actor();
        // An older card associated with this roll has spent only the primary slot.
        await applyChatEffect(hero,message("older",{kind:"damage",amount:7},"origin"));
        assert.deepEqual(await applyChatEffect(hero,primary),{reason:"already"});
        assert.equal((await applyChatEffect(hero,secondary)).amount,5);
        assert.equal((await applyChatEffect(hero,tertiary)).amount,1);
        assert.equal(hero.system.wounds.value,9);
        assert.deepEqual(await applyChatEffect(hero,secondary),{reason:"already"});
        assert.equal(combatDamageCard(secondary).key,"origin-secondary");
        assert.equal(combatDamageCard(tertiary).key,"origin-tertiary");
        assert.deepEqual(await applyChatEffect(hero,posted("repost",outputs[1])),{reason:"already"});

        outputs.length=0;
        form={kind:"damage",attackMode:"single",singleMax:true,singleMin:true,singleAmount:10};
        await produceEffect(parent,draft);
        assert.equal(outputs.length,1);
        assert.deepEqual(outputs[0].flags.scrpg.combatDamagePart.ranks,["max","min"]);
        assert.equal(outputs[0].flags.scrpg.combatEffect.amount,10);

        outputs.length=0;
        form={kind:"damage",attackMode:"multiple",primaryRank:"max",primaryAmount:0,secondaryEnabled:true,secondaryRank:"mid",secondaryAmount:3};
        await produceEffect(parent,draft);
        assert.equal(outputs.length,1);
        assert.equal(outputs[0].flags.scrpg.combatDamagePart.part,"secondary");
    } finally {for(const key of ["foundry","game","ui","document"]) delete globalThis[key];}
});
