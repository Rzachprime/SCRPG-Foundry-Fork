import {canInstallCompendiumContent, PRIVATE_LIBRARY_ID} from "./compendium-content-installer-logic.js";

const ID = "[a-zA-Z0-9]{16}";
const privateItem = new RegExp(`^Compendium\\.${PRIVATE_LIBRARY_ID}\\.([\\w-]+)\\.(?:Item\\.(${ID})|Actor\\.(${ID})\\.Item\\.(${ID}))$`);
const privateActor = new RegExp(`^Compendium\\.${PRIVATE_LIBRARY_ID}\\.[\\w-]+\\.Actor\\.${ID}$`);
const actorItem = new RegExp(`^Actor\\.(${ID})\\.Item\\.(${ID})$`);
const worldItem = new RegExp(`^Item\\.(${ID})$`);
const backups = "SCRPG Private Library - Saved Edits";
const useText = item => item?._source?.system?.gameText ?? item?.system?.gameText;
const list = collection => collection?.values?.() ?? [];
const sourceFields = document => {
    const data = document?._source ?? document;
    return [data?._stats?.compendiumSource, data?.flags?.scrpg?.heroCreation?.sourceUuid,
        data?.flags?.core?.sourceId, data?._stats?.duplicateSource].filter(value => typeof value === "string" && value);
};

function findSources(document, world, visited = new Set()) {
    if (!document || visited.has(document)) return [];
    visited.add(document);
    return sourceFields(document).flatMap(source => {
        const worldId = worldItem.exec(source)?.[1];
        return worldId ? findSources(world.items.get(worldId), world, visited) : [source];
    });
}

function getOrigin(item, actor, world) {
    if (item.flags?.scrpg?.libraryEditedCopy || item._source?.flags?.scrpg?.libraryEditedCopy) return null;
    const declared = [...new Set(findSources(item, world).filter(src => src.startsWith("Compendium.")))];
    if (declared.length) return declared.length === 1 && privateItem.test(declared[0]) ? declared[0] : null;
    // Actor compendium imports preserve embedded IDs. Match the exact pair, not actor/item names.
    const actorSources = [...new Set(findSources(actor, world).filter(src => src.startsWith("Compendium.")))];
    const actorSource = actorSources.length === 1 && privateActor.test(actorSources[0]) ? actorSources[0] : null;
    const inherited = actorSource && `${actorSource}.Item.${item.id}`;
    return inherited && privateItem.test(inherited) ? inherited : null;
}

function targetFor(item, actor, world) {
    if (item?.type !== "ability" || typeof useText(item) !== "string") return null;
    const source = getOrigin(item, actor, world);
    return source ? {item, actor, source} : null;
}

function* targets(world) {
    for (const item of list(world.items)) {
        const target = targetFor(item, null, world);
        if (target) yield target;
    }
    for (const actor of list(world.actors)) for (const item of list(actor.items)) {
        const target = targetFor(item, actor, world);
        if (target) yield target;
    }
}

function resolveTarget(world, uuid) {
    const worldId = worldItem.exec(uuid)?.[1];
    if (worldId) return targetFor(world.items.get(worldId), null, world);
    const match = actorItem.exec(uuid);
    if (!match) return null;
    const [, actorId, itemId] = match;
    const actor = world.actors?.get(actorId);
    return targetFor(actor?.items?.get(itemId), actor, world);
}

async function loadSource(world, uuid, get) {
    const [, packName, itemId, actorId, embeddedId] = privateItem.exec(uuid);
    const pack = world.packs.get(`${PRIVATE_LIBRARY_ID}.${packName}`);
    if (pack?.visible !== true || pack.documentName !== (actorId ? "Actor" : "Item")) return null;
    const parent = await get(pack, actorId ?? itemId);
    if (actorId && parent?.uuid !== uuid.split(".Item.")[0]) return null;
    const item = actorId ? parent?.items?.get(embeddedId) : parent;
    return item?.uuid === uuid && item.type === "ability" && typeof useText(item) === "string" ? item : null;
}

async function hashText(text) {
    if (!globalThis.crypto?.subtle) return null;
    try {
        const hash = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
        return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
    } catch { return null; }
}

