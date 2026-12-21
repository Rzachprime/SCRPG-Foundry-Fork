import {sceneModsForRoll} from "./scene-mods.js";
import {borneOfConflictExtraAttacks,heroRollModifiers,needsManualPenaltyReview,spendHeroRollModifiers} from "./hero-roll-modifiers.js";
import {attackModifiers,validEffectDice} from "./combat-attack-builder.js";
import {calculatedAbilityEffects} from "./ability-automation.js";
import { basicCombatEffect, postCalculatedAbilityEffects } from "./combat-cards.js";
import { formatPostedAbility } from "./sheets/ability-text.js";
/* Dice rolling functions */

/* Rolls power, quality, and status and outputs to chat */
export async function TaskCheck(actor = null, pool = null) {

    let d1 = actor.system.firstDie;
    let d2 = actor.system.secondDie;
    let d3 = actor.system.thirdDie;
    let power = actor.system.firstDieName;
    let quality = actor.system.secondDieName;
    let status = actor.system.thirdDieName;
    let poweredMode = actor.system.poweredMode;
    let civilianMode = actor.system.civilianMode;
    let type = actor.type;
    let mods = pool ? actor.items.filter(item => item.type === "mod") : actor.mod;
    let color = game.settings.get("scrpg", "coloredDice");
    let modsOn = game.settings.get("scrpg", "mod");
    let coloring = "black";
    let selectedmods = [];
    let penalty = [];
    let bonus = [];

    const hero = actor.type === "hero";
    const manualPenalties = needsManualPenaltyReview(pool?.abilityItem);
    const allMods = actor.items.filter(item => item.type === "mod");
    if (hero && modsOn) {
        const resolution = heroRollModifiers(allMods,{manualPenalties});
        if (resolution.requiresChoice) return ui.notifications.warn(resolution.requiresChoice < 0
            ? "Choose one exclusive penalty before rolling."
            : "Choose only one exclusive bonus before rolling.");
        selectedmods = resolution.selected;
    } else if (mods) selectedmods = allMods.filter(item => item.system.selected);
    penalty = selectedmods.some(item => Number(item.system.value) < 0);
    bonus = selectedmods.some(item => Number(item.system.value) > 0);
    const modifiers = attackModifiers(allMods);
    const selectedModifierIds = attackModifiers(selectedmods).map(item => item.id);
    const borneExtraAttacks = hero ? borneOfConflictExtraAttacks(pool?.abilityItem,modifiers) : null;
    const basicKind = ({Attack:"damage",Boost:"boost",Hinder:"hinder",Defend:"defend",Overcome:"overcome",Recover:"recover"})[pool?.basicAction];
    const effectKinds = pool?.effectKinds ?? (basicKind ? [basicKind] : []);
    const actionNames = effectKinds.map(kind=>kind==="damage" ? "attack" : kind);
    const conditions = sceneModsForRoll(actor,pool?.basicAction ? [pool.basicAction] : actionNames);
    const messageTemplate = "systems/scrpg/templates/chat/mainroll.hbs";

    //Sets the roll formula and rolls it
    let rollFormula = pool?.formula ?? ("{" + d1 + "," + d2 + "," + d3 + "}");
    let rollResult = await new foundry.dice.Roll(rollFormula).evaluate();

    //Sorts dice in order of highest result
    let diceresults = [...rollResult.dice].sort(function (a, b) { if (b.total - a.total == 0) { return b.faces - a.faces } else { return b.total - a.total } });

    //Assigns the higest result Max, mid result Mid and lowest result Min
    let dicePosition = ["Max", "Mid", "Min"];

    //Checks to see if the actor missed using all available negative mods and then sets penalty true
    if ((!hero || manualPenalties) && (actor.type != "environment")
        && modsOn
        && await usedAllValidPenalties(mods)) { coloring = "red" };

    //checks the number of die faces and attachs the corresponding dice image
    for (let i = 0; i < diceresults.length; i++) {
        if ([4, 6, 8, 10, 12].indexOf(diceresults[i].faces) > -1) {
            diceresults[i].img = `icons/svg/d${diceresults[i].faces}-grey.svg`;
            // if the setting for colored dice is enabled, adds a class to to the roll to be used in the template
            if (color) {
                diceresults[i].imgClass = `d${diceresults[i].faces}`
            }
        }
        diceresults[i].dicePosition = diceresults.length===1 ? "Result" : dicePosition[i];
    }

    //assign the names of power, quality and status
    let names = pool?.names ?? [power, quality, status];

    const ranked=diceresults.map(die=>die.total);
    const sceneMods = diceresults.length===3 ? conditions : [];
    const effects=pool?.abilityPlan && !sceneMods.length && !manualPenalties ?
        calculatedAbilityEffects(pool.abilityPlan,ranked,selectedmods.length) : null;
    const basicImmediate=["damage","boost","hinder"].includes(basicKind);
    const defersModifiers=effectKinds.length && validEffectDice(ranked) && !basicImmediate && ["hero","villain"].includes(actor.type)
        && actor.uuid && Boolean(foundry.utils?.randomID);
    const commit=defersModifiers ? {commitId:foundry.utils.randomID(),actorUuid:actor.uuid,
        useModifiers:Boolean(modsOn),manualPenalties:Boolean(manualPenalties)} : null;

    let chatData = {
        dice: diceresults,
        names: names,
        poweredMode: poweredMode,
        civilianMode: civilianMode,
        type: type,
        coloring: coloring,
        selectedmods: commit ? [] : selectedmods,
        sceneMods: diceresults.length===3 ? conditions.map(mod=>({...mod,signed:mod.value>0 ? "+"+mod.value : String(mod.value)})) : [],
        singleAbilityDie:diceresults.length===1,
        bonus: bonus,
        penalty: penalty
    }

    //renders roll template using mainroll.hbs
    let render = await foundry.applications.handlebars.renderTemplate(messageTemplate, chatData)

    if (pool?.environmentTwist) render += await renderEnvironmentTwist(pool.environmentTwist);
    if (pool?.abilityItem) render += await renderAbilityCard(pool.abilityItem);

    const effectiveMods = [...selectedmods,...sceneMods.map(({value})=>({system:{value}}))];
    const basicEffect = pool?.basicAction ? basicCombatEffect(pool.basicAction,diceresults,effectiveMods) : null;
    const effectDraft = effectKinds.length && validEffectDice(ranked) ? {kinds:effectKinds,
        ranked, rankedFaces:diceresults.map(die=>die.faces), modifiers:commit || !basicImmediate ? modifiers :
            modifiers.filter(mod=>selectedModifierIds.includes(mod.id)), sceneMods, selectedModifierIds, borneExtraAttacks,
        ...(basicImmediate && hero && modsOn ? {
            requiredModifierIds:selectedmods.filter(mod=>mod.system.value<0).map(mod=>mod.id)
        } : {}),
        attackBuilder:Boolean(pool?.abilityItem), label:pool.effectLabel ?? basicEffect?.label ?? pool.basicAction ?? "Combat effect",
        ...commit} : null;
    let messageData = {
        speaker: foundry.documents.ChatMessage.getSpeaker(pool ? { actor } : undefined),
        content: render,
        ...(pool?.flavor ? { flavor: pool.flavor } : {}),
        ...(effectDraft && !effects?.length ? {flags:{scrpg:{combatEffectDraft:effectDraft,...(basicEffect ? {combatEffect:basicEffect} : {})}}} : {})
    };

    if (sceneMods.length && pool?.abilityItem) messageData.content += "<p>Scene modifiers apply. Review their assignments in Post Effect before posting results.</p>";
    if (sceneMods.length && !effectKinds.length) {
        const adjusted=diceresults[1].total+sceneMods.reduce((sum,mod)=>sum+mod.value,0);
        messageData.content += "<p>Mid with Scene modifiers: "+adjusted+".</p>";
    }
    if (pool?.abilityPlan?.effects.length && selectedmods.length) {
        messageData.content += commit ? "<p>Modifiers will be assigned and spent through Post Effect.</p>" :
            "<p>Modifiers were selected. Resolve this ability's effects manually.</p>";
    }
    if (pool?.abilityItem && !pool.abilityPlan) messageData.content += "<p>Resolve this ability's effects manually from its text.</p>";
    if (hero && manualPenalties && allMods.some(item => Number(item.system.value) < 0)) {
        messageData.content += "<p>This ability mentions a penalty exception. Review which penalties apply.</p>";
    }
    const message=await rollResult.toMessage(messageData);
    if (!commit && message?.id) {
        try {
            if (hero && modsOn) await spendHeroRollModifiers(actor,selectedmods);
            else {
                await RemoveUsedMods(actor);
                await UnselectPersistentMods(actor);
            }
        } catch (error) { ui.notifications.warn("The roll posted, but some modifiers could not be cleared. Check the sheet before rolling again."); }
    }
    if (effects?.length && message?.id) {
        try {await postCalculatedAbilityEffects(message,effects,pool.effectLabel ?? "Ability");}
        catch (error) {
            if (effectDraft && message.update) await message.update({"flags.scrpg.combatEffectDraft":effectDraft});
            ui.notifications.warn("The dice were rolled, but the calculated cards could not be posted. Review the original roll.");
        }
    }
    return message;
}

