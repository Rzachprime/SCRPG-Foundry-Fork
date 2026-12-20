import { MODEL_DEFAULTS, HTML_PATHS } from "./definitions.js";
import { GROUP_CAPACITY } from "../npcs/rules.js";
import { NPC_COMBAT_MODIFIER_DEFAULTS, NPC_COMBAT_MODIFIER_LIMIT } from "../npcs/combat-modifiers.js";

const blockedKey = key => ["__proto__", "constructor", "prototype"].includes(key) || key.startsWith("-=");
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);

// Foundry strips fields that are not in a TypeDataModel schema. Keep legacy
// extensions for recovery, without exposing unknown fields to running rules.
function collectLegacy(source, defaults) {
    const extra = {};
    if (!record(source)) return extra;
    for (const [key, value] of Object.entries(source)) {
        if (blockedKey(key) || key === "legacyFields") continue;
        if (!Object.hasOwn(defaults, key)) extra[key] = value;
        else if (record(value) && record(defaults[key])) {
            const nested = collectLegacy(value, defaults[key]);
            if (Object.keys(nested).length) extra[key] = nested;
        }
    }
    return extra;
}

function mergeLegacy(target, source) {
    const result = Object.fromEntries(Object.entries(target).filter(([key]) => !blockedKey(key)));
    for (const [key, value] of Object.entries(source)) {
        if (blockedKey(key)) continue;
        result[key] = record(result[key]) && record(value) ? mergeLegacy(result[key], value) : value;
    }
    return result;
}

function migrateLegacy(source, defaults, type) {
    if (!record(source)) return source;
    if (type === "hero") {
        if (!Object.hasOwn(source, "powerless") && typeof source.powerlessMode === "boolean") {
            source.powerless = source.powerlessMode;
        }
        // Prior Hero forms used a singular backIssue key. Import old values
        // only once, so clearing a migrated entry never revives old text.
        const oldIssues = source.legacyFields?.backIssue;
        const singularIssues = source.backIssue;
        if ((record(oldIssues) || record(singularIssues)) && source.legacyFields?.scrpgBackIssuesImported !== true) {
            const legacyIssues = {...(record(oldIssues) ? oldIssues : {}), ...(record(singularIssues) ? singularIssues : {})};
            source.backIssues = record(source.backIssues) ? source.backIssues : {};
            for (const key of Object.keys(defaults.backIssues)) {
                if (!source.backIssues[key] && typeof legacyIssues[key] === "string") {
                    source.backIssues[key] = legacyIssues[key];
                }
            }
            source.legacyFields = {
                ...(record(source.legacyFields) ? source.legacyFields : {}),
                scrpgBackIssuesImported: true
            };
        }
        const modes = source.modeDescription;
        if (record(modes)) {
            for (const [oldKey, newKey] of [["Green1", "green1"], ["Green2", "green2"]]) {
                if (!Object.hasOwn(modes, newKey) && typeof modes[oldKey] === "string") modes[newKey] = modes[oldKey];
            }
        }
    }
    const legacy = collectLegacy(source, defaults);
    if (Object.keys(legacy).length) {
        source.legacyFields = mergeLegacy(record(source.legacyFields) ? source.legacyFields : {}, legacy);
    }
    return source;
}

function fieldsFor(fields, defaults, htmlPaths, base = "") {
    return Object.fromEntries(Object.entries(defaults).map(([key, initial]) => {
        const path = base ? base + "." + key : key;
        const options = {required: true, nullable: false, initial};
        if (path === "encounterLinks") {
            const link = new fields.SchemaField({
                uuid:new fields.StringField({required:true,nullable:false,blank:false}),
                count:new fields.NumberField({required:true,nullable:false,integer:true,min:1,max:99,initial:1})
            });
            return [key,new fields.ArrayField(link,{...options,maxLength:100})];
        }
        if (path === "collectionPages") {
            // Page 1 keeps the original storage for backwards compatibility.
            const page = {names: MODEL_DEFAULTS.Actor.hero.collections, used: MODEL_DEFAULTS.Actor.hero.collectionsUsed};
            return [key, new fields.ArrayField(new fields.SchemaField(fieldsFor(fields, page, htmlPaths)), options)];
        }
        if (path === "memberCards") {
            const card = {id: "", sourceUuid: "", name: "", img: "", die: "d6", knockedOut: false,
                combatModifiers: NPC_COMBAT_MODIFIER_DEFAULTS};
            return [key, new fields.ArrayField(new fields.SchemaField(fieldsFor(fields, card, htmlPaths)), options)];
        }
        if (record(initial)) return [key, new fields.SchemaField(fieldsFor(fields, initial, htmlPaths, path))];
        // Power/quality selection has historically been null, false, "power", or "quality".
        if (initial === null) return [key, new fields.AnyField({...options, nullable: true, serializable: true})];
        if (typeof initial === "boolean") return [key, new fields.BooleanField(options)];
        if (typeof initial === "number") {
            const constraints = path.startsWith("combatModifiers.")
                ? {min: 0, max: NPC_COMBAT_MODIFIER_LIMIT, integer: true}
                : ["heroPoints.unspent", "encounterCount","heroCount","successes"].includes(path) ? {min: 0, integer: true} : {};
            return [key, new fields.NumberField({...options, ...constraints,
                ...(path === "requiredSuccesses" ? {min:1,integer:true} : {})})];
        }
        if (typeof initial !== "string") throw new TypeError("Unsupported SCRPG model default: " + path);
        if (path === "difficulty") return [key,new fields.StringField({...options,choices:["easy","moderate","difficult"]})];
        if (path === "statusSource") return [key, new fields.StringField({...options, blank: true, choices: ["", "archetype", "manual", "health"]})];
        if (path === "encounterMode") return [key, new fields.StringField({...options, blank: true,
            choices: ["", "H", ...Array.from({length: GROUP_CAPACITY}, (_, i) => String(i + 1))]})];
        const Field = htmlPaths.has(path) ? fields.HTMLField : fields.StringField;
        return [key, new Field({...options, blank: true, trim: false})];
    }));
}

export function createDataModels(api = foundry) {
    const {TypeDataModel} = api.abstract;
    const {fields} = api.data;
    return Object.fromEntries(Object.entries(MODEL_DEFAULTS).map(([document, types]) => [
        document, Object.fromEntries(Object.entries(types).map(([type, defaults]) => {
            const paths = new Set(HTML_PATHS[document][type] ?? []);
            class SCRPGTypeData extends TypeDataModel {
                static defineSchema() {
                    return {
                        ...fieldsFor(fields, defaults, paths),
                        legacyFields: new fields.ObjectField({required: true, nullable: false, initial: {}})
                    };
                }

                static migrateData(source) {
                    return super.migrateData(migrateLegacy(source, defaults, type));
                }
            }
            Object.defineProperty(SCRPGTypeData, "name", {value: "SCRPG" + document + type[0].toUpperCase() + type.slice(1) + "Data"});
            return [type, SCRPGTypeData];
        }))
    ]));
}

export function registerDataModels(config = CONFIG) {
    const models = createDataModels();
    for (const [document, types] of Object.entries(models)) {
        Object.assign(config[document].dataModels, types);
    }
}
