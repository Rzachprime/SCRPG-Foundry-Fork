
import { normalizeSearch } from "./compendium-browser-index.js";
import { villainHealth } from "./npcs/rules.js";
import { prepareDroppedAbility } from "./ability-bindings.js";
import { VILLAIN_STEPS, CORE_APPROACH_DICE } from "./villain-creation-steps.js";
import { distinctVillainEntries, observesVillainDocument, villainAbilitiesFor, villainCreationCatalog,
    villainCreationKind, villainCreationRow, VILLAIN_DICE } from "./villain-creation-catalog.js";
import { isUpgradeHealth, villainUpgradeHealth, villainUpgradeHealthSummary, villainHealthExtra } from "./villain-upgrade-health.js";
export { villainCreationCatalog, villainCreationKind };

const DEFAULT_BUILD = {approachHealth:0,archetypeHealth:0,heroCount:4,upgradeHealth:0};
const writable = sheet => sheet.isEditable && sheet.actor.isOwner && sheet.actor.type==="villain"
    && !sheet.actor.pack && !sheet.actor.isToken;
const active = new WeakMap();
let Wizard;

export async function applyVillainSelection(sheet, documents) {
    if (!writable(sheet)) return false;
    for (const doc of documents) {
        if (!observesVillainDocument(doc) || !villainCreationKind(doc)) throw new Error("Choose visible Villain creation Items only.");
    }
    for (const type of ["villainApproach", "villainArchetype"]) {
        if (documents.filter(doc => doc.type === type).length > 1) throw new Error("Choose only one Approach and one Archetype per application.");
    }

    const copies = [];
    for (const doc of documents.filter(doc=>doc.type==="ability")) {
        const copy = doc.toObject();
        delete copy._id;
        copy.system = {...copy.system,aux:"villain",traitBindings:[]};
        const prepared = await prepareDroppedAbility(sheet.actor,copy);
        if (prepared) copies.push(prepared);
    }
    for (const doc of documents.filter(doc=>doc.type!=="ability")) await sheet.applyVillainBuild(doc.toObject());
    if (copies.length) await sheet.actor.createEmbeddedDocuments("Item",copies);
    return copies.length>0 || documents.some(doc=>doc.type!=="ability");
}

function setDrag(event,data) {
    if (!event.dataTransfer) return;
    event.dataTransfer.setData("text/plain",JSON.stringify(data));
    event.dataTransfer.effectAllowed="copy";
}

