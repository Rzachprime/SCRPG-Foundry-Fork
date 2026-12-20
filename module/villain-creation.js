// Live documents only: no sourcebook text or private catalog is bundled.
const dice=["d4","d6","d8","d10","d12"];
const observe=(doc,user=game.user)=>doc?.visible===true && (!doc.testUserPermission || doc.testUserPermission(user,"OBSERVER"));
const writable=sheet=>sheet.isEditable && sheet.actor.isOwner && sheet.actor.type==="villain" && !sheet.actor.pack && !sheet.actor.isToken;
export function villainCreationKind(item) {
    if (["villainApproach", "villainArchetype"].includes(item?.type)) return item.type;
    if (item?.type !== "ability") return null;
    const flags = item.flags?.scrpg ?? {};
    if (flags.audience && flags.audience !== "villain") return null;
    if (item.system?.aux !== "villain" && flags.audience !== "villain" && !flags.villainGroup) return null;
    return flags.villainGroup || "Ability";
}

export async function villainCreationCatalog() {
    const entries = [];
    for (const pack of game.packs ?? []) {
        if (!observe(pack) || pack.documentName !== "Item") continue;
        let index;
        try { index=await pack.getIndex({fields:["flags.scrpg", "system.aux"]}); }
        catch { continue; }
        if (!observe(pack)) continue;
        for (const item of index) {
            const kind = villainCreationKind(item);
            if (kind) entries.push({uuid:pack.getUuid?.(item._id) ?? ["Compendium",pack.collection,"Item",item._id].join("."), name:item.name, kind, pack:pack.metadata.label});
        }
    }
    for (const item of game.items ?? []) {
        const kind=villainCreationKind(item);
        if (kind && observe(item) && item.uuid) entries.push({uuid:item.uuid,name:item.name,kind,pack:"World Items"});
    }
    return entries.sort((a,b) => a.name.localeCompare(b.name));
}

export async function applyVillainSelection(sheet, documents) {
    if (!writable(sheet)) return false;
    // Validate the whole selection before making any change. Names are not unique keys.
    for (const doc of documents) {
        if (!observe(doc) || !villainCreationKind(doc)) throw new Error("Choose visible Villain creation Items only.");
    }
    for (const type of ["villainApproach", "villainArchetype"]) {
        if (documents.filter(doc => doc.type === type).length > 1) throw new Error("Choose only one Approach and one Archetype per application.");
    }
    for (const doc of documents.filter(doc => doc.type !== "ability")) await sheet.applyVillainBuild(doc.toObject());
    const copies = documents.filter(doc => doc.type === "ability").map(doc => {
        const copy = doc.toObject();
        delete copy._id;
        copy.system = {...copy.system, aux:"villain",traitBindings:[]};
        return copy;
    });
    if (copies.length) await sheet.actor.createEmbeddedDocuments("Item", copies);
    return true;
}

function setDrag(event,data) {
    if (!event.dataTransfer) return;
    event.dataTransfer.setData("text/plain",JSON.stringify(data));
    event.dataTransfer.effectAllowed="copy";
}

export function bindVillainCreationDialog(root,sheet) {
    const list=root.querySelector("[data-villain-options]");
    root.querySelector("[data-villain-search]")?.addEventListener("input",event=>{
        const query=event.target.value.toLowerCase();
        list?.querySelectorAll("[data-villain-row]").forEach(row=>{row.hidden=!row.textContent.toLowerCase().includes(query);});
    });
    list?.querySelectorAll("[data-villain-drag-item]").forEach(control=>control.addEventListener("dragstart",event=>{
        setDrag(event,{type:"Item",uuid:control.dataset.villainDragItem});
    }));
    root.querySelectorAll("[data-villain-die-drag]").forEach(control=>control.addEventListener("dragstart",event=>{
        setDrag(event,{type:"scrpgHeroDie",die:control.dataset.villainDieDrag});
    }));
    const trait=()=>{
        const name=root.querySelector("[data-villain-trait-name]")?.value.trim();
        const type=root.querySelector("[data-villain-trait-type]")?.value;
        if (name && name.length<=180 && ["power","quality"].includes(type)) return {type:"scrpgHeroTrait",traitType:type,name};
        ui.notifications.warn("Enter a Power or Quality name first.");
        return null;
    };
    root.querySelector("[data-villain-drag-trait]")?.addEventListener("dragstart",event=>{
        const data=trait();
        if (data) setDrag(event,data);
        else event.preventDefault();
    });
    root.querySelector("[data-villain-create-trait]")?.addEventListener("click",async()=>{
        const data=trait();
        if (!data || !writable(sheet)) return;
        try {
            await sheet.actor.createEmbeddedDocuments("Item",[{type:data.traitType,name:data.name,system:{dieType:"d4"}}]);
            ui.notifications.info("Trait added. Assign its die on the Combat page.");
        } catch (error) { ui.notifications.warn(error.message); }
    });
}

