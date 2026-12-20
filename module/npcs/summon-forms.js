const writes = new WeakMap();
const FORM_SOURCE_FLAG = "minionFormSource";

export function canAttachForm(summon, user) {
    return summon?.type === "summon" && summon.isOwner && !summon.pack &&
        !summon.isToken && summon.canUserModify(user, "update");
}

/** Copy a readable Minion Form onto a world Summon; never changes the source or its rules. */
export function attachSummonForm(summon, item, user) {
    if (!canAttachForm(summon,user) || item?.type !== "minionForm" || !item.id || !item.uuid ||
        !item.testUserPermission(user,"LIMITED")) return Promise.resolve(false);
    const prior = writes.get(summon) ?? Promise.resolve();
    const next = prior.catch(() => {}).then(async () => {
        if (!canAttachForm(summon,user) || !item.testUserPermission(user,"LIMITED")) return false;
        const source = item.getFlag("scrpg",FORM_SOURCE_FLAG) ?? item._stats?.compendiumSource ?? item.uuid;
        const existing = summon.items.find(entry => entry.type === "minionForm" &&
            (entry.uuid === item.uuid || entry.getFlag("scrpg",FORM_SOURCE_FLAG) === source ||
             entry._stats?.compendiumSource === source));
        if (existing) return existing;
        const copy = item.toObject();
        delete copy._id;
        delete copy.folder;
        delete copy.ownership;
        copy.flags = {...copy.flags,scrpg:{...copy.flags?.scrpg,[FORM_SOURCE_FLAG]:source}};
        const [created] = await summon.createEmbeddedDocuments("Item",[copy]);
        return created ?? false;
    });
    writes.set(summon,next);
    return next;
}
