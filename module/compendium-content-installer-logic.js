/** Opt-in world import of creation content from the separately enabled private data module. */
export const PRIVATE_LIBRARY_ID = "scrpg-private-library";
const pack = (name, type, folder) => ({name, type, folder});
export const CONTENT_CATEGORIES = [
    {id: "hero-creation", folder: "Hero Creation", packs: [
        pack("core-powers", "power", "Powers"), pack("core-qualities", "quality", "Qualities"),
        pack("core-hero-backgrounds", "backgrounds", "Backgrounds"), pack("core-hero-power-sources", "powerSources", "Power Sources"),
        pack("core-hero-archetypes", "archetypes", "Archetypes"), pack("core-hero-personalities", "personality", "Personalities"),
        pack("core-hero-principles", "principles", "Principles"), pack("dawn-power-sources", "powerSources", "Power Sources")
    ]},
    {id: "hero-abilities", folder: "Hero Abilities", packs: [
        pack("core-hero-green", "ability", "Green Abilities"), pack("core-hero-yellow", "ability", "Yellow Abilities"),
        pack("core-hero-red", "ability", "Red Abilities"), pack("dawn-hero-abilities", "ability", "Dawn of the Shardborne")
    ]},
    {id: "villain-creation", folder: "Villain Creation", packs: [
        pack("core-villain-approaches", "villainApproach", "Approaches"), pack("core-villain-archetypes", "villainArchetype", "Archetypes")
    ]},
    {id: "villain-abilities", folder: "Villain Abilities, Upgrades & Masteries", packs: [
        pack("core-villain-abilities", "ability", "Abilities"), pack("core-villain-upgrades", "ability", "Upgrades"),
        pack("core-villain-masteries", "ability", "Villainous Masteries")
    ]}
];
const ROOT_FOLDER = "SCRPG Private Library";
const DOCUMENT_ID = /^[a-zA-Z0-9]{16}$/;
const BATCH_SIZE = 40;

// Foundry isGM also includes Assistant GMs. Import requires the full GM role.
export function canInstallCompendiumContent(user) {
    return user?.role === (globalThis.CONST?.USER_ROLES.GAMEMASTER ?? 4);
}

function requireGM(world) {
    if (!canInstallCompendiumContent(world.user)) throw Error("Only a Game Master can install private library content.");
}

function sourceUuid(packName, id) {
    return `Compendium.${PRIVATE_LIBRARY_ID}.${packName}.Item.${id}`;
}

function installedSources(world) {
    return new Set(world.items.map(item => item._stats?.compendiumSource ?? item._source?._stats?.compendiumSource));
}

function packError(category, name, error) {
    return `${category.folder} / ${name}: ${error?.message ?? error}`;
}

export async function previewCompendiumContent(world) {
    requireGM(world);
    const enabled = world.modules.get(PRIVATE_LIBRARY_ID)?.active === true;
    const categories = CONTENT_CATEGORIES.map(category => ({
        id: category.id, label: category.folder, total: 0, installed: 0, pending: 0, missingPacks: 0, sources: []
    }));
    const errors = [];
    if (!enabled) return {enabled, categories, errors};

    const installed = installedSources(world);
    for (const [i, definition] of CONTENT_CATEGORIES.entries()) {
        const category = categories[i];
        for (const spec of definition.packs) {
            const source = world.packs.get(`${PRIVATE_LIBRARY_ID}.${spec.name}`);
            if (source?.visible !== true || source.documentName !== "Item") {
                category.missingPacks++;
                continue;
            }
            try {
                const index = await source.getIndex({fields: ["type"]});
                const ids = new Set(Array.from(index.values(), entry => entry.type === spec.type && entry._id).filter(id => DOCUMENT_ID.test(id)));
                if (ids.size !== index.size) {
                    errors.push(packError(definition, spec.name, "Some entries are malformed or do not match the expected Item type; they will be skipped."));
                }
                const pending = [...ids].filter(id => !installed.has(sourceUuid(spec.name, id)));
                category.total += ids.size;
                category.pending += pending.length;
                category.installed += ids.size - pending.length;
                category.sources.push({spec, source, pending});
            } catch (error) {
                errors.push(packError(definition, spec.name, error));
            }
        }
    }
    return {enabled, categories, errors};
}

// A stable 16-character world ID makes a concurrent attempt target the same
// document. Provenance, never the item name or ID alone, is the dedupe key.
function stableId(value) {
    let h = 0xcbf29ce484222325n;
    for (const c of value) h = ((h ^ BigInt(c.codePointAt(0))) * 0x100000001b3n) & 0xffffffffffffffffn;
    return h.toString(16).padStart(16, "0");
}

async function ensureFolder(world, folders, name, parent = null) {
    const lookup = () => world.folders.find(folder => !folder.pack && folder.type === "Item" &&
        folder.name === name && (folder.folder?.id ?? folder._source?.folder ?? null) === parent);
    const existing = lookup();
    if (existing) return existing;
    const id = stableId(`scrpg-private-library:folder:${parent ?? "world"}:${name}`);
    try {
        if (world.folders.get(id)) throw Error("The stable folder ID is already in use.");
        const result = await folders.create({_id: id, name, type: "Item", folder: parent, sorting: "a"}, {keepId: true});
        if (!result?.id) throw Error("The folder was not created.");
        return result;
    } catch (error) {
        const concurrent = lookup();
        if (concurrent) return concurrent;
        throw error;
    }
}

