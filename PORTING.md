# Local SCRPG Foundry 14 port

## Baseline and boundaries

- Source: RabidRaccoon/scrpg, main source ZIP, manifest 1.5.5. The copy of the extracted source matched all 63 files.
- SHA-256 of scrpg-main.zip: 76F0357C1D6D9B85B99EFEE1E92D0CA6EB939BE6727BED84DB57F2B6D264046D.
- Baseline: local commit 4810cf8, also tagged upstream-1.5.5-snapshot. The ZIP did not contain Git history. Only the original GitLab source is configured as upstream; nothing was pushed or published.
- The superhero system ID is still scrpg. The Fantasy Conversion repository, Foundry installation and existing world directories were not changed.
- Current status: local alpha. The latest stable target at kickoff is Foundry 14.371. The installed 14.363 core validated the manifest schema; client-side smoke checks ran against stubs, not a running Foundry world. Do not mark compatibility verified yet.

## Changes

- Uses the Foundry 14 sheet-registration and Handlebars APIs. The existing legacy sheets and their IDs are retained while supported. The legacy context-menu callbacks explicitly receive jQuery elements.
- Uses the synchronous Foundry dice evaluation API for noninteractive rolls. Chat waits for the roll; selected one-use mods are deleted and persistent mods are deselected, with each change awaited.
- Scene status no longer depends on a sidebar view. Each eligible hero updates atomically to the worse of the scene and personal Health zones, using the divided civilian track only when enabled. The three included macro entries retain their IDs and invoke this logic. Existing macro copies already imported into a world are not rewritten.
- Carries forward the 5 ft square grid and points the default token attribute at the actual wounds value/max. The install manifest no longer points to the old upstream updater.

## Verification

Run from the repository root with Node 24:

    node --test tests/port.test.mjs

For installed-schema validation in PowerShell:

    $env:FOUNDRY_APP_ROOT = 'C:\Program Files\Foundry Virtual Tabletop\resources\app'
    node --test tests/port.test.mjs

Run a client smoke test on Foundry 14.371 with a new, separate user-data folder first. Unzip the candidate so the isolated directory contains Data/systems/scrpg/system.json. Do not overwrite a production SCRPG install. In a disposable world, verify Hero, Villain, Environment, Scene and Minion sheets; create and edit powers, qualities and abilities; roll a mixed three-die pool and a single die; try grouped minions, status thresholds, chat cards, and the macros compendium. Reopen after a full restart. Then test a copied old world, checking IDs, embedded items, custom notes, modes, health and existing macros. Use the original world only after the copied-world test passes.

The packaged macros are still in the upstream legacy format. Live pack discovery/conversion is a separate gate; it has not been verified. Use a disposable copy for any conversion. Do not bundle the rulebook, die workbook, player data or any license secrets. Check upstream distribution terms before publishing; no root LICENSE was present in the source snapshot.

Official references: https://foundryvtt.com/releases/14.371 and https://foundryvtt.com/article/migration/

### Villain sheet smoke test

- On **Dossier**, save some biography, motivations, lairs, minions and tactics. Reopen the actor and check that the new fields and any old GM Notes still exist.
- On **Combat**, click Power, Quality and Status rows to set the pool. Edit a die without changing which row is selected. Test a pool roll and an action roll in Archetype, Manual and Health modes. In Health mode only, thresholds automatically switch the current die. At 50 maximum and 20 current Health, toggling Ascending Damage must show 30 damage, and toggling back must show 20 Health. Add an ordinary and a Persistent modifier; select and roll, confirm both appear in chat, then check that the ordinary one was consumed and the Persistent one was only deselected.
- With 50 Max Health the bands are Green 50–35, Yellow 34–16, Red 15–1. Check 100+ and 0 Current Health as well. A Max Health not printed in the Core Rulebook p. 239 chart (such as 42) shows no ranges rather than assuming a rounding rule.

### Campaign Manager smoke test

1. In the Foundry Journal sidebar, click **New Campaign Manager** as the GM. Open the first page, click Edit, and add another text block and page.
2. Drop a Foundry Scene, a Sentinel Scene actor and an Environment into Linked Material. Confirm they appear in separate categories. Drop another Actor into the note itself for an inline link.
3. Insert a die and an image with the buttons. Save and reopen the page; open a link and preview the picture. Verify no public chat message or player image appears merely from opening it.
4. In a second browser logged in as a player, check the campaign journal is not visible. Verify a private actor has no Share link and the public document keeps its existing permissions when shared. Use **Share Excerpt** to post selected player-facing text. From the picture preview use Foundry's **Show Players** control to share only that picture.
5. Keep the Campaign Manager journal and its parent ownership GM-only. Use normal Foundry journals for persistent player handouts. Never put private campaign notes in a public compendium.

### Combat effect cards

Basic Attack, Boost, and Hinder create draggable cards from the adjusted Mid result. An action ability flagged Attack, Boost, or Hinder rolls its pool and offers **Post Effect**, because the table still determines how its full game text applies. For reactions, post the final adjusted amount before applying the effect. Neither a roll nor a card changes anyone's sheet on its own.

Drop the card onto an editable Hero or Villain sheet, or target tokens with Foundry's normal Target control and confirm **Apply to Targets**. Players cannot write to enemy sheets they do not own; the GM applies those. Minion/Lieutenant dice saves and the Scene initiative hand-off are not automated here. With a GM and separate player login, confirm private rolls have no visible cards for unauthorized users and one card cannot be applied twice to the same actor.

### Scene and Adventure playtest

- On a Scene Actor, cycle Easy, Moderate, and Difficult. Check the green/yellow/orange presentation and Core p. 186 reference change while the Green/Yellow/Red scene tracker stays put. Five heroes give three recommended lieutenants (round up).
- Drop existing Challenges, Minions, Lieutenants, Villains, and Environments into the matching sections. Unlinking does not delete the Actor; dropping a linked actor on the same list again is rejected. Count member quantities without placing tokens.
- Use Make Active and Hand Off in the Scene initiative list. The previous entry moves to Done; the table still chooses the next participant. This does not gate, turn, or roll tokens.
- Create an Adventure Actor and open its private Adventure Pages. Add a titled page and two text blocks, then link a Villain and Challenge directly to a block without a Scene. Add the Adventure Actor as a link in a Campaign Manager page.
