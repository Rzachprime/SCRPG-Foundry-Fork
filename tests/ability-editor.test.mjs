import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { wireAbilityEditor } from "../module/sheets/ability-editor.js";
import { traitBindingTags } from "../module/ability-bindings.js";

const root = process.env.FOUNDRY_APP_ROOT;
const chrome = process.env.SCRPG_TEST_CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";

test("insert uses a native ProseMirror transaction at selection and exposes bindable text", {skip: !root}, () => {
    const require = createRequire(join(root,"package.json"));
    const { EditorState, TextSelection, Plugin } = require("prosemirror-state");
    const { Schema } = require("prosemirror-model");
    const schema = new Schema({nodes: {doc:{content:"paragraph+"},paragraph:{content:"text*"},text:{}}});
    const doc = schema.node("doc", null, [schema.node("paragraph", null, schema.text("Use here for d8."))]);
    let state = EditorState.create({doc,selection:TextSelection.create(doc,5,9)});
    let focused = false, sourceMode = false, owner = true;
    class Element extends EventTarget {}
    const editor = new Element();
    editor.querySelector = () => sourceMode ? {} : null;
    const button = new Element();
    button.dataset = {abilityTag:"Power/Quality"};
    wireAbilityEditor(editor,{querySelectorAll:()=>[button]},()=>owner,Plugin);
    assert.equal(button.disabled,true);
    const config = new Event("plugins");
    config.plugins = {};
    editor.dispatchEvent(config);
    const view = {dom:{isConnected:true},editable:true,get state(){return state;},
        dispatch(tr){state=state.apply(tr);}, focus(){focused=true;} };
    const lifecycle = config.plugins.scrpgAbilityTags.spec.view(view);
    assert.equal(button.disabled,false);
    sourceMode = true;
    button.dispatchEvent(new Event("click"));
    assert.equal(state.doc.textContent,"Use here for d8.");
    sourceMode = false;
    button.dispatchEvent(new Event("click"));
    assert.equal(state.doc.textContent,"Use [Power/Quality] for d8.");
    assert.deepEqual(traitBindingTags(state.doc.textContent).map(tag=>tag.kind),["either"]);
    assert.equal(focused,true);
    owner = false;
    button.dispatchEvent(new Event("click"));
    assert.equal(state.doc.textContent,"Use [Power/Quality] for d8.");
    lifecycle.destroy();
    assert.equal(button.disabled,true);
});

test("read-only rendering decorates a standalone die once across saves without rewriting editable HTML", {skip: !existsSync(chrome)}, () => {
    const tmp = mkdtempSync(join(tmpdir(),"scrpg-authored-dice-"));
    try {
        const source = readFileSync(new URL("../module/sheets/inline-dice.js",import.meta.url),"utf8").replace("export function","function");
        const path = join(tmp,"editor-test.html");
        writeFileSync(path,`<div id="preview"></div><div id="proof">FAIL</div><script>${source}
            const sourceHTML='<p data-example="d12">D8 beside [[/roll d8]] @UUID[Item.d8]{d8} <a data-uuid="Item.d8">d8</a> <code>d8</code> 2d6 <span contenteditable="true">d4</span></p>';
            const root=document.querySelector('#preview');
            let stored=sourceHTML;
            for(let i=0;i<2;i++){
                root.innerHTML=stored;
                decorateInlineDice(root);
                decorateInlineDice(root);
                if(root.querySelectorAll(".scrpg-inline-die").length!==1 || root.querySelector(".scrpg-inline-die").dataset.die!=="d8" ||
                    root.querySelector("a").textContent!=="d8" || root.querySelector("code").textContent!=="d8" ||
                    root.querySelector("p").dataset.example!=="d12" || !root.textContent.includes("[[/roll d8]] @UUID[Item.d8]{d8}") ||
                    !root.textContent.includes("2d6") || stored!==sourceHTML) throw Error("unsafe or duplicated styling");
            }
            document.querySelector("#proof").textContent="PASS";
        </script>`);
        const result = execFileSync(chrome,["--headless=new","--disable-gpu","--no-first-run","--user-data-dir="+join(tmp,"profile"),"--dump-dom",pathToFileURL(path).href],
            {encoding:"utf8",timeout:20000,stdio:["ignore","pipe","ignore"]});
        assert.match(result,/<div id="proof">PASS<\/div>/);
    } finally {
        rmSync(tmp,{recursive:true,force:true,maxRetries:4,retryDelay:150});
    }
});

test("owned ability shows its bindings and editor tools without exposing raw text to read-only users", {skip: !root}, () => {
    const require = createRequire(join(root,"package.json"));
    const hb = require("handlebars").create();
    hb.registerHelper({eq:(a,b)=>a===b, color:()=>"green", localize:key=>key,
        selectOptions:()=>"", scrpgSelected:()=>""});
    const render = hb.compile(readFileSync(new URL("../templates/sheets/ability-sheet.hbs",import.meta.url),"utf8"));
    const item = {name:"Test", uuid:"Actor.Hero.Item.Ability", actor:{type:"hero"},
        system:{type:"A",aux:"green",icon:{},gameText:"<p>Use [Power] at d8.</p>"}};
    const inputs={item,editable:true,traitBindings:[{label:"Power",trait:"Fire"}],
        enrichedAbilityGameText:"<p>Use [Power] at d8.</p>",config:{}};
    const editable=render(inputs);
    assert.match(editable,/\[Power\]: Fire/);
    assert.match(editable,/data-rebind-ability/);
    assert.equal([...editable.matchAll(/data-ability-tag=/g)].length,3);
    assert.match(editable,/value="&lt;p&gt;Use \[Power\] at d8\.&lt;\/p&gt;"/);
    const readOnly=render({...inputs,editable:false});
    assert.match(readOnly,/\[Power\]: Fire/);
    assert.doesNotMatch(readOnly,/data-rebind-ability|data-ability-tag=|value="&lt;p&gt;Use/);
});
