import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerActorAutoSort } from "../module/actor-auto-sort.js";

const CORE_USER = "creating-client";
function makeHarness({ isGM = true, canCreateFolder = isGM } = {}) {
    const data = [];
    const warnings = [];
    const callbacks = new Map();
    const folderMap = new Map();
    const world = {
        user: { id: CORE_USER, isGM },
        actors: new Map(),
        folders: {
            find: predicate => [...folderMap.values()].find(predicate),
            get: id => folderMap.get(id)
        }
    };
    function seedFolder(source) {
        const folder = { id: "folder-" + (folderMap.size + 1), ...source };
        folderMap.set(folder.id, folder);
        return folder;
    }
    const Folder = { canUserCreate: user => user.id === CORE_USER && canCreateFolder, create: async source => {
        data.push(source);
        return seedFolder(source);
    } };
    registerActorAutoSort({
        hooks: { on: (name, callback) => callbacks.set(name, callback) },
        world, Folder, logger: { warn: (...args) => warnings.push(args) }
    });
    function newActor(type, overrides = {}) {
        const changes = [];
        const actor = {
            id: "actor-" + (world.actors.size + 1), type, folder: null,
            canUserModify: (user, action) => user?.id === CORE_USER && action === "update",
            update: async change => { changes.push(change); actor.folder = world.folders.get(change.folder); },
            ...overrides
        };
        world.actors.set(actor.id, actor);
        return { actor, changes };
    }
    const create = (actor, options = {}, userId = CORE_USER) => callbacks.get("createActor")(actor, options, userId);
    return { callbacks, world, Folder, data, warnings, newActor, create, seedFolder, folderMap };
}

test("bootstrap registers the create-only sorter and every manifest Actor type has a bucket", async () => {
    const bootstrap = readFileSync(new URL("../SCRPG.js", import.meta.url), "utf8");
    assert.match(bootstrap, /registerActorAutoSort\(\{ hooks: Hooks, world: game, Folder: foundry\.documents\.Folder\.implementation \}\)/);
    const manifest = JSON.parse(readFileSync(new URL("../system.json", import.meta.url), "utf8"));
    const expected = {
        hero: "Heroes", villain: "Villains", lieutenant: "Lieutenants",
        singleMinion: "Individual Minions", sidekick: "Sidekicks", minionGroup: "Minion Control",
        minion: "Minion Rosters (Legacy)", summon: "Summons", summonsRoster: "Summons Rosters",
        scene: "Scenes", challenge: "Challenges", twist: "Twists", adventure: "Adventures", environment: "Environments"
    };
    assert.deepEqual(Object.keys(manifest.documentTypes.Actor).sort(), Object.keys(expected).sort());
    const h = makeHarness();
    assert.deepEqual([...h.callbacks.keys()], ["createActor"]);
    for (const [type, name] of Object.entries(expected)) {
        const { actor, changes } = h.newActor(type);
        await h.create(actor);
        assert.equal(actor.folder?.name, name);
        assert.deepEqual(changes, [{ folder: actor.folder.id }]);
    }
    assert.equal(h.data.length, Object.keys(expected).length);
    assert.ok(h.data.every(folder => folder.type === "Actor" && folder.folder === null && folder.sorting === "a"));
});

test("explicit locations, manual future moves, old actors, synthetic, pack and other-client creations stay untouched", async () => {
    const h = makeHarness();
    const adventure = h.seedFolder({ type: "Actor", name: "Adventure" });
    const preexisting = h.newActor("hero");
    const cases = [
        [h.newActor("hero", { folder: adventure }), {}, CORE_USER],
        [h.newActor("hero", { _source: { folder: adventure.id } }), {}, CORE_USER],
        [h.newActor("hero", { parent: {} }), {}, CORE_USER],
        [h.newActor("hero", { isEmbedded: true }), {}, CORE_USER],
        [h.newActor("hero", { isToken: true }), {}, CORE_USER],
        [h.newActor("hero", { pack: "world.heroes" }), {}, CORE_USER],
        [h.newActor("hero", { inCompendium: true }), {}, CORE_USER],
        [h.newActor("other"), {}, CORE_USER],
        [h.newActor("toString"), {}, CORE_USER],
        [h.newActor("hero"), {}, "remote-client"],
        [h.newActor("hero"), { scrpgAutoSort: false }, CORE_USER],
        [h.newActor("hero", { canUserModify: () => false }), {}, CORE_USER]
    ];
    for (const [{ actor, changes }, options, userId] of cases) {
        await h.create(actor, options, userId);
        assert.deepEqual(changes, []);
    }
    assert.deepEqual(preexisting.changes, []);
    assert.deepEqual(h.data, []);

    const fresh = h.newActor("hero");
    await h.create(fresh.actor);
    await fresh.actor.update({ folder: adventure.id });
    assert.equal(fresh.actor.folder, adventure);
    assert.equal(fresh.changes.length, 2);
});

