# SCRPG v14 native data migration

This candidate keeps the system ID scrpg, all existing Actor and Item type names, embedded item identifiers, sheet class IDs, and the normal game rules. No migration macro or bulk world write is run.

- system.json declares all nine Actor and sixteen Item types, including rich-text fields Foundry sanitizes on the server.
- Native TypeDataModels recreate the previous defaults and retain known values. Unrecognized legacy keys are retained under system.legacyFields, at their prior relative paths. They are not used to drive the rules.
- Former powerlessMode and capitalized Green form text are recognized. Current values win if both spellings are present.
- The three scene macros keep their original IDs and are supplied in a native LevelDB compendium. The edit source is pack-sources/macros.json. To rebuild, run node scripts/Build-MacroPack.mjs <new empty folder> with FOUNDRY_APP_ROOT set; compare the entries before replacing the bundled pack.
- Actor sheet layouts are unchanged in the first V2 migration. Private packs remain local-only; the separate staging tool can import their existing legacy storage without adding it to Git.
- Alpha.5 declares 14.371 as verified so Foundry does not report compatibility as unknown. This is separate from the full live-world playtest recommended below.

## Validation and rollout

Run node --test tests/*.test.mjs with Node 24 and FOUNDRY_APP_ROOT pointing at Foundry 14.371. This covers native schemas, actors with embedded items, source reloading, data preservation, compendium format and existing sheet/dice regressions. SCRPG_PRIVATE_TEST_ROOT can be set to a separate staged copy of the private packs to exercise pack loading.

Build an offline candidate with scripts/Build-Release.ps1. Before deploying it, install using an isolated Foundry data directory and a copied world. Open a hero and each NPC sheet, change health/status, roll, link a summon, try a player session, and restart. Test previously imported macros and an old actor with an embedded ability. Do not replace the installed system or reopen a production world with the candidate until those checks pass.


## Application V2 rollout

- First slice: item editors use Foundry's ItemSheetV2 while retaining existing templates and field paths. Confirmation dialogs use DialogV2. Hero, NPC and planning actor sheets still use V1 and may log a warning.
- Next: port the shared NPC actor base, including nested Minion Control, then the planning and Scene Tracker sheets. Check actor drops, embedded item edits, save rolls, tabs, access permissions, and reference links.
- Last: port all three Hero layouts. Test actor save/reopen, selected traits and status dice, embedded item operations, combat card drops, Summons, and Collections navigation.
- Retain existing document IDs, types and fields. A migration is complete when the real Foundry client performs the same actions without a V1 warning from any converted sheet.
