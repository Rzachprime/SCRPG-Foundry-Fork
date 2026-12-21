# Individual minions and summons

- **Minion (Individual)** is the compact authoring card. **Overview** shows the die in the red name banner and lets you edit the portrait, prototype token, Description, Powers, Abilities and Tactics. Switch to **Combat** to set the die, roll actions, track Boosts and Hinders, resolve damage saves, and view the same Abilities. Overview and Combat use the same ability records and each sheet remembers the last page in the current browser. A selected roster minion also has a Combat page: rolls, Boosts, Hinders and damage apply to that encounter copy, not the source Actor. Boost and Hinder inputs are summed on action rolls; one-use values clear after an action roll and persistent values stay. They do not change damage saves. Individual minions use one die and have no Health pool; the lieutenant's double-damage save rule does not apply.
- **Summon** is a separate Actor type for hero-controlled minions. Track which hero summoned it, the source ability, when it acts, and its duration. Select a fixed die directly or calculate the default Minion-Maker die from the creation result. Give it one basic action by default; use Autonomous where permitted. A Minion Form item can be dragged onto a Summon. Existing Minion-Maker rows on hero sheets are not converted or synchronized automatically.
- The Summon sheet has manual Dismiss and Restore. Dismissal blocks the roll controls without deleting the Actor or token. Restore clears dismissal, not knockout. Timing/duration fields are reminders only; no scene transition, player ownership, action, or dismissal is automated. Grant actor ownership using Foundry if the summoner's player should use the sheet.
- NPC-specific signature effects and twists remain GM adjudicated unless their particular mechanic is explicitly implemented here. This follows the core single-die and creation chart rules on printed pp. 17, 86–88, 156. Use the source ability where it differs from the standard creation rules.

The build can be loaded in an isolated Foundry v14 system directory. Existing villain/lieutenant sheets and private compendiums are preserved. Live client testing in Foundry 14.371 remains a separate gate.

## Horde groups, portraits, and the hero roster

- **Minion Control** is the group sheet. It stores counts of like minions in current d4/d6/d8/d10/d12 buckets plus knocked-out members. Drag Individual Minion Actors into the roster to add members. Roll a selected bucket's members separately or apply the same incoming damage to the requested number. The chat card reports each result; failed saves increase the knockout count and successful saves move only the original affected members down one bucket (d4 stays at d4). You can roll up to 100 in a batch. **Minion Roster (Legacy)** is the original grouped actor, unchanged aside from its label.
- The villain, lieutenant, individual minion, horde and summon sheets have **Choose portrait** and **Use portrait for new tokens**. The second control copies artwork to the prototype token; it does not change tokens already on a scene, token dimensions, or actor permissions. A horde's prototype token represents the group and does not create one token per counted member.
- A Hero's **Summons** tab accepts any Summon or Minion Actor from the world Actors directory. Import compendium actors first. Link separate actors for separately tracked summons. Each entry shows the current linked Actor portrait and can be assigned to a specific ability on that Hero. Use Open sheet to operate the linked Actor; unlinking neither deletes the actor nor copies it. No ownership is granted. A shared actor link shows the same actor to every permitted hero, so duplicate a template in Actors when independent state is needed.
- A Hero's **Minions** tab accepts Individual Minion Actors from the Actors directory. Each drop creates a separate roster item with the source name, current die, and basic action setting. Drop the same actor twice for two independently tracked entries. Rolling, stepping the die up or down, and deleting a roster entry never change the source Actor. Existing Minion and Minion Form item drops still work.
- **Minion Forms** are optional rules and abilities. Drag a form from the Hero's Minion Forms list onto one of their roster cards to assign it. A world or compendium form dropped on a card is copied to that Hero first. You can also open the minion's item sheet, then pick its form manually. Assigning a form never spawns a minion or spends a Boost.
- The Minion-Maker table is shown in the Summons tab and on each Summon. Source text and table references are kept separate from automatic rulings; assigning an ability does not spend it or automatically spawn/delete actors or tokens.

### Product-style NPC sheets

Lieutenant, Individual Minion, and Minion Control sheets have editable portraits,
an independent prototype token image, and Description, Abilities, and Tactics
sections. Existing Notes appear as Tactics. Click a portrait for a local
Foundry preview; the popout's **Show Players** action is available only to the
GM. Updating either art field leaves tokens already on the canvas untouched.

The Minion Control banner offers Ⓗ (one per hero), ½ H (half the hero count), or a fixed count of 1–12. This is a reminder only; it never changes roster slots or spawns minions. New groups default to one per hero unless a supported count is already saved.

Drag a visible Individual Minion Actor onto the sheet to add one member with a snapshot of that Actor's name, token image, and starting die. The source Actor and scene tokens stay untouched. Control maintains the roster independently and still offers group actions and saves. Batch saves affect named members in displayed order within the selected die tier, then anonymous members. Click a filled slot to open its embedded card and switch between **Overview** and **Combat**. The tab choice is remembered separately for each member. Combat controls on a linked slot use that member's encounter die and modifiers, not the source Actor's state. The separate KO checkbox changes only that encounter slot. Use Remove from roster in the detail panel to free a slot without deleting the source Actor. A legacy anonymous member has no source sheet; use the batch controls for it. Restoring it uses the group default die.

A group holds up to 12 roster members, including knocked-out members until removed. Larger saved groups remain intact and can roll, resolve saves, or reduce their count, but cannot grow.

Environment sends cap each source Minion at 12 per linked Scene across repeat sends, including occupied knockout slots. A single send links the source Actor; a send of two or more creates one populated Minion Control. No map tokens are placed.

Use **Open source sheet** to edit the original Actor and its abilities.
