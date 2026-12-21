const nativeRoot=".chat-message[data-message-id]";
const renderedScrpgCard=":scope > .message-content > :is(.SCRPG.chat.roll,.scrpg-power-dice-card,.scrpg-campaign-excerpt)";
const npcTypes=new Set(["villain","lieutenant","singleMinion","minion","minionGroup","environment","challenge","twist"]);
const shellFlags=["comicChat","combatEffect","combatEffectDraft","combatAttackRows","outAbilityCard","powerSourceAssignmentDice","archetypeAssignmentDice"];
const sameName=(left,right)=>typeof left==="string" && typeof right==="string" && left.trim() && left.trim()===right.trim();

// A presentation marker only: no sender identity, token information, or visibility in this flag.
export const comicChatFlags=()=>({scrpg:{comicChat:true}});

function visibleSpeakerTone(message,alias,session) {
    const {speaker}=message;
    if (!speaker?.actor && !speaker?.token) return null;
    const actor=message.speakerActor;
    if (!actor?.visible || (speaker.actor && speaker.actor!==actor.id)) return null;
    const token=speaker.scene && speaker.token ? session?.scenes?.get(speaker.scene)?.tokens?.get(speaker.token) : null;
    if ((token?.hidden || actor.token?.hidden) && !session?.user?.isGM) return null;
    const actorIsNamed=sameName(alias,actor.name);
    const tokenIsNamed=token?.actor===actor && !token.hidden && sameName(alias,token.name);
    if (!actorIsNamed && !tokenIsNamed) return null;
    if (actor.type==="hero") return "hero";
    if (actor.type==="sidekick") return "companion";
    if (actor.type==="summon") return actor.getFlag?.("scrpg","villainSummon")===true ? "npc" : "companion";
    if (npcTypes.has(actor.type)) return "npc";
    return null;
}

/** Decorate SCRPG's outer public message frame, without rebuilding any native controls. */
export function styleComicChatMessage(message,html,session=globalThis.game) {
    if (message?.isContentVisible!==true || message.blind!==false
        || !Array.isArray(message.whisper) || message.whisper.length) return;
    if (!html?.matches?.(nativeRoot) || html.matches(".whisper,.blind")) return;
    if (!shellFlags.some(key=>Boolean(message.getFlag?.("scrpg",key))) && !html.querySelector(renderedScrpgCard)) return;
    const sender=html.querySelector(":scope > .message-header > .message-sender");
    if (!sender) return;

    const alias=sender.textContent.trim();
    const tone=visibleSpeakerTone(message,alias,session)
        ?? (message.author?.isGM && sameName(alias,message.author.name) ? "gm" : "player");
    html.dataset.scrpgChatTone=tone;
    html.classList.add("scrpg-chat-shell");
}
