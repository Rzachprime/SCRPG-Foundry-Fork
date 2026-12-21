
import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtemp, readFile, readdir, rm, writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {pathToFileURL} from "node:url";
import {promisify} from "node:util";

const app = process.env.FOUNDRY_APP_ROOT;
const browser = process.env.SCRPG_CHROMIUM_PATH;
const repo = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, repo), "utf8");

function measureContrast(checks) {
    function colors(css) {
        return Array.from(css.matchAll(/rgba?\(([^)]+)\)/g), match => {
            const values = match[1].split(",").map(Number);
            return values.length === 3 ? [...values, 1] : values;
        });
    }
    const blend = (top, bottom) => top.slice(0, 3).map((c, i) => top[3] * c + (1 - top[3]) * bottom[i]);
    const luminance = color => color.map(value => {
        const component = value / 255;
        return component <= .04045 ? component / 12.92 : ((component + .055) / 1.055) ** 2.4;
    }).reduce((sum, component, i) => sum + component * [.2126, .7152, .0722][i], 0);
    const ratio = (a, b) => {
        const la = luminance(a), lb = luminance(b);
        return (Math.max(la, lb) + .05) / (Math.min(la, lb) + .05);
    };
    const result = [];
    for (const [surface, selectors] of checks) {
        const sample = document.querySelector('[data-sample="' + surface + '"]');
        for (const [selector, mode] of selectors) {
            const node = sample.querySelector(selector);
            if (!node || !node.getClientRects().length) throw Error(surface + " missing rendered " + selector);
            const ancestors = [];
            for (let element = node; element; element = element.parentElement) ancestors.unshift(element);
            // Use the solid fills and base linear-gradient stops; don't count ink outlines or shadows.
            let backdrop = [[255, 255, 255]];
            let opacity = 1;
            for (const element of ancestors) {
                const style = getComputedStyle(element);
                opacity *= Number(style.opacity);
                const base = colors(style.backgroundColor)[0];
                if (base) backdrop = backdrop.map(bg => blend(base, bg));
                const layers = style.backgroundImage.split(/,\s*(?=(?:linear|radial)-gradient)/).reverse();
                for (const layer of layers) {
                    if (!layer.startsWith("linear-gradient")) continue;
                    const stops = colors(layer);
                    if (stops.length) backdrop = backdrop.flatMap(bg => stops.map(stop => blend(stop, bg)));
                }
            }
            const style = getComputedStyle(node, mode === "placeholder" ? "::placeholder" : null);
            const ink = colors(style.webkitTextFillColor)[0] ?? colors(style.color)[0];
            if (!ink) throw Error(surface + " missing ink for " + selector);
            if (mode === "disabled" && !node.disabled) throw Error(surface + " missing disabled state for " + selector);
            if (mode === "placeholder") {
                if (!node.placeholder || node.value) throw Error(surface + " missing visible placeholder for " + selector);
                opacity *= Number(style.opacity);
            }
            let minimum = Infinity;
            for (const bg of backdrop) minimum = Math.min(minimum, ratio(blend([...ink.slice(0, 3), ink[3] * opacity], bg), bg));
            const size = parseFloat(style.fontSize);
            const threshold = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
            result.push({surface, selector, ratio: Number(minimum.toFixed(2)), threshold});
        }
    }
    return result;
}

