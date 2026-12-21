export const SIDEKICK_REWARD_COSTS=Object.freeze({d4:2,d6:3,d8:4,d10:5});
export const SIDEKICK_ACTIONS=Object.freeze(["Attack","Boost","Hinder","Defend","Overcome","Recover"]);

export function sidekickEligible(hero, actor, user) {
    return hero?.type==="hero" && !hero.isToken && !hero.pack && actor?.type==="sidekick" && !actor.isToken && !actor.pack &&
        actor.system.heroUuid===hero.uuid && actor.testUserPermission(user,"OBSERVER");
}

export function sidekickCreateData(hero, fields, users) {
    const die=fields.die;
    if (!Object.hasOwn(SIDEKICK_REWARD_COSTS,die) || hero?.type!=="hero" || hero.isToken || hero.pack) return null;
    const own=CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER;
    const ownership={default:CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE};
    for (const user of users) if (!user.isGM && hero.testUserPermission(user,"OWNER")) ownership[user.id]=own;
    return {type:"sidekick",name:(String(fields.name??"").trim()||"Sidekick")+" ("+hero.name+")",ownership,
        prototypeToken:{actorLink:true},system:{heroUuid:hero.uuid,dieType:die,startingDie:die,
            description:String(fields.description??"").trim(),appearance:String(fields.appearance??"").trim(),
            active:false,knockedOut:false}};
}

export function sidekickCard(actor, editable, user) {
    const active=Boolean(actor.system.active && !actor.system.knockedOut);
    return {id:actor.id,name:actor.name,img:actor.img,appearance:actor.system.appearance,
        description:actor.system.description,die:actor.system.dieType,active,knockedOut:actor.system.knockedOut,
        canToggle:editable && actor.isOwner,canRestore:editable && actor.isOwner && user.isGM,
        canRoll:editable && actor.isOwner && active,actions:SIDEKICK_ACTIONS,
        forms:actor.items.filter(item=>item.type==="minionForm").map(item=>item.name).join(", "),
        abilities:actor.items.filter(item=>item.type==="ability").map(item=>({id:item.id,name:item.name}))};
}

export function sidekickStatePatch(system, field, checked, gm) {
    if (field==="active" && !system.knockedOut) return {"system.active":checked};
    if (field==="knockedOut") {
        if (checked) return {"system.knockedOut":true,"system.active":false};
        if (gm && system.knockedOut) {
            return {"system.knockedOut":false,"system.active":false,"system.dieType":system.startingDie};
        }
    }
    return null;
}
