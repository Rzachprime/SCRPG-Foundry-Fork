import assert from "node:assert/strict";
import {readFile,mkdtemp,rm,writeFile} from "node:fs/promises";
import {execFile} from "node:child_process";
import {createRequire} from "node:module";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {promisify} from "node:util";
import {pathToFileURL} from "node:url";
import {test} from "node:test";
import {comicChatFlags,styleComicChatMessage} from "../module/chat-message-shell.js";

function fixture({alias="Narrator",card=false,whisper=false}={}) {
    const classes=new Set();
    return {dataset:{},classList:classes,
        matches:selector=>selector.startsWith(".chat-message") || whisper,
        querySelector:selector=>selector.endsWith(".message-sender") ? {textContent:alias} : card ? {} : null};
}

test("chat shell fails closed before inspecting blind, private, or concealed records",()=>{
    for(const overrides of [{isContentVisible:false},{blind:true},{whisper:["GM"]},{whisper:undefined}]){
        const message={isContentVisible:true,blind:false,whisper:[],...overrides,getFlag(){assert.fail("Read flag of private chat");}};
        styleComicChatMessage(message,{matches(){assert.fail("Inspect private markup");}});
    }
    const html=fixture({card:true,whisper:true});
    styleComicChatMessage({isContentVisible:true,blind:false,whisper:[]},html);
    assert.equal(html.classList.size,0);
});

test("chat shell recognizes registered cards and tones without inferring hidden or disguised identities",()=>{
    const gm={name:"Narrator",isGM:true};
    const actor=(type,extra={})=>({id:type,name:"Lightspeed",type,visible:true,...extra});
    const message={author:gm,isContentVisible:true,blind:false,whisper:[],speaker:{},getFlag:(namespace,key)=>comicChatFlags()[namespace]?.[key]};
    const none=fixture();
    styleComicChatMessage({...message,getFlag:()=>undefined},none);
    assert.equal(none.classList.size,0);
    const tone=(speakerActor,opts={})=>{
        const {alias=speakerActor?.name ?? "Narrator",session={},...extra}=opts;
        const node=fixture({alias,card:opts.card});
        styleComicChatMessage({...message,speaker:{actor:speakerActor?.id},speakerActor,...extra},node,session);
        assert.deepEqual([...node.classList],["scrpg-chat-shell"]);
        return node.dataset.scrpgChatTone;
    };
    assert.equal(tone(null,{card:true,getFlag:()=>undefined}),"gm");
    assert.equal(tone(null,{alias:"Player",author:{name:"Player",isGM:false}}),"player");
    assert.equal(tone(actor("hero")),"hero");
    assert.equal(tone(actor("villain")),"npc");
    assert.equal(tone(actor("singleMinion")),"npc");
    assert.equal(tone(actor("summon",{getFlag:()=>true})),"npc");
    assert.equal(tone(actor("summon")),"companion");
    assert.equal(tone(actor("sidekick")),"companion");
    assert.equal(tone(actor("villain"),{alias:"Friendly Stranger"}),"player");
    assert.equal(tone(actor("villain",{visible:false})),"player");
    assert.equal(tone(actor("villain",{token:{hidden:true}})),"player");
    assert.equal(tone(actor("villain"),{speaker:{}}),"player");
    const named=actor("villain");
    const props={alias:"Gatekeeper",speaker:{actor:named.id,token:"token",scene:"scene"}};
    const namedToken={name:"Gatekeeper",actor:named,hidden:false};
    const session={scenes:new Map([["scene",{tokens:new Map([["token",namedToken]])}]])};
    assert.equal(tone(named,{...props,session}),"npc");
    namedToken.hidden=true;
    assert.equal(tone(named,{...props,session}),"player");
});

