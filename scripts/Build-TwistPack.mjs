import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, unlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createDataModels } from "../module/data/models.js";

// Usage: set FOUNDRY_APP_ROOT, then node scripts/Build-TwistPack.mjs <new/empty output>.
const corePath = process.env.FOUNDRY_APP_ROOT;
if (!corePath || !process.argv[2]) throw new Error("Set FOUNDRY_APP_ROOT and pass an empty Twist pack directory.");
const output = resolve(process.argv[2]);
await mkdir(output, {recursive:true});
if ((await readdir(output)).length) throw new Error("Refusing to overwrite a nonempty compendium.");
const native = await import(pathToFileURL(join(corePath, "common", "server.mjs")).href);
const readJSON = async path => JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
const manifest = await readJSON("../system.json");
const entries = await readJSON("../pack-sources/twist-examples.json");
const models = createDataModels(native);
globalThis.CONFIG = {Token:{}, Actor:{dataModels:models.Actor}, Item:{dataModels:models.Item}};
globalThis.game = {release:{version:manifest.compatibility.verified}, system:manifest, modules:new Map(), model:manifest.documentTypes};
const byId = (a,b) => a._id.localeCompare(b._id);
const actors = entries.map(([name,category,severity,page,description,effect]) => {
    const _id = createHash("sha256").update("scrpg.twist-examples\0" + name).digest("hex").slice(0,16);
    return new native.documents.BaseActor({_id, name, type:"twist", system:{category,severity,description,effect},
        flags:{scrpg:{source:"Core Rulebook", section:"Creating Twists (adapted)", page, example:true}}}, {strict:true}).toObject();
}).sort(byId);
assert.equal(new Set(actors.map(a => a._id)).size, actors.length);
const {ClassicLevel} = createRequire(join(corePath, "package.json"))("classic-level");
const db = new ClassicLevel(output, {keyEncoding:"utf8",valueEncoding:"json"});
try {
    await db.open();
    await db.batch(actors.map(value => ({type:"put", key:"!actors!" + value._id, value})));
    assert.deepEqual((await db.values().all()).sort(byId), JSON.parse(JSON.stringify(actors)));
} finally {
    await db.close();
}
for (const name of await readdir(output)) {
    if (["LOCK","LOG","LOG.old"].includes(name)) await unlink(join(output,name));
}
console.log(`Verified ${actors.length} Twist example actors.`);
