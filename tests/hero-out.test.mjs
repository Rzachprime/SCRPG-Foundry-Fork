import assert from "node:assert/strict";
import {test} from "node:test";
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {pathToFileURL} from "node:url";
import {execFileSync} from "node:child_process";
import {outRollInstruction} from "../module/hero-out.js";

test("Out instructions distinguish tags, named traits, fixed dice and Red Status from non-roll text",()=>{
    for (const tag of ["power","quality","power/quality"]) {
        const parsed=outRollInstruction("<p>Help a teammate by rolling your single ["+tag+"] die.</p>");
        assert.equal(parsed.kind,"trait");
        assert.equal(parsed.tag.key,tag.replace("/","-or-"));
    }
    assert.deepEqual(outRollInstruction("Roll your single Red Status die."),{kind:"red"});
    assert.deepEqual(outRollInstruction("Roll a d8."),{kind:"fixed",die:"d8"});
    assert.deepEqual(outRollInstruction("Boost an ally using Quick Thinking."),{kind:"named",name:"Quick Thinking"});
    assert.deepEqual(outRollInstruction("Roll only The Sky Hammer die."),{kind:"named",name:"Sky Hammer"});
    for (const line of ["Remove one penalty.","Choose someone to reroll one die.","If it fails, roll your Power die again; roll your Quality die.",
        "<section class='secret'>Roll a d8 die.</section>Remove one penalty.","An ally can reroll a die using your [Quality].","Roll a d8 or a d12."]) {
        assert.equal(outRollInstruction(line),null,line);
    }
});

