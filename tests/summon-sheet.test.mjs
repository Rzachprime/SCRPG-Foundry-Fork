import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {createRequire} from "node:module";
import {MODEL_DEFAULTS} from "../module/data/definitions.js";
import {attachSummonForm} from "../module/npcs/summon-forms.js";

const summonId="ABCD012345678901";
function fixture() {
    const updates=[], copied=[];
    const summon = {name:"Paper Lantern", id:summonId, uuid:"Actor."+summonId, type:"summon",
        visible:true, isOwner:true, img:"icons/svg/mystery-man.svg", items:[], canUserModify:()=>true,
        system:structuredClone(MODEL_DEFAULTS.Actor.summon),
        prototypeToken:{texture:{src:"icons/svg/aura.svg"}}, async update(data){updates.push(data);},
        async createEmbeddedDocuments(type,rows) {
            assert.equal(type,"Item");copied.push(...rows);
            return rows.map(row=>{
                const entry={...row,id:"embedded1",uuid:this.uuid+".Item.embedded1",
                    getFlag:(scope,key)=>row.flags[scope][key]};
                this.items.push(entry);
                return entry;
            });
        }};
    const data={_id:"SOURCE1234567890",name:"Shielding",type:"minionForm",system:{description:"<p>Cover nearby heroes.</p>",bonus:"one"},
        flags:{scrpg:{source:"fixture"}},folder:"old",ownership:{default:2}};
    const item={...data,id:data._id,uuid:"Compendium.test.forms.Item."+data._id,
        getFlag:(scope,key)=>data.flags[scope][key],testUserPermission:()=>true,toObject:()=>structuredClone(data)};
    return {summon,item,updates,copied};
}

test("forms copy once to a writable world Summon and preserve former source, rating and effects", async () => {
    const {summon,item,copied,updates}=fixture();
    const [first,second]=await Promise.all([attachSummonForm(summon,item,{}),attachSummonForm(summon,item,{})]);
    assert.equal(first,second);
    assert.deepEqual(copied,[{name:item.name,type:"minionForm",system:item.system,
        flags:{scrpg:{source:"fixture",minionFormSource:item.uuid}}}]);
    assert.deepEqual(updates,[]);
    assert.equal(item._id,"SOURCE1234567890");
    assert.equal(await attachSummonForm({...summon,isToken:true},item,{}),false);
    assert.equal(await attachSummonForm({...summon,isOwner:false},item,{}),false);
    assert.equal(await attachSummonForm(summon,{...item,type:"power"},{}),false);
    assert.equal(await attachSummonForm(summon,{...item,testUserPermission:()=>false},{}),false);
});

test("native Summon and Hero sheet drop entry points route only the intended Form", async () => {
    const {summon,item,copied,updates}=fixture();
    const hero={type:"hero",isOwner:true,getFlag:()=>[{actorId:summon.id}]};
    let reported=0,delegated=0;
    class ActorSheet {
        constructor(actor){this.actor=actor;this.isEditable=true;}
        async getData(){return {actor:this.actor};}
        async _onDropItem(){delegated++;return "native";}
    }
    globalThis.foundry={appv1:{sheets:{ActorSheet}},documents:{Item:{implementation:{fromDropData:async packet=>packet.testDoc}}},
        applications:{ux:{TextEditor:{implementation:{enrichHTML:async html=>html}}}}};
    globalThis.Item=foundry.documents.Item;
    globalThis.game={user:{},actors:new Map([[summon.id,summon]])};
    globalThis.ui={notifications:{warn:()=>reported++,info:()=>reported++}};
    try {
        const {SCRPGSummonSheet}=await import("../module/sheets/SCRPGNPCSheets.js");
        const {default: HeroSheet}=await import("../module/sheets/SCRPGCharacterSheet.js");
        const world=new SCRPGSummonSheet(summon);
        const sheet=new HeroSheet(hero);
        const event={target:{closest:selector=>selector==="[data-linked-summon-form-target]"?{dataset:{linkedSummonFormTarget:summon.id}}:null}};
        assert.equal(world.template,"systems/scrpg/templates/sheets/summon-npc.hbs");
        assert.equal((await world._onDropItem({}, {testDoc:item})).name,item.name);
        assert.equal(await world._onDropItem({}, {testDoc:{type:"ability"}}),"native");
        assert.equal((await sheet._onDropItem(event,{testDoc:item})).name,item.name);
        assert.equal(copied.length,1);
        assert.equal(delegated,1);
        assert.equal(reported,1);
        assert.deepEqual(updates,[]);
        hero.getFlag=()=>[];
        assert.equal(await sheet._onDropItem(event,{testDoc:item}),false);
        assert.equal(copied.length,1);
    } finally {for(const key of ["foundry","Item","game","ui"]) delete globalThis[key];}
});

