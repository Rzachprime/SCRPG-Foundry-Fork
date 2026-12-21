import {isPowerlessMode,powerlessSelectedPower} from "../hero-powerless.js";
import {canAssignHeroFormTrait,heroFormAbilityKind,heroFormMechanics,heroFormRollTraits,
    heroFormSlotSelection,heroFormTraitGroup,heroFormTraitGroups} from "../hero-forms.js";
import {sceneStatusUpdate} from "../scene.js";

const FORM_CHOICES=Object.freeze({dividedPsyche:"Divided Psyche",splitForm:"Split Form"});
const SLOT_KEYS=["first","second"];
const GROUPS={unassigned:"Unassigned",shared:"Shared",heroic:"Heroic",civilian:"Civilian"};
const IDENTITIES={heroic:"Heroic",civilian:"Civilian"};
const idOf=item=>item?.id??item?._id;
const warn=error=>ui.notifications.warn(error?.message??error);
const editable=sheet=>sheet.isEditable && sheet.actor?.isOwner && sheet.actor.type==="hero" && !sheet.actor.pack;
const found= new WeakSet();
const usesMechanic=item=>Object.hasOwn(FORM_CHOICES,item);

function savedPicks(actor,roster) {
    if (roster.divided) return actor.flags?.scrpg?.dividedRollPicks?.[roster.form] ?? {};
    const items = Array.from(actor.items?.values?.() ?? actor.items ?? []);
    return {first:isPowerlessMode(actor) ? powerlessSelectedPower(actor)?.id : items.find(item=>item.system?.selected==="power")?.id,
        second:items.find(item=>item.system?.selected==="quality")?.id};
}
function option(item,selectedId) {
    return {id:idOf(item),name:item.name,die:item.system.dieType,selected:idOf(item)===selectedId};
}
function slotView(slot,index,picks) {
    const key=SLOT_KEYS[index];
    const selected=slot.traits.find(item=>idOf(item)===picks[key]);
    const other=picks[SLOT_KEYS[1-index]];
    const typeName=slot.type==="power" ? "Power" : "Quality";
    return {key,label:typeName+" ("+(index+1)+")",selectedId:idOf(selected),selectedDie:selected?.system.dieType,
        selectedName:selected?.name,options:slot.traits.filter(item=>idOf(item)!==other || item===selected)
            .map(item=>option(item,idOf(selected)))};
}

export function heroAuxFormView(sheet) {
    const actor=sheet.actor;
    const roster=heroFormRollTraits(actor);
    const show=roster.divided && !roster.suppressedDivided;
    const mode=({dividedPsyche:"psyche",splitForm:"split"})[roster.mechanic];
    const canEdit=editable(sheet);
    const picks=savedPicks(actor,roster);
    const liveSlots=roster.slots.map((slot,index)=>slotView(slot,index,picks));
    const grouped=mode==="split" ? heroFormTraitGroups(actor) : null;
    const groups=mode==="psyche" ? Object.entries(IDENTITIES).map(([id,label])=>{
        const identity=rosterForIdentity(actor,roster,id);
        const choices=savedPicks(actor,identity);
        return {id,label,active:id===roster.form,configureIdentity:id,
            slots:identity.slots.map((slot,index)=>slotView(slot,index,choices))};
    }) : mode==="split" ? ["shared","heroic","civilian"].map(id=>({
        id,label:GROUPS[id],active:id==="shared" || id===roster.form,editable:canEdit,traitRows:grouped[id].map(item=>option(item))
    })) : [];
    const assignmentRows=grouped ? [...grouped.shared,...grouped.heroic,...grouped.civilian,...grouped.unassigned]
        .filter(item=>!grouped.roleplaying.includes(item)).map(item=>({...option(item),type:item.type,assignment:heroFormTraitGroup(item),
            assignments:Object.entries(GROUPS).map(([id,name])=>({id,name,selected:id===heroFormTraitGroup(item)}))})) : [];
    const combatColumns=roster.slots.map(({type,traits},index)=>({
        type,mode:roster.mode,formSlot:SLOT_KEYS[index],
        title:type==="power" ? "SCRPG.powerquality.powers" : "SCRPG.powerquality.qualities",
        traits:traits.map(item=>({_id:idOf(item),name:item.name,system:{dieType:item.system.dieType},selected:idOf(item)===picks[SLOT_KEYS[index]]}))
    }));
    return {heroAuxCombat:Boolean(actor.system.modular || actor.system.formchanger || show),heroDivided:{
        show,mode,conflict:roster.conflict,editable:canEdit,groups,assignmentRows,
        choices:Object.entries(FORM_CHOICES).map(([id,name])=>({id,name,checked:id===roster.mechanic})),
        identities:Object.entries(IDENTITIES).map(([id,name])=>({id,name,active:id===roster.form})),
        rollSlots:mode==="split" ? liveSlots : [],summarySlots:liveSlots,combatColumns
    }};
}

