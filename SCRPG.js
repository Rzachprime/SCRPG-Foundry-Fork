import { registerSceneCombatTracker } from "./module/scene-combat-tracker.js";
import { registerActorCreationDialog } from "./module/actor-create.js";
import {styleComicChatMessage} from "./module/chat-message-shell.js";
import {bindHeroOutChat} from "./module/hero-out.js";
import {registerEnvironmentSceneSetup} from "./module/environment-scene-setup.js";
import { SCRPGTwistSheet } from "./module/sheets/SCRPGTwistSheet.js";
import { registerTwistLogs } from "./module/twist-logs.js";
import { SCRPGPlanningSheet } from "./module/sheets/SCRPGEncounterSheets.js";
import { bindHeroCreationDiceCard } from "./module/sheets/SCRPGHeroCreationWizard.js";
import {registerChatQuickDice} from "./module/chat-quick-dice.js";
import { registerCombatCards } from "./module/combat-cards.js";
import { registerCampaignJournal } from "./module/sheets/SCRPGCampaignJournalSheet.js";
import { registerTokenArtEditor } from "./module/token-art-editor.js";
import { registerDataModels } from "./module/data/models.js";
import { registerActorAutoSort } from "./module/actor-auto-sort.js";
import { registerCreditsMenu } from "./module/credits.js";
import { registerCompendiumBrowser } from "./module/compendium-browser.js";
import { registerCompendiumContentInstaller, openCompendiumContentInstaller } from "./module/compendium-content-installer.js";
import { SCRPG } from "./module/config.js";
import SCRPGItemSheet from "./module/sheets/SCRPGItemSheet.js";
import { SCRPGVillainSheet, SCRPGLieutenantSheet, SCRPGMinionSheet, SCRPGSidekickSheet, SCRPGSummonSheet, SCRPGMinionGroupSheet } from "./module/sheets/SCRPGNPCSheets.js";
import { SCRPGSummonsRosterSheet } from "./module/sheets/SCRPGSummonsRosterSheet.js";
import SCRPGCharacterSheet from "./module/sheets/SCRPGCharacterSheet.js";

//register all handlebars templates
async function preloadHandlebarsTemplates() {
    const templatePaths = [
        "systems/scrpg/templates/partials/heroinfo.hbs",
        "systems/scrpg/templates/partials/book-hero-info.hbs",
        "systems/scrpg/templates/partials/hero-issue-points.hbs",
        "systems/scrpg/templates/partials/principles.hbs",
        "systems/scrpg/templates/partials/issuescollections.hbs",
        "systems/scrpg/templates/partials/powerquality.hbs",
        "systems/scrpg/templates/partials/book-roll-grid.hbs",
        "systems/scrpg/templates/partials/book-die-picker.hbs",
        "systems/scrpg/templates/partials/hero-status-dice.hbs",
        "systems/scrpg/templates/partials/hero-status-current.hbs",
        "systems/scrpg/templates/partials/hero-health-range.hbs",
        "systems/scrpg/templates/partials/abilities.hbs",
        "systems/scrpg/templates/partials/auxiliary.hbs",
        "systems/scrpg/templates/partials/auxiliarypowers.hbs",
        "systems/scrpg/templates/partials/abilitiestable.hbs",
        "systems/scrpg/templates/partials/formmodularcommon.hbs",
        "systems/scrpg/templates/partials/abilitiesmodeformcommon.hbs",
        "systems/scrpg/templates/partials/environment.hbs",
        "systems/scrpg/templates/partials/environmenttwist.hbs",
        "systems/scrpg/templates/partials/minions.hbs",
        "systems/scrpg/templates/partials/mod.hbs",
        "systems/scrpg/templates/chat/partials/modDisplay.hbs",
        "systems/scrpg/templates/partials/miniongroups.hbs",
        "systems/scrpg/templates/partials/minionsheetbuttons.hbs",
        "systems/scrpg/templates/partials/npc-abilities.hbs",
        "systems/scrpg/templates/partials/encounter-roster.hbs",
        "systems/scrpg/templates/partials/planning-difficulty.hbs",
        "systems/scrpg/templates/partials/scene-tracker-splash.hbs",
        "systems/scrpg/templates/partials/scene-initiative.hbs",
        "systems/scrpg/templates/partials/npc-portrait.hbs",
        "systems/scrpg/templates/partials/npc-product-overview.hbs",
        "systems/scrpg/templates/partials/npc-product-name.hbs",
        "systems/scrpg/templates/partials/npc-product-pages.hbs",
        "systems/scrpg/templates/partials/npc-compact-combat.hbs",
        "systems/scrpg/templates/partials/npc-current-die.hbs",
        "systems/scrpg/templates/partials/summon-creation-chart.hbs",
        "systems/scrpg/templates/partials/hero-summons.hbs",
        "systems/scrpg/templates/partials/book-companion-masthead.hbs",
        "systems/scrpg/templates/partials/book-hero-summons.hbs",
        "systems/scrpg/templates/partials/book-hero-minions.hbs",
        "systems/scrpg/templates/partials/hero-sidekicks.hbs",
        "systems/scrpg/templates/partials/hero-combat-page.hbs",
        "systems/scrpg/templates/partials/hero-divided-vitals.hbs",
        "systems/scrpg/templates/partials/hero-divided-combat.hbs"
    ];

    return foundry.applications.handlebars.loadTemplates(templatePaths);
};

