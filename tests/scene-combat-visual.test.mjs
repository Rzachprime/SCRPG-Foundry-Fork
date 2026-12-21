import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {test} from "node:test";

const root=process.env.FOUNDRY_APP_ROOT, chrome=process.env.SCRPG_CHROMIUM_PATH;
const src=path=>new URL("../"+path,import.meta.url);
const load=path=>readFile(src(path),"utf8");

test("linked combat sidebar and popout render shared splashes and invoke the real initiative controls",{
    skip:!root || !chrome,timeout:20000
},async()=>{
    const hb=createRequire(join(root,"package.json"))("handlebars").create();
    hb.registerHelper("localize",key=>key.split(".").at(-1));
    const name="systems/scrpg/templates/partials/";
    for(const partial of ["scene-tracker-splash","scene-initiative"]) {
        hb.registerPartial(name+partial+".hbs",await load("templates/partials/"+partial+".hbs"));
    }
    const template=hb.compile(await load("templates/scene-combat-tracker.hbs"));
    const row={id:"entry",name:"Example Participant With a Long Character Name",canOpen:true,entryExists:true};
    const sceneTracker=["green","yellow","red"].map(zone=>({zone,label:zone,spaces:[{number:1,marked:false}]}));
    const markup=template({sceneName:"Rooftops",started:true,editable:true,canOpen:true,
        initiative:{available:[row],done:[{...row,id:"done",name:"Previous Participant"}]},sceneTracker});
    assert.match(markup,/Rooftops/);
    assert.match(markup,/data-scene-initiative-command="active"/);
    assert.doesNotMatch(markup,/Choose a Scene Sheet/);

    const dir=await mkdtemp(join(tmpdir(),"scrpg-combat-browser-"));
    try {
        const manifest=JSON.parse(await load("system.json"));
        const css=[pathToFileURL(join(root,"public","css","foundry2.css")),...manifest.styles.map(src)]
            .map(url=>'<link rel="stylesheet" href="'+url.href+'">').join("");
        const core=()=>'<header class="combat-tracker-header"><button data-action="rollAll">Roll all</button></header>'+
            '<ol class="combat-tracker plain"><li>Native list</li></ol><nav class="combat-controls">'+
            '<button data-action="nextTurn">Next</button><button data-action="endCombat">End Combat</button></nav>';
        const file=join(dir,"fixture.html");
        const browser='<script type="module">import {mountSceneCombatTracker} from '+
            JSON.stringify(src("module/scene-combat-tracker.js").href)+'; ('+runBrowser.toString()+')('+
            JSON.stringify(markup)+', mountSceneCombatTracker);</script>';
        await writeFile(file,'<!doctype html><meta charset=utf-8>'+css+
            '<main class="theme-light"><div id="normal" style="width:310px">'+core()+'</div>'+
            '<div id="popout" style="width:310px">'+core()+'</div><div id="stock">'+core()+
            '</div><output id="result">FAILED</output></main>'+browser);
        const out=execFileSync(chrome,["--headless","--disable-gpu","--allow-file-access-from-files",
            "--virtual-time-budget=3000","--user-data-dir="+join(dir,"profile"),"--dump-dom",pathToFileURL(file).href],
            {encoding:"utf8",timeout:14000,maxBuffer:1<<22,windowsHide:true});
        assert.equal(out.match(/<output id="result">([^<]*)<\/output>/)?.[1],"PASS");
    } finally {
        await rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:150});
    }
});

