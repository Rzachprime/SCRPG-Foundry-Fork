import {distinctHeroCreationOptions,heroCreationProfile,isCustomHeroAbility} from "./hero-creation-catalog.js";
import {normalizeSearch} from "./compendium-browser-index.js";

export const isRedWizardAbility = item => item?.type==="ability" &&
    !["villain","lieutenant","minion","environment","npc"].includes(String(item.flags?.scrpg?.audience ?? "").toLowerCase()) &&
    (item.system?.aux==="red" || isCustomHeroAbility(item));
const itemsFor = hero => Array.from(hero.items?.values?.() ?? hero.items ?? []);
const sourceOf = item => item.flags?.scrpg?.heroCreation?.sourceUuid ?? item._stats?.compendiumSource ?? item.flags?.core?.sourceId;
const uuidFor = (hero,item) => item.uuid ?? "Actor."+hero.id+".Item."+item.id;

function printedMatch(left,right) {
    return left?.sourceKey && left.sourceKey===right.sourceKey &&
        !!left.page && left.page===right.page &&
        normalizeSearch(left.name)===normalizeSearch(right.name) &&
        normalizeSearch(left.category)===normalizeSearch(right.category);
}

export function redAbilityRows(hero,catalog) {
    const groups=new Map();
    const visible=(catalog?.redGroups ?? []).flatMap(group=>
        distinctHeroCreationOptions(group.entries ?? []).map(row=>({...row,category:group.category,owned:[]})));
    const originals=Array.from(catalog?.abilities ?? []);
    for (const row of visible) {
        const list=groups.get(row.category) ?? [];
        list.push(row);
        groups.set(row.category,list);
    }
    for (const item of itemsFor(hero).filter(isRedWizardAbility)) {
        const source=sourceOf(item);
        const custom=isCustomHeroAbility(item);
        const data=typeof item.toObject==="function" ? item.toObject() : item;
        const aux=String(item.system.aux ?? "").replace(/\d+$/,"");
        const profile=heroCreationProfile({...data,id:item.id,system:{...data.system,aux}},{uuid:"Item."+item.id});
        if (!profile) continue;
        const original=source && originals.find(row=>row.uuid===source || row.originUuid===source);
        const matches=visible.filter(row=>row.uuid===source || row.originUuid && row.originUuid===source ||
            printedMatch(original ?? profile,row));
        if (matches.length===1) {
            matches[0].owned.push({id:item.id,name:item.name});
            continue;
        }
        const category=custom ? "Hallmark" : profile.category || "Uncategorized";
        const list=groups.get(category) ?? [];
        list.push({...profile,custom,category,uuid:uuidFor(hero,item),ownedOnly:true,owned:[{id:item.id,name:item.name}]});
        groups.set(category,list);
    }
    return [...groups].sort(([a],[b])=>a.localeCompare(b)).map(([category,entries])=>({
        category,entries:entries.sort((a,b)=>a.name.localeCompare(b.name))
    }));
}

export function ownedRedAbility(hero,id) {
    const item=hero.items?.get?.(id) ?? itemsFor(hero).find(item=>item.id===id);
    return isRedWizardAbility(item) ? item : null;
}
