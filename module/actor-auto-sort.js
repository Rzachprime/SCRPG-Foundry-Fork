const ACTOR_FOLDER_NAMES = Object.freeze({
    hero: "Heroes",
    villain: "Villains",
    lieutenant: "Lieutenants",
    singleMinion: "Individual Minions",
    sidekick: "Sidekicks",
    minionGroup: "Minion Control",
    minion: "Minion Rosters (Legacy)",
    summon: "Summons",
    summonsRoster: "Summons Rosters",
    scene: "Scenes",
    challenge: "Challenges",
    twist: "Twists",
    adventure: "Adventures",
    environment: "Environments"
});

function actorFolderName(type) {
    return Object.hasOwn(ACTOR_FOLDER_NAMES, type) ? ACTOR_FOLDER_NAMES[type] : undefined;
}

function isMatchingFolder(folder, name) {
    return folder?.type === "Actor" && folder.name === name &&
        !folder.pack && !folder.folder && !folder._source?.folder;
}

function isUnassignedWorldActor(actor, world, user) {
    return Boolean(actor?.id && !actor.parent && !actor.isEmbedded &&
        !actor.isToken && !actor.inCompendium && !actor.pack &&
        !actor.folder && !actor._source?.folder &&
        world.actors?.get(actor.id) === actor && actor.canUserModify(user, "update"));
}

/**
 * Sort only from the initiating client's createActor hook. Foundry has already
 * saved the new Actor; a folder error must never cancel or delete that Actor.
 */
export function registerActorAutoSort({ hooks, world, Folder, logger = console }) {
    const pendingFolders = new Map();

    function getFolder(name, user) {
        const existing = world.folders.find(folder => isMatchingFolder(folder, name));
        if (existing) return existing;
        if (!Folder.canUserCreate(user)) return null;

        // Share in-flight creation by folder name. A failure can be retried by
        // the next new Actor, but never moves an Actor that was already saved.
        if (!pendingFolders.has(name)) {
            const pending = Promise.resolve()
                .then(() => Folder.create({ name, type: "Actor", folder: null, sorting: "a" }))
                .finally(() => pendingFolders.delete(name));
            pendingFolders.set(name, pending);
        }
        return pendingFolders.get(name);
    }

    async function placeActor(actor, options, userId) {
        const user = world.user;
        const name = actorFolderName(actor?.type);
        if (!user || user.id !== userId || !name || options?.scrpgAutoSort === false ||
            !isUnassignedWorldActor(actor, world, user)) return;

        try {
            const folder = await getFolder(name, user);
            // Respect any folder assignment or deletion while Folder.create was pending.
            if (!folder?.id || !isMatchingFolder(world.folders.get(folder.id), name) ||
                actorFolderName(actor.type) !== name || !isUnassignedWorldActor(actor, world, user)) return;
            await actor.update({ folder: folder.id });
        } catch (error) {
            logger.warn("SCRPG | Could not auto-sort newly created actor; its current folder was left as-is.", error);
        }
    }

    hooks.on("createActor", placeActor);
}