test("installed Handlebars renders comic Overview and Combat with independent inputs and linked-row permission", {
    skip:!process.env.FOUNDRY_APP_ROOT
},async ()=>{
    const hb=createRequire(join(process.env.FOUNDRY_APP_ROOT,"package.json"))("handlebars").create();
    const load=f=>readFile(new URL("../"+f,import.meta.url),"utf8");
    for(const base of ["npc-abilities","summon-creation-chart","npc-compact-combat","npc-current-die","npc-product-name","npc-product-pages"]) {
        const path="templates/partials/"+base+".hbs";
        hb.registerPartial("systems/scrpg/"+path,await load(path));
    }
    hb.registerHelper("scrpgDieLabel", d=>d);
    hb.registerHelper("checked", value=>value?"checked":"");
    hb.registerHelper("eq",(a,b)=>a===b);
    const {summon}=fixture();
    const render=hb.compile(await load("templates/sheets/summon-npc.hbs"));
    const context={npcName:summon.name,npcPortrait:summon.img,prototypeImage:summon.prototypeToken.texture.src,
        system:summon.system,editable:true,canAct:true,forms:[{id:"Form1",name:"Shielding",description:"<p>Cover nearby heroes.</p>"}],
        abilities:[{id:"1",name:"Lantern Pulse",kind:"A",enrichedEffect:"<p>Protect an ally.</p>"}]};
    const overview=render(context);
    assert.match(overview,/name="system.summonerId"/);
    assert.match(overview,/npc-heroic-banner/);
    assert.match(overview,/flags.scrpg.villainSummon/);
    assert.match(overview,/Prototype token/);
    assert.doesNotMatch(render({...context,villainSummon:true}),/npc-heroic-banner/);
    assert.match(overview,/data-open-item="Form1"/);
    assert.match(overview,/Cover nearby heroes/);
    assert.doesNotMatch(overview,/data-npc-combat-damage/);
    const combat=render({...context,productBack:true});
    assert.match(combat,/name="system.commandedAction"/);
    assert.match(combat,/npc-combat-portrait/);
    assert.match(combat,/npc-current-die-picker/);
    assert.doesNotMatch(combat,/choose-portrait|choose-product-token|portrait-to-token|Prototype token|npc-product-art-preview/);
    assert.match(combat,/data-npc-combat-damage/);
    assert.match(combat,/data-npc-action="roll-ability"/);
    assert.doesNotMatch(combat,/data-summon-creation-result|data-npc-action="minor-twist"/);
    assert.doesNotMatch(render({...context,productBack:true,canAct:false}),/data-npc-action="save"|data-npc-action="roll-ability"/);
    for(const base of ["book-hero-summons","hero-summons"]) {
        const side=hb.compile(await load("templates/partials/"+base+".hbs"));
        assert.match(side({summonLinks:[{id:summonId,acceptsForm:true}]}),/data-linked-summon-form-target="/);
        assert.doesNotMatch(side({summonLinks:[{id:summonId,acceptsForm:false}]}),/data-linked-summon-form-target="/);
    }
    if(process.env.SCRPG_SUMMON_PREVIEW) {
        const css=(await Promise.all(["npc","npc-product","summon-sheet"].map(n=>load("dist/"+n+".css")))).join("\n");
        await writeFile(process.env.SCRPG_SUMMON_PREVIEW,`<!doctype html><meta charset="utf-8"><style>body{background:#322638;font:14px system-ui}.scrpg-npc{max-width:700px;margin:10px auto}button{font:inherit;} ${css}</style><div class="scrpg-npc">${overview}</div>`);
    }
});
