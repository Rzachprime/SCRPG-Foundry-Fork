import {powerlessAbilityAllowed} from "./hero-powerless.js";

const pending=new WeakSet();

export function inherentBoostSetup(item) {
    if (item?.type!=="ability" || item.system?.type!=="I") return null;
    const grant=item.flags?.scrpg?.abilityGrant;
    if (grant?.kind!=="boost" || !Number.isInteger(grant.amount) || grant.amount<1 || grant.amount>4) return null;
    const timing=typeof grant.timing==="string" ? grant.timing.trim().slice(0,120) : "";
    const onlyWithoutBonuses=grant.onlyWithoutBonuses===true;
    return {amount:grant.amount,timing,onlyWithoutBonuses,
        hint:[timing,onlyWithoutBonuses ? "Only if you have no bonuses" : ""].filter(Boolean).join(" · ")};
}

export async function createInherentBoost(actor,item) {
    if (actor?.type!=="hero" || !actor.isOwner || actor.pack || !item?.id ||
        actor.items.get(item.id)!==item || item.isOwner===false) return {reason:"unavailable"};
    if (!powerlessAbilityAllowed(actor,item)) return {reason:"powerless"};
    const setup=inherentBoostSetup(item);
    if (!setup) return {reason:"unavailable"};
    if (pending.has(actor)) return {reason:"busy"};
    if (setup.onlyWithoutBonuses && actor.items.some(entry=>entry.type==="mod" && Number(entry.system?.value)>0)) {
        return {reason:"hasBonus"};
    }
    pending.add(actor);
    try {
        const [created]=await actor.createEmbeddedDocuments("Item",[{
            type:"mod",name:item.name || "Boost",
            system:{value:setup.amount,named:true,selected:false,persistent:false,exclusive:false}
        }]);
        return created ? {created,amount:setup.amount} : {reason:"unavailable"};
    } finally {pending.delete(actor);}
}

export function inherentBoostEditorView(sheet) {
    if (sheet.item.system?.type!=="I") return null;
    const config=inherentBoostSetup(sheet.item);
    return {editable:sheet.isEditable && sheet.item.isOwner,enabled:Boolean(config),
        amount:config?.amount??1,onlyWithoutBonuses:config?.onlyWithoutBonuses??false,timing:config?.timing??""};
}

export function wireInherentBoostEditor(sheet,root) {
    if (!root || !sheet.isEditable || !sheet.item.isOwner) return;
    const enabled=root.querySelector("[data-grant-boost-enabled]");
    const options=root.querySelector("[data-grant-boost-options]");
    const save=root.querySelector("[data-grant-boost-save]");
    const feedback=root.querySelector("[data-grant-boost-status]");
    root.addEventListener("change",event=>{
        event.stopPropagation();
        options.hidden=!enabled.checked;
        feedback.textContent="Unsaved changes";
    });
    save.addEventListener("click",async()=>{
        if (save.disabled || !sheet.isEditable || !sheet.item.isOwner || sheet.item.system.type!=="I") return;
        const amount=Number(root.querySelector("[data-grant-boost-amount]").value);
        if (enabled.checked && (!Number.isInteger(amount) || amount<1 || amount>4)) {
            feedback.textContent="Choose a Boost from +1 through +4.";return;
        }
        const config=enabled.checked ? {kind:"boost",amount,
            onlyWithoutBonuses:root.querySelector("[data-grant-boost-empty]").checked,
            timing:root.querySelector("[data-grant-boost-timing]").value.trim().slice(0,120)} : null;
        save.disabled=true;
        try {
            if (config) await sheet.item.setFlag("scrpg","abilityGrant",config);
            else await sheet.item.unsetFlag("scrpg","abilityGrant");
            feedback.textContent="Boost setup saved";
        } catch(error) {feedback.textContent=error.message??"Could not save the Boost setup.";}
        finally {save.disabled=false;}
    });
}