export function bindVillainCreationPanel(root,sheet,saveSearch) {
    const list=root.querySelector("[data-villain-options]");
    const search=root.querySelector("[data-villain-search]");
    const filter=value=>{
        const query=normalizeSearch(value);
        list?.querySelectorAll("[data-villain-row]").forEach(row=>{
            row.hidden=!normalizeSearch(row.textContent).includes(query);
        });
    };
    if (search?.value) filter(search.value);
    search?.addEventListener("input",event=>{
        filter(event.target.value);
        saveSearch?.(event.target.value);
        if (list) list.scrollTop=0;
    });
    root.querySelectorAll("[data-villain-drag-item]").forEach(control=>control.addEventListener("dragstart",event=>{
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

export function villainBuildProfile(row,doc) {
    if (!row || !doc) return null;
    const flags=doc.flags?.scrpg ?? {};
    const core=row.originalSource==="Core Rulebook";
    const name=normalizeSearch(row.name);
    const assignment=core && row.kind==="villainApproach" && Object.hasOwn(CORE_APPROACH_DICE,name)
        ? CORE_APPROACH_DICE[name].map(dice=>dice.map(d=>"d"+d)) : null;
    return {...row,
        isTemplate:["villainApproach","villainArchetype"].includes(row.kind),
        health:Number.isSafeInteger(doc.system?.health) ? doc.system.health : null,
        statusBasis:typeof flags.statusBasis==="string" ? flags.statusBasis : "",
        statuses:(Array.isArray(flags.statusRows) ? flags.statusRows : [])
            .filter(r=>typeof r?.name==="string" && VILLAIN_DICE.includes(r.die)),
        assignment, powers:assignment?.[0], qualities:assignment?.[1],
        upgradeHealth:villainUpgradeHealth(doc)?.value ?? null
    };
}

export function villainHealthPatch(build,wounds,fill=false) {
    // Keep incomplete/bad input from changing any Health field.
    const max=villainHealth(build);
    if (!Number.isSafeInteger(max) || max<1) throw new RangeError("Maximum Health must be at least 1.");
    const fields=Object.fromEntries(Object.keys(DEFAULT_BUILD).map(key=>["system.villainBuild."+key,Number(build[key])]));
    return {...fields,"system.wounds.max":max,"system.wounds.value":fill ? max : Math.min(wounds.value,max)};
}

export function openVillainCreation(sheet,dropped=[],initialStep) {
    if (!writable(sheet)) {
        ui.notifications.warn("Open a Villain you own from the Actors sidebar to use Villain Creation.");
        return null;
    }
    Wizard ??= buildWizard(foundry.applications.api);
    let app=active.get(sheet.actor);
    if (!app) {
        app=new Wizard(sheet);
        active.set(sheet.actor,app);
    }
    app.focus(sheet,dropped[0],initialStep);
    return app.render({force:true});
}

function buildWizard({ApplicationV2,HandlebarsApplicationMixin}) {
    return class VillainCreationWizard extends HandlebarsApplicationMixin(ApplicationV2) {
        static DEFAULT_OPTIONS={
            classes:["scrpg-hero-creation","scrpg-villain-creation"],
            window:{title:"Villain Creation",icon:"fa-solid fa-book-open",resizable:true},
            position:{width:890,height:695},
            actions:{
                villainStep(_event,target){return this.switchStep(target.dataset.step);},
                villainSource(_event,target){return this.select(target.dataset.uuid);},
                villainApply(_event,target){return this.apply(target.dataset.uuid);},
                villainOpen(_event,target){return this.openItem(target.dataset.uuid);},
                villainNotes(){return this.saveNotes();},
                villainHealth(){return this.saveHealth();},
                villainRefresh(){if(!this.busy){this.catalog=null;return this.render();}}
            }
        };
        static PARTS={body:{template:"systems/scrpg/templates/apps/villain-creation.hbs",
            scrollable:[".villain-create-options",".hero-create-detail"]}};

        constructor(sheet) {
            super({id:"scrpg-villain-creation-"+sheet.actor.id});
            this.sheet=sheet;
            this.step="concept";
            this.selections=new Map();
            this.searches=new Map();
            this.extra=new Map();
        }

        focus(sheet,source,initialStep) {
            this.sheet=sheet;
            const previous=this.step;
            if (VILLAIN_STEPS.some(step=>step.id===initialStep)) this.step=initialStep;
            if (source && observesVillainDocument(source)) {
                const row=villainCreationRow(source);
                const stage=VILLAIN_STEPS.find(step=>step.kind===row?.kind);
                if (stage) {
                    this.step=stage.id;
                    this.extra.set(row.uuid,row);
                    this.selections.set(stage.id,row.uuid);
                    this.searches.delete(stage.id);
                }
            }
            if (this.step!==previous) this.resetScroll=true;
        }

        async resolve(uuid) {
            if (!this.rows?.has(uuid)) return null;
            const doc=await fromUuid(uuid);
            return observesVillainDocument(doc) && villainCreationKind(doc)===this.rows.get(uuid).kind ? doc : null;
        }

        async _prepareContext(options) {
            const parent=await super._prepareContext(options);
            const {actor}=this.sheet;
            if (!writable(this.sheet)) return {...parent,unavailable:true};
            this.catalog ??= await villainCreationCatalog();
            const step=VILLAIN_STEPS.find(step=>step.id===this.step);
            const system=actor.system;
            const current=this.step==="approach" ? system.approach : this.step==="archetype" ? system.archetype : "";
            let selected=this.selections.get(this.step);
            const unique=distinctVillainEntries([...this.extra.values(),...this.catalog],selected);
            const sources=step.kind ? unique.filter(row=>row.kind===step.kind) : [];
            if (!selected && current) selected=sources.find(row=>row.name===current)?.uuid;
            this.rows=new Map(unique.map(row=>[row.uuid,row]));
            const row=sources.find(row=>row.uuid===selected);
            const profile=row ? villainBuildProfile(row,await this.resolve(row.uuid)) : null;
            const offers=villainAbilitiesFor(unique,profile,this.step);
            const upgradeSummary=this.step==="health" ? villainUpgradeHealthSummary(actor.items) : null;
            const extraHealth=upgradeSummary ? villainHealthExtra(actor,upgradeSummary) : 0;
            return {...parent,actorName:actor.name,step, current,profile, offers,
                tabs:VILLAIN_STEPS.map(entry=>({...entry,active:entry===step})),
                options:sources.map(entry=>({...entry,active:entry.uuid===selected})), search:this.searches.get(this.step),
                concept:this.step==="concept", traits:this.step==="approach", finish:this.step==="finish",
                health:this.step==="health", dice:VILLAIN_DICE, system,
                build:{...DEFAULT_BUILD,...system.villainBuild},feedback:this.feedback,upgradeSummary,extraHealth,
                upgradeTotal:upgradeSummary ? upgradeSummary.total+extraHealth : 0,
                legacyUpgradeNotice:upgradeSummary?.tracked && actor.flags?.scrpg?.villainHealthExtra == null
                    && system.villainBuild?.upgradeHealth > 0 && system.villainBuild.upgradeHealth !== upgradeSummary.total
            };
        }

        _onRender(context,options) {
            super._onRender(context,options);
            bindVillainCreationPanel(this.element.querySelector(".villain-create-wizard"),this.sheet,
                value=>this.searches.set(this.step,value));
            this.unbindUpgradeHealth?.();
            this.unbindUpgradeHealth=null;
            const extra=this.element.querySelector("[data-health-extra]");
            if (extra) {
                const refresh=()=>{
                    const summary=villainUpgradeHealthSummary(this.sheet.actor.items);
                    const total=this.element.querySelector("[data-upgrade-health-total]");
                    total.value=summary.total+(Number.isSafeInteger(extra.valueAsNumber) ? extra.valueAsNumber : 0);
                    const detail=this.element.querySelector("[data-upgrade-health-detail]");
                    detail.textContent=summary.detail || "No upgrades with Health values on this sheet.";
                    const unknown=this.element.querySelector("[data-upgrade-health-unknown]");
                    unknown.hidden=!summary.untracked.length;
                    unknown.textContent=summary.untracked.length ? "Needs a Health value: "+summary.untracked.join(", ") : "";
                };
                extra.addEventListener("input",refresh);
                const hooks=["createItem","updateItem","deleteItem"].map(event=>[
                    event,Hooks.on(event,item=>{ if (item.parent===this.sheet.actor) refresh(); })
                ]);
                this.unbindUpgradeHealth=()=>hooks.forEach(([event,id])=>Hooks.off(event,id));
                refresh();
            }
            if (this.resetScroll) {
                for (const selector of [".villain-create-options",".hero-create-detail",".window-content"]) {
                    const pane=this.element.querySelector(selector);
                    if (pane) pane.scrollTop=0;
                }
                this.resetScroll=false;
                this.element.querySelector("[data-action='villainStep'][aria-pressed='true']")?.focus({preventScroll:true});
            }
        }

        _onClose(options) {
            this.unbindUpgradeHealth?.();
            this.unbindUpgradeHealth=null;
            super._onClose(options);
        }

        switchStep(step) {
            if (this.busy || !VILLAIN_STEPS.some(entry=>entry.id===step)) return;
            this.step=step;
            this.feedback="";
            this.resetScroll=true;
            return this.render();
        }

        select(uuid) {
            const step=VILLAIN_STEPS.find(row=>row.id===this.step);
            if (this.busy || !this.rows.has(uuid) || step.kind!==this.rows.get(uuid).kind) return;
            this.selections.set(this.step,uuid);
            this.feedback="";
            return this.render();
        }

        async openItem(uuid) {
            const doc=await this.resolve(uuid);
            if (doc) return doc.sheet?.render(true);
            ui.notifications.warn("That library Item is no longer accessible.");
        }

        async change(operation) {
            if (this.busy || !writable(this.sheet)) return;
            this.busy=true;
            try {this.feedback=await operation();}
            catch (error) {ui.notifications.warn(error.message);}
            finally {this.busy=false;}
            return this.render();
        }

        apply(uuid) {
            return this.change(async ()=>{
                const doc=await this.resolve(uuid);
                if (!doc) throw new Error("That library Item is no longer accessible.");
                return await applyVillainSelection(this.sheet,[doc]) ? "Added "+doc.name+" to the Villain sheet." : "";
            });
        }

        saveNotes() {
            const fields=this.step==="concept" ? ["alias","motivation"] : this.step==="finish" ? ["appearance","biography"] : [];
            if (!fields.length) return;
            const keys={alias:"system.alias",motivation:"system.dossier.motivations",appearance:"system.dossier.appearance",
                biography:"system.dossier.biography"};
            const patch=Object.fromEntries(fields.map(key=>[keys[key],this.element.querySelector("[data-note='"+key+"']").value]));
            return this.change(async()=>{await this.sheet.actor.update(patch);return "Saved to the Dossier.";});
        }

        saveHealth() {
            if (this.step!=="health") return;
            const build=Object.fromEntries(Object.keys(DEFAULT_BUILD).filter(key=>key!=="upgradeHealth").map(key=>[key,
                this.element.querySelector("[data-health='"+key+"']").value]));
            const extra=this.element.querySelector("[data-health-extra]").value;
            const fill=this.element.querySelector("[data-health-fill]").checked;
            return this.change(async()=>{
                const value=extra.trim()==="" ? 0 : Number(extra);
                if (!isUpgradeHealth(value)) throw new Error("Additional upgrade Health must be a whole number from 0 to 9999.");
                const summary=villainUpgradeHealthSummary(this.sheet.actor.items);
                build.upgradeHealth=summary.total+value;
                await this.sheet.actor.update({...villainHealthPatch(build,this.sheet.actor.system.wounds,fill),
                    "flags.scrpg.villainHealthExtra":value});
                return "Saved Health to the Combat page.";
            });
        }
    };
}
