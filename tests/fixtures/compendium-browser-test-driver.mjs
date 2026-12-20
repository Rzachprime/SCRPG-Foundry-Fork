import {registerCompendiumBrowser} from "/module/compendium-browser.js";
const say = value => document.querySelector("#test-result").textContent = value;
const check = (condition,message) => {if (!condition) throw new Error(message);};
const flush = () => new Promise(resolve=>setTimeout(resolve,0));
let lastRender, opened;
const callbacks = new Map();

class ApplicationV2 {}
function templateMixin(Base) {
    return class extends Base {
        async _onRender() {}
        async _onClose() {}
        render() {
            lastRender = (async()=>{
                this.element = document.createElement("section");
                this.element.innerHTML = await (await fetch("/templates/apps/compendium-browser.hbs")).text();
                document.body.append(this.element);
                await this._onRender({}, {});
                return this;
            })();
            return lastRender;
        }
    };
}

const documents = Array.from({length:52},(_,i)=>({
    _id: String(i).padStart(16,"0"), name: "Power "+i,
    type: "power", flags:{scrpg:{source:"Core Rulebook",page:100+i}}
}));
documents.push({_id:"0000000000000100",name:"Climactic Finish",type:"ability",
    img:"modules/scrpg-private-library/ability-icons/r01-c01.png",flags:{scrpg:{source:"The Guise Book",page:37}},system:{aux:"red",type:"A"}});
const pack = {
    visible:true, collection:"world.test", documentName:"Item", title:"Test",
    metadata:{}, getIndex:async()=>new Map(documents.map(r=>[r._id,r])),
    getUuid:id=>"Compendium.world.test.Item."+id,
    getDocument:async id=>({
        name:documents.find(x=>x._id===id)?.name,
        testUserPermission:()=>true, sheet:{render(force){opened={id,force};}}
    })
};
const supplemental = documents.pop();
const supplement = {...pack, collection:"world.supplement", title:"Hero Abilities",
    folder:{name:"Sample Supplement",folder:{name:"Supplemental Material",folder:{name:"Heroes"}}},
    getIndex:async()=>new Map([[supplemental._id,supplemental]]),
    getUuid:id=>"Compendium.world.supplement.Item."+id
};
const hiddenPack = {...pack, visible:false, collection:"world.secret", getIndex:async()=>{
    say("TEST_FAILED hidden index accessed");
    throw new Error("Hidden pack accessed");
}};
globalThis.Hooks = {on:(name,callback)=>callbacks.set(name,callback)};
globalThis.foundry = {applications:{api:{ApplicationV2,HandlebarsApplicationMixin:templateMixin}}};
globalThis.game = {packs:new Map([[pack.collection,pack],[supplement.collection,supplement],[hiddenPack.collection,hiddenPack]]),modules:new Map(),
    system:{},keybindings:{register(){}},user:{isGM:false}};
globalThis.ui = {notifications:{warn(){}}};
try {
    registerCompendiumBrowser();
    const root = document.querySelector("aside");
    const hook = callbacks.get("renderCompendiumDirectory");
    hook(null, root);
    hook(null, root);
    check(root.querySelectorAll("[data-scrpg-compendium-browser]").length===1,"launch button is missing or duplicate");
    root.querySelector("button").click();
    const app = await lastRender;
    await flush();
    const $ = query=>app.element.querySelector(query);
    const rows = ()=>[...app.element.querySelectorAll("tbody tr")];
    check(rows().length===50,"page did not cap the number of rows");
    $('[data-browser-command="next"]').click();
    check(rows().length===3,"page two did not show the remaining results");
    const folder = $('select[name="supplement"]');
    check(!folder.closest("label").hidden && folder.querySelector("optgroup").label==="Supplements","supplement folder missing");
    folder.value="Sample Supplement";
    folder.dispatchEvent(new Event("change"));
    check(rows().length===1 && rows()[0].textContent.includes("Supplements / Sample Supplement / Hero Abilities"),"folder did not isolate the supplement with breadcrumb");
    $('[data-browser-command="reset"]').click();
    const zone = $('select[name="zone"]');
    zone.value="Red";
    zone.dispatchEvent(new Event("change"));
    check(rows().length===1 && rows()[0].textContent.includes("Climactic Finish"),"zone search did not find correct entry");
    const source=$('select[name="source"]');
    source.value="Core Rulebook";
    source.dispatchEvent(new Event("change"));
    check(rows().length===0,"source and zone filters did not combine");
    $('[data-browser-command="reset"]').click();
    const query=$('input[name="query"]');
    query.value="climactic";
    query.dispatchEvent(new Event("input"));
    const entry=$("tbody button");
    check(entry?.textContent==="Climactic Finish","clear + name search did not find ability");
    check(entry.querySelector("img")?.getAttribute("src")?.endsWith("/r01-c01.png"),"Item thumbnail absent");
    const dt=new DataTransfer();
    entry.dispatchEvent(new DragEvent("dragstart",{bubbles:true,cancelable:true,dataTransfer:dt}));
    const payload=JSON.parse(dt.getData("text/plain"));
    check(payload.type==="Item" && payload.uuid.endsWith(".0000000000000100"),"native drag data is incorrect");
    entry.click();
    await flush();
    check(opened?.id==="0000000000000100" && opened.force===true,"legacy sheet entry did not open");
    supplement.visible=false;
    opened=null;
    entry.click();
    await flush();
    check(opened===null,"removed permission still let the user open the entry");
    query.dispatchEvent(new Event("input"));
    check(rows().length===0,"removed permission still showed rows after filter");
    say("TEST_OK");
} catch (error) { say("TEST_FAILED "+error.message); }
