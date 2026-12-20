// Explicit author settings override text recognition. This layer only computes effects; it never applies them.
const rankNames=["max","mid","min"];
const validKinds=new Set(["damage","boost","hinder"]);
const validDice=/^(?:d4|d6|d8|d10|d12)$/;
const dieSources=new Set(["pool","status","power","quality"]);

function rankList(value) {
    return Array.isArray(value) && value.length>=1 && value.length<=3 &&
        value.every(rank=>rankNames.includes(rank)) && new Set(value).size===value.length;
}
function validatePlan(input,custom) {
    if (!input) return null;
    const die=input.die ?? "pool";
    if (!dieSources.has(die) && !validDice.test(die)) return null;
    if (!Array.isArray(input.effects) || input.effects.length>3 || !custom && !input.effects.length) return null;
    const effects=[];
    for (const effect of input.effects) {
        if (!validKinds.has(effect?.kind)) return null;
        if (die!=="pool") {
            if (effect.choices?.length || effect.ranks?.length) return null;
            effects.push({kind:effect.kind,ranks:[]});
        } else if (rankList(effect.ranks) && !effect.choices?.length) {
            effects.push({kind:effect.kind,ranks:[...effect.ranks]});
        } else if (Array.isArray(effect.choices) && effect.choices.length>=2 &&
            effect.choices.length<=3 && effect.choices.every(rankList) && !effect.ranks?.length &&
            new Set(effect.choices.map(choice=>[...choice].sort().join(","))).size===effect.choices.length) {
            effects.push({kind:effect.kind,ranks:[],choices:effect.choices.map(choice=>[...choice])});
        } else return null;
    }
    return {die,effects};
}
export function abilityAutomationFingerprint(item) {
    return JSON.stringify([item.system.type,item.system.gameText,item.flags?.scrpg?.abilityAutomation]);
}

export function abilityAutomationPlan(item,parse) {
    if (item?.type!=="ability" || item.system?.type!=="A") return null;
    const authored=item.flags?.scrpg?.abilityAutomation;
    if (authored?.mode==="manual") return null;
    if (authored?.mode==="custom") return validatePlan(authored,true);
    if (authored && authored.mode!=="auto") return null;
    return validatePlan(parse(item),false);
}

export function abilityChoiceFields(plan) {
    return (plan?.effects ?? []).flatMap((effect,index)=>effect.choices?.length ? [{
        key:"effect"+index,label:"Which dice for "+({damage:"Attack",boost:"Boost",hinder:"Hinder"})[effect.kind]+"?",
        options:effect.choices.map((choice,i)=>({id:String(i),label:choice.map(rank=>rank[0].toUpperCase()+rank.slice(1)).join(" + ")}))
    }] : []);
}

export function settleAbilityEffects(plan,selected={}) {
    if (!plan) return null;
    const effects=[];
    for (const [i,effect] of plan.effects.entries()) {
        const picked=selected["effect"+i];
        const ranks=effect.choices ? (/^[0-2]$/.test(picked ?? "") ? effect.choices[Number(picked)] : null) : effect.ranks;
        if (!ranks) return null;
        effects.push({kind:effect.kind,ranks});
    }
    return {...plan,effects};
}

export function calculatedAbilityEffects(plan,ranked,modifierCount=0) {
    if (!plan || modifierCount || !Array.isArray(ranked) ||
        ranked.length!==(plan.die==="pool" ? 3 : 1) ||
        !ranked.every(n=>Number.isInteger(n) && n>=1 && n<=12)) return null;
    const counts={damage:0,boost:0,hinder:0};
    return plan.effects.map(effect=>{
        if (effect.choices || plan.die==="pool" && !rankList(effect.ranks)) throw Error("Choose the effect dice before rolling.");
        const part=["primary","secondary","tertiary"][counts[effect.kind]++];
        const total=plan.die==="pool" ? effect.ranks.reduce((sum,rank)=>sum+ranked[rankNames.indexOf(rank)],0) : ranked[0];
        const amount=effect.kind==="damage" ? total : total>=12 ? 4 : total>=8 ? 3 : total>=4 ? 2 : 1;
        return {...effect,part,amount};
    });
}
