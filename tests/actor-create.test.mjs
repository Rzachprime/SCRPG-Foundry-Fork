import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {join} from "node:path";
import {test} from "node:test";
import {actorCreationGroups, registerActorCreationDialog} from "../module/actor-create.js";

const load = path => readFile(new URL("../"+path,import.meta.url),"utf8");
const english = JSON.parse(await load("lang/en.json"));
const manifest = JSON.parse(await load("system.json"));
const labels = english.TYPES.Actor;
const options = Object.keys(manifest.documentTypes.Actor).map(value=>({value, label:labels[value]}));
const templatePath = "systems/scrpg/templates/actor-create.hbs";

test("all Actor IDs have user-facing names and appear once in Create Actor", () => {
    assert.deepEqual(Object.keys(labels).sort(),options.map(option=>option.value).sort());
    assert.ok(options.every(option=>/^[A-Z]/.test(option.label) && option.label!==option.value));
    assert.equal(labels.scene,"Scene Sheet");
    assert.equal(labels.minionGroup,"Minion Control");
    assert.deepEqual(actorCreationGroups(options).map(group=>group.options.map(option=>option.value)), [
        ["hero","villain","singleMinion","lieutenant","sidekick","summon"],
        ["scene","environment","challenge","twist","adventure"],
        ["minionGroup","summonsRoster","minion"]
    ]);
    const filtered=[{value:"sidekick",label:"Sidekick"},{value:"custom",label:"Custom Actor"}];
    assert.deepEqual(actorCreationGroups(filtered).flatMap(group=>group.options),filtered);
});

test("Actor subclass delegates to the native dialog, keeping creation options and caller templates", async () => {
    class NativeActor {
        static async createDialog(...args) { return {receiver:this,args}; }
    }
    const config={Actor:{documentClass:NativeActor},Item:{documentClass:class NativeItem{}}};
    const helpers=new Map();
    registerActorCreationDialog(config,{registerHelper:(name,fn)=>helpers.set(name,fn)});
    const Actor=config.Actor.documentClass;
    const data={name:"New Minion",folder:"folder-1"};
    const operation={pack:"world.testing"};
    const original={position:{width:320},types:["sidekick","singleMinion"],context:{content:"Extra"}};
    const renderOptions={focus:false};
    const result=await Actor.createDialog(data,operation,original,renderOptions);
    assert.equal(result.receiver,Actor);
    assert.deepEqual(result.args,[data,operation,{...original,template:templatePath},renderOptions]);
    assert.equal(Actor.prototype instanceof NativeActor,true);
    assert.equal(config.Item.documentClass.name,"NativeItem");
    assert.equal(helpers.get("scrpgActorCreationGroups"),actorCreationGroups);
    assert.equal(original.template,undefined);
    const custom={...original,template:"other/custom-template.hbs"};
    assert.equal((await Actor.createDialog(data,operation,custom)).args[2],custom);
});

const root = process.env.FOUNDRY_APP_ROOT;
test("Create Actor markup groups actual type options while preserving selection and folders", {skip:!root},async()=>{
    const hb = createRequire(join(root,"package.json"))("handlebars").create();
    hb.registerHelper("localize",key=>english[key] ?? key);
    hb.registerHelper("scrpgActorCreationGroups",actorCreationGroups);
    hb.registerHelper("selectOptions",(choices,{hash})=>new hb.SafeString(choices.map(choice=>{
        const value=choice[hash.valueAttr ?? "value"], label=choice[hash.labelAttr ?? "label"];
        return '<option value="'+hb.escapeExpression(value)+'"'+(value===hash.selected?" selected":"")+'>'+hb.escapeExpression(label)+'</option>';
    }).join("")));
    const template = hb.compile(await load("templates/actor-create.hbs"));
    const html = template({hasTypes:true, types:options, type:"scene", name:"Test", hasFolders:true,
        folders:[{id:"Scenes",name:"Scene Actors"}], folder:"Scenes", content:"<p>Extra</p>"});
    assert.match(html, /<optgroup label="Characters">\s*<option value="hero">Hero<\/option>/);
    assert.match(html, /<optgroup label="Scene &amp; Adventure Tools">\s*<option value="scene" selected>Scene Sheet<\/option>/);
    assert.match(html, /<optgroup label="Rosters">\s*<option value="minionGroup">Minion Control<\/option>/);
    assert.match(html, /<select name="folder">\s*<option value="Scenes" selected>Scene Actors<\/option>/);
    assert.match(html, /<p>Extra<\/p>/);
    assert.equal((html.match(/<optgroup/g)??[]).length,3);
    const restricted = template({hasTypes:true, types:options.filter(option=>option.value==="sidekick"), type:"sidekick"});
    assert.equal((restricted.match(/<optgroup/g)??[]).length,1);
    assert.match(restricted, /<option value="sidekick" selected>Sidekick<\/option>/);
    assert.doesNotMatch(restricted, /Scene Sheet|Minion Control/);
});
