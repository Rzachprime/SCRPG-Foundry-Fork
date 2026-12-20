import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

const chrome = process.env.SCRPG_TEST_CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";

test("rendered ability and posted text resolve only valid live trait IDs, leaving editable text intact", {skip: !existsSync(chrome)}, () => {
    const tmp = mkdtempSync(join(tmpdir(),"scrpg-ability-text-"));
    try {
        const scripts = ["module/ability-bindings.js","module/sheets/inline-dice.js","module/sheets/ability-text.js","module/dice.js"]
            .map(name=>readFileSync(new URL("../"+name,import.meta.url),"utf8")
                .replace(/^import[^\n]+\n/gm,"").replace(/^export /gm,"")).join("\n");
        const path = join(tmp,"ability.html");
        writeFileSync(path,`<div id="view"></div><div id="proof">FAIL</div>
        <script>window.onerror = message => document.querySelector("#proof").textContent = message;</script><script>${scripts}
            (async () => {
            const gameText = '<p title="[Power]"><b>[Po</b>wer] [Power/Quality] [Power/Quality] <a>[Power]</a> <code>[Power]</code> [[/roll d8 [Power]]] @UUID[Item.x]{[Power]} d8 2d6 [Unknown]</p>';
            const trait = {id:"precise-id",name:"Science",type:"quality",system:{dieType:"d8"}};
            const duplicate = {...trait,id:"not-selected"};
            const power = {id:"power",name:"Flame",type:"power",system:{dieType:"d10"}};
            const actor = {type:"hero",items:[duplicate,trait,power]};
            actor.items.get = id => actor.items.find(i=>i.id===id);
            const ability = {id:"ability",type:"ability",actor,system:{gameText,traitBindings:[
                {key:"power-or-quality",itemId:trait.id},{key:"power",itemId:power.id}
            ]}};
            actor.items.push(ability);
            const view = document.querySelector("#view");
            const rerender = () => {
                view.innerHTML = ability.system.gameText;
                decorateAbilityText(view,actor,ability);
                decorateAbilityText(view,actor,ability);
                return [...view.querySelectorAll(".scrpg-bound-trait")].map(x=>x.textContent);
            };
            const check = (actual, expected) => {
                if (JSON.stringify(actual)!==JSON.stringify(expected)) throw Error(JSON.stringify({actual,expected}));
            };
            check(rerender(),["[Flame]","[Science]","[Science]"]);
            actor.type = "villain";
            trait.name = "<img src=x> d8";
            check(rerender(),["[Flame]","[<img src=x> d8]","[<img src=x> d8]"]);
            check(view.querySelectorAll("img,.scrpg-inline-die").length,1);
            check(view.querySelector("p").title,"[Power]");
            check(view.querySelector("a").textContent,"[Power]");
            check(view.querySelector("code").textContent,"[Power]");
            check(view.textContent.includes("[[/roll d8 [Power]]] @UUID[Item.x]{[Power]}"),true);
            globalThis.foundry = {
                applications:{ux:{TextEditor:{implementation:{enrichHTML:text=>text}}},handlebars:{
                    renderTemplate: (path,{abilityGameText}) => {
                        check(path.endsWith("/abilityroll.hbs"),true);
                        return abilityGameText;
                    }
                }},
                documents:{ChatMessage:{getSpeaker:()=>({actor:actor.id}),create:data=>data}}
            };
            const posted = await ItemRoll(ability);
            check(posted.content.includes("&lt;img src=x&gt; d8"),true);
            actor.items.splice(actor.items.indexOf(trait),1);
            check(rerender(),["[Flame]"]);
            check(view.textContent.includes("[Power/Quality] [Power/Quality]"),true);
            ability.system.traitBindings.push({key:"power",itemId:power.id});
            check(rerender(),[]);
            check(ability.system.gameText,gameText);
            document.querySelector("#proof").textContent = "PASS";
            })().catch(error => { document.querySelector("#proof").textContent = error.message; });
        </script>`);
        const result = execFileSync(chrome,["--headless=new","--disable-gpu","--no-first-run","--user-data-dir="+join(tmp,"profile"),"--dump-dom",pathToFileURL(path).href],
            {encoding:"utf8",timeout:20000,stdio:["ignore","pipe","ignore"]});
        assert.match(result.match(/<div id="proof">[^<]*<\/div>/)?.[0] ?? "",/>PASS</);
    } finally {
        rmSync(tmp,{recursive:true,force:true,maxRetries:4,retryDelay:150});
    }
});