// Register system-wide rules and personal presentation preferences.
function registerSystemSettings() {
    game.settings.register("scrpg", "heroSheetLayout", {
        config: true,
        scope: "user",
        name: "SCRPG.heroSheet.setting",
        hint: "SCRPG.heroSheet.hint",
        type: String,
        choices: {
            book: "SCRPG.heroSheet.book",
            beta: "SCRPG.heroSheet.beta",
            classic: "SCRPG.heroSheet.classic"
        },
        default: "book"
    });
    game.settings.register("scrpg", "coloredDice", {
        config: true,
        scope: "world",
        name: "SETTINGS.coloredDice.name",
        hint: "SETTINGS.coloredDice.hint",
        type: Boolean,
        default: true
    });
    game.settings.register("scrpg", "mod", {
        config: true,
        scope: "client",
        name: "SETTINGS.mod.name",
        hint: "SETTINGS.mod.hint",
        type: Boolean,
        default: true
    });
    game.settings.register("scrpg", "availableAbilities", {
        config: true,
        scope: "client",
        name: "SETTINGS.availableAbilities.name",
        hint: "SETTINGS.availableAbilities.hint",
        type: Boolean,
        default: true
    });
};

Hooks.once("init", function () {
    registerTokenArtEditor();
    registerTwistLogs();
    registerEnvironmentSceneSetup();
    console.log("SCRPG | Initialising SCRPG");

    CONFIG.SCRPG = SCRPG;
    registerDataModels();
    registerActorCreationDialog();
    registerSceneCombatTracker();

    // Keep the existing sheet registration IDs so old sheet preferences still resolve.
    const { DocumentSheetConfig } = foundry.applications.apps;
    const { Actor, Item } = foundry.documents;
    DocumentSheetConfig.registerSheet(Item, "SCRPG", SCRPGItemSheet, { makeDefault: true });
    // Keep the earlier villain configuration available for migrated sheets, but use the
    // dedicated sheet by default. Other actor types keep their existing sheet IDs.
    DocumentSheetConfig.registerSheet(Actor, "SCRPG", SCRPGCharacterSheet, {
        types: ["hero", "villain", "environment", "scene", "minion"], makeDefault: true
    });
    DocumentSheetConfig.registerSheet(Actor, "SCRPG", SCRPGVillainSheet, {
        types: ["villain"], makeDefault: true, label: "SCRPG Villain"
    });
    DocumentSheetConfig.registerSheet(Actor, "SCRPG", SCRPGLieutenantSheet, {
        types: ["lieutenant"], makeDefault: true, label: "SCRPG Lieutenant"
    });

    DocumentSheetConfig.registerSheet(Actor, "SCRPG", SCRPGSidekickSheet, {
        types: ["sidekick"], makeDefault: true, label: "SCRPG Sidekick"
    });
    DocumentSheetConfig.registerSheet(Actor, "SCRPG", SCRPGMinionSheet, {
        types: ["singleMinion"], makeDefault: true, label: "SCRPG Individual Minion"
    });
    DocumentSheetConfig.registerSheet(Actor, "SCRPG", SCRPGSummonSheet, {
        types: ["summon"], makeDefault: true, label: "SCRPG Summon"
    });

    DocumentSheetConfig.registerSheet(Actor, "SCRPG", SCRPGSummonsRosterSheet, {
        types: ["summonsRoster"], makeDefault: true, label: "SCRPG Summons Roster"
    });

    DocumentSheetConfig.registerSheet(Actor, "SCRPG", SCRPGMinionGroupSheet, {
        types: ["minionGroup"], makeDefault: true, label: "SCRPG Minion Group"
    });

    DocumentSheetConfig.registerSheet(Actor, "SCRPG", SCRPGTwistSheet, {
        types: ["twist"], makeDefault: true, label: "SCRPG Twist"
    });
    DocumentSheetConfig.registerSheet(Actor,"SCRPG",SCRPGPlanningSheet,{
        types:["challenge","adventure"],makeDefault:true,label:"SCRPG Adventure Planning"
    });

    registerSystemSettings();
    registerCreditsMenu();
    registerCompendiumContentInstaller();
    registerCompendiumBrowser({openContentInstaller: openCompendiumContentInstaller});
    registerCampaignJournal();
    registerCombatCards();
    registerChatQuickDice();
    Hooks.on("renderChatMessageHTML",bindHeroCreationDiceCard);
    Hooks.on("renderChatMessageHTML",bindHeroOutChat);
    Hooks.on("renderChatMessageHTML",(message,html)=>styleComicChatMessage(message,html));
    registerActorAutoSort({ hooks: Hooks, world: game, Folder: foundry.documents.Folder.implementation });

    void preloadHandlebarsTemplates().catch(error => console.error("SCRPG | Template preload failed", error));
});

