import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile,writeFile,mkdtemp,rm} from "node:fs/promises";
import {execFile} from "node:child_process";
import {tmpdir} from "node:os";
import {promisify} from "node:util";
import {createRequire} from "node:module";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {campaignCategory, campaignCanShareLink, campaignLinkGroups, campaignMediaPath,
    campaignTextTokens, campaignPageModel, CAMPAIGN_PAGE_TYPE, CAMPAIGN_DICE} from "../module/campaign-journal.js";
import {registerCampaignJournal} from "../module/sheets/SCRPGCampaignJournalSheet.js";

const root = process.env.FOUNDRY_APP_ROOT;
const testDoc = (documentName,type,name,permitted=true) => ({
    documentName,type,name,uuid:documentName+"."+name.replaceAll(" ",""),
    testUserPermission:(user,permission)=>permission==="OBSERVER" && (permitted || user.isGM)
});

test("Campaign Manager groups Foundry Scenes, tracker actors and Environments separately",async()=>{
    const map=testDoc("Scene",undefined,"Bridge Map"), tracker=testDoc("Actor","scene","Bridge Tracker"),
        environment=testDoc("Actor","environment","Storm"), villain=testDoc("Actor","villain","Masked Opponent",false);
    const docs=[villain,map,tracker,environment];
    const groups=await campaignLinkGroups([...docs.map(doc=>doc.uuid),"Actor.Removed"], async uuid=>{
        if (uuid==="Actor.Removed") throw Error("deleted");
        return docs.find(doc=>doc.uuid===uuid);
    },[{id:"Player",isGM:false},{id:"GM",isGM:true}]);
    assert.deepEqual(groups.map(group=>group.label),["Foundry Scenes","Scene Actors","Environments","Villains","Unavailable"]);
    assert.equal(groups[3].entries[0].shareable,false);
    assert.equal(groups[4].entries[0].label,"Missing or unavailable link");
    assert.equal(campaignCategory(testDoc("JournalEntryPage","text","Notes")),"Journal Notes");
    assert.equal(campaignCanShareLink(map,[]),false);
    assert.equal(campaignCanShareLink(map,[{isGM:false}]),true);
    assert.equal(campaignCanShareLink(villain,[{isGM:false}]),false);
});

test("inline notation recognizes dice, Foundry links and images without interpreting raw HTML",()=>{
    const tokens=campaignTextTokens("Use [d10], @UUID[Actor.Bridge]{Bridge Tracker}, [Reference](https://example.com), ![Bridge](worlds/demo/map.webp).");
    assert.deepEqual(tokens.filter(t=>t.kind!=="text"),[
        {kind:"die",value:"d10"},{kind:"document",uuid:"Actor.Bridge",label:"Bridge Tracker"},
        {kind:"url",url:"https://example.com/",label:"Reference"},{kind:"image",url:"worlds/demo/map.webp",label:"Bridge"}
    ]);
    for (const url of ["javascript:alert","data:text/html,x","//outside.example/image","%2f%2foutside.example/image","../other/file","https://user:secret@example.com/a"]) {
        assert.equal(campaignMediaPath(url,true),null);
    }
    assert.equal(campaignTextTokens("<em>not markup</em>")[0].kind,"text");
    assert.equal(campaignTextTokens("[x](javascript:alert)")[0].kind,"text");
    assert.equal(campaignTextTokens("[d20]")[0].kind,"text");
});

test("Campaign Manager stores blocks in the actual Foundry data model", {skip:!root}, async()=>{
    const api=await import(pathToFileURL(join(root,"common/server.mjs")).href);
    const Model=campaignPageModel(api);
    const page=new Model({blocks:[
        {key:"abcdefghijklmnop",heading:"Opening",body:"Roll [d8]",links:["Scene.ponmlkjihgfedcba"]},
        {key:"ponmlkjihgfedcba",heading:"Interlude",body:"Private",links:[]}
    ]},{strict:true});
    const reopened=new Model(page.toObject(),{strict:true});
    assert.deepEqual(reopened.toObject(),page.toObject());
    assert.equal(reopened.blocks[0].body,"Roll [d8]");
    assert.deepEqual(new Model({}, {strict:true}).toObject(),{blocks:[]});
});

