import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { minionSave, lieutenantSave, summonDieFromEffect, minionAllowedActions,
    groupCounts, groupReinforce, groupRequestedRolls, groupDamageSaves,
    prototypePortraitUpdate } from "../module/npcs/rules.js";
import { normalizeSummonLinks, worldMinionId, addSummonLink,
    assignSummonAbility, removeSummonLink } from "../module/npcs/summon-links.js";

test("individual minion damage rules do not use lieutenant damage rules", () => {
    assert.equal(minionSave("d8", 0).outcome, "no-damage");
    assert.equal(minionSave("d8", 16).outcome, "roll-save");
    assert.equal(lieutenantSave("d8", 16).outcome, "immediate-knockout");
    assert.deepEqual(minionSave("d8", 5, 4).changes, { knockedOut: true });
    assert.deepEqual(minionSave("d8", 5, 5).changes, { die: "d6", knockedOut: false });
    assert.equal(minionSave("d4", 3, 3).outcome, "saved");
});

test("creation table covers boundaries and one-action summons stay restricted", () => {
    const samples = [[-3,"d4"],[0,"d4"],[1,"d6"],[3,"d6"],[4,"d8"],[7,"d8"],[8,"d10"],[11,"d10"],[12,"d12"],[40,"d12"]];
    for (const [result, die] of samples) assert.equal(summonDieFromEffect(result), die);
    assert.throws(() => summonDieFromEffect(""));
    assert.deepEqual(minionAllowedActions("Boost"), ["Boost"]);
    assert.equal(minionAllowedActions("").length, 5);
    assert.deepEqual(minionAllowedActions("Recover"), []);
});

test("horde saves affect only original tier once and conserve active and defeated counts", () => {
    const initial = { d4: 2, d6: 1, d8: 5, d12: 4 };
    const next = groupDamageSaves(initial, "d8", 5, [3, 5, 8, 2]);
    assert.deepEqual(next, { counts: { d4: 2, d6: 3, d8: 1, d10: 0, d12: 4 }, defeated: 2, downgraded: 2, unchanged: 0 });
    assert.deepEqual(groupDamageSaves(initial, "d4", 3, [4, 1]), {
        counts: { d4: 1, d6: 1, d8: 5, d10: 0, d12: 4 }, defeated: 1, downgraded: 0, unchanged: 1
    });
    assert.equal(groupReinforce(next.counts, "d10", 2).d10, 2);
    assert.throws(() => groupReinforce(next.counts, "d10", 3), /at most 12/);
    assert.equal(groupRequestedRolls(initial, "d12", 4), 4);
    assert.throws(() => groupRequestedRolls(initial, "d8", 6));
    assert.throws(() => groupRequestedRolls({ d8: 101 }, "d8", 101));
    assert.throws(() => groupCounts({ d4: -1 }));
    assert.throws(() => groupDamageSaves(initial, "d8", 4, [null]));
});

test("portrait can be reused for a prototype token without updating placed tokens", () => {
    assert.deepEqual(prototypePortraitUpdate("tokens/test.webp"), { "prototypeToken.texture.src": "tokens/test.webp" });
    assert.throws(() => prototypePortraitUpdate(""));
});

const id = "0123456789abcdef";
const id2 = "0123456789abcde0";
const heroId = "0123456789abcde1";
const abilityId = "0123456789abcde2";

test("summons tab only links visible world actors of an allowed type", () => {
    const actor = { id, type: "summon", visible: true, isToken: false };
    assert.equal(worldMinionId({ type: "Actor", uuid: "Actor." + id }, actor), id);
    for (const type of ["singleMinion", "minionGroup", "minion"]) {
        assert.equal(worldMinionId({ type: "Actor", uuid: "Actor." + id }, { ...actor, type }), id);
    }
    assert.equal(worldMinionId({ type: "Actor", uuid: "Compendium.scrpg.summons.Actor." + id }, actor), null);
    assert.equal(worldMinionId({ type: "Actor", uuid: "Actor." + id }, { ...actor, visible: false }), null);
    assert.equal(worldMinionId({ type: "Actor", uuid: "Actor." + id }, { ...actor, type: "villain" }), null);
    assert.equal(worldMinionId({ type: "Actor", uuid: "Actor." + id }, { ...actor, isToken: true }), null);
});

