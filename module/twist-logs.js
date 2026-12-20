import {attachAdventureNotes} from "./adventure-gm-notes.js";

/** Historical Twist entries are snapshots, independent of their reusable Actor. */
export const TWIST_CATEGORIES = ["environment", "scene", "challenge", "story"];
export const TWIST_SEVERITIES = ["minor", "major"];
export const TWIST_LOG_LIMIT = 100;
const SUPPORTED = new Set(["scene", "adventure", "challenge"]);
const selected = new WeakMap();
const busy = new WeakSet();
const notesBusy = new WeakSet();
const notesDrafts = new WeakMap();
const NOTES_MAX = 24000;
const NOTES_PAGE_FLAG = "sceneGmNotesPage";
const notesType = actor => actor.type === "environment" ? "Environment" : "Scene";
const notesActorFlag = (actor,slot) => slot==="guidelines" ? "environmentSpawnGuidelinesActorUuid" : actor.type === "environment" ? "environmentGmNotesActorUuid" : "sceneGmNotesActorUuid";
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

const isPrivate = doc => typeof doc?.testUserPermission === "function" && Number(doc.ownership?.default ?? 0) <= 0 &&
    !Array.from(game.users ?? []).some(user => !user.isGM && doc.testUserPermission(user,"LIMITED"));
const privateWorldActor = actor => !actor.pack && !actor.isToken && !actor.parent && isPrivate(actor);
const editable = sheet => game.user.isGM && sheet.isEditable && sheet.actor.isOwner && privateWorldActor(sheet.actor);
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
    const rows = current(actor);
    if (actor.type === "challenge" && source.uuid && rows.some(row=>row.uuid === source.uuid)) throw Error("This Twist is already linked.");
    const next = appendTwist(rows, twistSnapshot(source, id()));
    if (!next) throw Error("This Twist could not be logged. Check its type and the log limit.");
    return next;
}