test("SCRPG book controls and paper panels retain readable ink in Foundry Light and Dark", {
    skip: !app || !browser, timeout: 20000
}, async t => {
    const hb = createRequire(join(app, "package.json"))("handlebars").create();
    const lang = JSON.parse(await read("lang/en.json"));
    hb.registerHelper({
        localize: key => key?.split(".").reduce((part, name) => part?.[name], lang) ?? key,
        eq: (a, b) => a === b, gt: (a, b) => a > b, lte: (a, b) => a <= b,
        scrpgSelected: (a, b) => a === b ? "selected" : "",
        scrpgStatusDiceLabel: () => "Status Die", scrpgDieLabel: die => (/^d(4|6|8|10|12)$/.test(die) ? new hb.SafeString('<span class="scrpg-polymath-die">' + die + '</span>') : ""),
        selectOptions: () => '<option>d10</option>',
        not: value => !value, editor: () => "", checked: value => value ? "checked" : "",
        or: (...args) => args.slice(0,-1).some(Boolean), and: (...args) => args.slice(0,-1).every(Boolean), color: () => "yellow", getLocalizeAbilityTypeDescription: () => "Action",
        getLocalizeAbilityTypeTooltip: () => "Action",
        ifSetting: (_setting, options) => options.fn({}), getAbilitiesEnabledFromStatusClass: () => "",
        multiple: (count, body) => Array.from({length: count ?? 0}, () => body.fn({})).join("")
    });
    for (const dir of ["partials","chat/partials"]) {
        for (const file of await readdir(new URL("templates/" + dir + "/", repo))) {
            const path = "templates/" + dir + "/" + file;
            hb.registerPartial("systems/scrpg/" + path, await read(path));
        }
    }
    const manifest = JSON.parse(await read("system.json"));
    const css = [pathToFileURL(join(app,"public","css","foundry2.css")).href,
        ...manifest.styles.map(path => new URL(path, repo).href)].map(url => '<link rel="stylesheet" href="' + url + '">').join("");
    const checks = [];
    const samples = [];
    const actor = {name:"Readability Hero", type:"hero", limited:false, system:{}};
    const item = {name:"Readability Check", system:{icon:{}, gameText:"", type:"A"}};
    const layout = {actor, item, editable:true, config:{dieTypes:["d4","d6","d8","d10","d12"]}};
    const mod = {id:"slow", label:"Slowed", signed:"-2", persistent:true};
    async function add(name, file, classes, context, selectors, attrs = "") {
        const render = hb.compile(await read("templates/" + file + ".hbs"));
        const markup = render({...layout, ...context}).replaceAll("systems/scrpg/", repo.href);
        samples.push('<article class="application ' + classes + '" data-sample="' + name + '" ' + attrs + '><div class="window-content">' + markup + '</div></article>');
        checks.push([name, selectors]);
    }
    await add("hero", "sheets/heroCharacter-sheet", "SCRPG sheet actor", {
        heroSheetLayout:"book", heroSheetStyled:true, bookCanEdit:true, bookStatusDice:[{zone:"green",rating:"d10",label:"Green"}]
    }, [[".sheet-tabs a[data-tab=info]"], [".sheet-tabs a[data-tab=powerabilities]"],
        [".scrpg-book-status-dice .scrpg-dice-zone"], [".scrpg-book-status-dice summary span"],
        [".scrpg-book-die-options button[data-book-die=d10] span:last-child"],
        [".scrpg-book-die-options button[data-book-die=d12] span:last-child"], ['input[placeholder="Bonus/Penalty Name"]',"placeholder"]]);
    await add("scene", "sheets/scene-sheet", "SCRPG sheet actor", {sceneDifficulty:"difficult"}, [
        [".scrpg-scene-guide dt"], [".scrpg-scene-initiative h4"], [".scrpg-plan-roster-wrap h2"],
        [".scrpg-plan-opening textarea","placeholder"]
    ]);
    await add("challenge", "sheets/challenge-planner", "SCRPG sheet actor", {
        maxRows:true, choices:[{id:"simple",label:"Simple",selected:true}],
        rows:[{id:"timer",title:"Cross the bridge",timer:true,useSceneTracker:true}]
    }, [[".scrpg-challenge-type > span"], ["select[name='system.challengeType']"],
        ['button[data-challenge-action="challenge"]'], ['button[data-challenge-action="add"]',"disabled"],
        [".scrpg-challenge-tracker-note strong"]]);
    await add("environment", "sheets/environment-sheet", "SCRPG sheet actor", {environmentGM:true}, [
        [".sheet-tabs a[data-tab=info]"], [".sheet-tabs a[data-tab=minions]"], [".scrpg-env-panel h3"]
    ]);
    await add("villain", "sheets/villain-npc", "scrpg-npc sheet actor", {}, [
        ['textarea[placeholder="What changes their Status?"]',"placeholder"]
    ]);
    await add("summon", "sheets/summon-npc", "scrpg-npc sheet actor", {
        npcName:"Summon", savingDie:[{value:"d8", label:"d8", selected:true}],
        compactCombat:{scratch:4, chipTrays:[{id:"pool",chips:[mod]}]}, onCombat:true, combat:true
    }, [[".npc-creation-chart thead th"],[".npc-creation-chart tbody td"],
        ['input[placeholder="Example: Make Minion"]',"placeholder"]]);
    await add("lieutenant", "sheets/lieutenant-npc", "scrpg-npc sheet actor", {
        npcName:"Lieutenant", productLabel:"Lieutenant", showProductToken:true
    }, [['button[data-npc-action="choose-portrait"]'], ['button[data-npc-action="create"]']]);
    await add("minion-group", "sheets/minion-group-npc", "scrpg-npc sheet actor", {
        npcName:"Minion group", productLabel:"Minion Group", batchOpen:true
    }, [['button[data-npc-action="group-save"]']]);
    await add("summons-roster", "sheets/summons-roster", "scrpg-npc sheet actor", {
        rosterEditable:false, selected:"Actor.summon", combat:true, detail:{name:"Companion",combatCanRoll:true,
            compactCombat:{scratch:4, chipTrays:[{id:"pool",chips:[mod]}]}}
    }, [[".npc-product-type"], [".npc-compact-chip .scrpg-mod-chip-value"],
        [".npc-compact-chip .scrpg-mod-chip-name"], ['button[data-npc-chip-action="boost"]'],
        ['button[data-npc-chip-action="hinder"]']]);
    await add("power", "sheets/power-sheet", "SCRPG sheet item", {}, [[".scrpg-trait-description h4"]]);
    await add("personality", "sheets/personality-sheet", "SCRPG sheet item", {}, [
        [".personality-title input"], [".personality-description input", "placeholder"]
    ]);
    await add("modifier", "sheets/mod-sheet", "SCRPG sheet item", {}, [[".mod-sheet th"]]);
    await add("principle", "sheets/principles-sheet", "SCRPG sheet item", {}, [[".principle-section"]]);
    await add("ability", "sheets/ability-sheet", "SCRPG sheet item", {}, [[".scrpg-ability-item-rules h3"]]);
    await add("campaign-editor", "sheets/campaign-journal", "scrpg-campaign-window", {
        canManage:true, editBlocks:true, name:"Campaign", blocks:[{key:"one", heading:"", body:""}], campaignDice:["d8"]
    }, [[".campaign-editor-tools button"], ["input[data-block-heading]","placeholder"],["textarea[data-block-body]","placeholder"]]);
    await add("campaign-read", "sheets/campaign-journal", "scrpg-campaign-window", {
        canManage:true, name:"Campaign", blocks:[{key:"one", heading:"Briefing", bodyHTML:"<p>Briefing notes.</p>"}]
    }, [[".campaign-masthead h2"], [".campaign-story h3"]]);
    await add("hero-creation", "apps/hero-creation", "scrpg-hero-creation", {
        currentField:"Archetype", tabs:[{id:"archetypes",title:"Archetypes",active:true},{id:"backgrounds",title:"Backgrounds",active:false}], busy:true
    }, [[".hero-create-banner h1"], [".hero-create-source-list input","placeholder"],
        [".hero-create-tabs [aria-pressed=true]","disabled"]]);
    await add("library-browser", "apps/compendium-browser", "scrpg-compendium-browser", {}, [
        [".scrpg-compendium-filters input[type=search]","placeholder"],[".scrpg-compendium-results th"],
        [".scrpg-compendium-toolbar button"]
    ]);
    await add("library-updater", "apps/compendium-content-installer", "", {
        gm:true, enabled:true, updateMode:true, chosenUpdates:0, rows:[{id:"one", name:"Sample", before:"Before", after:"After"}]
    }, [[".scrpg-installer-heading h2"], [".scrpg-update-comparison dt"],
        ['button[data-action="refresh"]'], ['button[data-action="applyUpdates"]',"disabled"]], 'id="scrpg-private-content-installer"');
    await add("effect-editor", "chat/combat-effect-editor", "dialog", {
        kind:"damage", attackMode:"single", ranks:[{label:"Mid",value:"mid",amount:4}], singleAmount:4
    }, [[".scrpg-effect-help"], ["select[data-effect-attack-mode]"], ["label.scrpg-effect-rank span"]]);
    await add("dice-chat", "chat/hero-creation-dice", "chat-message", {label:"Archetype",dice:[{die:"d10",label:"D10"}]}, [
        [".scrpg-power-dice-card h4"],["[data-power-source-die-index]"]
    ]);

    const dir = await mkdtemp(join(tmpdir(),"scrpg-paper-contrast-"));
    try {
        for (const theme of ["theme-light","theme-dark"]) {
            const file = join(dir, theme + ".html");
            await writeFile(file, '<!doctype html>' + css + '<style>body{display:block;overflow:auto}.application{position:relative;width:900px;max-height:none}</style>' +
                '<body class="' + theme + '">' + samples.map(markup => markup.replace('class="application ', 'class="application ' + theme + ' ')).join("") +
                '<output id="contrast-result"></output><script>window.onload=()=>{const out=document.querySelector("#contrast-result");try{' +
                'document.querySelectorAll(".tab,.sheet-tabs a:first-child").forEach(n=>n.classList.add("active"));' +
                'document.querySelectorAll(".scrpg-book-die-picker,.scrpg-update-comparison").forEach(n=>n.open=true);' +
                'out.textContent=JSON.stringify((' + measureContrast.toString() + ')(' + JSON.stringify(checks) +
                '));}catch(e){out.textContent=e.message;}};</script></body>');
            const {stdout} = await promisify(execFile)(browser, ["--headless","--disable-gpu","--allow-file-access-from-files",
                "--no-first-run","--virtual-time-budget=5000","--dump-dom",pathToFileURL(file).href], {timeout:8500, maxBuffer:4*1024*1024});
            const output = stdout.match(/<output id="contrast-result">([^<]*)<\/output>/)?.[1];
            assert.ok(output?.startsWith("["), theme + ": " + output);
            const results = JSON.parse(output);
            assert.equal(results.length, checks.reduce((n, [,selectors]) => n + selectors.length, 0));
            const failed = results.filter(({ratio, threshold}) => ratio < threshold);
            assert.deepEqual(failed, [], theme);
            const min = Math.min(...results.map(result => result.ratio));
            t.diagnostic(theme + ": " + results.length + " measured text samples; lowest contrast " + min + ":1");
        }
    } finally {
        await rm(dir, {recursive:true,force:true});
    }
});
