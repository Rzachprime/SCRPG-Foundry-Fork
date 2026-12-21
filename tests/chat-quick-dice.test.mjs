import assert from "node:assert/strict";
import {test} from "node:test";
import {rollChatDie,mountChatQuickDice,registerChatQuickDice} from "../module/chat-quick-dice.js";

function nativeBoundary(mode) {
    const calls=[];
    const session={
        user:{id:"player"}, users:new Map([["gm",{isGM:true}],["player",{isGM:false}]]),
        settings:{get:(scope,key)=>{assert.deepEqual([scope,key],["core","messageMode"]);return mode;}}
    };
    const ChatMessage={
        getSpeaker:()=>({actor:"Hero"}),
        create:async data=>{calls.push(["create",data]);return data;}
    };
    const prepare=async (data,options)=>{
        calls.push(["prepare",data,options]);
        return {...data,blind:mode==="blind",whisper:mode==="self" ? ["player"] : ["blind","gm"].includes(mode) ? ["gm"] : []};
    };
    const api={documents:{ChatMessage:{implementation:ChatMessage}},dice:{Roll:{create:formula=>{
        calls.push(["formula",formula]);return {toMessage:prepare};
    }}}};
    const config={ChatMessage:{modes:{public:{},blind:{},gm:{},self:{},ic:{},custom:{}}}};
    return {session,api,config,calls};
}

test("each supported quick die makes a bare native roll with one message and snapshots current v14 mode",async()=>{
    const specs=[["public",12,[],false],["gm",10,["gm"],false],["blind",8,["gm"],true],["self",6,["player"],false],["ic",4,[],false]];
    for (const [mode,faces,whisper,blind] of specs) {
        const fixture=nativeBoundary(mode);
        const data={speaker:{actor:"Hero"},flags:{scrpg:{comicChat:true}}};
        assert.deepEqual(await rollChatDie(faces,fixture),{...data,blind,whisper});
        assert.deepEqual(fixture.calls,[
            ["formula","1d"+faces],
            ["prepare",data,{messageMode:mode,create:false}],
            ["create",{...data,blind,whisper}]
        ]);
    }
});

test("unrecognized mode, absent recipients and unexpected blind flags never post",async()=>{
    for (const mode of [null,"blindroll","ooc","custom","constructor"]) {
        const fixture=nativeBoundary(mode);
        await assert.rejects(rollChatDie(12,fixture),/visibility/);
        assert.deepEqual(fixture.calls,[]);
    }
    const blind=nativeBoundary("blind");
    blind.session.users.delete("gm");
    await assert.rejects(rollChatDie(8,blind),/No chat message was posted/);
    const self=nativeBoundary("self");
    self.api.dice.Roll.create=()=>({toMessage:async()=>({whisper:["player","gm"],blind:false})});
    await assert.rejects(rollChatDie(6,self),/No chat message was posted/);
    const gm=nativeBoundary("gm");
    gm.api.dice.Roll.create=()=>({toMessage:async()=>({whisper:[],blind:false})});
    await assert.rejects(rollChatDie(6,gm),/No chat message was posted/);
    assert.ok([blind,self,gm].every(entry=>!entry.calls.some(([kind])=>kind==="create")));
    assert.equal(await rollChatDie(20,nativeBoundary("public")),null);
});

function element(tag) {
    const el={tag,children:[],listeners:{},dataset:{},attrs:{},
        get previousElementSibling() {return this.parentElement?.children[this.parentElement.children.indexOf(this)-1];},
        setAttribute(key,value){this.attrs[key]=value;},
        addEventListener(key,fn){this.listeners[key]=fn;},
        before(node){
            const parent=this.parentElement;
            node.remove();
            parent.children.splice(parent.children.indexOf(this),0,node);
            node.parentElement=parent;
        },
        append(node){node.remove();this.children.push(node);node.parentElement=this;},
        remove(){if(this.parentElement) this.parentElement.children.splice(this.parentElement.children.indexOf(this),1);this.parentElement=null;}
    };
    el.ownerDocument={createElement:element};
    return el;
}

test("native chat input hook mounts above the composer once and the same bar follows the popout and preserves the draft",async()=>{
    const composer=element("prose-mirror"),sidebar=element("form"),popout=element("form");
    composer.value="Still typing /whisper [GM]";
    sidebar.append(composer);
    const requested=[];
    const mount=()=>mountChatQuickDice(composer,async faces=>requested.push(faces));
    const bar=mount();
    assert.equal(mount(),bar);
    assert.deepEqual(sidebar.children,[bar,composer]);
    assert.deepEqual(bar.children.map(btn=>btn.children[0].dataset.die),["d12","d10","d8","d6","d4"]);
    assert.equal(bar.children[0].attrs["aria-label"],"Roll one d12");
    popout.append(composer);
    const prevHooks=globalThis.Hooks;
    globalThis.Hooks={on(name,listener){assert.equal(name,"renderChatInput");listener({},{"#chat-message":composer});}};
    try { registerChatQuickDice(); } finally {globalThis.Hooks=prevHooks;}
    assert.deepEqual(popout.children,[bar,composer]);
    assert.equal(sidebar.children.length,0);
    bar.children[0].listeners.click();
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(requested,[12]);
    assert.equal(composer.value,"Still typing /whisper [GM]");
});