async function addManual(sheet) {
    if (!canCreate()) return warn("Only a GM with permission to create world Actors can add a new Twist. Drop an existing Twist Actor instead.");
    return editLog(sheet, async actor => {
        if (current(actor).length >= TWIST_LOG_LIMIT) return warn("This Twist log is full.");
        const fields = await foundry.applications.api.DialogV2.input({
            window:{title:actor.type === "challenge" ? "Create and link a Twist" : "Log a new Twist"},
            content:`<p>This creates a reusable world Twist in the Actors directory and adds a snapshot here.</p>
                <label>Name <input type="text" name="name" maxlength="180" required /></label>
                <label>Category <select name="category"><option value="environment">Environment</option><option value="scene" ${actor.type === "scene" ? "selected" : ""}>Scene</option><option value="challenge" ${actor.type === "challenge" ? "selected" : ""}>Challenge</option><option value="story" ${actor.type === "adventure" ? "selected" : ""}>Story</option></select></label>
                <label>Severity <select name="severity"><option value="minor">Minor</option><option value="major">Major</option></select></label>
                <label>Description <textarea name="description" maxlength="6000" rows="3"></textarea></label>
                <label>Effect <textarea name="effect" maxlength="6000" rows="3"></textarea></label>`,
            ok:{label:actor.type === "challenge" ? "Create and link" : "Create and log"}, rejectClose:false
        });
        if (!fields || !editable(sheet) || !canCreate()) return;
        const snapshot = twistSnapshot({name:fields.name,system:fields}, id());
        if (!snapshot) return warn("Enter a name and valid category and severity.");
        const {name,category,severity,description,effect} = snapshot;
        const folder = game.folders?.find?.(candidate=>candidate.name === "Twists" && candidate.type === "Actor" &&
            !candidate.pack && !candidate.folder && !candidate._source?.folder);
        // The standard createActor sorter creates/reuses the world folder if it is absent.
        const twist = await actorClass().create({name,type:"twist",ownership:{default:0},
            ...(folder?.id ? {folder:folder.id} : {}),system:{category,severity,description,effect}});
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

function sceneNotesJournal(actor,slot) {
    const matches = Array.from(game.journal ?? []).filter(doc=>doc.flags?.scrpg?.[notesActorFlag(actor,slot)] === actor.uuid);
    if (matches.length > 1) throw Error("More than one journal is linked to this Scene's GM Notes. Resolve the duplicate in Journals before editing.");
    const journal = matches[0];
    if (!journal) return {};
    // Explicitly private for future players as well as every currently configured user.
    if (!journal.isOwner || !isPrivate(journal)) throw Error("This " + notesType(actor) + "'s GM Notes journal is shared. Make it private in Journals before editing notes here.");
    const pages = Array.from(journal.pages ?? []).filter(doc=>doc.type === "text" && doc.flags?.scrpg?.[NOTES_PAGE_FLAG]);
    if (pages.length !== 1) throw Error("This Scene's GM Notes page is missing or duplicated in its linked journal.");
    const page = pages[0];
    if (!isPrivate(page)) throw Error("This Scene's GM Notes page is shared. Make it private in Journals before editing notes here.");
    return {journal,page};
}

function notesMarkup(text) {
    const pre = element("pre");
    pre.append(element("span",text));
    return pre.outerHTML;
}

function readNotesMarkup(value) {
    const safe = document.createElement("template");
    safe.innerHTML = value;
    const pre = safe.content.firstElementChild;
    return pre?.tagName === "PRE" && safe.content.children.length === 1 ? pre.textContent : renderText(value);
}

function canEditSceneNotes(sheet) {
    const actor = sheet.actor;
    return game.user.isGM && ["scene","environment"].includes(actor?.type) && actor.uuid && !actor.pack && !actor.isToken && !actor.parent &&
        actor.isOwner && sheet.isEditable;
}

export function attachPrivatePlanningNotes(sheet,panel,prefix="scrpg-private-"+id(),{slot,title="GM Notes"}={}) {
    const actor = sheet.actor;
    const heading = element("h2",title);
    const section = element("section","",{class:"scrpg-scene-gm-notes","aria-labelledby":`${prefix}-note-heading`});
    heading.id = `${prefix}-note-heading`;
    section.append(heading,element("p","Stored in a separate GM-only journal, not in this "+notesType(actor)+"'s Actor data."));
    panel.append(section);
    if (!canEditSceneNotes(sheet)) {
        section.append(element("p","Open an editable world "+notesType(actor)+" to save GM Notes."));
        return;
    }
    let page;
    try { ({page} = sceneNotesJournal(actor,slot)); }
    catch (error) { section.append(element("p",error.message,{role:"status"})); return; }
    const saved = page?.text?.content ?? "";
    const drafts = notesDrafts.get(sheet) ?? new Map();
    notesDrafts.set(sheet,drafts);
    const initial = drafts.get(slot) ?? {value:readNotesMarkup(saved),saved};
    const label = element("label","Notes",{for:`${prefix}-note-input`});
    const input = element("textarea","",{id:`${prefix}-note-input`,rows:"7",maxlength:String(NOTES_MAX),"data-scrpg-local":"",spellcheck:"true"});
    input.value = initial.value;
    input.addEventListener("input",()=>drafts.set(slot,{...initial,value:input.value}));
    // This is a journal draft, not a field submitted by the containing Actor form.
    input.addEventListener("change",event=>event.stopPropagation());
    const save = element("button","Save "+title,{type:"button"});
    const status = element("p","",{role:"status","aria-live":"polite"});
    const reload = element("button","Discard draft and reload saved notes",{type:"button"});
    reload.hidden = true;
    reload.addEventListener("click",()=>{
        try {
            initial.saved = sceneNotesJournal(actor,slot).page?.text?.content ?? "";
            initial.value = input.value = readNotesMarkup(initial.saved);
            drafts.delete(slot);
            reload.hidden = true;
            status.textContent = "Saved notes reloaded.";
        } catch (error) { status.textContent = error.message; }
    });
    save.addEventListener("click",async()=>{
        if (!canEditSceneNotes(sheet) || notesBusy.has(actor)) return;
        notesBusy.add(actor);
        save.disabled = input.disabled = true;
        try {
            const latest = sceneNotesJournal(actor,slot);
            if ((latest.page?.text?.content ?? "") !== initial.saved) {
                reload.hidden = false;
                throw Error("GM Notes changed elsewhere. Copy this draft if needed, then reload the saved notes.");
            }
            const text = input.value.slice(0,NOTES_MAX);
            const content = notesMarkup(text);
            if (latest.page) await latest.page.update({"text.content":content});
            else if (text.trim()) {
                const Journal = foundry.documents.JournalEntry.implementation;
                if (!Journal.canUserCreate(game.user)) throw Error("You need permission to create a private Journal before saving these notes.");
                const created = await Journal.create({name:title+": "+actor.name,ownership:{default:0},
                    flags:{scrpg:{[notesActorFlag(actor,slot)]:actor.uuid}},pages:[{name:"GM Notes",type:"text",ownership:{default:-1},
                        flags:{scrpg:{[NOTES_PAGE_FLAG]:true}},text:{format:1,content}}]});
                if (!created?.id) throw Error("The GM Notes journal was not created. Your draft is still here.");
            }
            initial.saved = sceneNotesJournal(actor,slot).page?.text?.content ?? "";
            initial.value = text;
            drafts.delete(slot);
            status.textContent = "GM Notes saved.";
        } catch (error) { status.textContent = error.message; }
        finally { save.disabled = input.disabled = false; notesBusy.delete(actor); }
    });
    section.append(label,input,save,reload,status);
}

async function readableTwist(uuid) {
    if (!uuid || !game.user.isGM) return null;
    const target = await fromUuid(uuid).catch(()=>null);
    return target?.documentName === "Actor" && target.type === "twist" &&
        target.testUserPermission(game.user,"OBSERVER") ? target : null;
}

function bindOpenTwist(item,row) {
    if (!row.uuid) return;
    void readableTwist(row.uuid).then(target=>{
        if (!item.isConnected) return;
        if (!target?.sheet) {
            item.append(element("p","Source Twist unavailable; preserved snapshot shown."));
            return;
        }
        const button = element("button","Open Twist",{type:"button","aria-label":`Open Twist ${row.name}`});
        button.addEventListener("click",()=>void readableTwist(row.uuid).then(source=>{
            if (!source?.sheet) return warn("The source Twist is unavailable. Its snapshot remains here.");
            return source.sheet.render(source.sheet.isV2 ? {force:true} : true);
        }).catch(warn));
        item.append(button);
    }).catch(warn);
}

export function bindTwistLog(sheet, html) {
    const actor = sheet.actor;
    if (!game.user.isGM || !actor || !SUPPORTED.has(actor.type)) return;
    const root = html?.[0] ?? html;
    const challenge = actor.type === "challenge";
    const selector = challenge ? "[data-scrpg-twist-log]" : ".scrpg-scene-plan,.scrpg-adventure-plan";
    const form = root?.matches?.(selector) ? root : root?.querySelector?.(selector);
    if (!form || form.querySelector("[data-twist-log-drop]")) return;
    const title = challenge ? "Twists" : actor.type === "scene" ? "Twists That Have Occurred" : "Twists";
    const tabLabel = actor.type === "scene" ? "Notes" : "GM Notes";
    const prefix = `scrpg-twist-${id()}`;
    const tabBar = element("nav", "", {"data-scrpg-twist-tabs":"",role:"tablist","aria-label":`${actor.type} sections`,class:"scrpg-plan-buttons"});
    const content = element("div","",{id:`${prefix}-main`,role:"tabpanel",class:"scrpg-twist-overview","aria-labelledby":`${prefix}-main-tab`});
    const panel = element("section","",{id:`${prefix}-log`,role:challenge ? "region" : "tabpanel",...(challenge ? {"aria-label":title} : {"aria-labelledby":`${prefix}-log-tab`}),class:"scrpg-plan-panel","data-twist-log-drop":""});
    if (challenge) form.append(panel);
    else {
        const body = Array.from(form.children).filter(child => child.tagName !== "HEADER");
        for (const child of body) content.append(child);
        form.append(tabBar,content,panel);
        const buttons = [element("button","Overview",{id:`${prefix}-main-tab`,role:"tab",type:"button","aria-controls":content.id}),
            element("button",tabLabel,{id:`${prefix}-log-tab`,role:"tab",type:"button","aria-controls":panel.id})];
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
    }
    if (actor.type === "scene") attachPrivatePlanningNotes(sheet,panel,prefix);
    if (actor.type === "adventure") attachAdventureNotes(sheet,panel);
    const heading = element("h2",title);
    const logHeader=element("div","",{class:"scrpg-twist-log-heading"});
    logHeader.append(heading);
    panel.append(logHeader);
    const allowed = editable(sheet);
    panel.append(element("p",privateWorldActor(actor) ? "Keep this planning Actor private. Its log is part of the Actor data." : "This log is read-only until the Actor is in the world and private to GMs."));
    if (allowed) {
        panel.append(element("p",challenge ? "Drop a Twist Actor to add it as a challenge option." : "Drop a Twist Actor here to record what happened. Repeated occurrences can each have an entry."));
        if (canCreate()) {
            const add = element("button",challenge ? "+" : "Add Twist",{type:"button","aria-label":"Add Twist",title:"Add Twist"});
            add.addEventListener("click",()=>void addManual(sheet).catch(warn));
            (challenge ? logHeader : panel).append(add);
        }
        panel.addEventListener("dragover",event=>{event.preventDefault();event.stopPropagation();});
        panel.addEventListener("drop",event=>{
            event.preventDefault(); event.stopPropagation();
            const data=foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
            if (!data?.uuid) return warn("Drop a Twist Actor from the Actors directory or a compendium.");
            void editLog(sheet,async actor=>{
                const target=await readableTwist(data.uuid);
                if (!target) {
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
            bindOpenTwist(item,row);
        }
    }
}

export function registerTwistLogs() {
    Hooks.on("renderActorSheet",bindTwistLog);
}