function captureCampaignSheet() {
    const hooks=new Map(), registrations=[];
    globalThis.Hooks={on:(key,fn)=>hooks.set(key,fn)};
    globalThis.CONFIG={JournalEntryPage:{dataModels:{},typeLabels:{}}};
    globalThis.CONST={DOCUMENT_OWNERSHIP_LEVELS:{NONE:0}};
    globalThis.game={user:{isGM:false},users:{get:()=>({isGM:false})}};
    globalThis.foundry={
        abstract:{TypeDataModel:class{}},data:{fields:{}},
        documents:{JournalEntryPage:class{}}, applications:{
            sheets:{journal:{JournalEntryPageHandlebarsSheet:class{static EDIT_PARTS={header:{template:"templates/journal/parts/page-header.hbs"},footer:{template:"templates/journal/parts/page-footer.hbs",classes:["journal-footer","flexrow"]}};}}},
            apps:{DocumentSheetConfig:{registerSheet:(...args)=>registrations.push(args)}}}
    };
    registerCampaignJournal();
    assert.deepEqual(registrations[0][3].types,[CAMPAIGN_PAGE_TYPE]);
    return {Sheet:registrations[0][2],hooks};
}

test("the native page registers and GM-only blocks are not prepared for player views", async()=>{
    const {Sheet,hooks}=captureCampaignSheet();
    const sheet=new Sheet();
    sheet.page={isOwner:true,system:{blocks:[{key:"private",body:"GM only"}]}};
    const context={};
    await sheet._prepareContentContext(context);
    assert.deepEqual(context.blocks,[]);
    assert.equal(context.canManage,false);
    assert.equal(hooks.get("preCreateJournalEntryPage")({type:CAMPAIGN_PAGE_TYPE},{},{},"Player"),false);
    let updates;
    game.users.get=()=>({isGM:true});
    hooks.get("preCreateJournalEntryPage")({type:CAMPAIGN_PAGE_TYPE,updateSource:x=>updates=x},{},{},"GM");
    assert.deepEqual(updates,{ownership:{default:0}});
    sheet.page.system.blocks=[{key:"one",heading:"Saved",body:"Saved body",links:["Actor.Saved"]}];
    const draft={dataset:{blockKey:"one"},querySelector:key=>({value:key==="[data-block-heading]"?"Draft title":"Draft notes"})};
    assert.deepEqual(sheet.readBlocks({querySelectorAll:()=>[draft]}),
        [{key:"one",heading:"Draft title",body:"Draft notes",links:["Actor.Saved"]}]);
});

test("Campaign editor Save submits and Close protects an unsaved draft", async()=>{
    const {Sheet}=captureCampaignSheet();
    const sheet=new Sheet();
    game.user.isGM=true;
    sheet.page={isOwner:true};
    const context={};
    sheet._prepareFooterContext(context);
    assert.deepEqual(context.buttons.map(({type,label,action})=>[type,label,action]),[
        ["submit","Save",undefined],["button","Close","closeCampaignEditor"]
    ]);
    let closes=0, prompts=0, confirm=false;
    foundry.applications.api={DialogV2:{confirm:async()=>{prompts++;return confirm;}}};
    const note={tagName:"TEXTAREA",value:"Draft",defaultValue:"Saved"};
    const heading={tagName:"SELECT",value:"1",options:[{value:"1",defaultSelected:false},{value:"2",defaultSelected:false}]};
    sheet.element={querySelectorAll:()=>[note,heading]};
    sheet.close=()=>{closes++;};
    await Sheet.DEFAULT_OPTIONS.actions.closeCampaignEditor.call(sheet);
    assert.equal(closes,0);
    assert.equal(prompts,1);
    confirm=true;
    await sheet.closeCampaignEditor();
    assert.equal(closes,1);
    note.value=note.defaultValue;
    await sheet.closeCampaignEditor();
    assert.equal(closes,2);
    assert.equal(prompts,2);
});

test("Campaign Manager view previews without activation, and only a GM can activate a linked world Scene",async()=>{
    const {Sheet,hooks}=captureCampaignSheet();
    const sheet=new Sheet();
    const uuid="Scene.Docks";
    sheet.page={isOwner:true,system:{blocks:[{links:[uuid]}]}};
    sheet.isView=true;
    game.user.isGM=true;
    let views=0, activations=0;
    const scene={uuid,documentName:"Scene",active:false,testUserPermission:()=>true,
        view:async()=>{views++;},activate:async()=>{activations++;scene.active=true;}};
    globalThis.fromUuid=async()=>scene;
    const activate={dataset:{foundrySceneActivate:uuid}};
    globalThis.document={querySelectorAll:()=>[activate]};
    const click=control=>sheet.onCampaignClick({target:{closest:()=>control},preventDefault(){},stopPropagation(){}});
    await click({dataset:{campaignOpen:uuid}});
    assert.deepEqual([views,activations],[1,0]);
    sheet.isView=false;
    await click(activate);
    assert.equal(activations,0);
    sheet.isView=true;
    await click(activate);
    assert.equal(activations,1);
    assert.equal(activate.textContent,"Active");
    hooks.get("updateScene")({uuid:"Scene.Elsewhere"},{active:true});
    assert.equal(activate.textContent,"Activate");
    assert.equal(activate.disabled,false);
    game.user.isGM=false;
    scene.active=false;
    await click(activate);
    assert.equal(activations,1);
});

