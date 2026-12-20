import {campaignMediaPath} from "./campaign-journal.js";

const maxNote=24000;
const maxBytes=20*1024*1024;
const raster=/\.(png|jpe?g|webp|gif|avif)$/i;
const types={png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",webp:"image/webp",gif:"image/gif",avif:"image/avif"};
const busy=new WeakSet();
const picker=()=>foundry.applications.apps.FilePicker.implementation;
const dialog=()=>foundry.applications.api.DialogV2;
const node=(tag,text="",attributes={})=>{
    const el=document.createElement(tag);
    el.textContent=text;
    for (const [key,value] of Object.entries(attributes)) el.setAttribute(key,value);
    return el;
};
const button=(text,action)=>{
    const el=node("button",text,{type:"button"});
    el.addEventListener("click",action);
    return el;
};
const canEdit=sheet=>game.user.isGM && sheet.isEditable && sheet.actor?.isOwner &&
    sheet.actor.type==="adventure" && !sheet.actor.pack && !sheet.actor.isToken && !sheet.actor.parent;
const privateDoc=doc=>doc.isOwner && Number(doc.ownership?.default ?? 0)<=0 &&
    !Array.from(game.users ?? []).some(user=>!user.isGM && doc.testUserPermission(user,"LIMITED"));

export function adventureArtworkPath(value) {
    const url=campaignMediaPath(value,true);
    return url && raster.test(url.split(/[?#]/,1)[0]) ? url : null;
}

export function adventureArtworkDirectory(worldId,actorId) {
    if (![worldId,actorId].every(value=>/^[\w-]+$/.test(value ?? ""))) throw Error("Artwork needs a saved world and Adventure.");
    return "worlds/"+worldId+"/scrpg-adventure-art/"+actorId;
}

export function adventureNotesJournal(actor) {
    const journals=Array.from(game.journal ?? []).filter(doc=>doc.flags?.scrpg?.adventureGmNotesActorUuid===actor.uuid);
    if (journals.length>1) throw Error("Multiple journals are linked to these GM Notes. Resolve the duplicate in Journals.");
    if (journals[0] && !privateDoc(journals[0])) throw Error("Make the Adventure GM Notes journal private in Journals before using this tab.");
    return journals[0];
}

async function getOrCreateJournal(sheet) {
    if (!canEdit(sheet)) throw Error("This Adventure is no longer editable.");
    const actor=sheet.actor;
    const existing=adventureNotesJournal(actor);
    if (existing) return existing;
    const Journal=foundry.documents.JournalEntry.implementation;
    if (!Journal.canUserCreate(game.user)) throw Error("Permission to create a private journal is required.");
    const created=await Journal.create({name:"Adventure GM Notes: "+actor.name,ownership:{default:0},
        flags:{scrpg:{adventureGmNotesActorUuid:actor.uuid}}});
    if (!created || !privateDoc(created)) throw Error("The private journal could not be created.");
    return created;
}

function noteData(result) {
    const text=String(result?.note ?? "").trim().slice(0,maxNote);
    if (!text) return null;
    return {
        name:String(result?.title ?? "").trim().slice(0,180) || "GM Note",type:"text",
        text:{format:1,content:node("pre",text).outerHTML}
    };
}

async function editNoteInput(page) {
    const form=node("div");
    const heading=node("label","Title");
    const input=node("input","",{name:"title",maxlength:"180",value:page?.name ?? ""});
    heading.append(input);
    const label=node("label","GM Note");
    const content=node("textarea",page ? readNote(page) : "",{name:"note",rows:"7",maxlength:String(maxNote),required:""});
    label.append(content);
    form.append(heading,label);
    const result=await dialog().input({window:{title:page ? "Edit GM Note" : "Add GM Note"},
        content:form.outerHTML,ok:{label:"Save Note"},rejectClose:false});
    return noteData(result);
}

function readNote(page) {
    const safe=node("template");
    safe.innerHTML=page.text?.content ?? "";
    safe.content.querySelectorAll("script,style,template").forEach(el=>el.remove());
    return safe.content.textContent.trim();
}

function artPage(path,name) {
    if (!adventureArtworkPath(path)) throw Error("Choose a PNG, JPEG, WebP, GIF, or AVIF image.");
    return {name:String(name).slice(0,180)||"Artwork",type:"image",src:path};
}

function sortedPages(journal) {
    return Array.from(journal?.pages ?? []).sort((a,b)=>a.sort-b.sort);
}

async function appendPage(sheet,data) {
    const journal=await getOrCreateJournal(sheet);
    const last=sortedPages(journal).at(-1);
    if (!canEdit(sheet) || !privateDoc(journal)) throw Error("The Adventure GM Notes are no longer editable.");
    const [page]=await journal.createEmbeddedDocuments("JournalEntryPage",[{
        ...data,ownership:{default:-1},sort:(last?.sort ?? 0)+CONST.SORT_INTEGER_DENSITY
    }]);
    if (!page) throw Error("The entry could not be saved.");
    return page;
}

async function ensureArtworkFolders(pickerApi,path) {
    const parts=path.split("/");
    for (const count of [3,4]) {
        const dir=parts.slice(0,count).join("/");
        const listing=await pickerApi.browse("data",dir).catch(()=>null);
        if (listing?.target!==dir) await pickerApi.createDirectory("data",dir);
    }
}

export async function uploadAdventureArtwork(sheet,file) {
    if (!canEdit(sheet) || !game.user.can("FILES_UPLOAD")) throw Error("You need permission to upload Adventure artwork.");
    const type=file.name.match(raster)?.[1].toLowerCase();
    if (!type || (file.type && file.type!==types[type]) || !file.size || file.size>maxBytes) {
        throw Error("Choose a PNG, JPEG, WebP, GIF, or AVIF file up to 20 MiB.");
    }
    await getOrCreateJournal(sheet);
    const directory=adventureArtworkDirectory(game.world.id,sheet.actor.id);
    const api=picker();
    await ensureArtworkFolders(api,directory);
    if (!canEdit(sheet) || !game.user.can("FILES_UPLOAD")) throw Error("Upload permission changed.");
    const stored=new File([file],"art-"+foundry.utils.randomID()+"."+type,{type:types[type]});
    const result=await api.upload("data",directory,stored,{}, {notify:false});
    if (!result?.path?.startsWith(directory+"/")) throw Error("Foundry did not return an uploaded artwork path in the Adventure folder.");
    return appendPage(sheet,artPage(result.path,file.name.replace(raster,"")));
}

function artworkName(path) {
    const name=path.split(/[?#]/,1)[0].split("/").at(-1).replace(raster,"");
    try {return decodeURIComponent(name);} catch {return name;}
}

export function attachAdventureNotes(sheet,panel) {
    if (!game.user.isGM) return;
    const section=node("section","",{class:"scrpg-adventure-gm-notes","aria-label":"GM Notes","data-adventure-gm-notes":""});
    panel.append(section);
    section.append(node("h2","GM Notes"),node("p","Notes and artwork links are stored in a separate, GM-only journal."));
    if (!canEdit(sheet)) { section.append(node("p","Open an editable world Adventure to add entries.")); return; }
    const actions=node("div","",{class:"scrpg-adventure-note-actions"});
    const list=node("ol","",{class:"scrpg-adventure-note-list"});
    const status=node("p","",{role:"status","aria-live":"polite"});
    const run=async (action,message)=>{
        if (!canEdit(sheet) || busy.has(sheet.actor)) return;
        busy.add(sheet.actor);
        try {
            const result=await action();
            if (result) { status.textContent=message; draw(); }
        } catch (error) { status.textContent=error.message; }
        finally {busy.delete(sheet.actor);}
    };
    const edit=page=>run(async()=>{
        const data=await editNoteInput(page);
        if (!data || !canEdit(sheet)) return;
        if (!page) return appendPage(sheet,data);
        if (!privateDoc(page) || !adventureNotesJournal(sheet.actor)) throw Error("This note is no longer private.");
        return page.update({name:data.name,"text.content":data.text.content});
    },"Note saved.");
    const remove=page=>run(async()=>{
        if (!await dialog().confirm({window:{title:"Remove this entry?"},
            content:"<p>This removes the entry from GM Notes. It does not delete the artwork file.</p>",rejectClose:false})) return;
        if (!canEdit(sheet) || !privateDoc(page) || !adventureNotesJournal(sheet.actor)) return;
        return page.delete();
    },"Entry removed.");
    const addExisting=path=>run(()=>appendPage(sheet,artPage(path,artworkName(path))),"Artwork linked.");
    const addFiles=files=>run(async()=> {
        let last;
        for (const file of files) {
            last=await uploadAdventureArtwork(sheet,file);
            draw();
        }
        return last;
    },"Artwork uploaded.");
    actions.append(button("+ Note",()=>void edit()));
    actions.append(button("Browse Artwork",()=>{
        const Picker=picker();
        void new Picker({type:"image",callback:path=>void addExisting(path)}).browse().catch(error=>{status.textContent=error.message;});
    }));
    if (game.user.can("FILES_UPLOAD")) {
        const files=node("input","",{type:"file",accept:Object.values(types).join(","),multiple:"",hidden:""});
        files.addEventListener("change",event=>{event.stopPropagation();const selected=Array.from(files.files);files.value="";void addFiles(selected);});
        actions.append(button("Upload Artwork",()=>files.click()),files);
    }
    const drop=node("div","Drop image files or Foundry File Picker artwork here.",{class:"scrpg-adventure-art-drop","data-adventure-art-drop":""});
    drop.addEventListener("dragover",event=>{event.preventDefault();event.stopPropagation();});
    drop.addEventListener("drop",event=>{
        event.preventDefault();
        event.stopPropagation();
        const files=Array.from(event.dataTransfer?.files ?? []);
        if (files.length) return void addFiles(files);
        const data=foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
        if (data?.fromFilePicker && data.type==="Tile" && adventureArtworkPath(data.texture?.src)) void addExisting(data.texture.src);
        else status.textContent="Drop a supported image here. Drop Twist Actors in the Twists section below.";
    });
    section.append(actions,drop,status,list);
    function draw() {
        list.replaceChildren();
        let pages;
        try { pages=sortedPages(adventureNotesJournal(sheet.actor)).filter(privateDoc); }
        catch(error) { status.textContent=error.message;return; }
        if (!pages.length) { list.append(node("li","No notes or artwork yet."));return; }
        for (const page of pages) {
            if (!["text","image"].includes(page.type)) continue;
            const row=node("li");
            row.append(node("h3",page.name));
            if (page.type==="text") {
                row.append(node("p",readNote(page),{class:"scrpg-adventure-note-text"}),button("Edit",()=>void edit(page)));
            } else {
                const path=adventureArtworkPath(page.src);
                if (path) {
                    const image=button("",()=>{
                        const {ImagePopout}=foundry.applications.apps;
                        void new ImagePopout({src:path,window:{title:page.name}}).render({force:true});
                    });
                    image.className="scrpg-adventure-note-image";
                    image.setAttribute("aria-label","Open "+page.name);
                    image.append(node("img","",{src:path,alt:page.name,loading:"lazy"}));
                    row.append(image);
                }
            }
            row.append(button("Remove",()=>void remove(page)));
            list.append(row);
        }
    }
    draw();
}