async function runBrowser(markup,mount) {
    const proof=document.querySelector("#result");
    try {
        const assert=(value,why)=>{if(!value) throw Error(why);};
        const map={id:"Map",uuid:"Scene.Map",documentName:"Scene"};
        const scene={id:"Test",uuid:"Actor.Test",name:"Rooftops",documentName:"Actor",type:"scene",isOwner:true,
            testUserPermission:()=>true,getFlag:()=>map.uuid,items:[],system:{activeInitiativeId:"",
                greenSpace:{setting:1,current:0},yellowSpace:{setting:1,current:0},redSpace:{setting:1,current:0}},
            async update(patch){
                if (patch["system.activeInitiativeId"]!==undefined) this.system.activeInitiativeId=patch["system.activeInitiativeId"];
                if (patch["system.greenSpace.current"]!==undefined) this.system.greenSpace.current=patch["system.greenSpace.current"];
                return this;
            }
        };
        const participant={id:"Npc",uuid:"Actor.Npc",name:"Example Participant",documentName:"Actor",type:"villain",testUserPermission:()=>true};
        const item={id:"entry",type:"initiativeActor",system:{acted:false,actorUuid:participant.uuid},
            async update(patch){this.system.acted=patch["system.acted"];}};
        scene.items=[item];
        scene.items.get=id=>scene.items.find(entry=>entry.id===id);
        const combat={round:1,scene,canUserModify:()=>true,getFlag:()=>scene.uuid,combatants:[]};
        combat.scene=map;
        const world={user:{id:"gm",isGM:true},scenes:new Map([[map.id,map]]),actors:new Map([[scene.id,scene]]),combats:[combat]};
        globalThis.game=world;
        globalThis.fromUuid=async uuid=>uuid===participant.uuid ? participant : uuid===scene.uuid ? scene : null;
        let posted=0;
        globalThis.foundry={applications:{handlebars:{renderTemplate:async()=>""}},documents:{ChatMessage:{
            getSpeaker:()=>({}),create:async()=>{posted++;}
        }}};
        globalThis.ui={notifications:{warn:msg=>{proof.textContent="WARNING "+msg;}}};
        const options={session:world,resolve:globalThis.fromUuid,render:async()=>markup};
        for (const id of ["normal","popout"]) {
            const html=document.getElementById(id);
            const app={viewed:combat,isPopout:id==="popout"};
            await mount(app,html,options);
            const frame=html.querySelector("[data-scrpg-scene-combat]");
            assert(frame && frame.nextElementSibling.matches("ol.combat-tracker"),id+" frame");
            assert(getComputedStyle(html.querySelector("ol.combat-tracker")).display==="none",id+" stock list");
            assert(getComputedStyle(html.querySelector('[data-action="nextTurn"]')).display==="none",id+" stock turn");
            assert(getComputedStyle(html.querySelector('[data-action="endCombat"]')).display!=="none",id+" End missing");
            const [available,done]=frame.querySelectorAll(".scrpg-scene-initiative > section");
            const a=available.getBoundingClientRect(), d=done.getBoundingClientRect();
            assert(a.bottom < d.top && a.left===d.left && a.width===d.width,id+" Available not stacked above Done");
            const entry=available.querySelector('[data-scene-initiative-id]');
            const name=entry.querySelector('.scrpg-init-participant').getBoundingClientRect();
            const buttons=entry.querySelector('.scrpg-init-controls').getBoundingClientRect();
            const remove=entry.querySelector('.scrpg-init-remove').getBoundingClientRect();
            assert(name.right<=buttons.left && buttons.right<=remove.left,id+" controls not on the participant's row");
            assert(entry.scrollWidth===entry.clientWidth,id+" horizontal overflow");
        }
        const panel=document.querySelector("#popout [data-scrpg-scene-combat]");
        panel.querySelector('[data-scene-initiative-command="active"]').click();
        await new Promise(resolve=>setTimeout(resolve,30));
        assert(scene.system.activeInitiativeId==="entry","activate did not reach Scene Sheet");
        panel.querySelector('[data-scene-initiative-command="done"]').click();
        await new Promise(resolve=>setTimeout(resolve,30));
        assert(item.system.acted && scene.system.activeInitiativeId==="","done did not reach Scene Sheet");
        panel.querySelector(".set-scene").click();
        await new Promise(resolve=>setTimeout(resolve,30));
        assert(scene.system.greenSpace.current===1 && posted===1,"splash did not advance Scene Sheet/announce");
        const stock=document.getElementById("stock");
        await mount({viewed:{round:1,scene:map,getFlag:()=>null}},stock,options);
        assert(!stock.querySelector("[data-scrpg-scene-combat]") &&
            getComputedStyle(stock.querySelector("ol.combat-tracker")).display!=="none","unlinked tracker replaced");
        proof.textContent="PASS";
    }catch(error){proof.textContent=error.message;}
}
