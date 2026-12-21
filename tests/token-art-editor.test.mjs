import test from 'node:test';
import assert from 'node:assert/strict';
import {cropRect, registerTokenArtEditor} from '../module/token-art-editor.js';
test('cover geometry and pan/zoom',()=>{
 assert.deepEqual(cropRect(1024,512),[-256,0,1024,512]);
 assert.deepEqual(cropRect(512,1024),[0,-256,512,1024]);
 assert.deepEqual(cropRect(512,512,2,.5,-.5),[0,-512,1024,1024]);
});
test('native render entry inserts only for owned base actors with portrait',()=>{
 let callback, inserted=0;
 globalThis.Hooks={on:(name,fn)=>{assert.equal(name,'renderActorSheet');callback=fn;}};
 globalThis.document={createElement:()=>({dataset:{},setAttribute(){},addEventListener(){}})};
 const root={querySelector:selector=>selector==='[data-token-art-editor]'?null:{insertAdjacentElement:()=>inserted++}};
 registerTokenArtEditor();
 callback({actor:{isOwner:true}},root);assert.equal(inserted,1);
 callback({actor:{isOwner:false}},root);callback({actor:{isOwner:true,isToken:true}},root);assert.equal(inserted,1);
});
test('product NPC entry is a sibling of its interactive portrait button',()=>{
 let callback, inserted;
 globalThis.Hooks={on:(_,fn)=>{callback=fn;}};
 globalThis.document={createElement:()=>({dataset:{},setAttribute(){},addEventListener(){}})};
 const portraitButton={insertAdjacentElement:(position,button)=>{inserted={position,button};}};
 const root={querySelector:selector=>selector==='button.npc-product-art-preview'?portraitButton:null};
 registerTokenArtEditor();callback({actor:{isOwner:true}},root);
 assert.equal(inserted.position,'afterend');assert.equal(inserted.button.textContent,'Token Art');
});

test('Environment Token Art button is in GM Notes and not on the overview portrait',()=>{
 let callback, tool, placed=false;
 globalThis.Hooks={on:(_,fn)=>{callback=fn;}};
 globalThis.document={createElement:()=>({dataset:{},setAttribute(){},addEventListener(){}})};
 const mounts={"[data-environment-art-tools]":{append:button=>{tool=button;}},
     'img[data-edit="img"], .npc-portrait img, img.npc-portrait':{insertAdjacentElement:()=>{placed=true;}}};
 const root={querySelector:selector=>mounts[selector]};
 registerTokenArtEditor();callback({actor:{type:"environment",isOwner:true}},root);
 assert.equal(tool.textContent,"Token Art");assert.equal(placed,false);
});

test("Villain Token Art mounts only on Setup and Notes, not next to a Dossier portrait",()=>{
 let callback, tool;
 globalThis.Hooks={on:(_,fn)=>{callback=fn;}};
 globalThis.document={createElement:()=>({dataset:{},setAttribute(){},addEventListener(){}})};
 const actor={type:"villain",isOwner:true};
 const portrait={insertAdjacentElement(){assert.fail("Dossier portrait must not mount Token Art");}};
 registerTokenArtEditor();
 callback({actor},{querySelector:selector=>selector.startsWith("img") ? portrait : null});
 assert.equal(tool,undefined);
 callback({actor},{querySelector:selector=>selector==="[data-villain-art-tools]" ? {append:button=>{tool=button;}} : null});
 assert.equal(tool.textContent,"Token Art");
});