const browser=process.env.SCRPG_CHROMIUM_PATH??"";
test("sheet and chat path resolve live bindings and post exactly one authorized die",{
    skip:!existsSync(browser),timeout:15000
},()=>{
    const dir=mkdtempSync(join(tmpdir(),"scrpg-out-browser-"));
    try {
        const scripts=["module/hero-powerless.js","module/ability-bindings.js","module/sheets/inline-dice.js","module/sheets/ability-text.js","module/hero-out.js"]
            .map(name=>readFileSync(new URL("../"+name,import.meta.url),"utf8")
                .replace(/^import[^\n]+\n/gm,"").replace(/^export /gm,"")
                .replace(/\bdiePattern\b/g,name.endsWith("hero-out.js")?"outDiePattern":"diePattern")).join("\n");
        const checks=String.raw`
        const check=(actual,expected)=>{
            if (JSON.stringify(actual)!==JSON.stringify(expected)) throw Error(JSON.stringify({actual,expected}));
        };
        const notes=[],updates=[],posts=[],rolled=[];
        const source="<p>Help a teammate by rolling your single <em>[Quality]</em> die.</p>";
        const hero={type:"hero",isOwner:true,uuid:"Actor.testHero",items:[
            {type:"power",id:"ignored",name:"Flash",system:{dieType:"d10"}},
            {type:"quality",id:"sharp",name:"Quick Thinking",system:{dieType:"d8"}}
        ],system:{out:source,thirdDie:"d4",statusDie:{red:"d12",civilianRed:"d6"}}, getFlag:()=>hero.flag,
        update:async patch=>{updates.push(patch);hero.flag=patch["flags.scrpg.outAbility"];
            if (patch["system.out"]) hero.system.out=patch["system.out"];}};
        let picked={quality:"sharp"},allowReplace=true;
        window.ui={notifications:{warn:value=>notes.push(value)}};
        window.fromUuid=async id=>id===hero.uuid?hero:null;
        window.foundry={utils:{escapeHTML:value=>value.replace(/[<>"&]/g,"_")},
            dice:{Roll:class{constructor(formula){rolled.push(formula);this.total=5;}
                async evaluate(){return this;}
                async toMessage(data){posts.push(data);return data;}}},
            applications:{ux:{TextEditor:{implementation:{enrichHTML:async text=>text}}},
               api:{DialogV2:{input:async options=>{check(options.content.includes(picked.trait ? "Choose the one" : "Quick Thinking"),true);return picked;},
                 confirm:async()=>allowReplace}},
               handlebars:{renderTemplate:async(path,data)=>{check(path.endsWith("outroll.hbs"),true);return data;}}},
            documents:{ChatMessage:{getSpeaker:()=>({actor:"testHero"}),create:async data=>{posts.push(data);return data;}}}};
        const initial=await heroOutView(hero);
        check(initial.canRoll,true);check(initial.die,null);check(initial.html.includes("[Quality]"),true);
        await rollHeroOut(hero);
        check(rolled,["d8"]);check(hero.system.out,source);check(updates[0]["flags.scrpg.outAbility"].bindings,{quality:"sharp"});
        check(!!updates[0]["system.out"],false);
        check(posts[0].content.result,{name:"Quick Thinking",die:"D8",total:5});
        hero.items[1].name="<Think Fast>";hero.items[1].system.dieType="d10";
        check((await heroOutView(hero)).html.includes("[&lt;Think Fast&gt;]"),true);
        const post=await postHeroOut(hero);
        check(post.content.offerRoll,true);
        const button=document.createElement("button"), root=document.createElement("div");
        button.dataset.scrpgOutChatRoll="";root.append(button);
        const message={getFlag:()=>post.flags.scrpg.outAbilityCard,whisper:["recipient"],blind:true};
        bindHeroOutChat(message,root);
        const click=async()=>{button.click();await new Promise(resolve=>setTimeout(resolve,0));};
        await click();
        check(rolled,["d8","d10"]);check(posts.at(-1).whisper,["recipient"]);check(posts.at(-1).blind,true);
        hero.isOwner=false;await click();check(rolled,["d8","d10"]);check(notes.at(-1).includes("owner"),true);
        hero.isOwner=true;hero.system.out="<p>Roll your single Red Status die.</p>";
        await click();check(notes.at(-1).includes("changed"),true);
        await rollHeroOut(hero);check(rolled.at(-1),"d12");
        hero.system.dividedStatus=true;hero.system.civilianMode=true;
        await rollHeroOut(hero);check(rolled.at(-1),"d6");
        hero.items.push({type:"power",id:"flashAlt",name:"Flash",system:{dieType:"d12",aux:"red1"}});
        hero.system.out="Boost an ally using Flash.";
        picked={trait:"flashAlt"};
        check((await heroOutView(hero)).canRoll,true);
        await rollHeroOut(hero);check(rolled.at(-1),"d12");
        Object.assign(hero.system,{modular:true,powerless:true,mode:"green2"});
        check((await heroOutView(hero)).canRoll,false);
        const previousRolls=rolled.length;await rollHeroOut(hero);check(rolled.length,previousRolls);
        check(notes.at(-1).includes("Powerless"),true);
        hero.system.mode="main";
        allowReplace=false;check(await replaceHeroOut(hero,"Remove one penalty."),false);
        allowReplace=true;check(await replaceHeroOut(hero,"Remove one penalty."),true);
        check((await postHeroOut(hero)).content.offerRoll,false);
        const before=rolled.length;await rollHeroOut(hero);check(rolled.length,before);
        document.querySelector("#result").textContent="PASS";
        `;
        const page=join(dir,"verify.html");
        writeFileSync(page,'<!doctype html><p id="result">FAIL</p><script>window.onerror=e=>document.querySelector("#result").textContent=e;</script><script>'+scripts+
            '\n(async()=>{'+checks+'})().catch(error=>document.querySelector("#result").textContent=error.stack);</script>');
        const html=execFileSync(browser,["--headless","--no-first-run","--disable-gpu","--dump-dom",
            "--virtual-time-budget=6000",pathToFileURL(page).href],{encoding:"utf8",timeout:12000});
        assert.equal(html.match(/<p id="result">([^<]*)<\/p>/)?.[1],"PASS",html.slice(0,600));
    } finally {rmSync(dir,{recursive:true,force:true});}
});