test("ignores same-name folders of other types, packs and deeper hierarchies", async () => {
    const h = makeHarness();
    h.seedFolder({ type: "Item", name: "Heroes" });
    h.seedFolder({ type: "Actor", name: "Heroes", folder: "parent" });
    h.seedFolder({ type: "Actor", name: "Heroes", pack: "world.heroes" });
    const top = h.seedFolder({ type: "Actor", name: "Heroes", folder: null });
    const { actor, changes } = h.newActor("hero");
    await h.create(actor);
    assert.deepEqual(changes, [{ folder: top.id }]);
    assert.deepEqual(h.data, []);
});

test("same-client requests share one folder creation and respect intervening placement or deletion", async () => {
    const h = makeHarness();
    const adventure = h.seedFolder({ type: "Actor", name: "Adventure" });
    const original = h.Folder.create;
    let finish;
    const hold = new Promise(resolve => { finish = resolve; });
    let calls = 0;
    h.Folder.create = async source => { calls++; await hold; return original(source); };
    const actors = Array.from({ length: 4 }, () => h.newActor("hero"));
    const tasks = actors.map(({ actor }) => h.create(actor));
    await Promise.resolve();
    assert.equal(calls, 1);
    actors[2].actor.folder = adventure;
    h.world.actors.delete(actors[3].actor.id);
    finish();
    await Promise.all(tasks);
    assert.equal(h.data.length, 1);
    const [a, b, c, d] = actors;
    assert.equal(a.actor.folder, b.actor.folder);
    assert.equal(a.actor.folder.name, "Heroes");
    assert.equal(c.actor.folder, adventure);
    assert.deepEqual(c.changes, []);
    assert.deepEqual(d.changes, []);
});

test("players may reuse an existing folder, but only permitted users create one", async () => {
    const player = makeHarness({ isGM: false });
    const missing = player.newActor("hero");
    await player.create(missing.actor);
    assert.equal(missing.actor.folder, null);
    assert.deepEqual(player.data, []);
    const existing = player.seedFolder({ type: "Actor", name: "Heroes" });
    const usable = player.newActor("hero");
    await player.create(usable.actor);
    assert.equal(usable.actor.folder, existing);

    // Foundry v14 also allows users with the Assistant GM role to create Folders.
    const assistant = makeHarness({ isGM: false, canCreateFolder: true });
    const assisted = assistant.newActor("hero");
    await assistant.create(assisted.actor);
    assert.equal(assisted.actor.folder.name, "Heroes");

    const gm = makeHarness({ canCreateFolder: false });
    const blocked = gm.newActor("hero");
    await gm.create(blocked.actor);
    assert.equal(blocked.actor.folder, null);
    assert.deepEqual(gm.data, []);
});

test("failed folder creation leaves the actor where it was and allows a later attempt; failed actor update is not destructive", async () => {
    const h = makeHarness();
    const original = h.Folder.create;
    h.Folder.create = async () => { throw Error("folder failure"); };
    const first = h.newActor("hero");
    await h.create(first.actor);
    assert.equal(first.actor.folder, null);
    assert.deepEqual(first.changes, []);

    h.Folder.create = original;
    const second = h.newActor("hero", { update: async () => { throw Error("actor failure"); } });
    await h.create(second.actor);
    assert.equal(second.actor.folder, null);
    assert.equal(h.warnings.length, 2);

    const third = h.newActor("hero");
    await h.create(third.actor);
    assert.equal(third.actor.folder.name, "Heroes");
    assert.equal(first.actor.folder, null);
    assert.equal(second.actor.folder, null);
    assert.equal(h.data.length, 1);
});
