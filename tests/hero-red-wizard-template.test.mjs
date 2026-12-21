import assert from "node:assert/strict";
import {readFile,mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {pathToFileURL} from "node:url";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {createRequire} from "node:module";
import {join} from "node:path";
import {test} from "node:test";

const root=process.env.FOUNDRY_APP_ROOT;

test("Red options open one category preview with source-keyed Apply and copy-keyed remove controls",{skip:!root},async()=>{
    const hb=createRequire(join(root,"package.json"))("handlebars").create();
    const source=await readFile(new URL("../templates/apps/hero-creation.hbs",import.meta.url),"utf8");
    const render=hb.compile(source);
    const uuid="Compendium.scrpg.library.Item.PowerSurge";
    const owned=[{id:"first-copy",name:"Power Surge"},{id:"second-copy",name:"Renamed Power Surge"}];
    const detail={uuid,name:"Power Surge",description:"<p>Choose an ally.</p>",ref:"Example p. 7",owned};
    const first={category:"Damage",entries:[{uuid,name:"Power Surge",active:true,owned}],detail};
    const second={category:"Utility",entries:[{uuid:"Item.Utility01",name:"Open Door",custom:true}],detail:null};
    const html=render({red:true,redGroups:[first,second]});
    assert.equal((html.match(/data-creation-red-preview/g)??[]).length,1);
    assert.match(html,/Damage[\s\S]+aria-expanded="true"[\s\S]+Power Surge[\s\S]+Power Surge preview[\s\S]+<p>Choose an ally\.<\/p>[\s\S]+Utility[\s\S]+Open Door/);
    assert.match(html,/data-action="applyRed" data-creation-uuid="Compendium\.scrpg\.library\.Item\.PowerSurge"/);
    assert.match(html,/data-action="removeRed" data-creation-owned-id="first-copy" data-creation-uuid="Compendium\.scrpg\.library\.Item\.PowerSurge"/);
    assert.match(html,/data-action="removeRed" data-creation-owned-id="second-copy"/);
    assert.match(html,/hidden data-red-owned-count="2"/);
    assert.doesNotMatch(html,/type="checkbox"|Add Selected/);
    assert.doesNotMatch(render({red:true,redGroups:[{...first,detail:null}]}),/data-action="applyRed"|data-action="removeRed"/);
    assert.match(render({hasAbilityRows:true,abilityGroups:[{category:"Green",entries:[{uuid:"GreenOne",name:"Spark",actionType:"A"}]}]}),/type="checkbox" data-creation-ability value="GreenOne"[\s\S]+Add Selected/);
    if (process.env.SCRPG_CHROMIUM_PATH) await verifyRedContrast(html);
});

async function verifyRedContrast(markup) {
    const styles=[pathToFileURL(join(root,"public","css","foundry2.css")).href,
        ...["hero-book-lettering.css","hero-creation.css"].map(path=>new URL("../dist/"+path,import.meta.url).href)]
        .map(path=>'<link rel="stylesheet" href="'+path+'">').join("");
    const dir=await mkdtemp(join(tmpdir(),"scrpg-red-contrast-"));
    try {
        for(const theme of ["theme-light","theme-dark"]) {
            const file=join(dir,theme+".html");
            await writeFile(file,'<!doctype html><meta charset="utf-8">'+styles+'<style>*{transition:none!important;animation:none!important}</style><body class="'+theme+'">'+
                '<div class="application scrpg-hero-creation" style="width:450px">'+markup+'</div><output id="result">waiting</output>'+
                '<script>addEventListener("load",()=>{const q=s=>getComputedStyle(document.querySelector(s));'+
                'const headers=[".hero-create-red-group h3",".hero-create-red-options button[aria-expanded=true]",".hero-create-red-options button[aria-expanded=false]",".hero-create-red-preview h4"];'+
                'const ok=headers.every(s=>q(s).color==="rgb(0, 0, 0)")&&headers.slice(0,3).every(s=>q(s).backgroundImage.includes("radial-gradient"))&&'+
                'q(".hero-create-red-preview header").backgroundImage.includes("radial-gradient")&&'+
                'q(headers[1]).backgroundColor!==q(headers[2]).backgroundColor;document.getElementById("result").textContent=ok?"OK":[...headers,".hero-create-red-preview header"].map(s=>s+" "+q(s).color+" "+q(s).backgroundColor+" "+q(s).backgroundImage).join("; ");});</script>');
            const {stdout}=await promisify(execFile)(process.env.SCRPG_CHROMIUM_PATH,["--headless","--disable-gpu","--no-first-run",
                "--virtual-time-budget=4000","--dump-dom",pathToFileURL(file).href],{timeout:7500});
            assert.equal(stdout.match(/<output id="result">([^<]*)<\/output>/)?.[1],"OK",theme);
        }
    } finally {await rm(dir,{recursive:true,force:true});}
}
