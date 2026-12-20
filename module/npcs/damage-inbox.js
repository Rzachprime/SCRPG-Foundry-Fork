// The same inbox is used by an NPC's sheet, its roster view, and targeted chat saves.
export const compactDamageActorTypes=Object.freeze(["singleMinion","lieutenant","summon","sidekick"]);
const validKey=value=>typeof value==="string" && /^[\w-]{1,80}$/.test(value);
export const validNpcDamageScope=scope=>scope==="self" || /^member-[\w-]{1,40}$/.test(scope ?? "");
const validAmount=value=>Number.isSafeInteger(value) && value>0 && value<=10000;
const pendingWrites=new WeakMap();

export function npcDamageState(actor,scope="self") {
    const saved=validNpcDamageScope(scope) ? actor.getFlag?.("scrpg","npcDamageInbox")?.[scope] : null;
    const {pending,receipts,auto,twice}=saved ?? {};
    return {
        pending:validKey(pending?.key) && validAmount(pending?.amount)
            ? {key:pending.key,amount:pending.amount,label:String(pending.label ?? "Damage").slice(0,100)} : null,
        receipts:Array.isArray(receipts) ? receipts.filter(validKey).slice(-80) : [],
        auto:auto===true,twice:twice===true
    };
}

function patch(scope,state) {
    return {["flags.scrpg.npcDamageInbox."+scope]:state};
}

export function activeCompactDamageActor(actor) {
    return Boolean(actor?.isOwner && compactDamageActorTypes.includes(actor.type) && !actor.pack &&
        !actor.system?.knockedOut && !actor.system?.dismissed && (actor.type!=="sidekick" || actor.system.active));
}

async function changeInbox(actor,scope,allowed,transform) {
    if (!actor?.isOwner || !validNpcDamageScope(scope) || !allowed()) return {reason:"not-owner"};
    let locks=pendingWrites.get(actor);
    if (!locks) pendingWrites.set(actor,locks=new Set());
    if (locks.has(scope)) return {reason:"busy"};
    locks.add(scope);
    try {
        const current=npcDamageState(actor,scope);
        const {state,...result}=transform(current);
        if (!state) return result;
        if (!allowed()) return {reason:"not-owner"};
        await actor.update(patch(scope,state));
        return result;
    } finally {locks.delete(scope);}
}

export function queueNpcDamage(actor,scope,card,allowed) {
    if (!validKey(card?.key) || !validAmount(card?.amount)) return Promise.resolve({reason:"unavailable"});
    return changeInbox(actor,scope,allowed,current=>{
        if (current.receipts.includes(card.key)) return {reason:"already"};
        if (current.pending) {
            return current.pending.key===card.key ? {reason:"same-card",queued:current.pending} : {reason:"pending-damage"};
        }
        const queued={key:card.key,amount:card.amount,label:String(card.label ?? "Damage").slice(0,100)};
        return {state:{...current,pending:queued},queued};
    });
}

export function setNpcDamageOption(actor,scope,key,value,allowed) {
    if (!["auto","twice"].includes(key)) return Promise.resolve({reason:"unavailable"});
    return changeInbox(actor,scope,allowed,current=>({state:{...current,[key]:value===true},saved:true}));
}

export function clearNpcDamage(actor,scope,allowed) {
    return changeInbox(actor,scope,allowed,current=>{
        if (!current.pending) return {};
        return {state:{...current,pending:null},cleared:true};
    });
}

/** Commit alongside die/KO and one-use modifier changes, not after the chat post. */
export function completeNpcDamagePatch(actor,scope,expectedKey) {
    if (!expectedKey) return {};
    const current=npcDamageState(actor,scope);
    if (current.pending?.key!==expectedKey) throw Error("Incoming damage changed. Review it before rolling again.");
    return patch(scope,{...current,pending:null,receipts:[...current.receipts,expectedKey].slice(-80)});
}