const app=process.env.FOUNDRY_APP_ROOT,browser=process.env.SCRPG_CHROMIUM_PATH;
const repo=new URL("../",import.meta.url);
test("Foundry's native chat frame keeps metadata, controls and inner layout in light and dark",
    {skip:!app||!browser,timeout:12000},async()=>{
    const hb=createRequire(join(app,"package.json"))("handlebars").create();
    hb.registerHelper({timeSince:()=>"2m ago",localize:key=>key});
    const native=hb.compile(await readFile(join(app,"templates","sidebar","chat-message.hbs"),"utf8"));
    const inner='<div class="SCRPG chat roll"><p class="fixture-body">System card</p></div>';
    const row=(alias,id,content,priv=false)=>native({message:{_id:id,timestamp:5,content,flavor:"Roll details"},
        alias,canClose:true,canDelete:true,isWhisper:priv,whisperTo:priv?"Only GM":""});
    const markup=row("Narrator","gm",inner)+row("Lightspeed","hero",inner)+row("Iron Duke","npc",inner)
        +row("Beacon","companion",inner)+row("Someone","unrelated",'<p>Ordinary chat</p>')
        +row("Hidden","private",inner,true);
    const styles=[pathToFileURL(join(app,"public","css","foundry2.css")).href,
        ...["dist/hero-book-lettering.css","dist/chat-message-shell.css"].map(path=>new URL(path,repo).href)]
        .map(path=>'<link rel="stylesheet" href="'+path+'">').join("");
    const code=new URL("module/chat-message-shell.js",repo);
    const dir=await mkdtemp(join(tmpdir(),"scrpg-native-chat-"));
    try{
        for(const theme of ["theme-light","theme-dark"]){
            const path=join(dir,theme+".html");
            const js='import {styleComicChatMessage} from '+JSON.stringify(code.href)+';'+
                'const actor=(name,type)=>({id:type,name,type,visible:true});'+
                'const speakers={hero:actor("Lightspeed","hero"),npc:actor("Iron Duke","villain"),companion:actor("Beacon","sidekick")};'+
                'const colors=new Set(), failures=[];'+
                'for(const node of document.querySelectorAll(".chat-message")){'+
                'const id=node.dataset.messageId, before=node.innerHTML, doc={author:{name:"Narrator",isGM:true},'+
                'isContentVisible:true,blind:false,whisper:id==="private"?["gm"]:[],speaker:{actor:speakers[id]?.id},speakerActor:speakers[id]};'+
                'styleComicChatMessage(doc,node,{}); const styled=!["private","unrelated"].includes(id);'+
                'if((node.dataset.scrpgChatTone||"")!==(styled?id:"")||node.innerHTML!==before)failures.push(id+" hook");'+
                'if(!node.querySelector(".message-timestamp")||!node.querySelector("[data-action=deleteMessage]")||!node.querySelector("[data-action=dismissMessage]"))failures.push(id+" native controls");'+
                'if(styled){const sender=node.querySelector(".message-sender"); if(!getComputedStyle(sender).fontFamily.includes("Bangers"))failures.push(id+" lettering");'+
                'const style=getComputedStyle(node);colors.add(style.backgroundColor+" "+style.backgroundImage);'+
                'if(node.scrollWidth>node.clientWidth+1)failures.push(id+" overflow");}}'+
                'if(colors.size!==4)failures.push("speaker colors");document.querySelector("output").textContent=failures.join("; ")||"OK";';
            await writeFile(path,'<!doctype html><meta charset="utf-8">'+styles+'<style>*{transition:none!important;animation:none!important}</style><body class="'+theme+
                '"><ol class="chat-log" style="width:272px">'+markup+'</ol><output>waiting</output><script type="module">'+js+'</script>');
            const {stdout}=await promisify(execFile)(browser,["--headless","--disable-gpu","--no-first-run","--allow-file-access-from-files",
                "--virtual-time-budget=4500","--dump-dom",pathToFileURL(path).href],{timeout:7500});
            assert.equal(stdout.match(/<output>([^<]*)<\/output>/)?.[1],"OK",theme);
        }
    } finally {await rm(dir,{recursive:true,force:true});}
});

