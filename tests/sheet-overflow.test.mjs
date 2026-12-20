import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile,writeFile,mkdtemp,rm} from "node:fs/promises";
import {execFile} from "node:child_process";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {promisify} from "node:util";

const browser=process.env.SCRPG_CHROMIUM_PATH;
test("long Power and Quality lists scroll independently and a long Summon timing fits its panel",{
    skip:!browser,timeout:20000
},async()=>{
    const repo=new URL("../",import.meta.url);
    const manifest=JSON.parse(await readFile(new URL("system.json",repo),"utf8"));
    const css=manifest.styles.map(path=>'<link rel="stylesheet" href="'+new URL(path,repo).href+'">').join("");
    const rows=Array.from({length:18},(_,index)=>'<div class="scrpg-book-trait item">Trait '+index+'</div>').join("");
    const html='<!doctype html>'+css+'<style>body{display:block}#timing{width:310px}</style>'+
        '<main class="SCRPG sheet actor"><div class="scrpg-hero-book"><div class="tab powerabilities">'+
        '<div class="scrpg-book-roll-grid"><section class="scrpg-book-trait-panel"><div id="powers" class="scrpg-book-trait-list">'+rows+
        '</div></section><section class="scrpg-book-trait-panel"><div id="qualities" class="scrpg-book-trait-list">'+rows+
        '</div></section></div><small id="health" class="scrpg-health-left">24 Health left</small></div></div></main>'+
        '<div id="timing" class="scrpg-npc"><div class="scrpg-summon-product"><div class="npc-product-spread scrpg-summon-spread">'+
        '<aside class="npc-product-art">Art</aside><div class="npc-product-copy"><section class="npc-section scrpg-summon-setup"><div class="npc-grid">'+
        '<label>When it acts<select id="when"><option>Immediately, then at the start of summoner&apos;s turn</option></select></label>'+
        '</div></section></div></div></div></div><output id="result">RUNNING</output><script>'+
        'window.onload=()=>{const p=document.getElementById("powers"),q=document.getElementById("qualities"),when=document.getElementById("when"),fail=[];'+
        'if(p.scrollHeight<=p.clientHeight||q.scrollHeight<=q.clientHeight||getComputedStyle(p).overflowY!=="auto") fail.push("lists not scrollable");'+
        'p.scrollTop=40;if(!p.scrollTop||q.scrollTop) fail.push("not independent");'+
        'if(when.getBoundingClientRect().right>when.closest(".scrpg-summon-setup").getBoundingClientRect().right+1) fail.push("timing spills");'+
        'if(getComputedStyle(document.getElementById("health")).textAlign!=="center") fail.push("Health not centered");'+
        'document.getElementById("result").textContent=fail.join("; ")||"OK";};</script>';
    const dir=await mkdtemp(join(tmpdir(),"scrpg-npc-overflow-"));
    try {
        const file=join(dir,"fixture.html");
        await writeFile(file,html);
        const {stdout}=await promisify(execFile)(browser,["--headless","--disable-gpu","--no-first-run","--dump-dom",
            "--virtual-time-budget=5000",pathToFileURL(file).href],{timeout:14000});
        assert.equal(stdout.match(/<output id="result">([^<]*)<\/output>/u)?.[1],"OK");
    } finally { await rm(dir,{recursive:true,force:true}); }
});