export function heroCurrentFormPool(actor) {
    if (actor?.type!=="hero") return null;
    const roster=heroFormRollTraits(actor);
    if (!roster.divided && roster.mechanic!=="modular") return null;
    const picks=savedPicks(actor,roster);
    return {roster,status:{name:actor.system.thirdDieName,die:actor.system.thirdDie},
        slots:roster.slots.map((slot,index)=>({...slot,selectedId:picks[SLOT_KEYS[index]]})),
        stillCurrent(ids){
            const latest=heroFormRollTraits(actor);
            return latest.configured && latest.mechanic===roster.mechanic && latest.form===roster.form &&
                latest.mode===roster.mode && latest.slots.every((slot,index)=>slot.traits.some(item=>idOf(item)===ids[index]));
        }};
}

export function basicDividedPool(actor) {
    const scope=heroCurrentFormPool(actor);
    if (isPowerlessMode(actor)) {
        const power=powerlessSelectedPower(actor);
        if (!power) { warn("Configure two different Default Mode Powers and select one before rolling in Powerless Mode."); return null; }
        const dice=[power.die,actor.system.secondDie,actor.system.thirdDie];
        if (!dice.every(die=>/^(?:d4|d6|d8|d10|d12)$/.test(die ?? ""))) { warn("Set the Quality and Status dice before rolling."); return null; }
        return {formula:"{"+dice.join(",")+"}",names:[power.name,actor.system.secondDieName,actor.system.thirdDieName]};
    }
    if (!scope?.roster.divided) return {};
    const grade=heroFormSlotSelection(actor,savedPicks(actor,scope.roster));
    if (scope.roster.conflict || !grade.valid) {
        warn("Choose an active Divided identity and two different available traits.");
        return null;
    }
    const dice=[...grade.items.map(item=>item.system.dieType),scope.status.die];
    if (!/^(?:d4|d6|d8|d10|d12)$/.test(scope.status.die ?? "")) {
        warn("Set the current Status die before rolling.");
        return null;
    }
    return {formula:"{"+dice.join(",")+"}",names:[...grade.items.map(item=>item.name),scope.status.name]};
}

function identityPatch(actor,identity,updates={}) {
    const system=actor.system;
    const civilianMode=identity==="civilian";
    const status=sceneStatusUpdate({wounds:system.wounds,health:system.health,statusDie:system.statusDie,
        dividedStatus:system.dividedStatus,civilianMode},system.scene);
    delete status["system.scene"];
    return {...status,...updates,"system.poweredMode":!civilianMode,"system.civilianMode":civilianMode};
}

export function validateHeroMechanicSources(actor,sources) {
    const newKinds=new Set(Array.from(sources ?? [],heroFormAbilityKind).filter(Boolean));
    if (!newKinds.size) return null;
    const existing=Array.from(actor.items.values?.() ?? actor.items,heroFormAbilityKind).filter(Boolean);
    for (const kind of existing) newKinds.add(kind);
    if (newKinds.size>1) throw Error("A Divided Hero can have Divided Psyche or Split Form, not both. Remove the other ability first.");
    if (actor.system.modular) throw Error("Turn off Modular before adding a Divided mechanic.");
    return newKinds.values().next().value;
}

