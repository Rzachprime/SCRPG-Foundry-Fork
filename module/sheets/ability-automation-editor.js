const modes={auto:"Infer from Ability text (default)",manual:"Manual (no automation)",custom:"Custom setup"};
const dice={pool:"Power + Quality + Status pool",status:"Status die",power:"Power die",quality:"Quality die",
    d4:"Fixed d4",d6:"Fixed d6",d8:"Fixed d8",d10:"Fixed d10",d12:"Fixed d12"};
const effects={damage:"Damage",boost:"Boost",hinder:"Hinder"};
const ranks={min:"Min",mid:"Mid",max:"Max"};
const options=(labels,selected)=>Object.entries(labels).map(([value,label])=>({value,label,selected:value===selected}));

export function normalizeAbilityAutomation(value) {
    const mode=Object.hasOwn(modes,value?.mode) ? value.mode : "auto";
    const die=Object.hasOwn(dice,value?.die) ? value.die : "pool";
    const source=Array.isArray(value?.effects) ? value.effects.slice(0,3) : [];
    const normalized=source.filter(effect=>effect && Object.hasOwn(effects,effect.kind)).map(effect=>({
        kind:effect.kind,
        ranks:die==="pool" ? Object.keys(ranks).filter(rank=>Array.isArray(effect.ranks) && effect.ranks.includes(rank)) : []
    }));
    return {mode,die,effects:normalized};
}

export function abilityAutomationEditorView(sheet) {
    const saved=normalizeAbilityAutomation(sheet.item.flags?.scrpg?.abilityAutomation);
    const slots=Array.from({length:3},(_,index)=>{
        const effect=saved.effects[index];
        const selected=effect?.ranks.length ? effect.ranks : ["mid"];
        return {number:index+1, enabled:Boolean(effect), effects:options(effects,effect?.kind ?? "damage"),
            ranks:Object.entries(ranks).map(([value,label])=>({value,label,selected:selected.includes(value)}))};
    });
    return {editable:sheet.isEditable && sheet.item.isOwner, ...saved,
        modes:options(modes,saved.mode), dice:options(dice,saved.die), slots};
}

export function readAbilityAutomationEditor(root) {
    const mode=root.querySelector("[data-ability-auto-mode]").value;
    const die=root.querySelector("[data-ability-auto-die]").value;
    if (!Object.hasOwn(modes,mode) || !Object.hasOwn(dice,die)) throw Error("Choose a valid roll setup and dice.");
    const chosen=[...root.querySelectorAll("[data-ability-auto-slot]")].slice(0,3)
        .filter(slot=>slot.querySelector("[data-ability-auto-enable]").checked)
        .map(slot=>{
            const kind=slot.querySelector("[data-ability-auto-kind]").value;
            if (!Object.hasOwn(effects,kind)) throw Error("Choose Damage, Boost, or Hinder for each included effect.");
            const selected=[...slot.querySelectorAll("[data-ability-auto-rank]:checked")].map(input=>input.value);
            if (mode==="custom" && die==="pool" && !selected.some(rank=>Object.hasOwn(ranks,rank))) {
                throw Error("Choose at least one roll result for each included effect.");
            }
            return {kind,ranks:selected};
        });
    return normalizeAbilityAutomation({mode,die,effects:chosen});
}

export function wireAbilityAutomationEditor(sheet,root) {
    if (!root) return;
    const editable=()=>sheet.isEditable && sheet.item.isOwner && sheet.item.type==="ability";
    if (!editable()) return;
    const save=root.querySelector("[data-ability-auto-save]");
    const status=root.querySelector("[data-ability-auto-status]");
    const mode=root.querySelector("[data-ability-auto-mode]");
    const die=root.querySelector("[data-ability-auto-die]");
    let busy=false;
    const sync=()=>{
        root.querySelector("[data-ability-auto-custom]").hidden=mode.value!=="custom";
        root.querySelector("[data-ability-auto-raw]").hidden=die.value==="pool";
        for (const slot of root.querySelectorAll("[data-ability-auto-slot]")) {
            slot.querySelector("[data-ability-auto-options]").hidden=!slot.querySelector("[data-ability-auto-enable]").checked;
            slot.querySelector("[data-ability-auto-ranks]").hidden=die.value!=="pool";
        }
    };
    root.addEventListener("change",event=>{
        event.stopPropagation();
        sync();
        status.textContent="Unsaved changes";
    });
    save.addEventListener("click",async ()=>{
        if (busy || !editable()) return;
        busy=true;
        save.disabled=true;
        try {
            const value=readAbilityAutomationEditor(root);
            await sheet.item.update({"flags.scrpg.abilityAutomation":value},{render:false});
            status.textContent="Roll setup saved";
        } catch(error) {
            status.textContent=error.message || "Roll setup could not be saved.";
        } finally {
            busy=false;
            save.disabled=false;
        }
    });
}