export async function openVillainCreation(sheet, dropped = []) {
    if (!writable(sheet)) return;
    const entries = await villainCreationCatalog();
    for (const doc of dropped) {
        if (observe(doc) && doc.uuid && villainCreationKind(doc) && !entries.some(entry => entry.uuid === doc.uuid)) {
            entries.unshift({uuid:doc.uuid, name:doc.name, kind:villainCreationKind(doc), pack:"Dropped document"});
        }
    }
    const escape = value => foundry.utils.escapeHTML(String(value ?? ""));
    const selected = new Set(dropped.map(doc => doc.uuid).filter(Boolean));
    const options=entries.map(entry=>[
        '<div data-villain-row><label><input type="checkbox" name="choice" value="',escape(entry.uuid),'" ',
        selected.has(entry.uuid)?"checked":"",'> ',escape(entry.name),' <small>',escape(entry.kind),' · ',
        escape(entry.pack),'</small></label> <button type="button" draggable="true" data-villain-drag-item="',
        escape(entry.uuid),'">Drag</button></div>'
    ].join("")).join("");
    const content='<p>Choose an Approach, Archetype, and any abilities, Upgrades or Masteries you want to add. Existing abilities stay in place. Use the sheet’s Health calculation after changing the build.</p>'+
        '<label>Search <input type="search" data-villain-search placeholder="Name, category, or pack"></label>'+
        '<div style="max-height:300px;overflow:auto" data-villain-options>'+options+'</div>'+
        '<p>If no choices appear, check which creation Items you can see in Foundry. The helper does not enforce character creation limits.</p>'+
        '<fieldset><legend>Powers, Qualities & Dice</legend>'+
        '<label>Trait Type <select data-villain-trait-type><option value="power">Power</option><option value="quality">Quality</option></select></label>'+
        '<label>Trait Name <input data-villain-trait-name maxlength="180" placeholder="Name the trait"></label>'+
        '<button type="button" data-villain-drag-trait draggable="true">Drag Trait</button> <button type="button" data-villain-create-trait>Add Trait</button>'+
        '<p>Drop these dice onto a Power or Quality rating on the Villain’s Combat page.</p>'+
        dice.map(die=>'<button type="button" draggable="true" data-villain-die-drag="'+die+'">'+die+'</button>').join(" ")+'</fieldset>';
    return foundry.applications.api.DialogV2.wait({
        window:{title:"Villain Creation: "+sheet.actor.name,resizable:true},position:{width:680},content,rejectClose:false,
        render:(_event,dialog)=>bindVillainCreationDialog(dialog.element,sheet),
        buttons:[{action:"apply", label:"Apply selected", callback:async (_event, button) => {
            const uuids = [...button.form.querySelectorAll('input[name="choice"]:checked')].map(input => input.value);
            if (!uuids.length) return false;
            try {
                const docs=await Promise.all(uuids.map(uuid=>fromUuid(uuid)));
                return await applyVillainSelection(sheet,docs);
            }
            catch (error) { ui.notifications.error(error.message); return false; }
        }}, {action:"cancel", label:"Cancel"}]
    });
}
