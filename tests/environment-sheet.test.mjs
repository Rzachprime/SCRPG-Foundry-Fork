import assert from "node:assert/strict";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {tmpdir} from "node:os";
import {test} from "node:test";
import {SCRPG} from "../module/config.js";
import {environmentRollPool, prepareEnvironmentView,bindEnvironmentSheet} from "../module/sheets/environment-sheet.js";
const actor={type:"environment",name:"Harbor Signal Station",img:"data:image/svg+xml,"+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 272"><path fill="#7695a1" d="M0 0h480v272H0z"/><circle cx="346" cy="77" r="42" fill="#f4d38a"/><path fill="#3b6371" d="M0 168h480v104H0z"/><path fill="#243d46" d="M0 230L161 183 228 190 331 236 480 257v15H0z"/><path fill="#efc76e" stroke="#394655" stroke-width="6" d="M167 196V131h63v65z"/><path fill="#52425b" d="M154 132l46-35 46 35z"/><path fill="#fff3c2" d="M188 142h18v19h-18z"/><path stroke="#94b8bc" stroke-width="3" d="M285 205h155m-110 17h147M8 198h52"/></svg>'),isOwner:true,system:{
    firstDie:"d6",secondDie:"d8",thirdDie:"d10",firstDieName:"Wind",thirdDieName:"Sea",
    description:"A disused signal house overlooks a crowded harbor."
},flags:{scrpg:{environmentNotes:"Cadets train here on Sundays."}}};
const twists=[
    {_id:"one",type:"environmentTwist",name:"Warning Bell",system:{description:"The lookout sounds a bell.",type:"greenminor"}},
    {_id:"two",type:"environmentTwist",name:"Rip Current",system:{description:"The tide surges.",type:"redmajor"},flags:{scrpg:{rollEnvironmentDice:true}}}
];

test("validates three dice at the Environment action entry point without inventing a basic action for Twists",()=>{
    assert.deepEqual(environmentRollPool(actor,"Attack"),{formula:"{d6,d8,d10}",names:["Wind","Die 2","Sea"],basicAction:"Attack",flavor:"Attack"});
    assert.equal(environmentRollPool(actor,undefined,twists[1]).environmentTwist,twists[1]);
    assert.equal(environmentRollPool(actor,undefined,twists[1]).basicAction,undefined);
    assert.throws(()=>environmentRollPool({...actor,system:{...actor.system,firstDie:"d20"}}),/Choose all three/);
    assert.throws(()=>environmentRollPool(actor,"Other"),/Unknown/);
});

test("native click handler makes old Twists text-only, optional ones combined, and a plain Roll uses the chosen action",async()=>{
    const handlers={}, calls=[];
    globalThis.ui={notifications:{warn:message=>calls.push(message)}};
    const sheet={isEditable:true,actor:{...actor,items:new Map(twists.map(twist=>[twist._id,twist])),async update(patch){calls.push(patch);}}};
    bindEnvironmentSheet(sheet,{addEventListener:(type,cb)=>{handlers[type]=cb;},querySelectorAll:()=>[]},{
        ItemRoll:item=>calls.push(item.name),TaskCheck:(_actor,pool)=>calls.push(pool)
    });
    const click=async dataset=>{handlers.click({target:{closest:()=>({dataset})},preventDefault(){}}); await new Promise(resolve=>setImmediate(resolve));};
    await click({environmentTwist:"one"});
    await click({environmentTwist:"two"});
    await click({environmentAction:"Boost"});
    await click({environmentRoll:""});
    await click({environmentDie:"firstDie",rating:"d12"});
    assert.equal(calls[0],"Warning Bell");
    assert.equal(calls[1].environmentTwist.name,"Rip Current");
    assert.equal(calls[2].basicAction,"Boost");
    assert.deepEqual(calls[3],{"system.firstDie":"d12"});
    twists[1].flags.scrpg.environmentAction="Attack";
    await click({environmentTwist:"two"});
    assert.equal(calls[4].basicAction,"Attack");
    assert.equal(calls[4].effectLabel,"Rip Current");
    delete twists[1].flags.scrpg.environmentAction;
    sheet.actor.isOwner=false;
    await click({environmentTwist:"two"});
    assert.equal(calls.length,5);
    const theme={value:"stellar",matches:()=>true};
    handlers.change({target:theme});
    assert.equal(calls.length,5,"read-only themes cannot be changed");
    sheet.actor.isOwner=true;
    handlers.change({target:{...theme,value:"unknown"}});
    assert.equal(calls.length,5,"unknown values are rejected");
    handlers.change({target:theme});
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(calls[5],{"flags.scrpg.environmentTheme":"stellar"});
    assert.equal(theme.disabled,false);
});