/* Rolls either power, quality or status and displays to chat */
export async function SingleCheck(roll = null, rollType = null, rollName = null, actor = null) {
    const messageTemplate = "systems/scrpg/templates/chat/minorroll.hbs";
    let color = game.settings.get("scrpg", "coloredDice");
    let rollResult = await new foundry.dice.Roll(roll).evaluate();
    let coloring = "black";
    let mods = actor.mod;
    let modsOn = game.settings.get("scrpg", "mod");
    let selectedmods = [];
    let penalty = [];
    let bonus = [];

    if (mods && rollType != "minion") {
        selectedmods = actor.items.filter(it => it.type == "mod" && it.system.selected);
        penalty = mods.filter(m => (m.system.selected == true) && parseInt(m.system.value) < 0).length > 0;
        bonus = mods.filter(m => (m.system.selected == true) && parseInt(m.system.value) > 0).length > 0;
    }

    rollResult.rollType = rollType;
    rollResult.rollName = rollName;

    //checks the number of die faces and attachs the corresponding dice image
    if ([4, 6, 8, 10, 12].indexOf(rollResult.dice[0].faces) > -1) {
        rollResult.img = `icons/svg/d${rollResult.dice[0].faces}-grey.svg`;
        // if the setting for colored dice is enabled, adds a class to to the roll to be used in the template
        if (color) {
            rollResult.imgClass = `d${rollResult.dice[0].faces}`
        }
    };

    //Checks to see if the actor missed using all available negative mods and then sets penalty true
    if ((rollType == "power" || rollType == "quality" || rollType == "status")
        && modsOn && await usedAllValidPenalties(mods)) { coloring = "red" };

    let chatData = {
        rollResult: rollResult,
        coloring: coloring,
        selectedmods: selectedmods,
        bonus: bonus,
        penalty: penalty
    };

    if (mods && rollType != "minion") {
        await RemoveUsedMods(actor);
    };

    await UnselectPersistentMods(actor);

    //renders roll template using minorroll.hbs
    let render = await foundry.applications.handlebars.renderTemplate(messageTemplate, chatData);

    let messageData = {
        speaker: foundry.documents.ChatMessage.getSpeaker(),
        content: render,
    };

    //push roll result to chat
    return rollResult.toMessage(messageData);
}

