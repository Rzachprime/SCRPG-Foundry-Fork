/** Historical Twist entries are snapshots, independent of their reusable Actor. */
export const TWIST_CATEGORIES = ["environment", "scene", "challenge", "story"];
export const TWIST_SEVERITIES = ["minor", "major"];
export const TWIST_LOG_LIMIT = 100;
const SUPPORTED = new Set(["scene", "adventure"]);
const selected = new WeakMap();
const busy = new WeakSet();
const clean = (value, max) => String(value ?? "").trim().slice(0, max);

export function twistSnapshot(source, id) {
    const name = clean(source?.name, 180);
    const {category, severity} = source?.system ?? {};
    if (!name || !id || !TWIST_CATEGORIES.includes(category) || !TWIST_SEVERITIES.includes(severity)) return null;
    return {id, uuid: clean(source.uuid, 250), name, category, severity,
        description: clean(source.system.description, 6000), effect: clean(source.system.effect, 6000)};
}

export function appendTwist(rows, snapshot) {
    if (!snapshot || rows.length >= TWIST_LOG_LIMIT || rows.some(row => row.id === snapshot.id)) return null;
    return [...rows, snapshot];
}

export function removeTwist(rows, id) {
    const next = rows.filter(row => row.id !== id);
    return next.length === rows.length ? null : next;
}

const editable = sheet => sheet.isEditable && sheet.actor.isOwner;
const actorClass = () => foundry.documents.Actor.implementation;
const canCreate = () => game.user.isGM && actorClass().canUserCreate(game.user);
const warn = error => ui.notifications.warn(error?.message ?? error);
const current = actor => Array.from(actor.system.twistLog ?? []);
const id = () => foundry.utils.randomID();

async function editLog(sheet, change) {
    const actor = sheet.actor;
    if (!editable(sheet) || busy.has(actor)) return;
    busy.add(actor);
    try {
        const next = await change(actor);
        if (next && editable(sheet)) await actor.update({"system.twistLog": next});
    } finally { busy.delete(actor); }
}

function append(actor, source) {
    const next = appendTwist(current(actor), twistSnapshot(source, id()));
    if (!next) throw Error("This Twist could not be logged. Check its type and the log limit.");
    return next;
}

async function addManual(sheet) {
    if (!canCreate()) return warn("Only a GM with permission to create world Actors can add a new Twist. Drop an existing Twist Actor instead.");
    return editLog(sheet, async actor => {
        if (current(actor).length >= TWIST_LOG_LIMIT) return warn("This Twist log is full.");
        const fields = await foundry.applications.api.DialogV2.input({
            window:{title:"Log a new Twist"},
            content:`<p>This creates a reusable Twist in the Actors directory and adds a snapshot here.</p>
                <label>Name <input type="text" name="name" maxlength="180" required /></label>
                <label>Category <select name="category"><option value="environment">Environment</option><option value="scene" ${actor.type === "scene" ? "selected" : ""}>Scene</option><option value="challenge">Challenge</option><option value="story" ${actor.type === "adventure" ? "selected" : ""}>Story</option></select></label>
                <label>Severity <select name="severity"><option value="minor">Minor</option><option value="major">Major</option></select></label>
                <label>Description <textarea name="description" maxlength="6000" rows="3"></textarea></label>
                <label>Effect <textarea name="effect" maxlength="6000" rows="3"></textarea></label>`,
            ok:{label:"Create and log"}, rejectClose:false
        });
        if (!fields || !editable(sheet) || !canCreate()) return;
        const snapshot = twistSnapshot({name:fields.name,system:fields}, id());
        if (!snapshot) return warn("Enter a name and valid category and severity.");
        const {name,category,severity,description,effect} = snapshot;
        const twist = await actorClass().create({name,type:"twist",system:{category,severity,description,effect}});
        if (!twist) return;
        if (!editable(sheet)) return warn("The reusable Twist was created, but this log is no longer editable.");
        try { return append(actor,twist); }
        catch (error) { warn(`The reusable Twist was created but not logged. ${error.message}`); }
    });
}

function element(tag, text, attrs = {}) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,value);
    return node;
}

function renderText(value) {
    // Foundry actor descriptions may be HTML. Show the text, not executable markup or embedded media.
    const safe = document.createElement("template");
    safe.innerHTML = value.replace(/<\/(?:p|li|div|h[1-6])>|<br\s*\/?>/gi, "\n");
    safe.content.querySelectorAll("script,style,template").forEach(node=>node.remove());
    return safe.content.textContent.trim();
}

