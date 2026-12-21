const writes = new WeakMap();
const FORM_SOURCE_FLAG = "minionFormSource";

export function canAttachCompanionForm(actor, user) {
    return ["summon","sidekick"].includes(actor?.type) && actor.isOwner && !actor.pack &&
        !actor.isToken && actor.canUserModify?.(user,"update") === true;
}

export function canAttachForm(actor, user) {
    return actor?.type === "summon" && canAttachCompanionForm(actor,user);
}

export function attachSummonForm(actor, item, user) {
    if (actor?.type !== "summon") return Promise.resolve(false);
    return attachCompanionForm(actor,item,user,()=>actor.type==="summon");
}

/** Copy a readable Minion Form onto an editable world companion; do not apply its rules. */
export function attachCompanionForm(actor, item, user, authorized = ()=>true) {
    if (!canAttachCompanionForm(actor,user) || !authorized() || item?.type !== "minionForm" || !item.id || !item.uuid ||
        !item.testUserPermission(user,"LIMITED")) return Promise.resolve(false);
    const prior = writes.get(actor) ?? Promise.resolve();
    const next = prior.catch(() => {}).then(async () => {
        if (!canAttachCompanionForm(actor,user) || !authorized() || !item.testUserPermission(user,"LIMITED")) return false;
        const source = item.getFlag("scrpg",FORM_SOURCE_FLAG) ?? item._stats?.compendiumSource ?? item.uuid;
        const existing = actor.items.find(entry => entry.type === "minionForm" &&
            (entry.uuid === item.uuid || entry.getFlag("scrpg",FORM_SOURCE_FLAG) === source ||
             entry._stats?.compendiumSource === source));
        if (existing) return existing;
        const copy = item.toObject();
        delete copy._id;
        delete copy.folder;
        delete copy.ownership;
        copy.flags = {...copy.flags,scrpg:{...copy.flags?.scrpg,[FORM_SOURCE_FLAG]:source}};
        const [created] = await actor.createEmbeddedDocuments("Item",[copy]);
        return created ?? false;
    });
    writes.set(actor,next);
    return next;
}
