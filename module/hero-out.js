import {isPowerlessMode,POWERLESS_NOTICE} from "./hero-powerless.js";
import {traitBindingTags} from "./ability-bindings.js";
import {decorateTraitText} from "./sheets/ability-text.js";

const KEY="outAbility";
const diePattern=/^d(?:4|6|8|10|12)$/i;
const normalizedName=value=>String(value??"").trim().toLowerCase().replace(/’/g,"'").replace(/^the\s+/,"");
const pending=new WeakSet();
const escape=value=>foundry.utils.escapeHTML(String(value??""));
const editable=actor=>Boolean(actor?.type==="hero" && actor.isOwner && !actor.pack);
const textOf=actor=>String(actor?.system?.out??"");

function plain(text) {
    return String(text ?? "").replace(/<!--[\s\S]*?-->/g,"")
        .replace(/<(script|style|section\b[^>]*\bsecret\b)[^>]*>[\s\S]*?<\/(?:script|style|section)>/gi,"")
        .replace(/<[^>]*>/g," ").replace(/&(?:nbsp|#160);/gi," ")
        .replace(/&(?:lbrack|#91);/gi,"[").replace(/&(?:rbrack|#93);/gi,"]").replace(/\s+/g," ").trim();
}
function revision(text) {
    // A stale-card check only, never an ownership or authorization test.
    let sum=0;
    for (let i=0;i<text.length;i++) sum=(Math.imul(31,sum)+text.charCodeAt(i))|0;
    return text.length+":"+sum;
}

export function outRollInstruction(source) {
    const text=plain(source);
    const die=/\broll(?:ing)?\s+(?:(?:only|your|a|one|single|the)\s+){0,5}(\[[^\]]{1,100}\]|[a-z][\w'’ /-]{0,63}?)\s+(?:die|dice)\b/gi;
    const matches=[...text.matchAll(die)];
    // When the text calls for another roll as well, leave the rule to the table.
    const rollWords=(text.match(/\b(?:re-?roll(?:s|ing)?|roll(?:s|ing)?)\b/gi)??[]).length;
    // A shorthand named die is usable only after an exact, unique live trait match.
    const fixed=/\broll\s+(?:only\s+)?(?:a\s+)?(d(?:4|6|8|10|12))\s*(?=[.;]|$)/i;
    const abbreviated=/^(?:[•*-]\s*)?(?:boost|hinder|defend)\s+[^.;]+?\s+using\s+(\[[^\]]{1,100}\]|[a-z][\w'’ /-]{0,63})(?=[.;]|$)/i;
    const phrase=rollWords===1 ? (matches.length===1 ? matches[0][1] : fixed.exec(text)?.[1])
        : !rollWords ? abbreviated.exec(text)?.[1] : null;
    if (!phrase) return null;
    const value=phrase.trim();
    const tag=traitBindingTags(value)[0];
    if (tag && value.startsWith("[")) return {kind:"trait",tag};
    if (/^red status$/i.test(value)) return {kind:"red"};
    if (diePattern.test(value)) return {kind:"fixed",die:value.toLowerCase()};
    if (!value.startsWith("[")) return {kind:"named",name:value};
    return null;
}

function available(actor, tag) {
    return Array.from(actor.items??[]).filter(item=>
        (item.type===tag.kind || tag.kind==="either" && ["power","quality"].includes(item.type)) &&
        item.id && diePattern.test(item.system?.dieType));
}

function bindingMap(actor, text) {
    const current=actor.getFlag?.("scrpg",KEY);
    if (current?.revision!==revision(text)) return new Map();
    const names=new Map();
    for (const tag of traitBindingTags(plain(text))) {
        const item=available(actor,tag).find(item=>item.id===current.bindings?.[tag.key]);
        if (item) names.set(tag.key,item);
    }
    return names;
}

const namedTraits=(actor,name)=>available(actor,{kind:"either"}).filter(item=>normalizedName(item.name)===normalizedName(name));
const itemDie=item=>item ? {name:item.name,die:item.system.dieType} : null;

function resolvedDie(actor, instruction, bindings) {
    if (!instruction) return null;
    if (instruction.kind==="red") {
        const s=actor.system;
        return {name:"Red Status",die:s.statusDie?.[s.dividedStatus && s.civilianMode ? "civilianRed" : "red"]};
    }
    if (instruction.kind==="fixed") return {name:instruction.die.toUpperCase(),die:instruction.die};
    let item=null;
    if (instruction.kind==="trait") item=bindings.get(instruction.tag.key);
    else {
        const matches=namedTraits(actor,instruction.name);
        if (matches.length===1) [item]=matches;
    }
    return itemDie(item);
}

export async function heroOutView(actor) {
    const text=textOf(actor);
    const readable=plain(text);
    if (!readable) return {hasText:false,editable:editable(actor)};
    const tags=traitBindingTags(readable);
    const bound=bindingMap(actor,text);
    const instruction=outRollInstruction(text);
    const detail=resolvedDie(actor,instruction,bound);
    const renderText=await foundry.applications.ux.TextEditor.implementation.enrichHTML(text,{relativeTo:actor,secrets:false});
    const template=document.createElement("template");
    template.innerHTML=renderText;
    decorateTraitText(template.content,new Map([...bound].map(([k,v])=>[k,v.name])));
    return {hasText:true,html:template.innerHTML,hasTags:Boolean(tags.length),
        editable:editable(actor),canRoll:!isPowerlessMode(actor) && Boolean(instruction && (instruction.kind==="trait" || detail ||
            instruction.kind==="named" && namedTraits(actor,instruction.name).length)),
        die:diePattern.test(detail?.die) ? detail.die.toLowerCase() : null};
}

export async function bindOutTraits(actor,{text=textOf(actor),replace=false}={}) {
    if (!editable(actor) || pending.has(actor)) return false;
    const previous=textOf(actor);
    const tags=traitBindingTags(plain(text));
    if (!tags.length && !replace) return false;
    const old=bindingMap(actor,text);
    pending.add(actor);
    try {
        let fields={};
        if (tags.length) {
            const menus=tags.map(tag=>({tag,traits:available(actor,tag)}));
            if (menus.some(menu=>!menu.traits.length)) {
                ui.notifications.warn("Add an eligible Power or Quality before linking this Out ability.");
                return false;
            }
            const controls=menus.map(({tag,traits})=>'<div class="form-group"><label>['+escape(tag.label)+
                ']</label><select aria-label="'+escape(tag.label)+'" name="'+tag.key+'" required><option value="">Choose a trait</option>'+
                traits.map(item=>'<option value="'+escape(item.id)+'"'+(old.get(tag.key)?.id===item.id?' selected':'')+
                '>'+escape(item.name)+' ('+escape(item.system.dieType)+')</option>').join("")+'</select></div>').join("");
            fields=await foundry.applications.api.DialogV2.input({window:{title:"Link Out Ability Traits"},
                content:"<p>Choose the trait for each bracketed tag. This links the Out ability without changing its original text.</p>"+controls,
                rejectClose:false,ok:{label:"Save Traits"}});
            if (!fields) return false;
        }
        if (!editable(actor) || textOf(actor)!==previous) return false;
        if (tags.some(tag=>!available(actor,tag).some(item=>item.id===fields[tag.key]))) return false;
        const bindings=Object.fromEntries(tags.map(tag=>[tag.key,fields[tag.key]]));
        const update={"flags.scrpg.outAbility":{revision:revision(text),bindings}};
        if (replace) update["system.out"]=text;
        await actor.update(update);
        return true;
    } finally {pending.delete(actor);}
}

export async function replaceHeroOut(actor,text) {
    if (!editable(actor) || !plain(text)) return false;
    const existing=textOf(actor);
    if (existing && text!==existing && !(await foundry.applications.api.DialogV2.confirm({
        window:{title:"Replace Out Ability?"},
        content:"<p>Replace this Hero’s current Out ability with a copy of the dropped Ability’s game text? The original Item stays unchanged.</p>"
    }))) return false;
    if (textOf(actor)!==existing) return false;
    return bindOutTraits(actor,{text,replace:true});
}

async function card(actor,view,{offerRoll=false,result=null}={}) {
    return foundry.applications.handlebars.renderTemplate("systems/scrpg/templates/chat/outroll.hbs",{
        out:view.html,offerRoll,result
    });
}
const speaker=actor=>foundry.documents.ChatMessage.getSpeaker({actor,...(actor.token ? {token:actor.token}: {})});

export async function postHeroOut(actor) {
    if (!editable(actor)) return null;
    const source=textOf(actor);
    const view=await heroOutView(actor);
    if (!view.hasText || !editable(actor) || textOf(actor)!==source) return null;
    return foundry.documents.ChatMessage.create({
        speaker:speaker(actor),content:await card(actor,view,{offerRoll:view.canRoll}),
        flags:{scrpg:{outAbilityCard:{actorUuid:actor.uuid,revision:revision(source)}}}
    });
}

export async function rollHeroOut(actor,{message=null}={}) {
    if (!editable(actor)) return null;
    if (isPowerlessMode(actor)) { ui.notifications.warn(POWERLESS_NOTICE); return null; }
    const source=textOf(actor);
    if (message && message.getFlag("scrpg","outAbilityCard")?.revision!==revision(source)) {
        ui.notifications.warn("This Out ability has changed. Post it again from the Hero sheet.");
        return null;
    }
    const instruction=outRollInstruction(source);
    if (!instruction) return null;
    let detail=resolvedDie(actor,instruction,bindingMap(actor,source));
    if (instruction.kind==="trait" && !detail) {
        if (!await bindOutTraits(actor)) return null;
        detail=resolvedDie(actor,instruction,bindingMap(actor,source));
    }
    if (!detail && instruction.kind==="named") {
        const matches=namedTraits(actor,instruction.name);
        if (matches.length>1) {
            const options=matches.map(item=>{
                const mode=item.type==="power" ? actor.system.modeName?.[item.system.aux] || item.system.aux : "";
                return '<option value="'+escape(item.id)+'">'+escape(item.name)+' ('+
                    escape([item.system.dieType,mode,item.type].filter(Boolean).join(" / "))+')</option>';
            }).join("");
            const picked=await foundry.applications.api.DialogV2.input({window:{title:"Choose Out Ability Die"},
                content:'<p>More than one trait has this name. Choose the one the Out ability should use.</p>'+
                    '<label>Trait <select name="trait" required><option value="">Choose a trait</option>'+
                    options+'</select></label>',rejectClose:false,ok:{label:"Roll"}});
            if (!picked || !matches.some(item=>item.id===picked.trait)) return null;
            detail=itemDie(namedTraits(actor,instruction.name).find(item=>item.id===picked.trait));
        }
    }
    if (!editable(actor) || isPowerlessMode(actor) || textOf(actor)!==source) return null;
    if (!diePattern.test(detail?.die)) {
        ui.notifications.warn("The die for this Out ability isn’t available. Resolve it from the game text.");
        return null;
    }
    const roll=await new foundry.dice.Roll(detail.die.toLowerCase()).evaluate();
    const view=await heroOutView(actor);
    if (!editable(actor) || textOf(actor)!==source) return null;
    const visibility=message ? {whisper:[...(message.whisper??[])],blind:Boolean(message.blind)} : {};
    return roll.toMessage({speaker:speaker(actor),...visibility,
        content:await card(actor,view,{result:{name:detail.name,die:detail.die.toUpperCase(),total:roll.total}})});
}

export function bindHeroOutChat(message,html) {
    const button=html.querySelector?.("[data-scrpg-out-chat-roll]");
    const ref=message.getFlag?.("scrpg","outAbilityCard");
    if (!button || !ref?.actorUuid || message.visible===false || message.isContentVisible===false) return;
    button.addEventListener("click",async event=>{
        event.preventDefault();
        if (button.disabled) return;
        button.disabled=true;
        try {
            const document=await fromUuid(ref.actorUuid);
            const actor=document?.actor??document;
            if (!editable(actor)) {
                ui.notifications.warn("Only an owner of this Hero can roll their Out ability.");return;
            }
            await rollHeroOut(actor,{message});
        } catch(error) {ui.notifications.warn(error.message??error);}
        finally {button.disabled=false;}
    });
}
