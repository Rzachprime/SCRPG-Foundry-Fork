import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { appendTwist, removeTwist, twistSnapshot, TWIST_LOG_LIMIT } from "../module/twist-logs.js";

test("snapshot stays independent, repeated occurrences get distinct identities",()=>{
    const source={uuid:"Actor.a",name:"Twist",system:{category:"scene",severity:"minor",description:"Original"}};
    const one=twistSnapshot(source,"one");
    source.name="Renamed";source.system.description="Edited";
    const two=twistSnapshot(source,"two");
    const rows=appendTwist(appendTwist([],one),two);
    assert.equal(rows[0].name,"Twist");assert.equal(rows[0].description,"Original");assert.equal(rows[0].uuid,rows[1].uuid);
    assert.deepEqual(removeTwist(rows,"one"),[two]);assert.equal(removeTwist(rows,"none"),null);
    assert.equal(appendTwist(rows,one),null);
    assert.equal(appendTwist(Array(TWIST_LOG_LIMIT).fill(one),two),null);
    assert.equal(twistSnapshot({name:"Invalid",system:{category:"other",severity:"minor"}},"x"),null);
});

test("renderActorSheet opens both tabs, logs dropped and manually created Actors, and removes only the snapshot",{
    skip:!process.env.SCRPG_CHROMIUM_PATH,timeout:20000
},async()=>{
    const manifest=JSON.parse(await readFile(new URL("../system.json",import.meta.url),"utf8"));
    const nativeCSS=process.env.FOUNDRY_APP_ROOT
        ? await readFile(join(process.env.FOUNDRY_APP_ROOT,"public","css","foundry2.css"),"utf8") : "";
    const css=[nativeCSS,...await Promise.all(manifest.styles.map(path=>readFile(new URL("../"+path,import.meta.url),"utf8")))].join("\n");
    const script=await readFile(new URL("../module/twist-logs.js",import.meta.url),"utf8");
    const modules=Object.fromEntries(await Promise.all(["adventure-gm-notes.js","campaign-journal.js","linked-foundry-scenes.js"].map(async name=>["/"+name,await readFile(new URL("../module/"+name,import.meta.url),"utf8")])));
    const driver=`import {registerTwistLogs} from '/log.js';
    const marker=document.querySelector('#result');
    const assert=(x,m)=>{if(!x)throw Error(m);};
    const hooks={};window.Hooks={on:(name,fn)=>{hooks[name]=fn}};
    let opens=0;
    const source={uuid:'Actor.existing',documentName:'Actor',type:'twist',name:'Bridge collapse',sheet:{render(){opens++;}},system:{category:'environment',severity:'major',description:'<strong>Original</strong><img onerror=alert(1)>',effect:'Hinder'},testUserPermission:()=>true};
    window.fromUuid=async uuid=>uuid===source.uuid?source:null;
    window.game={world:{id:'playtest'},user:{isGM:true,can:()=>true},users:[{isGM:true},{isGM:false}],journal:[],folders:[{id:'TwistFolder',name:'Twists',type:'Actor'}]};
    window.ui={notifications:{warn:e=>{window.error=String(e)}}};
    const updates=[],created=[],uploads=[],directories=[];
    let count=0;
    const Actor={canUserCreate:()=>true,create:async input=>{created.push(input);return {...input,uuid:'Actor.new'}}};
    const Journal={canUserCreate:()=>true,create:async input=>{const doc={...input,id:'journal-'+(++count),isOwner:true,testUserPermission:u=>u.isGM};doc.pages=(input.pages??[]).map(page=>({...page,testUserPermission:u=>u.isGM,update:async changes=>{doc.pages[0].text.content=changes['text.content'];}}));doc.createEmbeddedDocuments=async(type,entries)=>entries.map(entry=>{const page={...entry,isOwner:true,testUserPermission:u=>u.isGM,delete:async()=>{doc.pages=doc.pages.filter(p=>p!==page);return page;}};doc.pages.push(page);return page;});game.journal.push(doc);return doc;}};
    window.foundry={utils:{randomID:()=>String(++count)},documents:{Actor:{implementation:Actor},JournalEntry:{implementation:Journal}},applications:{api:{DialogV2:{input:async()=>({name:'Secret revealed',category:'story',severity:'minor',description:'New'})}},ux:{TextEditor:{implementation:{getDragEventData:()=>({uuid:source.uuid})}}}}};
    window.CONST={SORT_INTEGER_DENSITY:100000};
    let picked=null, opened=null, dragData={uuid:source.uuid};
    const NativePicker=class{constructor(options){this.options=options;}async browse(){if(picked)this.options.callback(picked);}static async browse(_source,dir){if(!directories.includes(dir))throw Error("not found");return {target:dir};}static async createDirectory(_source,dir){directories.push(dir);}static async upload(_source,dir,file){uploads.push({dir,file});return {path:dir+"/"+file.name};}};
    foundry.applications.apps={FilePicker:{implementation:NativePicker},ImagePopout:class{constructor(opts){opened=opts.src;}async render(){}}};
    foundry.applications.ux.TextEditor.implementation.getDragEventData=()=>dragData;
    const flush=()=>new Promise(resolve=>setTimeout(resolve,10));
    const invoke=(sheet,form)=>hooks.renderActorSheet(sheet,[form]);
    const formFor=type=>{const form=document.createElement('form');form.className='scrpg-plan-sheet scrpg-'+type+'-plan';form.innerHTML='<header>Heading</header><section class=tracker>Existing overview</section>';const app=document.createElement('article');app.className='SCRPG sheet actor';app.append(form);document.body.append(app);return form;};
    function context(type,allowed=true){const sheet={isEditable:allowed,actor:{type,id:String(++count),uuid:"Actor."+count,name:"Test Scene",isOwner:allowed,testUserPermission:()=>false,system:{twistLog:[]},update:async data=>{updates.push(data);sheet.actor.system.twistLog=data['system.twistLog'];}}};return sheet;}
    try {
        registerTwistLogs();
        const sheet=context('scene'), form=formFor('scene');invoke(sheet,form);invoke(sheet,form);
        const tabs=form.querySelectorAll('[role=tab]');assert(tabs.length===2,'duplicate tabs');assert(tabs[1].textContent==='Notes','scene label');
        form.style.height="660px";
        form.querySelector('.tracker').style.minHeight="420px";
        const navigation=form.querySelector('.scrpg-actor-tabs');
        assert(navigation===tabs[0].parentElement,'Scene misses the shared Actor navigation');
        const position=()=>JSON.stringify(tabs[0].getBoundingClientRect().toJSON());
        const overviewPosition=position();
        tabs[0].dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}));
        assert(position()===overviewPosition,'Scene navigation shifted or resized after switching panes');
        for (const [sheetClass,controls] of [
            ['scrpg-plan-sheet scrpg-environment-plan','<a class="item active">Overview</a><a class="item">GM Notes</a>'],
            ['scrpg-challenge-book','<button aria-pressed="true">Challenge</button><button aria-pressed="false">Guidelines</button>']
        ]) {
            const profile=formFor('fixture');profile.className=sheetClass;
            profile.innerHTML='<header>Heading</header><nav class="scrpg-actor-tabs sheet-tabs tabs box-border">'+controls+'</nav><section>Page</section>';
            const [active,inactive]=profile.querySelector('nav').children;
            assert(getComputedStyle(active).backgroundColor==='rgba(0, 0, 0, 0)' &&
                getComputedStyle(active).textDecorationLine.includes('underline') &&
                getComputedStyle(active).color===getComputedStyle(inactive).color,
                'Manifest cascade overrode shared active tab style: '+sheetClass);
            assert(Math.abs(active.offsetWidth-inactive.offsetWidth)<=1 && active.offsetHeight===inactive.offsetHeight,
                'Manifest cascade broke equal shared tabs: '+sheetClass);
            profile.parentElement.remove();
        }
        const panel=form.querySelector('[data-twist-log-drop]');assert(!panel.hidden && panel.textContent.includes('Twists That Have Occurred'),'keyboard did not open Notes with Twist history');
        panel.dispatchEvent(new Event('drop',{bubbles:true,cancelable:true}));await flush();assert(sheet.actor.system.twistLog.length===1,'drop did not save');
        source.system.description='Edited';form.remove();const refreshed=formFor('scene');invoke(sheet,refreshed);
        const log=refreshed.querySelector('[data-twist-log-drop]');await flush();assert(!log.hidden && log.textContent.includes('Original') && !log.querySelector('img'),'snapshot not preserved or image injected');
        log.querySelector('[aria-label="Add Twist"]').click();await flush();
        assert(created.length===1&&created[0].type==='twist'&&created[0].folder==='TwistFolder'&&created[0].ownership.default===0&&sheet.actor.system.twistLog.length===2,'manual authoring failed');
        [...log.querySelectorAll('button')].find(b=>b.textContent==='Remove from log').click();await flush();
        assert(sheet.actor.system.twistLog.length===1&&sheet.actor.system.twistLog[0].uuid==='Actor.new','wrong row removed');
        const adventure=context('adventure',false), a=formFor('adventure');invoke(adventure,a);assert(a.querySelectorAll('[role=tab]')[1].textContent==='GM Notes','adventure label');
        const readonly=a.querySelector('[data-twist-log-drop]');readonly.dispatchEvent(new Event('drop',{bubbles:true,cancelable:true}));await flush();
        assert(!readonly.querySelector('button')&&updates.length===3,'non-owner log changed');
        const challenge=context('challenge'), c=formFor('challenge');
        c.insertAdjacentHTML('beforeend','<div data-scrpg-twist-log></div>');invoke(challenge,c);
        const linked=c.querySelector('[data-scrpg-twist-log] [data-twist-log-drop]');
        assert(linked?.textContent.includes('Twists')&&linked.querySelector('[aria-label="Add Twist"]').textContent==='+'&&!c.querySelector('[role=tab]'),'challenge marker or label failed');
        linked.dispatchEvent(new Event('drop',{bubbles:true,cancelable:true}));await flush();
        linked.dispatchEvent(new Event('drop',{bubbles:true,cancelable:true}));await flush();
        assert(challenge.actor.system.twistLog.length===1&&updates.length===4,'challenge duplicate handling failed');
        linked.querySelector('[aria-label="Add Twist"]').click();await flush();
        assert(challenge.actor.system.twistLog.length===2&&updates.length===5&&created.length===2&&created[1].folder==='TwistFolder','challenge plus did not create and link world Twist');
        const shared=context('scene'), sharedForm=formFor('scene');shared.actor.testUserPermission=user=>!user.isGM;invoke(shared,sharedForm);
        const sharedLog=sharedForm.querySelector('[data-twist-log-drop]');
        sharedLog.dispatchEvent(new Event('drop',{bubbles:true,cancelable:true}));await flush();
        assert(sharedLog.textContent.includes('read-only')&&!sharedLog.querySelector('[aria-label="Add Twist"]')&&updates.length===5,'shared log write not blocked');
        const notes=sharedLog.querySelector('textarea');notes.value='First line\\nSecond <line>';notes.dispatchEvent(new Event('input'));
        [...sharedLog.querySelectorAll('button')].find(b=>b.textContent==='Save GM Notes').click();await flush();
        assert(updates.length===5&&game.journal.length===1,'notes were written to shared Actor');
        const journal=game.journal[0];assert(journal.ownership.default===0&&journal.flags.scrpg.sceneGmNotesActorUuid===shared.actor.uuid,'journal not privately linked');
        assert(journal.pages[0].text.content.includes('&lt;line&gt;'),'notes not safely escaped');
        sharedForm.remove();const savedForm=formFor('scene');invoke(shared,savedForm);
        assert(savedForm.querySelector('textarea').value===notes.value,'multiline notes not restored');
        journal.pages[0].text.content='<pre>Other GM changed notes</pre>';
        [...savedForm.querySelectorAll('button')].find(b=>b.textContent==='Save GM Notes').click();await flush();
        assert(savedForm.textContent.includes('changed elsewhere')&&journal.pages[0].text.content.includes('Other GM'),'concurrent edit overwritten');
        journal.testUserPermission=()=>true;savedForm.remove();const compromised=formFor('scene');invoke(shared,compromised);
        assert(!compromised.querySelector('textarea')&&compromised.textContent.includes('Make it private'),'shared Journal exposed drafting');
        const missing=formFor('scene');invoke(sheet,missing);await flush();
        assert(missing.textContent.includes('preserved snapshot shown'),'missing source fallback not shown');
        const adventureSheet=context('adventure'), adv=formFor('adventure');invoke(adventureSheet,adv);
        adv.querySelectorAll('[role=tab]')[1].click();
        const gmNotes=adv.querySelector('[data-adventure-gm-notes]');
        const press=(root,text)=>[...root.querySelectorAll('button')].find(b=>b.textContent===text).click();
        foundry.applications.api.DialogV2.input=async()=>({title:'After the bridge',note:'Clue <hidden>'});
        press(gmNotes,'+ Note');await flush();
        const advJournal=game.journal.at(-1);
        assert(advJournal.flags.scrpg.adventureGmNotesActorUuid===adventureSheet.actor.uuid&&advJournal.ownership.default===0&&advJournal.pages[0].text.content.includes('&lt;hidden&gt;'),'Adventure note did not remain private and escaped');
        const drop=gmNotes.querySelector('[data-adventure-art-drop]');
        const sendDrop=(files=[])=>{const ev=new Event('drop',{cancelable:true,bubbles:true});Object.defineProperty(ev,'dataTransfer',{value:{files}});drop.dispatchEvent(ev);};
        sendDrop([new File(['image bytes'],'Bridge.png',{type:'image/png'})]);await flush();
        assert(uploads.length===1&&uploads[0].dir==='worlds/playtest/scrpg-adventure-art/'+adventureSheet.actor.id&&directories.length===2,'local artwork was not put in the adventure folder');
        assert(advJournal.pages[1].type==='image'&&gmNotes.querySelector('img'),'uploaded artwork missing');
        gmNotes.querySelector('[aria-label="Open Bridge"]').click();assert(opened===advJournal.pages[1].src,'art preview missing');
        dragData={type:'Tile',fromFilePicker:true,texture:{src:'worlds/playtest/another.webp'}};
        sendDrop();await flush();
        assert(advJournal.pages.length===3&&uploads.length===1,'Foundry image was not linked');
        adv.remove();const reopened=formFor('adventure');invoke(adventureSheet,reopened);
        assert(reopened.querySelector('[data-adventure-gm-notes]').textContent.includes('Clue <hidden>')&&reopened.querySelectorAll('[data-adventure-gm-notes] img').length===2,'reopened Adventure lost notes or artwork');
        const before=adventureSheet.actor.system.twistLog.length;
        dragData={uuid:source.uuid};
        reopened.querySelector('[data-twist-log-drop]').dispatchEvent(new Event('drop',{bubbles:true,cancelable:true}));await flush();
        assert(adventureSheet.actor.system.twistLog.length===before+1,'Twists no longer work from GM Notes');
        window.game.user.isGM=false;
        const playerAdventure=formFor('adventure');invoke(adventureSheet,playerAdventure);
        assert(!playerAdventure.querySelector('[data-adventure-gm-notes]'),'player received private Adventure notes');
        const playerForm=formFor('scene');invoke(context('scene'),playerForm);
        assert(!playerForm.querySelector('[data-twist-log-drop]'),'player received GM log');
        marker.textContent='TEST_OK';
    }catch(e){marker.textContent='FAIL '+e.message;}`;
    const server=createServer((req,res)=>{
        if(req.url==="/"){res.setHeader("Content-Type","text/html; charset=utf-8");return res.end('<style>'+css+'</style><p id="result">TEST_RUN</p><script type="module" src="/driver.js"></script>');}
        res.setHeader("Content-Type","text/javascript; charset=utf-8");res.end(req.url==="/driver.js"?driver:modules[req.url] ?? script);
    });
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    try {
        const child=spawn(process.env.SCRPG_CHROMIUM_PATH,["--headless","--disable-gpu","--no-first-run","--dump-dom","--virtual-time-budget=2500",`http://127.0.0.1:${server.address().port}`],{windowsHide:true});
        let stdout="";
        child.stdout.setEncoding("utf8").on("data",chunk=>stdout+=chunk);
        await new Promise((resolve,reject)=>{child.on("error",reject);child.on("close",code=>code===0?resolve():reject(Error(`Browser exited ${code}`)));});
        assert.equal(stdout.match(/<p id="result">([^<]*)/)?.[1],"TEST_OK");
    } finally {server.close();}
});