export function applyHeroMechanic(actor,mechanic) {
    if (!usesMechanic(mechanic)) return;
    return actor.update(identityPatch(actor,actor.system.civilianMode ? "civilian" : "heroic",{
        "system.divided":true,"system.dividedPsyche":mechanic==="dividedPsyche",
        "flags.scrpg.dividedMechanic":mechanic
    }));
}

async function enableDivided(sheet,enabled) {
    if (!editable(sheet)) return;
    const actor=sheet.actor;
    if (enabled) {
        return actor.update(identityPatch(actor,"heroic",{"system.divided":true,"system.modular":false,"system.mode":"main"}));
    }
    if (Array.from(actor.items.values(),heroFormAbilityKind).some(Boolean)) {
        return warn("A linked Green Inherent ability still uses Divided. Remove that ability to turn Divided off.");
    }
    const status = sceneStatusUpdate({...actor.system,dividedStatus:false,civilianMode:false},actor.system.scene);
    delete status["system.scene"];
    return actor.update({...status,"system.divided":false,"system.dividedPsyche":false,"system.dividedStatus":false,
        "system.mode":"main","system.poweredMode":false,"system.civilianMode":false,"flags.scrpg.-=dividedMechanic":null});
}

async function chooseMechanic(sheet,kind,checked) {
    if (!editable(sheet) || !usesMechanic(kind)) return;
    const {actor}=sheet;
    if (actor.system.modular) return warn("Turn off Modular before setting up Divided forms.");
    const owned=new Set(Array.from(actor.items.values?.() ?? actor.items,heroFormAbilityKind).filter(Boolean));
    if (checked) {
        if ([...owned].some(value=>value!==kind)) return warn("Remove the other Green Inherent ability before switching mechanics.");
        return applyHeroMechanic(actor,kind);
    }
    if (owned.has(kind)) return warn("Remove the linked Green Inherent ability to turn off its mechanic.");
    return actor.update({"system.dividedPsyche":false,"flags.scrpg.-=dividedMechanic":null});
}

async function chooseIdentity(sheet,id) {
    if (!editable(sheet) || !Object.hasOwn(IDENTITIES,id)) return;
    const {actor}=sheet;
    const roster=heroFormMechanics(actor);
    if (!roster.divided || !roster.slotTypes.length && !roster.conflicts.includes("multipleActiveForms")) return;
    return actor.update(identityPatch(actor,id));
}

function rosterForIdentity(actor,roster,identity) {
    if (identity===roster.form) return roster;
    const civilianMode=identity==="civilian";
    return heroFormRollTraits({type:actor.type,items:actor.items,flags:actor.flags,
        system:{...actor.system,civilianMode,poweredMode:!civilianMode}});
}

async function pickTrait(sheet,key,id,identity) {
    if (!editable(sheet) || !SLOT_KEYS.includes(key)) return;
    const actor=sheet.actor;
    const live=heroFormRollTraits(actor);
    if (identity && (live.mechanic!=="dividedPsyche" || !Object.hasOwn(IDENTITIES,identity))) return;
    const roster=identity ? rosterForIdentity(actor,live,identity) : live;
    const index=SLOT_KEYS.indexOf(key);
    if (!roster.divided || !roster.slots[index] || id && !roster.slots[index].traits.some(item=>idOf(item)===id)) {
        return warn("This trait isn't available in the current identity.");
    }
    const chosen=savedPicks(actor,roster);
    const other=SLOT_KEYS[1-index];
    if (id && chosen[other]===id) return warn("Choose a different trait for each die.");
    return actor.update({["flags.scrpg.dividedRollPicks."+roster.form]:{...chosen,[key]:id}});
}