async function isOriginal(text, source) {
    const hashes = (source._source ?? source).flags?.scrpg?.libraryUpdate?.previousGameTextSha256;
    if (!Array.isArray(hashes) || !hashes.length) return false;
    const hash = await hashText(text);
    return hash !== null && hashes.includes(hash);
}

function requireGM(world) {
    if (!canInstallCompendiumContent(world.user)) throw Error("Only a Game Master can update imported library Items.");
}

export async function previewLibraryUpdates(world) {
    requireGM(world);
    const result = {enabled: world.modules.get(PRIVATE_LIBRARY_ID)?.active === true, rows: [], unavailable: 0, errors: []};
    if (!result.enabled) return result;
    const documents = new Map();
    const get = (pack, id) => {
        const key = `${pack.collection}.${id}`;
        if (!documents.has(key)) documents.set(key, Promise.resolve().then(() => pack.getDocument(id)));
        return documents.get(key);
    };
    for (const {item, actor, source} of targets(world)) {
        try {
            const doc = await loadSource(world, source, get);
            if (!doc) { result.unavailable++; continue; }
            const before = useText(item);
            const after = useText(doc);
            if (before === after) continue;
            const needsCopy = !(await isOriginal(before, doc));
            result.rows.push({id:item.uuid, name:item.name, actor:actor?.name, source, before, after, needsCopy});
        } catch (error) {
            result.unavailable++;
            result.errors.push(`${actor ? `${actor.name} / ` : ""}${item.name}: ${error.message}`);
        }
    }
    return result;
}

async function saveEditedCopy(world, {itemClass, folderClass}, item, row) {
    let folder = world.folders.find(f => !f.pack && f.type === "Item" && !f.folder && f.name === backups);
    folder ??= await folderClass.create({type:"Item", name:backups, sorting:"a"});
    if (!folder?.id) throw Error("The saved-edits folder could not be created.");
    const { _id, _stats, folder: oldFolder, ownership, ...data } = item.toObject();
    const flags = data.flags ??= {};
    delete flags.core?.sourceId;
    delete flags.scrpg?.heroCreation?.sourceUuid;
    delete flags.scrpg?.libraryUpdate;
    (flags.scrpg ??= {}).libraryEditedCopy = {originalItem:row.id, originalSource:row.source, ...(row.actor ? {actor:row.actor} : {})};
    const [copy] = await itemClass.createDocuments([{...data, name:`${data.name} (Saved Edit)`, folder:folder.id, ownership:{default:0}}]);
    if (!copy?.id) throw Error("The saved edit copy could not be verified.");
    return copy.id;
}

let busy = false;
export async function applyLibraryUpdates(world, deps, selectedRows) {
    requireGM(world);
    if (busy) throw Error("A library update is already running.");
    if (!world.modules.get(PRIVATE_LIBRARY_ID)?.active) throw Error("Enable the SCRPG Private Library first.");
    const result = {updated:0, preserved:0, errors:[]};
    busy = true;
    try {
        for (const row of new Map(selectedRows.map(row => [row.id, row])).values()) {
            try {
                const target = resolveTarget(world, row.id);
                if (!target || target.source !== row.source || useText(target.item) !== row.before) {
                    throw Error("The world Item changed since preview. Refresh and review again.");
                }
                const fresh = await loadSource(world, row.source, (pack, id) => pack.getDocument(id));
                if (!fresh || useText(fresh) !== row.after) throw Error("The library source changed since preview.");
                if (row.before === row.after) continue;
                if (!(await isOriginal(row.before, fresh))) {
                    if (!row.needsCopy) throw Error("The original text can no longer be verified. Refresh and review again.");
                    await saveEditedCopy(world, deps, target.item, row);
                    result.preserved++;
                }
                const live = resolveTarget(world, row.id);
                if (!live || live.source !== row.source || useText(live.item) !== row.before) {
                    throw Error("The world Item changed before saving. No update was applied.");
                }
                const updated = await live.item.update({"system.gameText":row.after});
                if (!updated || useText(updated) !== row.after) throw Error("Foundry did not confirm the saved Game Text.");
                result.updated++;
            } catch (error) {
                result.errors.push(`${row.actor ? `${row.actor} / ` : ""}${row.name}: ${error.message}`);
            }
        }
        return result;
    } finally { busy = false; }
}