export function bindTwistLog(sheet, html) {
    const actor = sheet.actor;
    if (!actor || !SUPPORTED.has(actor.type)) return;
    const root = html?.[0] ?? html;
    const form = root?.matches?.(".scrpg-scene-plan,.scrpg-adventure-plan") ? root : root?.querySelector?.(".scrpg-scene-plan,.scrpg-adventure-plan");
    if (!form || form.querySelector("[data-scrpg-twist-tabs]")) return;
    const title = actor.type === "scene" ? "Twists That Have Occurred" : "Current Events";
    const prefix = `scrpg-twist-${id()}`;
    const tabBar = element("nav", "", {"data-scrpg-twist-tabs":"",role:"tablist","aria-label":`${actor.type} sections`,class:"scrpg-plan-buttons"});
    const content = element("div","",{id:`${prefix}-main`,role:"tabpanel",class:"scrpg-twist-overview","aria-labelledby":`${prefix}-main-tab`});
    const panel = element("section","",{id:`${prefix}-log`,role:"tabpanel","aria-labelledby":`${prefix}-log-tab`,class:"scrpg-plan-panel","data-twist-log-drop":""});
    const body = Array.from(form.children).filter(child => child.tagName !== "HEADER");
    for (const child of body) content.append(child);
    form.append(tabBar,content,panel);
    const buttons = [element("button","Overview",{id:`${prefix}-main-tab`,role:"tab",type:"button","aria-controls":content.id}),
        element("button",title,{id:`${prefix}-log-tab`,role:"tab",type:"button","aria-controls":panel.id})];
    tabBar.append(...buttons);
    const select = (index, focus = false) => {
        selected.set(sheet,index);
        [content,panel].forEach((target,i) => { target.hidden = index !== i; });
        buttons.forEach((button,i) => {
            button.setAttribute("aria-selected",String(index === i));
            button.tabIndex = index === i ? 0 : -1;
        });
        if (focus) buttons[index].focus();
    };
    buttons.forEach((button,i) => button.addEventListener("click",()=>select(i)));
    tabBar.addEventListener("keydown",event=>{
        const i=buttons.indexOf(event.target);
        if (i<0 || !["ArrowLeft","ArrowRight","Home","End"].includes(event.key)) return;
        event.preventDefault(); select(event.key==="Home" ? 0 : event.key==="End" ? 1 : 1-i,true);
    });
    select(selected.get(sheet) ?? 0);
    panel.append(element("h2",title));
    const allowed = editable(sheet);
    if (allowed) {
        panel.append(element("p","Drop a Twist Actor here to record what happened. Repeated occurrences can each have an entry."));
        if (canCreate()) {
            const add = element("button","Add Twist…",{type:"button"});
            add.addEventListener("click",()=>void addManual(sheet).catch(warn));
            panel.append(add);
        }
        panel.addEventListener("dragover",event=>{event.preventDefault();event.stopPropagation();});
        panel.addEventListener("drop",event=>{
            event.preventDefault(); event.stopPropagation();
            const data=foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
            if (!data?.uuid) return warn("Drop a Twist Actor from the Actors directory or a compendium.");
            void editLog(sheet,async actor=>{
                const target=await fromUuid(data.uuid);
                if (target?.documentName!=="Actor" || target.type!=="twist" || !target.testUserPermission(game.user,"OBSERVER")) {
                    return warn("Only readable Twist Actors can be logged here.");
                }
                if (editable(sheet)) return append(actor,target);
            }).catch(warn);
        });
    }
    const rows = current(actor);
    if (!rows.length) panel.append(element("p","No Twists recorded yet."));
    if (rows.length) {
        const list = element("ol");
        panel.append(list);
        for (const row of rows) {
            const item = element("li");
            item.append(element("h3",row.name),element("p",`${row.category} · ${row.severity}`));
            for (const key of ["description","effect"]) {
                if (!row[key]) continue;
                item.append(element("p",renderText(row[key]),{style:"white-space:pre-wrap"}));
            }
            if (allowed) {
                const remove = element("button","Remove from log",{type:"button","aria-label":`Remove ${row.name} from log`});
                remove.addEventListener("click",()=>void editLog(sheet,actor=>removeTwist(current(actor),row.id)).catch(warn));
                item.append(remove);
            }
            list.append(item);
        }
    }
}

export function registerTwistLogs() {
    Hooks.on("renderActorSheet",bindTwistLog);
}
