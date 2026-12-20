import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { readFile } from "node:fs/promises";

const root = process.env.FOUNDRY_APP_ROOT;

test("Foundry v14 evaluates Hero pools, individual dice and NPC saves asynchronously", {skip: !root}, async () => {
    const url = path => pathToFileURL(join(root,path)).href;
    const hooks = registerHooks({resolve(specifier, context, next) {
        const resolved = specifier.startsWith("@common/") ? url(specifier.replace("@common/","common/")) : specifier;
        return next(resolved, context);
    }});
    try {
        const {utils} = await import(url("common/server.mjs"));
        const {default: Roll} = await import(url("client/dice/roll.mjs"));
        const {default: parser} = await import(url("client/dice/parser.mjs"));
        const terms = await import(url("client/dice/terms/_module.mjs"));
        const require = createRequire(join(root, "package.json"));
        const RollGrammar = require("peggy").generate(await readFile(join(root, "client/dice/grammar.pegjs"), "utf8"));
        globalThis.foundry = {utils, dice:{Roll,terms,RollGrammar}, applications:{dice:{RollResolver:class {
            async awaitFulfillment() {}
            async addTerm() {}
            close() {}
        }}}};
        globalThis.CONFIG = {debug:{}, Dice:{rolls:[Roll], parser, terms:{d:terms.Die}, termTypes:terms, functions:{},
            fulfillment:{defaultMethod:"test",methods:{test:{handler: async die => die.mapRandomFace(.61)}}}}};
        globalThis.game = {settings:{get:()=>({})}};
        assert.throws(() => new Roll("d8").evaluateSync(), /synchronously evaluated/);
        for (const [formula, faces] of [["d8",[8]], ["{d12,d6,d8}",[12,6,8]], ["2d8kh + 1",[8]], ["d4",[4]], ["d12 - 2",[12]]]) {
            const rolled = await new Roll(formula).evaluate();
            assert.equal(Number.isInteger(rolled.total), true, formula);
            assert.deepEqual(rolled.dice.map(die=>die.faces), faces, formula);
        }
    } finally {
        hooks.deregister();
    }
});
