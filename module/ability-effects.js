import { traitBindingTag } from "./ability-bindings.js";

const actionKinds = Object.freeze({attack:"damage",boost:"boost",hinder:"hinder"});
const actionWord = "(?:attack|boost|hinder)";
const actionStart = new RegExp("^("+actionWord+")\\b", "i");
const effectSeparator = new RegExp(
    "((?:[.;]|\\n)(?=\\s*(?:"+actionWord+"|use)\\b)"
    +"|(?:,?\\s+then\\s+|,\\s*(?:and\\s+)?|\\s+and\\s+|\\+)(?=\\s*"+actionWord+"\\b))", "i");
const plainRank = /^(?:your\s+|the\s+)?(min|mid|max)(?:\s+(?:die|dice))?$/i;
const trailingDie = /\b(?:die|dice)$/i;
const singleDie = new RegExp(
    "^roll\\s+(?:only\\s+)?(?:your\\s+(?:single\\s+)?(power|quality|status)\\s+die"
    +"|(?:a\\s+)?(d(?:4|6|8|10|12)))\\s*(?:[.;]\\s*|,?\\s+then\\s+)"
    +"("+actionWord+")\\s+using\\s+(?:the|that)\\s+result\\.?$", "i");

function readableText(gameText) {
    if (typeof gameText!=="string" || gameText.length>1200) return null;
    const text=gameText
        .replace(/<\/?(?:p|div)\s*>|<br\s*\/?>/gi,"\n")
        .replace(/<\/?(?:b|i|em|strong|span|u)\s*>/gi,"")
        .replace(/&(?:nbsp|#160|#xa0);/gi," ")
        .replace(/&(?:lbrack|#91|#x5b);/gi,"[")
        .replace(/&(?:rbrack|#93|#x5d);/gi,"]")
        .replace(/&(?:plus|#43|#x2b);/gi,"+")
        .replace(/\r\n?|\n/g,"\n")
        .replace(/[^\S\n]+/g," ")
        .replace(/ *\n(?: *\n)* */g,"\n")
        .trim();
    // Hidden markup, inline rolls, links, and unsupported entities are not plain rules text.
    return /[<>&@{}]|\[\[|\]\]/.test(text) ? null : text;
}

function combinedRanks(text) {
    const terms=text.split(/\s*\+\s*|\s+plus\s+|\s+and\s+/i);
    const ranks=terms.map(term=>plainRank.exec(term)?.[1].toLowerCase());
    return ranks.every(Boolean) && new Set(ranks).size===ranks.length ? ranks : null;
}

function rankSelection(text) {
    const either=/^either\s+/i.test(text);
    const options=text.replace(/^either\s+/i,"").split(/\s+or\s+/i);
    const choices=options.map(combinedRanks);
    if (!choices.every(Boolean) || (either && choices.length<2)) return null;
    if (choices.length===1) return {ranks:choices[0]};
    if (choices.length>3 || new Set(choices.map(ranks=>[...ranks].sort().join(","))).size!==choices.length) return null;
    // With sums on either side of "or", require each choice to be independently worded,
    // or "either" to make it clear that the whole expression is the selection.
    if (!either && choices.some(ranks=>ranks.length>1) && !options.every(option=>trailingDie.test(option))) return null;
    return {ranks:[],choices};
}

function readEffect(clause) {
    const action=actionStart.exec(clause);
    if (!action) return null;
    let rest=clause.slice(action[0].length).trim().replace(/^(?:a|one)\s+target\b/i,"").trim();
    const trait=/^using\s+\[([^\[\]\n]+)\]/i.exec(rest);
    if (trait) {
        if (!traitBindingTag(trait[1])) return null;
        rest=rest.slice(trait[0].length).trim();
    }
    const kind=actionKinds[action[1].toLowerCase()];
    if (!rest) return {kind,selection:null};
    const rank=/^(?:,\s*)?(?:(?:with|using)\s+|(?:and\s+)?use\s+)(.+)$/i.exec(rest);
    const selection=rank && rankSelection(rank[1]);
    return selection ? {kind,selection} : null;
}

/**
 * Propose only the complete, recognized static portion of a direct action ability.
 * No effect is applied, targets are never selected, and any unknown clause
 * invalidates the entire proposal. A choice has no selected ranks until confirmed.
 */
export function parseAbilityEffects(ability) {
    const system=typeof ability==="string" ? {gameText:ability} : ability?.system;
    if (!system || (ability?.type!=null && ability.type!=="ability")
        || (system.type && system.type!=="A")) return null;
    const text=readableText(system.gameText);
    if (!text) return null;
    const compact=text.replace(/([.;])\n/g,"$1");
    const single=singleDie.exec(compact.replace(/\s+/g," "));
    if (single) return {die:(single[1] ?? single[2]).toLowerCase(),
        effects:[{kind:actionKinds[single[3].toLowerCase()],ranks:[]}]};
    const clauses=compact.replace(/\.$/,"").split(effectSeparator);
    const parsed=[];
    for (let index=0; index<clauses.length; index+=2) {
        const separator=clauses[index-1]?.trim().toLowerCase();
        const clause=clauses[index].trim().replace(/\s+/g," ");
        const previous=parsed.at(-1);
        if (/^use\s+/i.test(clause)) {
            if (!previous || previous.selection || ![".",";","\n"].includes(clauses[index-1])) return null;
            previous.selection=rankSelection(clause.slice(4));
            if (!previous.selection) return null;
            continue;
        }
        const effect=readEffect(clause);
        if (!effect || parsed.length>=3) return null;
        // A rank suffix after a bare coordinated action could apply to both.
        if (previous && separator?.replace(/^,\s*/,"")==="and" && !previous.selection) return null;
        parsed.push(effect);
    }
    return parsed.length
        ? {effects:parsed.map(({kind,selection})=>({kind,...(selection ?? {ranks:["mid"]})}))}
        : null;
}