test("actual Handlebars Campaign Manager template renders one category per block and excludes GM data from player markup",{skip:!root},async()=>{
    const require=createRequire(join(root,"package.json"));
    const hb=require("handlebars").create();
    const source=await readFile(new URL("../templates/sheets/campaign-journal.hbs",import.meta.url),"utf8");
    const render=hb.compile(source);
    const content={
        canManage:true,editBlocks:true,name:"Night on the Viaduct",campaignDice:CAMPAIGN_DICE,
        blocks:[{key:"opening",heading:"Opening: A Signal in the Storm",
            body:"A signal cuts across the tram platform. Roll [d8] to read the pattern.\n@UUID[Actor.example]{Masked Regent}",
            markup:'A signal cuts across the tram platform. Roll <span class="scrpg-polymath-die" data-die="d8">d8</span> to read the pattern.',
            groups:[
              {label:"Foundry Scenes",entries:[{uuid:"Scene.bridge",label:"Viaduct Map",available:true,shareable:true,foundryScene:true,activatable:true}]},
              {label:"Scene Actors",entries:[{uuid:"Actor.tracker",label:"Viaduct Showdown",available:true}]},
              {label:"Environments",entries:[{uuid:"Actor.storm",label:"The Rising Storm",available:true}]},
              {label:"Villains",entries:[{uuid:"Actor.example",label:"The Masked Regent",available:true}]}
            ]},{key:"fallout",heading:"Fallout",body:"The crowd remembers who helped.",markup:"The crowd remembers who helped.",
                groups:[{label:"Journal Notes",entries:[{uuid:"JournalEntry.gm",label:"Witness Notes",available:true}]}]}]
    };
    const gm=render(content), player=render({...content,canManage:false}), view=render({...content,editBlocks:false});
    assert.equal([...gm.matchAll(/data-campaign-drop/g)].length,2);
    assert.match(gm,/Foundry Scenes[\s\S]*Viaduct Map[\s\S]*Scene Actors[\s\S]*Viaduct Showdown[\s\S]*Environments[\s\S]*The Rising Storm/);
    assert.match(gm,/data-campaign-share="Scene.bridge"/);
    assert.doesNotMatch(gm,/data-campaign-share="Actor.example"/);
    assert.doesNotMatch(player,/Masked Regent|campaign-drop|Viaduct Map/);
    assert.match(view,/data-die="d8"/);
    assert.match(view,/data-foundry-scene-activate="Scene.bridge"/);
    assert.doesNotMatch(gm+player,/data-foundry-scene-activate=/);
    assert.doesNotMatch(view,/data-block-body|data-campaign-drop/);
    if (process.env.SCRPG_CAMPAIGN_PREVIEW) {
        const css=["hero-book-lettering.css","fonts/polymath/polymath.css","campaign-journal.css"]
            .map(file=>'<link rel="stylesheet" href="'+new URL("../dist/"+file,import.meta.url).href+'">').join("");
        for (const [kind,html] of [["edit",gm],["view",view]]) {
            await writeFile(process.env.SCRPG_CAMPAIGN_PREVIEW.replace(".html","-"+kind+".html"),'<!doctype html><meta charset="utf-8"><title>Campaign Manager</title>'+css+
                '<style>*{box-sizing:border-box}body{margin:0;background:#342b35;font:14px system-ui}main{width:min(96%,930px);margin:16px auto}textarea,button,input,select{font:inherit;padding:.23rem .35rem}</style><main>'+html+'</main>');
        }
    }
});

