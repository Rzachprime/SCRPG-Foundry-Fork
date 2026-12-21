import {damagePartsFromFields} from "../module/combat-effect-parts.js";
import assert from "node:assert/strict";
import {test} from "node:test";
import {basicCombatEffect,combatDamageCard,combatEffectFromMessage,produceEffect,registerCombatCards,effectKindsForAbility,applyChatEffect,bindCombatEffectDrop,targetEffectActors,EFFECT_MIME} from "../module/combat-cards.js";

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

test("builder posts one private card, keeps inert zero rows, and protects separate attack receipts on the same target",async()=>{
    const outputs=[];
    globalThis.game={user:{isGM:false}};
    globalThis.ui={notifications:{warn:msg=>assert.fail(msg),info:()=>{}}};
    globalThis.document={createElement:()=>({textContent:"",get outerHTML(){return "<p>"+this.textContent+"</p>";}})};
    const draft={kinds:["damage"],ranked:[9,6,2],label:"Arcane Barrage",attackBuilder:true,
        modifiers:[{id:"plan",name:"Plan",value:2},{id:"tied",name:"Tied up",value:-2}]};
    const attackRows=JSON.stringify([
        {ranks:["mid"],modifiers:["plan"],adjustment:0},
        {ranks:["max","min"],modifiers:[],adjustment:-5},
        {ranks:["min"],modifiers:["tied"],adjustment:0},
        {ranks:["mid"],modifiers:[],adjustment:0}
    ]);
    globalThis.foundry={applications:{handlebars:{renderTemplate:async (_path,ctx)=>{
        assert.equal(ctx.attackMode,"builder");
        assert.deepEqual(ctx.modifiers.map(({value})=>value),[2,-2]);
        return "Rendered editor";
    }},api:{DialogV2:{input:async(config)=>{
        assert.equal(config.modal,false);
        assert.equal(config.window.positioned,true);
        assert.equal(config.window.resizable,true);
        config.render(new Event("render"),{element:{querySelector:()=>null}});
        return {kind:"damage",attackMode:"builder",attackRows};
    }}}},
        documents:{ChatMessage:{create:async data=>{outputs.push(data);return data;}}}};
    try {
        const parent={...message("parent",null),isAuthor:true,whisper:["GM"],blind:true,speaker:{actor:"hero"}};
        await produceEffect(parent,draft);
        assert.equal(outputs.length,1);
        assert.deepEqual(outputs[0].whisper,["GM"]);
        assert.equal(outputs[0].blind,true);
        const rows=outputs[0].flags.scrpg.combatAttackRows;
        assert.deepEqual(rows.map(({effect})=>[effect.label,effect.amount]),[["Arcane Barrage #1",8],["Arcane Barrage #2",6],["Arcane Barrage #3",0],["Arcane Barrage #4",6]]);
        const card={id:"child",isContentVisible:true,getFlag:(_,key)=>outputs[0].flags.scrpg[key]};
        const hero=actor();
        assert.equal((await applyChatEffect(hero,card,1)).amount,8);
        assert.equal((await applyChatEffect(hero,card,2)).amount,6);
        assert.equal((await applyChatEffect(hero,card,4)).amount,6);
        assert.deepEqual(await applyChatEffect(hero,card,2),{reason:"already"});
        assert.deepEqual(await applyChatEffect(hero,card,3),{reason:"unavailable"});
        assert.deepEqual(await applyChatEffect(hero,message("older",{kind:"damage",amount:7},"parent")),{reason:"already"});
        assert.equal(combatDamageCard(card,2).key,"parent-secondary");
        assert.equal(combatDamageCard(card,4).key,"parent-attack-4");
        assert.equal(hero.system.wounds.value,2);
        const listeners=new Map(), dropTarget=actor("villain");
        globalThis.game.messages=new Map([["child",card]]);
        bindCombatEffectDrop({actor:dropTarget,isEditable:true},{addEventListener:(name,cb)=>listeners.set(name,cb)});
        listeners.get("drop")({dataTransfer:{types:[EFFECT_MIME],getData:()=>JSON.stringify({messageId:"child",number:4,amount:10000})},
            preventDefault(){},stopImmediatePropagation(){}});
        await new Promise(resolve=>setImmediate(resolve));
        assert.equal(dropTarget.system.wounds.value,16);
    } finally {for(const key of ["foundry","game","ui","document"]) delete globalThis[key];}
});