test("actual Environment actor template lays out all three zones and gates private tab/legacy records", {skip:!process.env.FOUNDRY_APP_ROOT}, async()=>{
    const hb=createRequire(join(process.env.FOUNDRY_APP_ROOT,"package.json"))("handlebars").create();
    const lang=JSON.parse(await readFile(new URL("../lang/en.json",import.meta.url),"utf8"));
    const localize=key=>lang[key]??key.split(".").reduce((value,part)=>value?.[part],lang)??key;
    hb.registerHelper({eq:(a,b)=>a===b,localize,editor:(a,opts)=>new hb.SafeString('<p data-editor="'+opts.hash.target+'">'+hb.escapeExpression(a)+'</p>'), scrpgDieLabel:a=>new hb.SafeString('<span class="scrpg-polymath-die" data-die="'+a+'">'+a+'</span>')});
    const read = path=>readFile(new URL("../"+path,import.meta.url),"utf8");
    for (const file of ["environment","environmenttwist","minions"]) hb.registerPartial("systems/scrpg/templates/partials/"+file+".hbs",await read("templates/partials/"+file+".hbs"));
    const render=hb.compile(await read("templates/sheets/environment-sheet.hbs"));
    const data={actor:{...actor,environmentTwist:twists,heroMinion:[],minionForm:[]},editable:true,config:SCRPG};
    await prepareEnvironmentView(data,actor,{isGM:true},async text=>text);
    const markup=render(data);
    for (const hook of ["scene-setup","private-notes","art-tools","twist-spawn"]) assert.match(markup,new RegExp("data-environment-"+hook));
    assert.match(markup,/data-environment-theme="standard"/);
    assert.match(markup,/aria-label="Environment theme"/);
    for (const id of ["standard","fire","ice","stellar"]) assert.ok(markup.includes('<option value="'+id+'"'));
    const alternate={...data};
    await prepareEnvironmentView(alternate,{...actor,flags:{scrpg:{environmentTheme:"fire"}}},{isGM:true},async text=>text);
    assert.match(render(alternate),/data-environment-theme="fire"/);
    assert.match(render(alternate),/<option value="fire" selected>/);
    assert.doesNotMatch(render({...alternate,editable:false}),/data-environment-theme-choice/);
    assert.match(markup,/Description[\s\S]+Environment Notes/);
    assert.match(markup,/scrpg-env-green[\s\S]+Warning Bell[\s\S]+scrpg-env-yellow[\s\S]+scrpg-env-red[\s\S]+Rip Current/);
    assert.match(markup,/Post to chat: Warning Bell/);
    assert.match(markup,/Roll and post: Rip Current/);
    assert.equal((markup.match(/data-environment-die=/g)??[]).length,15);
    assert.doesNotMatch(render({...data,environmentGM:false,editable:false}),/GM Notes|data-environment-twist=|data-environment-private-notes/);
    if (process.env.SCRPG_CHROMIUM_PATH && process.env.SCRPG_FOUNDRY_CSS) {
        await checkLayout(render, {...data,environmentZones:data.environmentZones.map(zone=>({...zone,
            severities:zone.severities.map((severity,i)=>i!==0 ? severity : {...severity,twists:[{
                _id:zone.title,name:"First minor twist",enrichedDescription:"A long sentence that should wrap like normal game text in the twist panel."
            }]})
        }))});
    }
    if (process.env.SCRPG_ENV_PREVIEW) {
        const css=(await Promise.all(["dist/fonts/polymath/polymath.css","dist/hero-book-lettering.css","dist/environment-sheet.css"].map(async path=>{
            const source=await read(path);
            return source.replace(/url\("([^"]+)"\)/g,(_match,value)=>"url('"+new URL(value,new URL("../"+path,import.meta.url)).href+"')");
        }))).join("\n");
        await writeFile(join(tmpdir(),"scrpg-environment-preview.html"),
            '<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{font:16px system-ui;margin:1rem}.SCRPG{max-width:860px;margin:auto} .tab.minions{display:none}.sheet-tabs{padding:.4rem;background:#eedfee}img{max-width:100%}.scrpg-env-portrait{min-height:175px;background:linear-gradient(150deg,#557789,#f1d789 62%,#3b5363 63%)}'+css+'</style><main class="SCRPG"><div class="window-content">'+
            markup.replaceAll("systems/scrpg/dist/",new URL("../dist/",import.meta.url).href).replace(/<i class="fas ([^"]+)" aria-hidden="true"><\/i>/g,(_tag,icon)=>({"fa-plus":"+","fa-ellipsis":"⋯","fa-dice":"◇","fa-comment-alt":"▱"}[icon]??""))+'</div></main>');
    }
});