// Preserve a selected value for hand-authored option lists (including old +1
// modifier labels persisted as numeric 1). Foundry v14 removed the select block.
Handlebars.registerHelper("scrpgStatusDiceLabel",(mode,zone)=>game.i18n.localize(mode)+" "+game.i18n.localize(zone));
Handlebars.registerHelper("scrpgDieLabel", (label, styled) => {
    if (!styled || !/^(?:d4|d6|d8|d10|d12)$/i.test(label)) return label;
    const die = String(label).toLowerCase();
    return new Handlebars.SafeString(`<span class="scrpg-polymath-die" data-die="${die}">${die}</span>`);
});
Handlebars.registerHelper("scrpgSelected", (selected, option) => {
    if (selected == null || option == null) return "";
    const a = String(selected), b = String(option);
    const integers = /^[+-]?\d+$/;
    return (a === b || (integers.test(a) && integers.test(b) && Number(a) === Number(b))) ? "selected" : "";
});

//handlebars helper that changes keywords used for ability/power aux to
//a color to allow for more generic handlebars partials
Handlebars.registerHelper("color", function (color) {
    let colors = {
        green: "green",
        yellow: "yellow",
        red: "red",
        green1: "green",
        green2: "green",
        green3: "green",
        yellow1: "yellow",
        yellow2: "yellow",
        red1: "red",
        villain: "villain",
        greenminor: "green",
        greenmajor: "green",
        yellowminor: "yellow",
        yellowmajor: "yellow",
        redminor: "red",
        redmajor: "red"
    }

    return colors[color.fn(this)];
});



// handlebars helper that returns the localize description of an ability type. Returns empty string on invalid.
Handlebars.registerHelper("getLocalizeAbilityTypeDescription", function (abilitytype) {

    if (abilitytype) { return game.i18n.localize(SCRPG.abilityType[abilitytype].desc); }
    return "";
});

// handlebars helper that returns the localize tooltip of an ability type. Returns empty string on invalid.
Handlebars.registerHelper("getLocalizeAbilityTypeTooltip", function (abilitytype) {

    if (abilitytype) { return game.i18n.localize(SCRPG.abilityType[abilitytype].tooltip); }
    return "";
});

// handlebars helper that returns the localized minion ability. Returns empty string on invalid.
Handlebars.registerHelper("getLocalizeMinionAbility", function (minionability) {

    if (minionability) { return game.i18n.localize(SCRPG.actionType[minionability]); }
    return "";
});

// handlebars helper that returns the localized bonus. Returns empty string on invalid 
Handlebars.registerHelper("getLocalizeMinionBonus", function (bonus) {

    if (bonus) { return game.i18n.localize(SCRPG.bonus[bonus]); }
    return "";
});

// handlebars helper if statement that checks system setting
Handlebars.registerHelper("ifSetting", function (setting, options) {
    let settingState = game.settings.get("scrpg", setting);
    if (settingState) {
        return new Handlebars.SafeString(options.fn(this));
    }
});
// handlebars helper that returns a css class depending if the abilities would be enabled by the scene/character status.
Handlebars.registerHelper("getAbilitiesEnabledFromStatusClass", function (mode, actor, options) {

    const muted = options?.hash?.soft
        ? "--scrpg-muted-ability-paper: color-mix(in srgb, var(--tier-paper) 55%, #e6e7e9); background-color: var(--scrpg-muted-ability-paper);"
        : "background: rgba(0, 0, 0, 0.4);";
    let setting = game.settings.get("scrpg", "availableAbilities")
    let scene = actor.scene;
    let actorStatus = actor.thirdDieName;
    let actorHealth = actor.wounds.value;

    if (setting) {
        if (actorHealth > 0) {
            if (mode == "out") { return muted }
        }
        if (scene == "red" || actorStatus == "red") {
            //Enable green, yellow and red
        } else if (scene == "yellow" || actorStatus == "yellow") {
            if (mode == "red" || mode == "red1") { return muted }
            //Enabled green
            //Enable yellow
        } else {
            if (mode == "yellow" || mode == "yellow1" || mode == "yellow2" || mode == "red" || mode == "red1") { return muted }
            //Enable green
        }
        if (actorHealth <= 0) {
            if (mode == "green" || mode == "yellow" || mode == "yellow1" || mode == "yellow2" || mode == "red" || mode == "red1") { return muted }
        }
    }

    return "";
});

Handlebars.registerHelper("multiple", function (n, content) {
    let result = "";
    for (let i = 0; i < n; i++) {
        content.data.index = i + 1;
        result += content.fn(i)
    }
    return result;
});
