import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {readFile,writeFile,mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {test} from "node:test";
import {promisify} from "node:util";
import {campaignPictures} from "../module/campaign-handouts.js";

test("only distinct inline pictures are eligible for the excerpt",()=>{
    assert.deepEqual(campaignPictures("private ![Spoiler](worlds/test/one.png) ![](worlds/test/one.png) [link](test.jpg) ![](javascript:foo) ![](art/two.webp)"),
        ["worlds/test/one.png","art/two.webp"]);
});

async function exerciseHandouts() {
    const check=(ok,msg)=>{if(!ok) throw Error(msg);};
    const popups=[], deliveries=[], messages=[], dialogs=[], warnings=[];
    let result, beforeResolve;
    class FakePopout {
        constructor(options){this.options=options;this.element=document.createElement("section");this.element.innerHTML='<header class="window-header"></header>';popups.push(this);}
        render(options){this.optionsRendered=options;return this;}
        shareImage(options){deliveries.push({...options,src:this.options.src});}
    }
    globalThis.ui={notifications:{warn:message=>warnings.push(message)}};
    globalThis.foundry={applications:{apps:{ImagePopout:FakePopout},api:{DialogV2:{input:async dialog=>{
        dialogs.push(dialog);beforeResolve?.();return result;
    }}}},documents:{ChatMessage:{create:async msg=>messages.push(msg)}}};
    globalThis.game={user:{isGM:true},users:[{id:"gm",active:true,isGM:true},{id:"one",active:true},{id:"two",active:false}]};
    const draft="Private plot twist ![Secret caption](art/one.png) ![Other secret](art/two.png)";
    await openCampaignHandout("art/one.png","Secret caption");
    const share=popups[0].element.querySelector("button");
    check(share.textContent==="Share with Players" && deliveries.length===0,"Viewer should open privately");
    share.click();
    check(deliveries.length===1 && deliveries[0].users.join()==="one","Share goes to connected players only");
    check(!JSON.stringify(deliveries[0]).includes("Secret caption") && !deliveries[0].uuid,"Share leaked note data");
    game.user.isGM=false;
    share.click();
    await openCampaignHandout("art/one.png","Should not open");
    check(deliveries.length===1 && popups.length===1,"Player should not have live share");
    game.user.isGM=true;
    game.users[1].active=false;
    share.click();
    check(deliveries.length===1 && warnings.length===1,"No empty broadcast should go out");
    result={excerpt:"A clue <found>",includePicture:false};
    await shareCampaignExcerpt(draft,()=>true);
    const form=document.createElement("form");
    form.innerHTML=dialogs[0].content;
    check(form.querySelectorAll("img").length===2 && !form.elements.includePicture.checked && !form.elements.excerpt.value,"Composer defaults");
    check(messages[0].content.includes("&lt;found&gt;") && !messages[0].content.includes("<img"),"Unchecked image must not be sent");
    result={excerpt:"A second clue",includePicture:true,picture:"1"};
    await shareCampaignExcerpt(draft,()=>true);
    const current=messages[1];
    check(current.whisper.length===0 && current.content.indexOf("art/two.png")<current.content.indexOf("A second clue") &&
        current.content.includes("art/two.png"),"Second picture should appear before the caption");
    check(!/Private plot|Secret|art\/one/.test(current.content),"No notes, other pictures, or private image labels");
    result=null;
    await shareCampaignExcerpt(draft,()=>true);
    beforeResolve=()=>{game.user.isGM=false;};
    result={excerpt:"Still private",includePicture:true};
    await shareCampaignExcerpt(draft,()=>true);
    check(messages.length===2,"Cancelled and unauthorized shares must not post");
    const html=document.createElement("article");html.innerHTML=current.content;
    bindCampaignChatPictures({},html);
    html.querySelector("button").click();
    check(popups.at(-1).options.src==="art/two.png" && popups.at(-1).optionsRendered.force &&
        !popups.at(-1).element.querySelector("button"),"Player click enlarges locally");
    check(deliveries.length===1,"Chat image click must not broadcast");
}

test("GM viewer and excerpt, checkbox, and player chat enlargement work in browser DOM",{
    skip:!process.env.SCRPG_CHROMIUM_PATH,timeout:17000
},async()=>{
    const dir=await mkdtemp(join(tmpdir(),"scrpg-handout-"));
    try {
        const read=async name=>(await readFile(new URL("../module/"+name,import.meta.url),"utf8"))
            .replace(/^import [^\n]+\n/gm,"").replace(/^export /gm,"");
        const page=join(dir,"handout.html");
        await writeFile(page,'<!doctype html><meta charset="utf-8"><output>RUNNING</output><script>'+
            await read("campaign-journal.js")+await read("campaign-handouts.js")+
            "\n("+exerciseHandouts.toString()+")().then(()=>document.querySelector('output').textContent='OK',error=>document.querySelector('output').textContent=error.message);</script>");
        const {stdout}=await promisify(execFile)(process.env.SCRPG_CHROMIUM_PATH,
            ["--headless","--disable-gpu","--no-first-run","--dump-dom","--virtual-time-budget=5000",pathToFileURL(page).href],
            {timeout:12000});
        assert.equal(stdout.match(/<output>([^<]*)<\/output>/)?.[1],"OK");
    } finally { await rm(dir,{recursive:true,force:true}); }
});