test("Campaign Manager retains black ink in Foundry's light and dark journal themes", {
    skip: !root || !process.env.SCRPG_CHROMIUM_PATH || !process.env.SCRPG_FOUNDRY_CSS,
    timeout: 20000
}, async () => {
    const require=createRequire(join(root,"package.json"));
    const render=require("handlebars").compile(await readFile(
        new URL("../templates/sheets/campaign-journal.hbs",import.meta.url),"utf8"));
    const context={canManage:true,name:"Campaign Test",campaignDice:CAMPAIGN_DICE,blocks:[
        {key:"one",heading:"",body:"Testing",markup:'Testing <a href="#">an inline link</a>',groups:[]}
    ]};
    const core=pathToFileURL(process.env.SCRPG_FOUNDRY_CSS).href;
    const styles=JSON.parse(await readFile(new URL("../system.json",import.meta.url),"utf8")).styles;
    const css=styles.map(file=>new URL("../"+file,import.meta.url).href);
    const {Sheet}=captureCampaignSheet();
    const {root:replaceRoot=false}=Sheet.VIEW_PARTS.content;
    const hb=require("handlebars").create();
    hb.registerHelper("localize",s=>s);
    hb.registerHelper("object",options=>options.hash);
    hb.registerHelper("concat",(...args)=>args.slice(0,-1).join(""));
    hb.registerHelper("formInput",(field,{hash})=>new hb.SafeString(field==="select"
        ? '<select><option>Level 1</option></select>'
        : field==="show" ? '<input type="checkbox" checked>' : '<input class="title" value="Opening">'));
    const [header,footer]=await Promise.all(["header","footer"].map(async key=>{
        const part=Sheet.EDIT_PARTS[key];
        const markup=hb.compile(await readFile(join(root,part.template),"utf8"))(key==="header"
            ? {fields:{name:"title",title:{fields:{level:"select",show:"show"}}}} : {buttons:[{type:"submit",label:"Save"},{type:"button",label:"Close",action:"closeCampaignEditor"}]});
        return markup.replace(/class="/,'class="'+part.classes.join(" ")+' ');
    }));
    const documentMarkup='<!doctype html><meta charset="utf-8">'+[core,...css]
        .map(href=>'<link rel="stylesheet" href="'+href+'">').join("")+
        '<body class="theme-dark">'+["dark","light"].map(theme=>
            '<main class="application sheet journal-entry scrpg-campaign-window themed theme-'+theme+'"><div class="window-content">'+header+
            [false,true].map(editBlocks=>'<article class="journal-entry-page" data-mode="'+(editBlocks?"edit":"view")+'"><div class="journal-page-shell">'+
                render({...context,editBlocks})+'</div></article>').join("")+footer+'</div></main>').join("")+
        '<output id="test-result">RUNNING</output><script>'+
        'window.addEventListener("load",()=>{const fail=[];'+
        // Native Foundry copies the children of a root part into the page sheet; the outer journal may remove the sheet class.
        'for(const shell of document.querySelectorAll("[data-mode=view] .journal-page-shell")){'+
        (replaceRoot?'shell.replaceChildren(...shell.firstElementChild.children);':'')+
        'shell.removeAttribute("class");if(!shell.querySelector(":scope > .scrpg-campaign-page")) fail.push("Lost the read-only styling wrapper");}'+
        'for(const elt of document.querySelectorAll('+
        '".scrpg-campaign-page :is(p,h2,h3,h4,label,input,textarea,select,button,a,.campaign-prose)")){'+
        'const style=getComputedStyle(elt);if([style.color,style.webkitTextFillColor].some(c=>c!=="rgb(0, 0, 0)")) fail.push(elt.tagName+":"+style.color+"/"+style.webkitTextFillColor);'+
        'if(elt.matches("input,textarea,button,select")){const rgb=style.backgroundColor.match(/\\d+/g)?.map(Number);'+
        'if(!rgb||rgb.length!==3||Math.min(...rgb)<118) fail.push(elt.tagName+" BG:"+style.backgroundColor);}'+
        '}for(const elt of document.querySelectorAll(".scrpg-campaign-editor-header :is(label,select,input),.scrpg-campaign-editor-footer button")){'+
        'if(getComputedStyle(elt).color!=="rgb(32, 32, 32)") fail.push("Editor ink "+elt.tagName+":"+getComputedStyle(elt).color);'+
        '}for(const footer of document.querySelectorAll(".scrpg-campaign-editor-footer")){'+
        'const [save,close]=footer.querySelectorAll("button");const a=save.getBoundingClientRect(),b=close.getBoundingClientRect(),f=footer.getBoundingClientRect();'+
        'if(save.type!=="submit"||close.type!=="button"||a.width>f.width/2||a.right>=b.left||Math.abs(f.right-b.right)>4) fail.push("Footer not compact and aligned");'+
        '}document.getElementById("test-result").textContent=fail.join("; ")||"OK";});</script>';
    const dir=await mkdtemp(join(tmpdir(),"scrpg-journal-contrast-"));
    try {
        const page=join(dir,"journal.html");
        await writeFile(page,documentMarkup);
        const {stdout}=await promisify(execFile)(process.env.SCRPG_CHROMIUM_PATH,
            ["--headless","--disable-gpu","--no-first-run","--dump-dom","--virtual-time-budget=5000",pathToFileURL(page).href],
            {timeout:14000});
        assert.equal(stdout.match(/<output id="test-result">([^<]*)/u)?.[1],"OK");
    } finally { await rm(dir,{recursive:true,force:true}); }
});