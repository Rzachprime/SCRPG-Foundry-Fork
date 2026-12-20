import {BASIC_ACTIONS,dieSides} from "./rules.js";
import {addSummonLink} from "./summon-links.js";

const allowedActions=BASIC_ACTIONS;
const dice=["d4","d6","d8","d10","d12"];
const creating=new WeakSet();

export function canCreateHeroSummon(sheet) {
    const actor=sheet.actor;
    return Boolean(sheet.isEditable && actor?.type==="hero" && actor.isOwner && !actor.pack && !actor.isToken &&
        globalThis.foundry?.documents?.Actor?.implementation?.canUserCreate?.(game.user));
}

export function heroSummonData(hero,fields,users,ownershipLevels) {
    const name=String(fields.name??"").trim();
    const die=fields.die;
    if (!name || name.length>180 || !dice.includes(die) || !allowedActions.includes(fields.action)) return null;
    const origin=fields.source ? hero.items.get(fields.source) : null;
    if (fields.source && origin?.type!=="ability") return null;
    return {name,type:"summon",prototypeToken:{actorLink:true},
        ownership:Object.fromEntries([["default",ownershipLevels.NONE],...Array.from(users)
            .filter(user=>!user.isGM && hero.testUserPermission(user,"OWNER")).map(user=>[user.id,ownershipLevels.OWNER])]),
        system:{dieType:"d"+dieSides(die),commandedAction:fields.action,dismissed:fields.inactive===true,
            summonerId:hero.id,summonOrigin:origin?.name??"",durationMode:"scene",turnTiming:"summoner-start"}};
}

export async function createHeroSummon(sheet) {
    const hero=sheet.actor;
    if (!canCreateHeroSummon(sheet) || creating.has(hero)) return false;
    creating.add(hero);
    try {
        const escape=foundry.utils.escapeHTML;
        const fields=await foundry.applications.api.DialogV2.input({window:{title:"Create Summon"},rejectClose:false,
            content:'<p>Create a world Summon and link it here. Set the result die and action manually; this does not roll an ability.</p>'+
                '<label>Name <input type="text" name="name" required maxlength="180"></label>'+
                '<label>Die <select name="die">'+dice.map(die=>'<option'+(die==="d6"?" selected":"")+'>'+die+'</option>').join("")+'</select></label>'+
                '<label>Basic action <select name="action">'+allowedActions.map(action=>'<option>'+action+'</option>').join("")+'</select></label>'+
                '<label>Source ability <select name="source"><option value="">No source assigned</option>'+
                    hero.items.filter(item=>item.type==="ability").map(item=>'<option value="'+escape(item.id)+'">'+escape(item.name)+'</option>').join("")+
                '</select></label><label><input type="checkbox" name="inactive">Create inactive for later use</label>',
            ok:{label:"Create and Link"}});
        if (!fields || !canCreateHeroSummon(sheet)) return false;
        const data=heroSummonData(hero,fields,game.users,CONST.DOCUMENT_OWNERSHIP_LEVELS);
        if (!data) throw Error("Enter a name and choose a valid die and action.");
        const folder=game.folders.find(f=>f.type==="Actor" && f.name==="Summons" && !f.folder && !f.pack);
        if (folder) data.folder=folder.id;
        const summon=await foundry.documents.Actor.implementation.create(data);
        if (!summon) return false;
        const linked=await sheet._queueSummonLinkWrite(()=>addSummonLink(hero,summon.id,fields.source));
        if (!linked) ui.notifications.warn("The Summon was created. Drop it onto this Hero’s Summons tab to link it.");
        summon.sheet?.render(summon.sheet.isV2 ? {force:true} : true);
        return summon;
    } finally { creating.delete(hero); }
}
