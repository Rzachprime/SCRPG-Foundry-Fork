import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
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
    const script=await readFile(new URL("../module/twist-logs.js",import.meta.url),"utf8");
    const driver=`import {registerTwistLogs} from '/log.js';
    const marker=document.querySelector('#result');
    const assert=(x,m)=>{if(!x)throw Error(m);};
    const hooks={};window.Hooks={on:(name,fn)=>{hooks[name]=fn}};
    const source={uuid:'Actor.existing',documentName:'Actor',type:'twist',name:'Bridge collapse',system:{category:'environment',severity:'major',description:'<strong>Original</strong><img onerror=alert(1)>',effect:'Hinder'},testUserPermission:()=>true};
    window.fromUuid=async uuid=>uuid===source.uuid?source:null;
    window.game={user:{isGM:true},users:[{isGM:true},{isGM:false}]};
    window.ui={notifications:{warn:e=>{window.error=String(e)}}};
    const updates=[],created=[];
    let count=0;
    const Actor={canUserCreate:()=>true,create:async input=>{created.push(input);return {...input,uuid:'Actor.new'}}};
    window.foundry={utils:{randomID:()=>String(++count)},documents:{Actor:{implementation:Actor}},applications:{api:{DialogV2:{input:async()=>({name:'Secret revealed',category:'story',severity:'minor',description:'New'})}},ux:{TextEditor:{implementation:{getDragEventData:()=>({uuid:source.uuid})}}}}};
    const flush=()=>new Promise(resolve=>setTimeout(resolve,10));
    const invoke=(sheet,form)=>hooks.renderActorSheet(sheet,[form]);
    const formFor=type=>{const form=document.createElement('form');form.className='scrpg-plan-sheet scrpg-'+type+'-plan';form.innerHTML='<header>Heading</header><section class=tracker>Existing overview</section>';document.body.append(form);return form;};
    function context(type,allowed=true){const sheet={isEditable:allowed,actor:{type,isOwner:allowed,testUserPermission:()=>false,system:{twistLog:[]},update:async data=>{updates.push(data);sheet.actor.system.twistLog=data['system.twistLog'];}}};return sheet;}
    try {
        registerTwistLogs();
        const sheet=context('scene'), form=formFor('scene');invoke(sheet,form);invoke(sheet,form);
        const tabs=form.querySelectorAll('[role=tab]');assert(tabs.length===2,'duplicate tabs');assert(tabs[1].textContent==='Twists That Have Occurred','scene label');
        tabs[0].dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}));
        const panel=form.querySelector('[data-twist-log-drop]');assert(!panel.hidden,'keyboard did not open log');
        panel.dispatchEvent(new Event('drop',{bubbles:true,cancelable:true}));await flush();assert(sheet.actor.system.twistLog.length===1,'drop did not save');
        source.system.description='Edited';form.remove();const refreshed=formFor('scene');invoke(sheet,refreshed);
        const log=refreshed.querySelector('[data-twist-log-drop]');assert(!log.hidden && log.textContent.includes('Original') && !log.querySelector('img'),'snapshot not preserved or image injected');
        [...log.querySelectorAll('button')].find(b=>b.textContent==='Add Twist…').click();await flush();
        assert(created.length===1&&created[0].type==='twist'&&sheet.actor.system.twistLog.length===2,'manual authoring failed');
        [...log.querySelectorAll('button')].find(b=>b.textContent==='Remove from log').click();await flush();
        assert(sheet.actor.system.twistLog.length===1&&sheet.actor.system.twistLog[0].uuid==='Actor.new','wrong row removed');
        const adventure=context('adventure',false), a=formFor('adventure');invoke(adventure,a);assert(a.querySelectorAll('[role=tab]')[1].textContent==='Current Events','adventure label');
        const readonly=a.querySelector('[data-twist-log-drop]');readonly.dispatchEvent(new Event('drop',{bubbles:true,cancelable:true}));await flush();
        assert(!readonly.querySelector('button')&&updates.length===3,'non-owner log changed');
        const challenge=context('challenge'), c=formFor('challenge');
        c.insertAdjacentHTML('beforeend','<div data-scrpg-twist-log></div>');invoke(challenge,c);
        const linked=c.querySelector('[data-scrpg-twist-log] [data-twist-log-drop]');
        assert(linked?.textContent.includes('Linked Twists')&&!c.querySelector('[role=tab]'),'challenge marker or label failed');
        linked.dispatchEvent(new Event('drop',{bubbles:true,cancelable:true}));await flush();
        linked.dispatchEvent(new Event('drop',{bubbles:true,cancelable:true}));await flush();
        assert(challenge.actor.system.twistLog.length===1&&updates.length===4,'challenge duplicate handling failed');
        const shared=context('scene'), sharedForm=formFor('scene');shared.actor.testUserPermission=user=>!user.isGM;invoke(shared,sharedForm);
        const sharedLog=sharedForm.querySelector('[data-twist-log-drop]');
        sharedLog.dispatchEvent(new Event('drop',{bubbles:true,cancelable:true}));await flush();
        assert(sharedLog.textContent.includes('read-only')&&!sharedLog.querySelector('button')&&updates.length===4,'shared log write not blocked');
        window.game.user.isGM=false;const playerForm=formFor('scene');invoke(context('scene'),playerForm);
        assert(!playerForm.querySelector('[data-twist-log-drop]'),'player received GM log');
        marker.textContent='TEST_OK';
    }catch(e){marker.textContent='FAIL '+e.message;}`;
    const server=createServer((req,res)=>{
        if(req.url==="/"){res.setHeader("Content-Type","text/html; charset=utf-8");return res.end('<p id="result">TEST_RUN</p><script type="module" src="/driver.js"></script>');}
        res.setHeader("Content-Type","text/javascript; charset=utf-8");res.end(req.url==="/driver.js"?driver:script);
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
