import {attackModifiers} from "./combat-attack-builder.js";
import {heroRollModifiers,spendHeroRollModifiers} from "./hero-roll-modifiers.js";

const pendingActors = new Set();
const actorId = /^[\w.-]{1,200}$/;
const mutableActor = actor => ["hero","villain"].includes(actor?.type) && actor.isOwner &&
    !actor.pack && actor.canUserModify?.(game.user,"update");
const sameModifier = (one,two) => Boolean(two) && ["id","name","value","exclusive","persistent"]
    .every(key=>one[key]===two[key]);

export function effectModifierSnapshot(actor,{useModifiers,manualPenalties}) {
    const items=useModifiers ? Array.from(actor.items).filter(item=>item.type==="mod") : [];
    const resolution=heroRollModifiers(items,{manualPenalties});
    if (resolution.requiresChoice) return resolution;
    return {
        modifiers:attackModifiers(items),
        selectedModifierIds:resolution.selected.map(item=>item.id),
        requiredModifierIds:manualPenalties ? [] : resolution.selected.filter(item=>item.system.value<0).map(item=>item.id)
    };
}

export function equalEffectModifiers(one,two) {
    if (two.requiresChoice || one.modifiers.length!==two.modifiers.length) return false;
    const current=new Map(two.modifiers.map(mod=>[mod.id,mod]));
    const required=new Set(two.requiredModifierIds);
    return one.requiredModifierIds.length===required.size && one.requiredModifierIds.every(id=>required.has(id)) &&
        one.modifiers.every(mod=>sameModifier(mod,current.get(mod.id)));
}

export async function resolveEffectActor(uuid) {
    if (!actorId.test(uuid ?? "")) return null;
    const actor=await fromUuid(uuid).catch(()=>null);
    return actor?.uuid===uuid && mutableActor(actor) ? actor : null;
}

export function hasCommittedEffect(message,draft) {
    return Boolean(draft?.commitId && message.getFlag("scrpg","committedEffectId")===draft.commitId);
}

export function effectCommitCard(message,draft) {
    const card=draft?.commitId && game.messages?.get(draft.commitId);
    return card?.getFlag("scrpg","committedEffectOrigin")===message.id ? card : null;
}

function remainingModifiers(actor,pending,allowMissingTemporary) {
    const current=new Map(Array.from(actor.items).filter(item=>item.type==="mod").map(item=>[item.id,item]));
    return pending.modifiers.flatMap(expected=>{
        const live=current.get(expected.id);
        if (!live && allowMissingTemporary && !expected.persistent) return [];
        if (!sameModifier(expected,attackModifiers(live ? [live] : [])[0])) {
            throw Error("An assigned modifier changed. Resolve the unfinished effect with your GM.");
        }
        return [live];
    });
}

async function finalizeEffect(message,card,actor,draft,pending) {
    const recovering=pending.spendingStarted===true;
    if (!recovering) {
        if (!equalEffectModifiers(pending.snapshot,effectModifierSnapshot(actor,draft))) {
            // This card has not touched any Items. Let the player reopen the roll
            // against current modifiers rather than leaving a stale reservation.
            await card.delete();
            throw Error("The sheet modifiers changed. Reopen Post Effect to review the current modifiers.");
        }
        const recorded=await card.update({"flags.scrpg.pendingEffectCommit.spendingStarted":true});
        if (!recorded) throw Error("Could not start spending this effect's modifiers. No modifiers were spent.");
    }
    // Strict on the first attempt, even after saving the marker. Only recovery
    // may accept missing temporary modifiers from a previous attempt.
    const remaining=remainingModifiers(actor,pending,recovering);
    await spendHeroRollModifiers(actor,remaining.filter(item=>!item.system.persistent || item.system.selected));
    const active=await card.update({content:pending.content,"flags.scrpg.combatAttackRows":pending.rows,
        "flags.scrpg.-=pendingEffectCommit":null});
    if (!active) throw Error("The effect card could not be activated.");
    try { await message.update({"flags.scrpg.committedEffectId":card.id}); }
    catch { /* The persisted child also blocks a second post. */ }
    return active;
}

export async function commitEffectCard({message,draft,actor,snapshot,rows,modifierIds,content}) {
    if (pendingActors.has(actor.uuid)) throw Error("Another effect is being posted for this character. Try again.");
    pendingActors.add(actor.uuid);
    try {
        if (!mutableActor(actor)) throw Error("You no longer control the character that rolled this effect.");
        if (hasCommittedEffect(message,draft)) throw Error("This roll already posted its effects.");
        let card=effectCommitCard(message,draft);
        if (card) {
            const pending=card.getFlag("scrpg","pendingEffectCommit");
            if (!pending) throw Error("This roll already posted its effects.");
            return await finalizeEffect(message,card,actor,draft,pending);
        }
        if (!snapshot || !equalEffectModifiers(snapshot,effectModifierSnapshot(actor,draft))) {
            throw Error("The sheet modifiers changed. Reopen Post Effect to review the current modifiers.");
        }
        const selected=new Set(modifierIds);
        const modifiers=snapshot.modifiers.filter(mod=>selected.has(mod.id));
        const pending={content,rows,modifiers,snapshot,spendingStarted:false};
        // Foundry's document ID uniqueness guards the same roll across clients.
        // Create before spending; if creation fails, no modifiers were touched.
        card=await foundry.documents.ChatMessage.create({_id:draft.commitId,
            content:"<p>Combat effect awaiting confirmation.</p>",
            speaker:message.speaker,whisper:[...(message.whisper ?? [])],blind:message.blind,
            flags:{scrpg:{combatEffectRoll:message.id,committedEffectOrigin:message.id,pendingEffectCommit:pending}}
        },{keepId:true});
        if (card?.id!==draft.commitId) throw Error("The effect card was not reserved. No modifiers were spent.");
        return await finalizeEffect(message,card,actor,draft,pending);
    } finally { pendingActors.delete(actor.uuid); }
}
