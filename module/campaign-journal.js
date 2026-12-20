import {canActivateFoundryScene} from "./linked-foundry-scenes.js";
/** Campaign notes are plain text with a small, escaped inline notation. */
export const CAMPAIGN_PAGE_TYPE = "campaignManager";
export const CAMPAIGN_DICE = ["d4", "d6", "d8", "d10", "d12"];
export const CAMPAIGN_LINK_GROUPS = ["Adventures", "Foundry Scenes", "Scene Actors", "Challenges", "Twists", "Environments", "Villains",
    "Heroes", "Other Characters", "Journal Notes", "Items", "Unavailable"];
export const CAMPAIGN_BLOCK_LIMIT = 40;
const uuidPattern = /^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+$/;

export function campaignCategory(document) {
    switch (document?.documentName) {
        case "Scene": return "Foundry Scenes";
        case "Actor": return ({scene:"Scene Actors", challenge:"Challenges", twist:"Twists", adventure:"Adventures", environment:"Environments", villain:"Villains", hero:"Heroes"})[document.type]
            ?? "Other Characters";
        case "JournalEntry":
        case "JournalEntryPage": return "Journal Notes";
        case "Item": return "Items";
    }
    return null;
}

export function campaignLinkable(doc) {
    return Boolean(campaignCategory(doc) && uuidPattern.test(doc.uuid ?? "") && !doc.isToken);
}

export function campaignCanShareLink(doc, users) {
    const players = [...users].filter(user => !user.isGM);
    return campaignLinkable(doc) && players.length > 0 &&
        players.every(user => doc.testUserPermission(user, "OBSERVER"));
}

export async function campaignLinkGroups(links, resolve, users = []) {
    const entries = await Promise.all(links.map(async uuid => {
        let document;
        try { document = uuidPattern.test(uuid) ? await resolve(uuid) : null; }
        catch { /* The target may have been removed or its pack is unavailable. */ }
        const category = campaignLinkable(document) ? campaignCategory(document) : null;
        return { category: category ?? "Unavailable", uuid, label: category ? document.name : "Missing or unavailable link",
            available: Boolean(category), shareable: campaignCanShareLink(document, users),
            foundryScene: category==="Foundry Scenes",activatable:canActivateFoundryScene(document),
            active:Boolean(document?.documentName==="Scene" && document.active) };
    }));
    return CAMPAIGN_LINK_GROUPS.map(label=>({label, entries:entries.filter(entry=>entry.category===label)}))
        .filter(group=>group.entries.length);
}

export function campaignMediaPath(value, allowRelative = false) {
    const path = String(value ?? "").trim();
    if (!path || /[<>\u0000-\u001f\\]/u.test(path)) return null;
    if (/^https?:\/\//i.test(path)) {
        try { const url = new URL(path); return url.username || url.password ? null : url.href; }
        catch { return null; }
    }
    if (!allowRelative || path.startsWith("//") || /:/.test(path)) return null;
    try {
        const decoded = decodeURIComponent(path);
        if (/^[\\/]{2}|[:\\]|(?:^|\/)\.\.(?:\/|$)/u.test(decoded)) return null;
    } catch { return null; }
    return path;
}

export function campaignTextTokens(value) {
    // One pass: markup inside a link label is not reinterpreted.
    const text = String(value ?? "");
    const pattern = /@UUID\[([^\]\n]+)\](?:\{([^}\n]*)\})?|(!?)\[([^\]\n]*)\]\(([^)\n]+)\)|\[(d4|d6|d8|d10|d12)\]/gi;
    const result = [];
    let offset = 0;
    for (const match of text.matchAll(pattern)) {
        if (match.index > offset) result.push({kind:"text", value:text.slice(offset,match.index)});
        const [source, uuid, alias, image, label, url, die] = match;
        if (uuid && uuidPattern.test(uuid)) result.push({kind:"document",uuid,label:alias || "Open document"});
        else if (die) result.push({kind:"die",value:die.toLowerCase()});
        else {
            const path = url && campaignMediaPath(url,Boolean(image));
            result.push(path ? {kind:image ? "image" : "url",url:path,label:label || (image ? "Image" : url)}
                : {kind:"text",value:source});
        }
        offset = match.index + source.length;
    }
    if (offset < text.length) result.push({kind:"text",value:text.slice(offset)});
    return result;
}

export function campaignPageModel(api) {
    const {fields} = api.data;
    return class SCRPGCampaignPageData extends api.abstract.TypeDataModel {
        static defineSchema() {
            const string = options => new fields.StringField({required:true,nullable:false,initial:"",blank:true,trim:false,...options});
            const block = new fields.SchemaField({
                key:new fields.DocumentIdField({required:true,nullable:false}),
                heading:string({maxLength:180}),
                body:string({maxLength:30000}),
                links:new fields.ArrayField(string({blank:false,maxLength:512}), {initial:[],maxLength:100})
            });
            return {blocks:new fields.ArrayField(block,{initial:[],maxLength:CAMPAIGN_BLOCK_LIMIT})};
        }
    };
}