async function assignTrait(sheet,id,assignment) {
    if (!editable(sheet) || !Object.hasOwn(GROUPS,assignment)) return;
    const actor=sheet.actor;
    const item=actor.items.get(id);
    const group=assignment==="unassigned" ? null : assignment;
    if (!canAssignHeroFormTrait(actor,id,group)) return warn("This assignment isn't available. Shared allows two Powers and two Qualities, plus the generated Backstory Quality.");
    return item.update(group ? {"flags.scrpg.heroForm":group} : {"flags.scrpg.-=heroForm":null});
}

/** Navigate through the real ActorSheetV1 tab control so Foundry stores the active tab. */
export function bindHeroAuxiliaryLink(html) {
    const root=html?.[0]??html;
    const opener=root?.querySelector?.("[data-hero-open-aux-combat]");
    if (!opener) return;
    opener.addEventListener("click",event=>{
        event.preventDefault();
        root.querySelector('.sheet-tabs[data-group="primary"] [data-tab="auxiliary"]')?.click();
    });
}

export function bindDividedControls(sheet,html) {
    const root=html?.[0]??html;
    if (!editable(sheet) || !root?.addEventListener || found.has(root)) return;
    found.add(root);
    const run=promise=>void Promise.resolve(promise).catch(warn).finally(()=>sheet.render(false));
    let queuedPicks = Promise.resolve();
    const enqueuePick = (key,id,identity) => {
        queuedPicks=queuedPicks.then(()=>pickTrait(sheet,key,id,identity)).catch(warn);
        run(queuedPicks);
    };
    root.addEventListener("click",event=>{
        const button=event.target.closest("[data-divided-identity]");
        if (button) {
            event.preventDefault();
            return run(chooseIdentity(sheet,button.dataset.dividedIdentity));
        }
        const trait=event.target.closest("[data-divided-trait-select]");
        if (!trait) return;
        event.preventDefault();
        enqueuePick(trait.dataset.dividedTraitSelect,trait.getAttribute("aria-pressed")==="true" ? "" : trait.dataset.traitId);
    });
    root.addEventListener("change",event=>{
        const {target}=event;
        if (target.matches("[data-aux-enable-divided]")) run(enableDivided(sheet,target.checked));
        if (target.matches("[data-divided-mechanic]")) run(chooseMechanic(sheet,target.dataset.dividedMechanic,target.checked));
        if (target.matches("[data-divided-slot]")) {
            enqueuePick(target.dataset.dividedSlot,target.value,target.dataset.dividedSlotIdentity);
        }
        if (target.matches("[data-divided-assignment]")) run(assignTrait(sheet,target.dataset.dividedAssignment,target.value));
    });
    root.addEventListener("dragstart",event=>{
        const grip=event.target.closest("[data-divided-drag-trait]");
        const item=grip && sheet.actor.items.get(grip.dataset.dividedDragTrait);
        if (!item || !event.dataTransfer) return;
        event.dataTransfer.setData("text/plain",JSON.stringify(item.toDragData()));
    });
    const dropZone=target=>target.closest("[data-divided-assignment-drop],[data-divided-trait-drop]");
    root.addEventListener("dragover",event=>{if (dropZone(event.target)) event.preventDefault();});
    root.addEventListener("drop",event=>{
        const zone=dropZone(event.target);
        if (!zone) return;
        const data=foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
        if (data.type!=="Item") return;
        event.preventDefault(); event.stopImmediatePropagation();
        run((async()=>{
            const item=await foundry.documents.Item.implementation.fromDropData(data);
            if (!item || sheet.actor.items.get(item.id)!==item) return warn("Drop a trait already on this Hero.");
            return zone.dataset.dividedTraitDrop ? pickTrait(sheet,zone.dataset.dividedTraitDrop,item.id,zone.dataset.dividedSlotIdentity)
                : assignTrait(sheet,item.id,zone.dataset.dividedAssignmentDrop);
        })());
    },true);
}