//Function for displaying an item in the chat window
async function renderAbilityCard(item) {
    const text=await foundry.applications.ux.TextEditor.implementation.enrichHTML(item.system.gameText ?? "",{relativeTo:item,secrets:false});
    return foundry.applications.handlebars.renderTemplate("systems/scrpg/templates/chat/abilityroll.hbs",{
        item,abilityGameText:formatPostedAbility(item,text)
    });
}

async function renderEnvironmentTwist(item) {
    const description = await foundry.applications.ux.TextEditor.implementation.enrichHTML(item.system.description || "",{relativeTo:item,secrets:false});
    return foundry.applications.handlebars.renderTemplate("systems/scrpg/templates/chat/environmentTwistroll.hbs",{item,description});
}

export async function ItemRoll(item = null) {

    let chatData = {
        item: item
    }
    if (item.type === "ability") {
        const html = await foundry.applications.ux.TextEditor.implementation.enrichHTML(item.system.gameText ?? "", {relativeTo:item});
        chatData.abilityGameText = formatPostedAbility(item, html);
    }
    const messageTemplate = "systems/scrpg/templates/chat/" + item.type + "roll.hbs";

    let render = item.type === "environmentTwist" ? await renderEnvironmentTwist(item)
        : await foundry.applications.handlebars.renderTemplate(messageTemplate, chatData);

    let messageData = {
        speaker: foundry.documents.ChatMessage.getSpeaker(),
        content: render,
    };

    return foundry.documents.ChatMessage.create(messageData);
}

