import {selectedHeroRollTrait} from "./hero-roll-traits.js";

const ratings = ["d6","d10"];
const idOf = item => item?.id ?? item?._id;
const itemsOf = actor => [...(actor?.items?.values?.() ?? actor?.items ?? [])];
const normalize = value => String(value ?? "").trim().replace(/\s+/g," ").toLowerCase();
const principleName = name => normalize(name).replace(/^principle of (?:the )?/,"");
export const POWERLESS_NOTICE = "Only Principle abilities can be used while Powerless Mode is active.";

export const canConfigurePowerless = actor => actor?.type === "hero" && actor.system?.modular === true && actor.system.powerless === true;
export const isPowerlessMode = actor => canConfigurePowerless(actor) && actor.system.mode === "green2";
export const preserveDefaultPowerSelection = (actor,next) => canConfigurePowerless(actor) &&
    (next==="green2" || isPowerlessMode(actor) && next==="main" && Boolean(selectedHeroRollTrait(actor,"first","main")));
export const defaultPowers = actor => itemsOf(actor).filter(item=>item.type==="power" && (item.system?.aux || "main")==="main");

export function powerlessPowerRows(actor) {
    const saved = actor.flags?.scrpg?.powerlessPowers ?? {};
    const rows = ratings.flatMap(die=>{
        const item = defaultPowers(actor).find(item=>idOf(item)===saved[die]);
        return item ? [{id:idOf(item),name:item.name,die,item}] : [];
    });
    return rows.length===2 && rows[0].id===rows[1].id ? [] : rows;
}

export function powerlessSelectedPower(actor) {
    if (!isPowerlessMode(actor)) return null;
    const rows = powerlessPowerRows(actor);
    return rows.length===2 ? rows.find(row=>row.id===actor.flags?.scrpg?.powerlessSelectedPower) ?? null : null;
}

export function powerlessAbilityAllowed(actor,ability) {
    if (!isPowerlessMode(actor)) return true;
    if (ability?.type!=="ability") return false;
    if (ability.flags?.scrpg?.principleAbility===true) return true;
    const name = principleName(ability.name);
    const category=principleName(ability.flags?.scrpg?.category);
    if (category && category!==name) return false;
    return Boolean(name) && [actor.system.firstPrinciple?.name,actor.system.secondPrinciple?.name]
        .some(title=>title && principleName(title)===name);
}

export function powerlessView(sheet) {
    const actor = sheet.actor;
    const enabled = canConfigurePowerless(actor);
    if (!enabled) return {enabled:false,active:false};
    const available = defaultPowers(actor);
    const saved = actor.flags?.scrpg?.powerlessPowers ?? {};
    const rows = powerlessPowerRows(actor);
    const selected = powerlessSelectedPower(actor);
    return {
        enabled, active:isPowerlessMode(actor), ready:rows.length===2, editable:canEdit(sheet),
        notice:POWERLESS_NOTICE, selected, powerRows:rows.map(({id,name,die})=>({id,name,die,selected:selected?.id===id})),
        slots:ratings.map(die=>({die,options:available.map(item=>({id:idOf(item),name:item.name,selected:idOf(item)===saved[die]}))}))
    };
}

const canEdit = sheet => canConfigurePowerless(sheet.actor) && sheet.isEditable && sheet.actor.isOwner && !sheet.actor.pack;
const roots = new WeakSet();
export function bindPowerlessControls(sheet,html) {
    const root=html?.[0]??html;
    if (!canEdit(sheet) || !root?.addEventListener || roots.has(root)) return;
    roots.add(root);
    const run=fn=>void Promise.resolve().then(fn).catch(error=>ui.notifications.warn(error.message)).finally(()=>sheet.render(false));
    root.addEventListener("change",event=>{
        const control=event.target.closest("[data-powerless-assign]");
        if (!control || !canEdit(sheet)) return;
        const {actor}=sheet, die=control.dataset.powerlessAssign, id=control.value;
        if (!ratings.includes(die) || id && !defaultPowers(actor).some(item=>idOf(item)===id)) return;
        run(()=>{
            const other=ratings.find(value=>value!==die);
            if (id && actor.flags?.scrpg?.powerlessPowers?.[other]===id) {
                throw Error("Choose two different Default Mode Powers.");
            }
            return actor.update({["flags.scrpg.powerlessPowers."+die]:id});
        });
    });
    root.addEventListener("click",event=>{
        const control=event.target.closest("[data-powerless-select]");
        if (!control || !canEdit(sheet) || !isPowerlessMode(sheet.actor)) return;
        const id=control.dataset.powerlessSelect, actor=sheet.actor;
        const rows=powerlessPowerRows(actor);
        if (rows.length!==2 || !rows.some(row=>row.id===id)) return;
        event.preventDefault();
        run(()=>actor.update({"flags.scrpg.powerlessSelectedPower":powerlessSelectedPower(actor)?.id===id ? "" : id}));
    });
}

export function powerlessTraitRating(actor,item) {
    if (!isPowerlessMode(actor) || item?.type!=="power") return item?.system?.dieType;
    const rows = powerlessPowerRows(actor);
    return rows.length===2 ? rows.find(row=>row.id===idOf(item))?.die : undefined;
}
