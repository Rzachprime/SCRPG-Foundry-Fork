import assert from "node:assert/strict";
import {test} from "node:test";
import {spawn} from "node:child_process";
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {environmentSpawnRecipe,linkedEnvironmentScenes} from "../module/environment-scene-setup.js";

test("a reusable environment derives its editable Scene links and validates a spawn recipe",()=>{
    const env={type:"environment",id:"env",uuid:"Actor.env"};
    const scene={type:"scene",id:"s",uuid:"Actor.s",name:"Red hall",canUserModify:()=>true,system:{encounterLinks:[{uuid:env.uuid,count:1}]}};
    assert.deepEqual(linkedEnvironmentScenes(env,[scene,{...scene,pack:"pack"},{...scene,canUserModify:()=>false}],{isGM:true}),[scene]);
    assert.deepEqual(linkedEnvironmentScenes(env,[scene],{isGM:false}),[]);
    assert.deepEqual(environmentSpawnRecipe({minion:"Actor.min",mode:"perHero",count:"2"}),{minion:"Actor.min",mode:"perHero",count:2});
    assert.equal(environmentSpawnRecipe({minion:"Actor.min",mode:"fixed",count:"2.5"}),null);
});

async function exercise() {
    const {registerEnvironmentSceneSetup}=await import("/environment-scene-setup.js");
    const {addEncounterLink}=await import("/encounter-planning.js");
    const assert=(pass,msg)=>{if (!pass) throw Error(msg);};
    const hooks={};
    globalThis.Hooks={on:(name,fn)=>hooks[name]=fn};
    const mk=(id,type,system={})=>({id,type,uuid:"Actor."+id,documentName:"Actor",name:id,system,isOwner:true,
        testUserPermission:()=>true,canUserModify:()=>true});
    const env=mk("Fog","environment");
    env.flags={scrpg:{environmentTheme:"fire"}};
    env.update=async patch=>{env.flags.scrpg.environmentMinionTemplates=patch["flags.scrpg.environmentMinionTemplates"];return env;};
    const scene=mk("Docks","scene",{heroCount:3,encounterLinks:[]});
    scene.update=async patch=>{scene.system.encounterLinks=patch["system.encounterLinks"];return scene;};
    const minion=mk("Drone","singleMinion",{dieType:"d8"});
    const item={id:"twist",name:"Something Wicked",type:"environmentTwist",flags:{scrpg:{}},update:async patch=>{item.flags.scrpg.environmentSpawn=patch["flags.scrpg.environmentSpawn"];return item;}};
    env.items=new Map([[item.id,item]]);
    const actors=[env,scene,minion];
    actors.get=id=>actors.find(actor=>actor.id===id);
    globalThis.game={actors,journal:[],users:[],user:{isGM:true}};
    globalThis.ui={notifications:{warn:e=>{globalThis.warning=e;},info:()=>{}}};
    globalThis.fromUuid=async uuid=>actors.find(actor=>actor.uuid===uuid);
    let dialog, closeDialog, opens=0;
    globalThis.foundry={utils:{randomID:()=>Math.random().toString(36).slice(2)},
        documents:{Actor:{implementation:{canUserCreate:()=>true,
            create:async data=>{
                const spawned={...mk("Group"+(actors.length-2),data.type,data.system),...data};
                actors.push(spawned);
                return spawned;
            }}}},
        applications:{api:{DialogV2:{input:async()=>({minion:minion.uuid,mode:"perHero",count:"2"}),
            wait:async opts=>{
                opens++;
                dialog=document.createElement("div");
                dialog.innerHTML=opts.content;
                for(const action of opts.buttons){
                    const close=document.createElement("button");
                    close.textContent=action.label;
                    close.addEventListener("click",()=>{dialog.remove();closeDialog();});
                    dialog.append(close);
                }
                document.body.append(dialog);
                opts.render(null,{element:dialog});
                await new Promise(resolve=>closeDialog=resolve);
            }}},
            ux:{TextEditor:{implementation:{getDragEventData:()=>({type:"Actor",uuid:minion.uuid})}}}}};
    registerEnvironmentSceneSetup();
    const root=document.querySelector("main"), sheet={actor:env,isEditable:true};
    hooks.renderActorSheet(sheet,root);
    const field=root.querySelector('select[aria-label="Linked Scene"]');
    assert(field.disabled,"Unlinked Environment appears linked");
    assert(root.querySelector("[data-environment-private-notes] textarea"),"Missing private GM notes");
    scene.system.encounterLinks=addEncounterLink("scene",[],env,"Environments");
    hooks.updateActor(scene);
    assert(field.value===scene.uuid,"Existing Scene link did not update Environment");
    root.querySelector(".scrpg-env-spawn-drop").dispatchEvent(new Event("drop",{bubbles:true,cancelable:true}));
    const tick=()=>new Promise(r=>setTimeout(r,5));
    await tick();
    assert(env.flags.scrpg.environmentMinionTemplates.includes(minion.uuid),"Dropped template not saved");
    const click=(scope,text)=>{
        const buttons=[...scope.querySelectorAll("button")];
        const button=buttons.find(button=>button.textContent===text);
        assert(Boolean(button),"Missing button "+text+" among "+buttons.map(b=>b.textContent).join("|"));
        button.click();
    };
    click(root,"Add to Scene…");
    await tick();
    assert(scene.system.encounterLinks.find(link=>link.uuid==="Actor.Group1")?.count===1 &&
        actors.get("Group1")?.system.memberCards.length===6,"Per-Hero spawn needs one linked six-member Minion Control");
    const twist=root.querySelector("[data-environment-twist-spawn]");
    assert(twist.querySelectorAll("button").length===1,"Twist row must have only one Minions button");
    click(twist,"Minions");
    await tick();
    assert(dialog.querySelector('[data-environment-theme="fire"]'),"The panel did not use its Environment theme");
    assert(dialog.querySelector("[data-key=scene]").value===scene.uuid,"Single linked Scene was not selected");
    click(twist,"Minions");
    assert(opens===1,"Duplicate Minion Control panels");
    assert(dialog.querySelector("[data-minion-cmd=add]").disabled,"An unset recipe can spawn");
    for(const [key,value] of [["minion",minion.uuid],["mode","perHero"],["count","2"]]){
        const input=dialog.querySelector("[data-key="+key+"]");
        input.value=value;
        input.dispatchEvent(new Event("input"));
    }
    click(dialog,"Save");
    await tick();
    assert(item.flags.scrpg.environmentSpawn?.minion===minion.uuid,"Twist spawn config not saved");
    click(dialog,"Close");
    await tick();
    click(twist,"Minions");
    await tick();
    assert(dialog.querySelector("[data-key=count]").value==="2","The saved recipe was not restored");
    click(dialog,"Add Minions");
    await tick();
    assert(scene.system.encounterLinks.find(link=>link.uuid==="Actor.Group2")?.count===1 &&
        actors.get("Group2")?.system.memberCards.length===6,"Twist spawn did not link a six-member Minion Control");
    click(dialog,"Add Minions");
    await tick();
    assert(dialog.querySelector("[data-minion-status]").textContent.includes("limit of 12 per Minion type"),
        "Twist panel did not explain the Scene cap");
    assert(!actors.get("Group3"),"Blocked Twist send created a new group");
    globalThis.warning="";
    click(root,"Add to Scene\u2026");
    await tick();
    assert(globalThis.warning.includes("limit of 12 per Minion type"),"GM Notes send did not report the same cap");
    assert(!actors.get("Group3"),"Blocked GM Notes send created a new group");
    const countField=dialog.querySelector("[data-key=count]");
    countField.value="3";
    countField.dispatchEvent(new Event("input"));
    assert(dialog.querySelector("[data-minion-cmd=add]").disabled,"Unsaved edits can spawn");
    click(dialog,"Clear Recipe");
    await tick();
    assert(!item.flags.scrpg.environmentSpawn,"Clear did not remove the recipe");
    assert(scene.system.encounterLinks.find(link=>link.uuid==="Actor.Group2")?.count===1,"Clear removed existing Scene Minions");
    click(dialog,"Close");
    await tick();
    globalThis.game.user.isGM=false;
    hooks.renderActorSheet(sheet,root.querySelector("aside"));
    assert(!root.querySelector("aside button"),"Player got GM controls");
}