test("multiple summon links retain association independently; unlink does not delete actors", async () => {
    let flag;
    let writes = 0;
    const hero = { id: heroId, type: "hero", isOwner: true, items: new Map([[abilityId, { type: "ability" }]]),
        getFlag: () => flag, async setFlag(scope, key, value) {
            assert.equal(scope, "scrpg"); assert.equal(key, "summonLinks"); flag = value; writes++;
        }
    };
    assert.equal(await addSummonLink(hero, id), true);
    assert.equal(await addSummonLink(hero, id2), true);
    assert.equal(await addSummonLink(hero, id), false);
    assert.equal(await assignSummonAbility(hero, id, abilityId), true);
    assert.equal(await assignSummonAbility(hero, id2, id), false);
    assert.deepEqual(flag, [{ actorId: id, abilityId }, { actorId: id2, abilityId: "" }]);
    assert.equal(await removeSummonLink(hero, id), true);
    assert.deepEqual(flag, [{ actorId: id2, abilityId: "" }]);
    hero.isOwner = false;
    assert.equal(await removeSummonLink(hero, id2), false);
    assert.equal(writes, 4);
    assert.equal(normalizeSummonLinks([{ actorId: id }, { actorId: id }]).length, 1);
});

const root = process.env.FOUNDRY_APP_ROOT;

test("minion, summon, horde and hero roster templates render with shared art and chart controls", { skip: !root }, async () => {
    const hb = createRequire(join(root, "package.json"))("handlebars").create();
    hb.registerHelper("checked", x => x ? "checked" : "");
    hb.registerHelper("eq", (a, b) => a === b);
    hb.registerHelper("scrpgDieLabel", x => x);
    const source = path => readFile(new URL("../templates/" + path, import.meta.url), "utf8");
    for (const name of ["npc-portrait", "npc-abilities", "npc-product-overview", "npc-product-name", "npc-product-pages", "summon-creation-chart"]) {
        hb.registerPartial("systems/scrpg/templates/partials/" + name + ".hbs", await source("partials/" + name + ".hbs"));
    }
    const single = hb.compile(await source("sheets/minion-npc.hbs"));
    const data = { npcName: "Test", system: { dieType: "d8" }, editable: true, basicActions: ["Attack"] };
    const minion = single({ ...data, titleLabel: "Minion", productNPC:true, productLabel:"Minion",
        productCount:1, productAbilityLabel:"Abilities", showProductToken:true, npcPortrait:"minion.webp", prototypeImage:"separate-token.webp" });
    assert.match(minion, /portrait-to-token/);
    assert.doesNotMatch(minion, /data-single-die-damage|name="system.knockedOut"/);
    assert.doesNotMatch(minion, /name="system.dieType"/);
    assert.match(minion, /npc-product-banner/);
    assert.match(minion, /data-npc-action="choose-product-token"/);
    assert.match(minion, /separate-token.webp/);
    assert.doesNotMatch(minion, /data-summon-creation-result/);
    const summon = single({ ...data, titleLabel: "Summon", isSummon: true });
    assert.match(summon, /summonerId/);
    assert.match(summon, /0 or less/);
    assert.match(summon, /Dismiss summon/);
    assert.doesNotMatch(summon, /npc-product-banner|system.description|choose-product-token/);
    assert.doesNotMatch(summon, /Pay minor twist/);
    const horde = hb.compile(await source("sheets/minion-group-npc.hbs"))({
        ...data, activeCount: 10, productGroup:true, productCanEditCount:true, productPerHero:true, productLabel:"Minions",
        buckets: [{ value: "d8", label: "d8", count: 10 }]
    });
    assert.match(horde, /10 active/);
    assert.match(horde, /npc-product-count-picker/);
    assert.match(horde, /system.encounterMode/);
    assert.doesNotMatch(horde, /name="system\.counts/);
    assert.match(horde, /data-npc-action="group-save"/);
    const hero = hb.compile(await source("partials/hero-summons.hbs"))({
        canEditSummonLinks: true, summonLinks: [{ id, name: "Spirit", img: "tokens/spirit.webp",
            openable: true, abilities: [{ id: abilityId, name: "Call Spirit", selected: true }] }]
    });
    assert.match(hero, /data-summon-link-drop/);
    assert.match(hero, /Call Spirit/);
    assert.match(hero, /tokens\/spirit.webp/);
    assert.match(hero, /Minion-Maker creation chart/);
});

test("portrait controls call only portrait and prototype-token writes on the actor", async () => {
    const calls = [];
    globalThis.foundry = { appv1: { sheets: { ActorSheet: class {} } },
        applications: { apps: { FilePicker: { implementation: class {
            constructor(config) { this.config = config; }
            async browse() { await this.config.callback("user-art.webp"); }
        } } } }
    };
    globalThis.ui = { notifications: { info() {}, warn() {} } };
    const { SCRPGMinionSheet } = await import("../module/sheets/SCRPGNPCSheets.js");
    const sheet = new SCRPGMinionSheet();
    sheet.actor = { img: "old-art.webp", isOwner: true, system: {},
        async update(patch) { calls.push(patch); if (patch.img) this.img = patch.img; } };
    await sheet.handleNPCAction("choose-portrait", {});
    await sheet.handleNPCAction("portrait-to-token", {});
    assert.deepEqual(calls, [{ img: "user-art.webp" }, { "prototypeToken.texture.src": "user-art.webp" }]);
});
