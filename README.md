# Sentinel Comics The Roleplaying Game (Unofficial)

> **Foundry v14 alpha.** See the [GitHub Desktop handoff](GITHUB_DESKTOP.md) for local setup, private data, and publication notes.

**Fork maintainers:** Richard Troester (Rzachprime) and Astra (OpenAI). **Original system:** RabidRaccoon, with GamerDragon and upstream contributors. [Full credits](CREDITS.md). See the [v14 migration notes](V14-MIGRATION.md) for testing and compatibility.

This game system for [Foundry Virtual Tabletop](https://foundryvtt.com/) provides the character sheets and game system for [Sentinel Comics the Roleplaying Game](https://greaterthangames.com/product/sentinel-comics-the-role-playing-game-core-rulebook/) by [Greater than Games](https://greaterthangames.com/).

This system provides character sheet support for Heroes, Villains and Environments. It also provides macros for updating all hero character's scene status.

This is an unofficial package and a copy of the rulebook will be required to use this system.

## Features

- Support for Heroes, Villain and Environment character sheets
- Support for Scene Tracker and Initiative
    - On a linked map, start an encounter in **Combat Encounters** to use the same Available/Done lists, active participant, and tracker spaces as the **Scene Sheet**. If several Scene Sheets share the map, pick one before starting. Use **Reset for Next Round** in either view to advance the encounter round. Ending the encounter leaves the Scene Sheet and its tracker intact. Maps without a linked Scene Sheet keep Foundry’s standard initiative.
    - Scene Tracker updates only Heroes in that Scene’s Initiative. **Link Current Map** adds the Scene and visible map tokens to Initiative, keeping separate entries for copies of the same Actor. **Add Map Tokens** picks up reinforcements without resetting the order. The tracker updates roster Heroes on the linked map; unlinked tokens keep their own Status. Without a map, it uses the explicit Initiative entries.
- Support for Modular, Form-Changer, Divided, Minion-Maker archetypes
    - Modular characters can choose to have a non-powered form
    - Divided psyche (rolling two powers/two qualities) and divided status can both be enabled separately
    - Different modes/forms of Modular and Form-Changer characters can have different powers and power die
    - Forms/Modes abilities, powers and description can be filled out on the Auxiliary tab but can also be viewed on the Power tab
    - Form/Mode can be changed on the Auxiliary tab or from the drop-down menu on the Power tab
    - Minion forms and minions can be tacked on minion tab
- Hero heath ranges are automatically calculated from entering Max health
- Hero Status is automatically determined from heath range and scene status
- Powers, qualities, and abilities can be added directly on the character sheet
- Power, quality and status die can be rolled individually
- Power, quality and status die can be rolled together
    - Chat will display the dice in order of Max, Mid and Min results
- Villains can add Statuses to their sheet
- Macros for updating all hero character's scene status (found in the compendium)
- Track hero points, hero reward points, back issues, and collections on the Hero tab
- Track Bonus and Penalties
    - Penalties will make dice roll chat messages red as a reminder
- Background, Power Source, Archetype, Personality, and Principles items can be dragged onto the the character sheet
- Abilites, Environment Twists, and Minion Forms can be submitted to chat
- Items on character sheets can be edited and deleted by right clicking on them

## Compendium Browser
Open **Compendium Packs → Browse Compendiums** to search available Actor and Item
packs together. Filter by entry type, source, or, for abilities, zone, timing, and basic action.
Click an entry name to open it, or drag it to a compatible sheet or sidebar. Results
show the Item picture, and a book and page when the source pack provides them.

The browser respects pack visibility. It does not enable the separate private
library or make its GM-only packs visible to players.

### Import Creation Content
Install and enable the separate **SCRPG Private Library** module in the world first.
The GM welcome screen offers a preview and lets you choose which Hero and Villain
creation content to copy. You can reopen it anytime from **Import Creation Content**
in the browser or from the system settings. Nothing is copied until you choose to
import. Re-running skips items already copied by the installer and leaves existing
world Items alone. Imported Items start GM-only; adjust permissions for any copies
you want to share. The browser can also open and reference the compendiums without
importing anything.

## Game Settings

The following can be enabled in the game settings
- Colored dice in the chat window
- Unavailable abilities will grey out depending on your status
- Bonus and Penalty tracking on Power tab

### Token Art

Open **Token Art** beside an actor's portrait to make its prototype token.
Start from the portrait, browse Foundry artwork, or choose a local image. Choose
Square, Round, or Hex and adjust zoom and position in the preview. An optional
PNG ring sits on top; turn on near-white cleanup only for rings where the white
areas should be transparent.

**Save token PNG** requires actor edit and file upload permissions. It uploads
the composed image to Data `scrpg-token-art` and points future tokens at that
image. It never replaces the portrait or changes tokens already on a scene.

### Hero sheet layouts

In **Game Settings → SCRPG → Hero sheet layout**, choose **Book** (the default),
**Modern Beta**, or **Classic**. Close and reopen any already-open Hero sheet to
see the change. This setting belongs to your Foundry user, not to the actor.

- **Book** uses the published sheet as a visual reference: warm paper,
  orange section headers, and labeled Green, Yellow, and Red ability bands.
  The Hero page puts the portrait beside the identity fields and has a manual
  Unspent Hero Points box, independent of This Issue bubbles and rewards.
  The Powers page places Status Dice beside the Health Range bursts, with abilities below.
  Select a Power or Quality by name for the combined roll; use its separate die icon
  to change the rating. The outlined Status Dice open the same five-size picker.
- **Modern Beta** places the name over the portrait, status and abilities in
  the middle, and powers and qualities on the right. A short Principles panel
  sits below; edit the full Principles on the Hero page. The panels stack on
  narrower windows.
- **Classic** keeps the earlier appearance.

The choice does not change actor data, permissions, or roll behavior.
The Book layout extends the printed style to Auxiliary, Summons, and Sidekicks:
color-coded modes and separate Powered/Civilian Status Dice, linked-actor
cards with the Minion-Maker chart, and a Minion Forms ledger above the
individual roll cards. These pages keep their existing game controls.
The Book Powers and Auxiliary ability rows use six action SVGs. See [Credits](CREDITS.md) for sources and licenses. In Foundry, players and GMs can also open **Game Settings → Configure Settings → Sentinel Comics → View Credits**.
Book and Modern Beta use [Polymath by Jesse Ross](https://hedgemazepress.itch.io/polymath-dice-font)
for die ratings. The SIL Open Font License is bundled with the font.

### Twist Actors

Create an Actor of type **Twist**, or open **SCRPG Twist Examples** in the
Compendium directory and import an example to edit. Twist Actors have a
category (Environment, Scene, Challenge, or Story Complication), severity
(Minor or Major), description/trigger, and GM-resolved effect. Drag a Twist
from its sheet, the Actors directory, or a visible compendium. The default
examples adapt generic concepts from the Core Rulebook, pp. 200–203.


### Challenges

Create a **Challenge** Actor. The **Challenge Type** labels the challenge; rows
in **Resolution** set its requirements. Add Success, Timer, or OR Divider rows.
Mark timers separately from successes. Enable the linked-challenge area and
drop the next Challenge Actor there. Use **Continue to Next Challenge** after
resolution. The **Guidelines & Art** tab holds a reference and optional art.

Drop Actors onto a Scene Actor's **Initiative** section to add participants.
**Add Scene to Tracker** adds the current Scene Actor itself. A world Doomsday
Device advances the Scene Tracker by one on its turn while unresolved, once
per round. **Reset for Next Round** lets it advance again. Tracker-linked
timer rows and one-success-per-round reminders do not automate progress.

The GM's **Notes** tab includes GM notes and **Twists That Have Occurred**.
The notes are saved in a separate private Journal; they are not the Scene
Description. Scene Twist history and Adventure **Current Events** are writable
only on private planning Actors. Drop a Twist, or use **+** to create and
link a reusable Twist. Challenge sheets have a dedicated **Twists** panel.

### Sidekicks and Summons

Open a world Hero's **Sidekicks** tab and select **Create Sidekick**. Use this
as a GM-approved reward; the dialog shows the costs from Core Rulebook p. 248
without deducting points. The regular Actor lives in **Sidekicks**, can be
placed on the map and opens a full sheet. Only active Sidekicks can roll.
Knocking one out deactivates it. On its detail sheet, the GM can recover one die
step after a scene or clear the knockout at the start of a new issue.

**Summons** are temporary and stay on their own page. Use **Create Summon**
on the Hero's Summons tab to create and link a world Actor with a starting
die and allowed action. This doesn't roll the summoning ability or spend
anything. Write reusable **Minion Forms** and drag one onto an editable
Summon, its linked row, or an existing minion card.

To group Summons, create an Actor of type **Summons Roster** and drop world
Summon Actors onto its sheet. There is no twelve-member limit. Select a Summon
to inspect its Overview or Combat. If you own both Actors, active Summons can
take their allowed basic actions and resolve damage right from the roster.
Use **Open source sheet** for the full controls. Unlinking doesn't dismiss or
delete the Summon.

### Binding hero ability traits

Drop an Ability on a Hero to assign its printed trait placeholders, such as
`[Power]`, `[Quality]`, or `[Power/Quality]`, to that Hero's own traits. The
printed text and source compendium entry are unchanged. Choose **Rebind Traits**
from the ability's right-click menu or item editor after a retcon. Roll an
action ability with its dice button; it uses the current ratings of its bound
traits and prompts for unresolved choices. The sheet and chat show names in
place of bound placeholders; editable text is unchanged. The chat-bubble
button posts without rolling. This does not automate printed effects or
special reaction rules.


### Compact NPC combat

Minions, Lieutenants, and Summons show only their available basic actions.
Create a Boost or Hinder chip, then move it to Actions, Save, or Damage. You
can drag it or use its Move menu. Enter incoming damage before adjustments:
a Damage Boost reduces it, while a Damage Hinder increases it. A Save Boost
adds to the save roll, while a Save Hinder subtracts from it. One-use chips
expire when used; persistent chips remain. This doesn't change the underlying
Minion or Lieutenant save rules.
