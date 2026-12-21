import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {test} from "node:test";
import {createRequire} from "node:module";
import {join} from "node:path";

test("shared compact NPC panel keeps drag and save routes while displaying the new controls",
    {skip:!process.env.FOUNDRY_APP_ROOT},async()=>{
    const hb=createRequire(join(process.env.FOUNDRY_APP_ROOT,"package.json"))("handlebars").create();
    hb.registerHelper("eq",(a,b)=>a===b);
    const partial=new URL("../templates/partials/npc-compact-combat.hbs",import.meta.url);
    const render=hb.compile(await readFile(partial,"utf8"));
    const compactCombat={
        actionIcons:[{name:"Attack",key:"attack"}],
        chipTrays:["pool","action","save","damage"].map(id=>({id,label:"Outdated label",total:1,
            chips:id==="pool" ? [{id:"chip1",name:"Boost",label:"Boost",signed:"+1",positive:true,persistent:true}] : []})),
        scratch:5,scratchTwice:true
    };
    for (const profile of [{system:{saveModifier:-1}},{inlineMember:true},{externalSummon:true,manualSaveModifier:-1}]) {
        const html=render({compactCombat,...profile});
        assert.match(html,/<legend>Add New <span>Boost or Hinder<\/span><\/legend>/);
        assert.match(html,/<label>Value <input[^>]+min="1" max="99"[^>]+data-npc-chip-amount/);
        assert.match(html,/data-npc-chip-persistent[^>]*> Persistent/);
        assert.match(html,/data-npc-chip-tray="pool"[^>]+aria-label="Available Boosts \/ Hinders"/);
        assert.match(html,/data-npc-chip-tray="action"[^>]+aria-label="Action"/);
        assert.match(html,/data-npc-chip-tray="save"[^>]+aria-label="Save Adjustment"/);
        assert.match(html,/data-npc-chip-tray="damage"[^>]+aria-label="Damage Adjustment"/);
        assert.match(html,/data-npc-chip-id="chip1" draggable="true"/);
        assert.match(html,/data-npc-chip-move="chip1"/);
        assert.match(html,/Incoming Damage<input[^>]+min="0" max="10000"[^>]+value="5"[^>]+data-npc-combat-damage/);
        assert.match(html,/data-npc-combat-twice checked/);
        assert.match(html, /data-npc-field="autoSaveDamage"[^>]*> Automatically Roll Save/);
        assert.doesNotMatch(html,/data-npc-field="autoSaveDamage"[^>]+checked/);
        assert.doesNotMatch(html,/clearIncomingDamage/);
        assert.match(html,new RegExp('data-npc-action="'+(profile.inlineMember?"member-save":"save")+'">Save Against Damage'));
        assert.match(html,/Manual modifiers/);
        if (profile.externalSummon) assert.doesNotMatch(html,/name="system.saveModifier"/);
        const enabled=render({compactCombat:{...compactCombat,autoSaveDamage:true},...profile});
        assert.match(enabled,/data-npc-field="autoSaveDamage" checked/);
        const pending=render({compactCombat:{...compactCombat,pendingDamage:{label:"Street <Strike>"}},...profile});
        assert.match(pending,/Street &lt;Strike&gt;/);
        assert.match(pending,/data-npc-field="clearIncomingDamage">Clear Incoming Damage/);
    }
});
