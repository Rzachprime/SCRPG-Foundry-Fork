const traitTypes=new Set(["power","quality"]);
const dice=new Set(["d4","d6","d8","d10","d12"]);
const powerModes=new Set(["main","green1","green2","yellow1","yellow2","red1"]);
const wired=new WeakSet();

function creationWritable(sheet) {
    const actor=sheet.actor;
    return sheet.isEditable && actor?.isOwner && ["hero","villain"].includes(actor.type) && !actor.isToken && !actor.pack;
}

export function heroCreationWritable(sheet) {
    return sheet.actor?.type==="hero" && creationWritable(sheet);
}

export function readHeroCreationDrag(event) {
    let data;
    try { data=JSON.parse(event.dataTransfer?.getData("text/plain") || "{}"); }
    catch { return null; }
    if (data?.type==="scrpgHeroDie") {
        return dice.has(data.die) ? {die:data.die} : null;
    }
    if (data?.type==="scrpgHeroTrait" && traitTypes.has(data.traitType) && typeof data.name==="string") {
        const name=data.name.trim();
        if (name && name.length<=180 && !/[\u0000-\u001f\u007f]/.test(name)) return {traitType:data.traitType,name};
    }
    return null;
}

export async function applyCreationDrag(sheet,target,data) {
    if (!creationWritable(sheet) || !data) return false;
    if (data.die) {
        const row=target?.closest?.("[data-hero-creation-trait-die]")?.closest?.("[data-item-id]");
        const item=sheet.actor.items.get(row?.dataset.itemId);
        if (!item || !traitTypes.has(item.type) || !dice.has(data.die)) return false;
        if (sheet.actor.type==="villain") await sheet.setVillainTraitDie(item.id,data.die);
        else await sheet._updateBookTraitDie(item.id,data.die);
        return true;
    }
    const surface=target?.closest?.("[data-hero-trait-surface]");
    const typed=target?.closest?.("[data-hero-creation-trait-type]")?.dataset.heroCreationTraitType;
    if (!surface || (typed && typed!==data.traitType) || !traitTypes.has(data.traitType) || !data.name) return false;
    const mode=sheet.actor.system.mode;
    const system=data.traitType==="power" ? {dieType:"d4",aux:powerModes.has(mode)?mode:"main"} : {dieType:"d4"};
    // A source can allow two ratings from the same category or named trait.
    await sheet.actor.createEmbeddedDocuments("Item",[{type:data.traitType,name:data.name,system}]);
    return true;
}

export function bindHeroCreationSheet(sheet,html,open) {
    if (!heroCreationWritable(sheet)) return;
    return bindCreationDropSurface(sheet,html,open);
}

export function bindVillainCreationDrops(sheet,html) {
    if (sheet.actor?.type!=="villain") return;
    return bindCreationDropSurface(sheet,html);
}

function bindCreationDropSurface(sheet,html,open) {
    if (!creationWritable(sheet)) return;
    const root=html?.[0]??html;
    if (!root?.addEventListener || wired.has(root)) return;
    wired.add(root);
    const relevant=target=>target?.closest?.("[data-hero-trait-surface],[data-hero-creation-trait-die]");
    const warn=error=>ui.notifications.warn(error?.message??error);
    if (open) root.addEventListener("click",event=>{
        const button=event.target.closest?.("[data-hero-creation-open]");
        if (!button) return;
        event.preventDefault();
        void Promise.resolve().then(()=>open(sheet.actor,{initialTab:button.dataset.heroCreationOpen})).catch(warn);
    });
    root.addEventListener("dragover",event=>{
        if (relevant(event.target)) event.preventDefault();
    },true);
    root.addEventListener("drop",event=>{
        const data=readHeroCreationDrag(event);
        if (!data || !relevant(event.target)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        void applyCreationDrag(sheet,event.target,data).then(ok=>{
            if (!ok) warn(data.die ? "Drop the die onto the rating of an existing Power or Quality." :
                "Drop the trait onto its Power or Quality section.");
        }).catch(warn);
    },true);
}