test("one mixed card preserves private recipients, per-row results, and explicit application boundaries",async()=>{
    const outputs=[];
    let listener;
    const node=tag=>({tag,children:[],dataset:{},attrs:{},events:{},textContent:"",
        querySelector(){return null;},
        append(...children){this.children.push(...children);},
        setAttribute(key,val){this.attrs[key]=val;},
        addEventListener(key,cb){this.events[key]=cb;},
        get outerHTML(){return "<"+tag+">"+this.textContent+"</"+tag+">";}});
    const draft={kinds:["damage","boost","hinder"],ranked:[9,6,2],rankedFaces:[12,10,4],label:"Teamwork",attackBuilder:true};
    const input=[
        {kind:"damage",ranks:["max"],adjustment:0},
        {kind:"boost",ranks:["mid","min"],adjustment:0,persistent:true},
        {kind:"hinder",ranks:["mid"],adjustment:-1,exclusive:true},
        {kind:"defend",ranks:["max"],adjustment:-4},
        {kind:"overcome",ranks:["mid"],adjustment:0},
        {kind:"recover",ranks:["max","min"],adjustment:0},
        {kind:"boost",ranks:["min"],adjustment:-3},
        {kind:"boost",ranks:["min"],adjustment:0}
    ].map(row=>({...row,modifiers:[]}));
    const form={kind:"damage",attackMode:"builder",label:"Teamwork",attackRows:JSON.stringify(input)};
    globalThis.game={user:{isGM:false}};
    globalThis.ui={notifications:{warn:msg=>assert.fail(msg),info:()=>{}}};
    globalThis.document={createElement:node};
    globalThis.Hooks={on:(event,callback)=>{assert.equal(event,"renderChatMessageHTML");listener=callback;}};
    globalThis.foundry={applications:{handlebars:{renderTemplate:async()=>"Editor"},api:{DialogV2:{input:async()=>form}}},
        documents:{ChatMessage:{create:async data=>{outputs.push(data);return data;}}}};
    try {
        const parent={...message("source",null),isAuthor:true,whisper:["gm","player"],blind:true,speaker:{actor:"hero"}};
        await produceEffect(parent,draft);
        assert.equal(outputs.length,1);
        assert.deepEqual(outputs[0].whisper,parent.whisper);
        assert.equal(outputs[0].blind,true);
        assert.deepEqual(outputs[0].speaker,parent.speaker);
        const stored=outputs[0].flags.scrpg;
        assert.deepEqual(stored.combatAttackRows.map(({effect})=>[effect.kind,effect.amount]),
            [["damage",9],["boost",3],["hinder",2],["defend",5],["overcome",6],["recover",11],["boost",0],["boost",1]]);
        assert.equal(stored.combatAttackRows[1].effect.persistent,true);
        assert.equal(stored.combatAttackRows[2].effect.exclusive,true);
        const card={id:"mixed",isContentVisible:true,getFlag:(_,key)=>stored[key]};
        assert.equal(combatEffectFromMessage(card,7),null);
        assert.equal(combatDamageCard(card,2),null);
        registerCombatCards();
        const html=node("li");
        listener(card,html);
        const groups=html.children[0].children.slice(0,8);
        assert.deepEqual(groups.map(group=>group.dataset.comicKind),["damage","boost","hinder","defend","overcome","recover","none","boost"]);
        for(const i of [3,4,6]) assert.ok(groups[i].children.every(child=>child.tag!=="button"));
        for(const i of [0,1,2,5,7]) assert.deepEqual(groups[i].children.map(child=>child.tag),["div","button","button"]);
        const payloads=[];
        groups[1].children[1].events.dragstart({dataTransfer:{setData:(type,value)=>payloads.push([type,JSON.parse(value)])}});
        assert.deepEqual(payloads,[[EFFECT_MIME,{messageId:"mixed",number:2}]]);
        const hero=actor("hero",24);
        assert.equal(hero.system.wounds.value,24,"posting and rendering never apply effects");
        assert.deepEqual(await applyChatEffect(hero,card,6),{kind:"recover",amount:6,health:30});
        assert.deepEqual(await applyChatEffect(hero,card,6),{reason:"already"});
        assert.deepEqual(await applyChatEffect(actor("villain",0),card,6),{reason:"out"});
        assert.deepEqual(await applyChatEffect(actor("villain",30),card,6),{reason:"full-health"});
        for(const i of [4,5,7]) assert.deepEqual(await applyChatEffect(hero,card,i),{reason:"unavailable"});
        assert.equal((await applyChatEffect(hero,card,2)).amount,3);
        assert.equal((await applyChatEffect(hero,card,8)).amount,1);
        assert.equal((await applyChatEffect(hero,card,3)).amount,2);
        assert.equal(hero.items.length,3);
        assert.ok(hero.items[0].system.persistent);
        assert.ok(hero.items[2].system.exclusive);
    } finally {for(const key of ["foundry","game","ui","document","Hooks"]) delete globalThis[key];}
});