// Rolls all minions that are part of the same group
export async function RollAllMinions(actor = null, group = 1) {

    let minions = [];
    let rollResult = {};
    let color = game.settings.get("scrpg", "coloredDice");
    let groupName = "";

    switch (parseInt(group)) {
        case 1:
            groupName = actor.system.groupName.one
            break
        case 2:
            groupName = actor.system.groupName.two
            break
        case 3:
            groupName = actor.system.groupName.three
            break
        case 4:
            groupName = actor.system.groupName.four
            break
        case 5:
            groupName = actor.system.groupName.five
            break
        case 6:
            groupName = actor.system.groupName.six
            break
        case 7:
            groupName = actor.system.groupName.seven
            break
        case 8:
            groupName = actor.system.groupName.eight
            break
        case 9:
            groupName = actor.system.groupName.nine
            break
        case 10:
            groupName = actor.system.groupName.ten
            break
    }

    for (let i = 0; i < actor.heroMinion.length; i++) {
        if (actor.heroMinion[i].system.group == group) {

            rollResult = await new foundry.dice.Roll(actor.heroMinion[i].system.dieType).evaluate();

            //checks the number of die faces and attachs the corresponding dice image
            if ([4, 6, 8, 10, 12].indexOf(rollResult.dice[0].faces) > -1) {
                rollResult.img = `icons/svg/d${rollResult.dice[0].faces}-grey.svg`;
                // if the setting for colored dice is enabled, adds a class to to the roll to be used in the template
                if (color) {
                    rollResult.imgClass = `d${rollResult.dice[0].faces}`
                }
            };

            minions.push({
                groupName: groupName,
                dice: actor.heroMinion[i].system.dieType,
                name: actor.heroMinion[i].name,
                rollResult: rollResult
            });
        };
    };

    let chatData = {
        minions: minions,
        groupName: groupName
    }
    const messageTemplate = "systems/scrpg/templates/chat/minionsroll.hbs";

    let render = await foundry.applications.handlebars.renderTemplate(messageTemplate, chatData)

    let messageData = {
        speaker: foundry.documents.ChatMessage.getSpeaker(),
        content: render,
    };

    return foundry.documents.ChatMessage.create(messageData);

}

//Function for displaying out ability in the chat window
export async function OutRoll(out = null) {

    let chatData = {
        out: out
    }
    const messageTemplate = "systems/scrpg/templates/chat/outroll.hbs";

    let render = await foundry.applications.handlebars.renderTemplate(messageTemplate, chatData)

    let messageData = {
        speaker: foundry.documents.ChatMessage.getSpeaker(),
        content: render,
    };

    return foundry.documents.ChatMessage.create(messageData);
}

//helper functions
async function RemoveUsedMods(actor) {
    //Delete mods afterwards
    let toDelId = actor.items.filter(it => it.type == "mod" && it.system.selected && !it.system.persistent).map(m => m.id ?? m._id);
    if (toDelId.length) await actor.deleteEmbeddedDocuments("Item", toDelId);
}

async function UnselectPersistentMods(actor) {
    //unselects mods after roll
    let toUnselectId = actor.items.filter(it => it.type == "mod" && it.system.selected && it.system.persistent).map(m => m.id ?? m._id);
    if (toUnselectId.length) {
        await actor.updateEmbeddedDocuments("Item", toUnselectId.map(_id => ({ _id, "system.selected": false })));
    }
}

//Function for checking if all valid penalties have been used
async function usedAllValidPenalties(mods = []) {
    mods ??= [];
    let selectedPenalties = mods.filter(m => (m.system.selected == true) && parseInt(m.system.value) < 0);
    let unselectedPenalties = mods.filter(m => !(m.system.selected == true) && parseInt(m.system.value) < 0);

    let totalPersistentPenalities = mods.filter(m => m.system.persistent == true && m.system.exclusive == false && parseInt(m.system.value) < 0).length;     //Excluding penalties with both persistent & exlcusive, because gonna to have the exclusive check cover this case

    let unusedVirginPenalities = unselectedPenalties.filter(m => m.system.persistent == false && m.system.exclusive == false).length;
    let stillHaveUnusedExclusivePenalities = unselectedPenalties.filter(m => m.system.exclusive == true).length;
    let usedPersistentPenalities = selectedPenalties.filter(m => m.system.persistent == true && m.system.exclusive == false).length;
    let usedExclusivePenalities = selectedPenalties.filter(m => m.system.exclusive == true).length;

    //Has non-persistent and non-exclusive Penalities unused 
    if (unusedVirginPenalities) {
        return true;
    }

    //If there are any unused persistance penalty
    if (unselectedPenalties.length && (usedPersistentPenalities != totalPersistentPenalities)) {
        return true;
    }

    //Didnt use a exclusive and exclusive unused
    if (unselectedPenalties.length && !usedExclusivePenalities && stillHaveUnusedExclusivePenalities) {
        return true;
    }

    return false;
}
