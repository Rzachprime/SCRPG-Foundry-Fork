# Individual minions and summons

- **Minion (Individual)** is a separate Actor type; **Minion Control** (formerly Minion Group) retains its original data and batch roller. An individual minion can be set to one basic action or autonomous. It has one die, a save modifier, signature abilities and notes, not a Health pool. When you enter final damage, a failed save knocks it out; a passed save steps down the die, except that d4 remains d4. The lieutenant's double-damage rule does not apply here. Paying the GM-controlled minion's Overcome minor twist knocks it out, after confirmation.
- **Summon** is a separate Actor type for hero-controlled minions. Track which hero summoned it, the source ability, when it acts, and its duration. Select a fixed die directly or calculate the default Minion-Maker die from the creation result. Give it one basic action by default; use Autonomous where permitted. A Minion Form item can be dragged onto a Summon. Existing Minion-Maker rows on hero sheets are not converted or synchronized automatically.
- The Summon sheet has manual Dismiss and Restore. Dismissal blocks the roll controls without deleting the Actor or token. Restore clears dismissal, not knockout. Timing/duration fields are reminders only; no scene transition, player ownership, action, or dismissal is automated. Grant actor ownership using Foundry if the summoner's player should use the sheet.
- NPC-specific signature effects and twists remain GM adjudicated unless their particular mechanic is explicitly implemented here. This follows the core single-die and creation chart rules on printed pp. 17, 86–88, 156. Use the source ability where it differs from the standard creation rules.

The build can be loaded in an isolated Foundry v14 system directory. Existing villain/lieutenant sheets and private compendiums are preserved. Live client testing in Foundry 14.371 remains a separate gate.

## Horde groups, portraits, and the hero roster

- **Minion Control** is the group sheet. It stores counts of like minions in current d4/d6/d8/d10/d12 buckets plus knocked-out members. Drag Individual Minion Actors into the roster to add members. Roll a selected bucket's members separately or apply the same incoming damage to the requested number. The chat card reports each result; failed saves increase the knockout count and successful saves move only the original affected members down one bucket (d4 stays at d4). You can roll up to 100 in a batch. **Minion Roster (Legacy)** is the original grouped actor, unchanged aside from its label.
- The villain, lieutenant, individual minion, horde and summon sheets have **Choose portrait** and **Use portrait for new tokens**. The second control copies artwork to the prototype token; it does not change tokens already on a scene, token dimensions, or actor permissions. A horde's prototype token represents the group and does not create one token per counted member.
- A Hero's **Summons** tab accepts any Summon or Minion Actor from the world Actors directory. Import compendium actors first. Link separate actors for separately tracked summons. Each entry shows the current linked Actor portrait and can be assigned to a specific ability on that Hero. Use Open sheet to operate the linked Actor; unlinking neither deletes the actor nor copies it. No ownership is granted. A shared actor link shows the same actor to every permitted hero, so duplicate a template in Actors when independent state is needed.
- The Minion-Maker table is shown in the Summons tab and on each Summon. Source text and table references are kept separate from automatic rulings; assigning an ability does not spend it or automatically spawn/delete actors or tokens.

### Product-style NPC sheets

Lieutenant, Individual Minion, and Minion Control sheets have editable portraits,
an independent prototype token image, and Description, Abilities, and Tactics
sections. Existing Notes appear as Tactics. Click a portrait for a local
Foundry preview; the popout's **Show Players** action is available only to the
GM. Updating either art field leaves tokens already on the canvas untouched.

The Minion Control banner dropdown shows **Ⓗ** (one per hero) or a fixed encounter count from **1–12**. It never adds, removes, or spawns minions. New groups default to Ⓗ; the dropdown keeps a supported fixed count from older sheets.

Drag a visible Individual Minion Actor onto the sheet to add one member with a snapshot of that Actor's name, token image, and starting die. The source Actor and scene tokens stay untouched. Control uses the group's shared abilities and maintains the roster independently. Batch saves affect named members in displayed order within the selected die tier, then anonymous members. Click a filled slot to read its source description, abilities and tactics below the roster. The separate KO checkbox changes only that encounter slot. Use Remove from roster in the detail panel to free a slot without deleting the source Actor. A saved anonymous member has no source sheet; restoring it uses the group default die.

A group holds up to 12 roster members, including knocked-out members until removed. Larger saved groups remain intact and can roll, resolve saves, or reduce their count, but cannot grow.

Use the source Individual Minion sheet if you need to edit that Actor or use its individual abilities.
