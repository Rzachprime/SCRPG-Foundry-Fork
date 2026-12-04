import { mkdir, readFile, readdir, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import assert from "node:assert/strict";

// Usage: set FOUNDRY_APP_ROOT, then node scripts/Build-MacroPack.mjs <new/empty output>.
const core = process.env.FOUNDRY_APP_ROOT;
if (!core || !process.argv[2]) throw new Error("Set FOUNDRY_APP_ROOT and pass an empty macro pack directory.");
const output = resolve(process.argv[2]);
await mkdir(output, {recursive: true});
if ((await readdir(output)).length) throw new Error("Refusing to overwrite a nonempty compendium.");
const source = new URL("../pack-sources/macros.json", import.meta.url);
const entries = JSON.parse(await readFile(source, "utf8"));
const {ClassicLevel} = createRequire(join(core, "package.json"))("classic-level");
const native = await import(pathToFileURL(join(core, "common", "server.mjs")).href);
const collection = native.documents.BaseMacro.metadata.collection;
const db = new ClassicLevel(output, {keyEncoding: "utf8", valueEncoding: "json"});
try {
    await db.open();
    const macros = db.sublevel(collection, {valueEncoding: "json"});
    await macros.batch(entries.map(value => ({type: "put", key: value._id, value})));
    assert.deepEqual((await macros.values().all()).sort(byId), entries.sort(byId));
} finally {
    await db.close();
}
for (const name of await readdir(output)) {
    if (["LOCK", "LOG", "LOG.old"].includes(name)) await unlink(join(output, name));
}
function byId(a,b) {return a._id.localeCompare(b._id);}
