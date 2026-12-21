import {comicChatFlags} from "./chat-message-shell.js";

const diceFaces = Object.freeze([12,10,8,6,4]);
const standardModes = new Set(["public","ic","ooc","gm","blind","self"]);
const mounted = new WeakMap();

function verifiedDelivery(message,mode,session) {
    if (!Array.isArray(message?.whisper)) return false;
    if (mode==="self") return message.blind===false && message.whisper.length===1 && message.whisper[0]===session.user.id;
    if (mode==="gm" || mode==="blind") {
        return message.blind===(mode==="blind") && message.whisper.length>0
            && message.whisper.every(id=>session.users.get(id)?.isGM===true);
    }
    return message.blind===false && !message.whisper.length;
}

export async function rollChatDie(faces,{session=game,api=foundry,config=CONFIG}={}) {
    if (!diceFaces.includes(faces)) return null;
    const mode=session.settings.get("core","messageMode");
    if (!standardModes.has(mode) || !Object.hasOwn(config.ChatMessage?.modes ?? {},mode)) {
        throw Error("Quick dice could not verify the selected chat visibility. Choose a standard chat mode and try again.");
    }

    const ChatMessage=api.documents.ChatMessage.implementation;
    const roll=api.dice.Roll.create("1d"+faces);
    // Let v14 evaluate with the correct interactivity (blind rolls must not reveal results)
    // and prepare native recipients. Check the result before creating a single document.
    const message=await roll.toMessage({speaker:ChatMessage.getSpeaker(),flags:comicChatFlags()},{messageMode:mode,create:false});
    if (!verifiedDelivery(message,mode,session)) {
        throw Error("Quick dice could not verify who can see this roll. No chat message was posted.");
    }
    return ChatMessage.create(message);
}

function buildDiceBar(document,roll) {
    const bar=document.createElement("div");
    bar.className="SCRPG scrpg-chat-quick-dice";
    bar.setAttribute("role","group");
    bar.setAttribute("aria-label","Quick dice rolls");
    for (const faces of diceFaces) {
        const button=document.createElement("button");
        button.type="button";
        button.dataset.quickDie=String(faces);
        button.setAttribute("aria-label","Roll one d"+faces);
        button.title="Roll 1d"+faces+" in the current chat mode";
        const glyph=document.createElement("span");
        glyph.className="scrpg-polymath-die";
        glyph.dataset.die="d"+faces;
        glyph.setAttribute("aria-hidden","true");
        glyph.textContent="d"+faces;
        button.append(glyph);
        button.addEventListener("pointerdown",event=>{
            if (event.pointerType==="mouse" && event.button===0) event.preventDefault();
        });
        button.addEventListener("click",()=>void roll(faces).catch(error=>ui.notifications.warn(error.message ?? error)));
        bar.append(button);
    }
    return bar;
}

/** The native renderChatInput hook fires again when the same input moves to a pop-out or notification dock. */
export function mountChatQuickDice(input,roll=rollChatDie) {
    if (!input?.parentElement || !input.ownerDocument) return null;
    let bar=mounted.get(input);
    if (!bar) {
        bar=buildDiceBar(input.ownerDocument,roll);
        mounted.set(input,bar);
    }
    if (input.previousElementSibling!==bar) input.before(bar);
    return bar;
}

export function registerChatQuickDice() {
    Hooks.on("renderChatInput",(_app,elements)=>mountChatQuickDice(elements?.["#chat-message"]));
}
