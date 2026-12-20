import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

const chrome = process.env.SCRPG_TEST_CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";

test("NPC banner leaves room for the Bangers font and long names at both sheet widths", {skip: !existsSync(chrome)}, () => {
    const temp = mkdtempSync(join(tmpdir(),"scrpg-header-"));
    const path = join(temp,"header.html");
    try {
        const font = readFileSync(new URL("../dist/fonts/bangers/Bangers-Regular.ttf",import.meta.url)).toString("base64");
        const css = ["SCRPG","npc-product","villain-book","encounter-planning","hero-layouts"]
            .map(name=>readFileSync(new URL("../dist/"+name+".css",import.meta.url),"utf8")).join("\n");
        writeFileSync(path,`<!doctype html><style>@font-face{font-family:"SCRPG Bangers";src:url(data:font/ttf;base64,${font})} ${css}</style>
            <div class="scrpg-npc sheet actor"><div class="npc-product-sheet" style="width:300px">
            <header class="npc-product-banner"><label class="npc-product-name"><input name="name" value="T-LT"></label></header>
            <header class="npc-product-banner"><h3 class="npc-product-inline-name">SuperLongLieutenantNameThatNormallyWouldGetCutOffAtTheEdgeOfTheBanner</h3></header>
            </div><div class="villain-sheet"><label class="villain-name villain-identity-card"><input class="checked-name" name="name"></label></div></div>
            <div class="SCRPG sheet actor"><div class="scrpg-hero-book"><div class="tab info"><div class="char-info scrpg-book-front-details">
                <input class="checked-name" type="text" name="name"><input class="checked-name" type="text" name="system.alias"><input type="text" name="system.gender">
            </div></div></div><header class="scrpg-plan-masthead"><input class="checked-name" name="name"></header></div>
            <div class="SCRPG sheet item"><input class="checked-name" name="name"></div><output id="proof">FAIL</output><script>
            document.fonts.ready.then(() => {
                const sheet = document.querySelector(".npc-product-sheet");
                const input = document.querySelector("input[name=name]");
                const inline = document.querySelector("h3");
                const ctx = document.createElement("canvas").getContext("2d");
                let failures = [];
                for (const width of [300,650]) {
                    sheet.style.width = width+"px";
                    const style = getComputedStyle(input);
                    ctx.font = style.fontSize + ' "SCRPG Bangers"';
                    const terminal = ctx.measureText("T");
                    const name = ctx.measureText("T-LT");
                    const rightOverhang = Math.max(0,terminal.actualBoundingBoxRight-terminal.width);
                    const leftOverhang = Math.max(0,terminal.actualBoundingBoxLeft);
                    const margin = Math.max(6, rightOverhang+2, leftOverhang+2);
                    const box = input.getBoundingClientRect();
                    const banner = input.closest("header").getBoundingClientRect();
                    if (box.left-banner.left < 12 || banner.right-box.right < 12 ||
                        Math.min(parseFloat(style.paddingLeft),parseFloat(style.paddingRight)) < margin ||
                        name.width + 2*margin > box.width) failures.push("short-"+width);
                    input.value = inline.textContent;
                    if (getComputedStyle(input).textOverflow !== "ellipsis" || input.value !== inline.textContent ||
                        inline.scrollWidth > inline.clientWidth) failures.push("long-"+width);
                    input.value = "T-LT";
                }
                for (const field of document.querySelectorAll(".checked-name")) {
                    const style=getComputedStyle(field);
                    if (Math.min(parseFloat(style.paddingLeft),parseFloat(style.paddingRight)) < 5) failures.push("field-"+field.name);
                }
                if (parseFloat(getComputedStyle(document.querySelector("[name='system.gender']")).paddingLeft) >= 5) failures.push("non-name");
                document.querySelector("#proof").textContent=failures.join(",") || "PASS";
            });
            </script>`);
        const result = execFileSync(chrome,["--headless=new","--disable-gpu","--no-first-run","--virtual-time-budget=2500",
            "--user-data-dir="+join(temp,"profile"),"--dump-dom",pathToFileURL(path).href],
            {encoding:"utf8",timeout:20000,stdio:["ignore","pipe","ignore"]});
        assert.equal(result.match(/<output id="proof">([^<]*)<\/output>/)?.[1],"PASS");
    } finally {
        rmSync(temp,{recursive:true,force:true,maxRetries:4,retryDelay:150});
    }
});