test("actual chat integration emits a single three-dice Twist post and leaves automated effects to chosen basic actions", async()=>{
    const messages=[];
    globalThis.game={settings:{get:()=>false}};
    globalThis.foundry={
        applications:{handlebars:{renderTemplate:async (path,data)=>path.includes("environmentTwist")
            ? "<article>"+data.description+"</article>" : "<section>Three dice</section>"},
        ux:{TextEditor:{implementation:{enrichHTML:async description=>description}}}},
        documents:{ChatMessage:{getSpeaker:()=>({}),create:async message=>messages.push(message)}},
        dice:{Roll:class {
            constructor(formula){this.formula=formula;this.dice=[{total:4,faces:6},{total:7,faces:8},{total:5,faces:10}];}
            async evaluate(){return this;}
            async toMessage(message){messages.push({...message,formula:this.formula});}
        }}
    };
    const source={...actor,items:[]};
    const {TaskCheck,ItemRoll}=await import("../module/dice.js");
    await TaskCheck(source,environmentRollPool(source,undefined,twists[1]));
    assert.equal(messages.length,1);
    assert.equal(messages[0].formula,"{d6,d8,d10}");
    assert.equal(messages[0].content,"<section>Three dice</section><article>The tide surges.</article>");
    assert.equal(messages[0].flags,undefined);
    await ItemRoll(twists[0]);
    assert.equal(messages[1].content,"<article>The lookout sounds a bell.</article>");
    await TaskCheck(source,environmentRollPool(source,"Attack"));
    assert.equal(messages[2].flags.scrpg.combatEffect.amount,5);
});

async function checkLayout(render, data) {
    const work=await mkdtemp(join(tmpdir(),"scrpg-env-layout-"));
    const href=path=>new URL("../"+path,import.meta.url);
    const manifest=JSON.parse(await readFile(href("system.json"),"utf8"));
    const css=[pathToFileURL(process.env.SCRPG_FOUNDRY_CSS),...manifest.styles.map(href)]
        .map(url=>'<link rel="stylesheet" href="'+url.href+'">').join("");
    const renderWithSpawn=data=>render(data).replace(
        /(<span data-environment-twist-spawn="[^"]+">)(<\/span>)/g,
        '$1<button type="button">Minions</button>$2');
    try {
        const path=join(work,"environment.html");
        const root=renderWithSpawn(data).replaceAll("systems/scrpg/dist/",href("dist/").href);
        await writeFile(path,'<!doctype html><meta charset="utf-8">'+css+
            '<style>.test-shell{max-width:none;position:static}.test-shell .tab.info{display:block}.test-shell .tab.minions{display:none}</style>'+
            '<main class="test-shell SCRPG sheet actor"><div class="window-content">'+root+'</div></main>'+
            '<img id="stellar-proof" hidden src="'+href("dist/art/environment/stellar-nebula.png").href+'">'+
            '<output id="proof">FAIL</output><script>window.addEventListener("load",'+String(checkEnvironmentBrowser)+')</script>');
        const stdout=execFileSync(process.env.SCRPG_CHROMIUM_PATH,["--headless","--disable-gpu","--allow-file-access-from-files",
            "--user-data-dir="+join(work,"profile"),"--dump-dom","--virtual-time-budget=4000",pathToFileURL(path).href],
            {encoding:"utf8",timeout:16000,maxBuffer:2**22,windowsHide:true});
        assert.equal(stdout.match(/<output id="proof">([^<]*)<\/output>/)?.[1],"PASS");
    } finally {await rm(work,{recursive:true,force:true,maxRetries:4,retryDelay:150});}
}