/** Keep native source grouping within Foundry's four-level world folder limit for Hero and Villain imports. */
export function heroImportFolderPath(spec, sourceFolders, item) {
    if (!spec.folder) return [];
    const ancestry = [];
    const seen = new Set();
    for (let parent = item.folder; parent && ancestry.length < 4;) {
        const folder = typeof parent === "string" ? sourceFolders?.get(parent) : parent;
        const id = folder?.id ?? folder?._id;
        if (!id || seen.has(id) || !folder.name?.trim()) break;
        seen.add(id);
        ancestry.unshift(folder.name.trim());
        parent = folder.folder ?? folder._source?.folder;
    }
    return ancestry.length ? [spec.folder, ancestry.join(" / ")] : [spec.folder];
}

function folderResolver(world, folderClass, root) {
    const pending = new Map();
    async function resolve(path) {
        if (!path.length) return root.id;
        const key = JSON.stringify(path);
        if (!pending.has(key)) {
            const operation = resolve(path.slice(0,-1))
                .then(parent=>ensureFolder(world, folderClass, path.at(-1), parent))
                .then(folder=>folder.id)
                .catch(err=>{pending.delete(key);throw err;});
            pending.set(key,operation);
        }
        return pending.get(key);
    }
    return resolve;
}

async function prepareItem(world, spec, source, id, resolveFolder) {
    const uuid = sourceUuid(spec.name, id);
    if (!source.visible) throw Error("The source pack is no longer accessible.");
    const doc = await source.getDocument(id);
    if (doc?.uuid !== uuid || doc.type !== spec.type) {
        throw Error("Source entry changed or no longer matches the expected Item.");
    }
    const data = world.items.fromCompendium(doc, {clearFolder: true, clearOwnership: true});
    data._id = stableId(uuid);
    if (world.items.get(data._id)) throw Error("The stable world Item ID is already in use; existing Item was left untouched.");
    data.folder = await resolveFolder(heroImportFolderPath(spec, source.folders, doc));
    data.ownership = {default: 0}; // CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE
    data._stats = {...data._stats, compendiumSource: uuid};
    return data;
}

async function installPack(world, itemClass, row, definition, resolveFolder, result) {
    const {spec, source, pending} = row;
    for (let offset = 0; offset < pending.length; offset += BATCH_SIZE) {
        const ids = pending.slice(offset, offset + BATCH_SIZE);
        const sources = installedSources(world);
        const prepared = await Promise.allSettled(ids.filter(id => !sources.has(sourceUuid(spec.name, id)))
            .map(id => prepareItem(world, spec, source, id, resolveFolder)));
        const freshSources = installedSources(world);
        const entries = [];
        const rejected = [];
        for (const entry of prepared) {
            if (entry.status === "rejected") rejected.push(entry.reason?.message ?? String(entry.reason));
            else if (!freshSources.has(entry.value._stats.compendiumSource)) entries.push(entry.value);
        }
        const range = `${spec.name} (entries ${offset + 1}–${offset + ids.length})`;
        if (rejected.length) result.errors.push(packError(definition, range,
            `${rejected.length} could not be prepared: ${[...new Set(rejected)].join(" ")}`));
        if (!entries.length) continue;
        try {
            const created = await itemClass.createDocuments(entries, {keepId: true, fromCompendium: true});
            result.created += created.length;
            if (created.length !== entries.length) throw Error(`Created ${created.length} of ${entries.length} entries.`);
        } catch (error) {
            result.errors.push(packError(definition, range, `${error?.message ?? error} Refresh preview and retry; any saved entries are skipped.`));
        }
    }
}

let busy = false;
export async function installCompendiumContent(world, {itemClass, folderClass}, selectedIds) {
    requireGM(world);
    if (busy) throw Error("An import is already running. Wait for it to finish and refresh.");
    const selected = new Set(selectedIds);
    const result = {created: 0, errors: []};
    if (!CONTENT_CATEGORIES.some(({id}) => selected.has(id))) return result;
    busy = true;
    try {
        const preview = await previewCompendiumContent(world);
        if (!preview.enabled) throw Error("Enable SCRPG Private Library under Manage Modules first.");
        result.errors.push(...preview.errors);
        const pending = preview.categories.filter(category => selected.has(category.id) && category.pending);
        if (!pending.length) return result;
        const root = await ensureFolder(world, folderClass, ROOT_FOLDER);
        for (const category of pending) {
            const definition = CONTENT_CATEGORIES.find(d => d.id === category.id);
            try {
                const folder = await ensureFolder(world, folderClass, definition.folder, root.id);
                const resolveFolder = folderResolver(world, folderClass, folder);
                for (const row of category.sources) await installPack(world, itemClass, row, definition, resolveFolder, result);
            } catch (error) {
                result.errors.push(packError(definition, "folder/import", error));
            }
        }
        return result;
    } finally {
        busy = false;
    }
}