test("rendered Environment setup notices Scene links and runs normal and Twist spawns",{
    skip:!process.env.SCRPG_CHROMIUM_PATH,timeout:19000
},async()=>{
    const names=["environment-scene-setup.js","environment-minion-panel.js","sheets/environment-sheet.js","environment-spawns.js","twist-logs.js","adventure-gm-notes.js","campaign-journal.js","linked-foundry-scenes.js","encounter-planning.js","doomsday-initiative.js","scene-initiative.js","challenge-resolution.js","npcs/rules.js","npcs/group-member-cards.js","npcs/combat-modifiers.js"];
    const scripts=Object.fromEntries(await Promise.all(names.map(async name=>["/"+name,await readFile(new URL("../module/"+name,import.meta.url),"utf8")])));
    const driver="("+exercise.toString()+")().then(()=>document.querySelector('output').textContent='OK',error=>document.querySelector('output').textContent=error.message);";
    const server=createServer((req,res)=>{
        if(req.url==="/") {res.setHeader("Content-Type","text/html; charset=utf-8");res.end('<main><div data-environment-scene-setup></div><div data-environment-private-notes></div><span data-environment-twist-spawn="twist"></span><aside><div data-environment-scene-setup></div></aside></main><output>RUNNING</output><script type="module" src="/driver.js"></script>');return;}
        res.setHeader("Content-Type","text/javascript; charset=utf-8");
        res.end(req.url==="/driver.js" ? driver : scripts[req.url] ?? "");
    });
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    try {
        const child=spawn(process.env.SCRPG_CHROMIUM_PATH,["--headless","--disable-gpu","--no-first-run","--dump-dom","--virtual-time-budget=4000","http://127.0.0.1:"+server.address().port],{windowsHide:true});
        let output="";
        child.stdout.setEncoding("utf8").on("data",chunk=>output+=chunk);
        await new Promise((resolve,reject)=>{child.on("error",reject);child.on("close",code=>code===0?resolve():reject(Error("Chromium exit "+code)));});
        assert.equal(output.match(/<output>([^<]*)/)?.[1],"OK");
    } finally {server.close();}
});