function checkEnvironmentBrowser() {
    const failures=[], backgrounds=new Set(), zoneColors=new Map();
    const shell=document.querySelector(".test-shell");
    const form=shell.querySelector("form");
    const rect=sel=>form.querySelector(sel).getBoundingClientRect();
    const near=(a,b)=>Math.abs(a-b)<2;
    const channel=v=>v<.04045 ? v/12.92 : ((v+.055)/1.055)**2.4;
    const component=c=>c.match(/\d+(?:\.\d+)?/g).slice(0,3).map(s=>channel(Number(s)/255))
        .reduce((v,n,i)=>v+n*[.2126,.7152,.0722][i],0);
    const contrast=(a,b)=>(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
    const minContrast=(el)=>{
        const css=getComputedStyle(el), colors=[...css.backgroundImage.matchAll(/rgba?\([^)]+\)/g)].map(m=>m[0])
            .filter(c=>!c.startsWith("rgba"));
        if(!colors.length) {
            for(let parent=el;parent;parent=parent.parentElement){
                const fill=getComputedStyle(parent).backgroundColor;
                if(fill!=="rgba(0, 0, 0, 0)"){colors.push(fill);break;}
            }
            if(!colors.length)colors.push("rgb(255,255,255)");
        }
        return Math.min(...colors.map(color=>contrast(component(css.color),component(color))));
    };
    for (const mode of ["light","dark"]) for(const environment of ["standard","fire","ice","stellar"]) {
        document.body.className="theme-"+mode;
        form.dataset.environmentTheme=environment;
        const background=getComputedStyle(form).backgroundImage;
        backgrounds.add(background);
        const art=background.match(/url\("([^"]*stellar-nebula\.png)"\)/)?.[1];
        if(Boolean(art)!==(environment==="stellar")) failures.push(environment+" art scope");
        if(art && document.getElementById("stellar-proof").naturalWidth!==512) failures.push("stellar texture failed to load");
        for (const width of [360,800]) {
            shell.style.width=width+"px";
            const tags=[".scrpg-env-pool h3",".scrpg-env-theme select",".scrpg-env-roll",".sheet-tabs a"];
            for(const selector of tags) if(minContrast(form.querySelector(selector))<4.5) failures.push(environment+width+selector+" contrast");
            const dice=[...form.querySelectorAll(".scrpg-env-die")].map(el=>el.getBoundingClientRect());
            if(dice.length!==3 || !dice.every((r,i)=>i===0 || r.top>=dice[i-1].bottom-1)
                || rect(".scrpg-env-actions").top<dice[2].bottom-1) failures.push(environment+width+" dice order");
            if (width===800) {
                const pool=rect(".scrpg-env-pool"), green=rect(".scrpg-env-green"), yellow=rect(".scrpg-env-yellow"),
                    art=rect(".scrpg-env-artwork"), notes=rect(".scrpg-env-description");
                if (!near(art.top,pool.top)||!near(art.bottom,green.bottom)||!near(yellow.left,green.left)||
                    !near(notes.left,art.left)||art.left<=pool.right||notes.top<art.bottom)
                    failures.push(environment+" grid positions "+[art.top,pool.top,art.bottom,green.bottom].join("/"));
            } else if(rect(".scrpg-env-artwork").top < rect(".scrpg-env-pool").bottom) failures.push(environment+" mobile");
            for (const zone of ["green","yellow","red"]) {
                const panel=form.querySelector(".scrpg-env-"+zone);
                const heading=panel.querySelector("h3");
                const color=getComputedStyle(heading).getPropertyValue("--env-heading-end").trim();
                if (zoneColors.has(zone)&&zoneColors.get(zone)!==color) failures.push(environment+zone+" drift");
                zoneColors.set(zone,color);
                if (minContrast(heading)<4.5) failures.push(environment+zone+" contrast");
                const row=panel.querySelector(".scrpg-env-twist");
                const buttons=[...row.querySelectorAll(".scrpg-env-twist-buttons button")];
                const copy=row.querySelector(".scrpg-env-twist-copy").getBoundingClientRect();
                if(buttons.length!==3 || buttons.some(b=>b.getBoundingClientRect().top<copy.bottom+2))
                    failures.push(environment+width+zone+" actions not below text");
                const spawn=buttons[2], bounds=row.getBoundingClientRect();
                if(getComputedStyle(spawn).whiteSpace!=="nowrap"||spawn.getBoundingClientRect().height>45||
                    buttons.some(b=>b.getBoundingClientRect().right>bounds.right+1)) failures.push(environment+width+zone+" twist controls");
                if (!buttons.every(b=>near(b.getBoundingClientRect().top,buttons[0].getBoundingClientRect().top)))
                    failures.push(environment+zone+" action alignment");
            }
        }
    }
    if(backgrounds.size!==4 || new Set(zoneColors.values()).size!==3) failures.push("distinct palettes");
    document.querySelector("#proof").textContent=failures.join("; ")||"PASS";
}
