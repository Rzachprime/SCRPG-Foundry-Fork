# SCRPG combat tracker design goal

Status: planned. This note does not enable the tracker, change initiative, or migrate any existing actors.

## GM workflow

1. Create a combat from Foundry's Combat Encounters control. The encounter opens in setup with **Start Combat** disabled.
2. Link a valid **SCRPG Scene Actor** (the sheet with the GYRO and initiative trackers). This is distinct from a Foundry canvas Scene. Show the linked actor and a clear reason if it becomes unavailable. Do not assume that two documents with the same name are related.
3. Drag participants in before starting, including heroes, NPCs, and supported Scene/Doomsday/Environment turn entries. Support the usual canvas token workflow where practical. Use explicit document identity to distinguish tokens that share a base actor, while preventing an accidental double-add of the same participant.
4. Starting combat enters round one and opens the Sentinel two-panel tracker: **Available** on the left, **Acted** on the right. No dice are rolled for initiative. The first selection is deliberate. **Make Active** highlights one participant; **Done** moves that participant to the right and clears the active choice so the table can choose who goes next. Keep the existing Scene tracker’s Return and round transition behavior, rather than introducing score sorting or auto-selecting a successor.
5. The linked Scene Actor's tracker and the combat tracker show the same active participant and state. Open the same two-panel tracker from the sidebar or as a Foundry pop-out; closing one view doesn't end combat. End Combat via the native encounter control and leave the Scene Actor and its records intact. A future start or reset should be explicit.

## Shared state and lifecycle

- Use Foundry's Combat document for encounter lifecycle, canvas association and pop-out integration. Evaluate its v14 application/document extension points before implementation.
- Keep the linked Scene Actor authoritative for Sentinel initiative entries, acted flags, active identity and GYRO side effects. Both UIs must call the **same** transition functions, not mirror flags back and forth. The current Scene already stores initiative as embedded `initiativeActor` Items; migrate/link by explicit IDs, not display name.
- Starting or ending an encounter in Foundry must not silently reset existing Scene progress or trigger an extra Scene/Doomsday clock advance. Add tests for return/redo, duplicate clicks, two open views, session reload, stale links, the last participant and round reset.
- Require GM/document authority for edits; honor existing Scene and Actor visibility for players. Do not leak a hidden NPC's identity in a separate panel. Disallow two running Encounters claiming the same Scene Actor unless a future design explicitly defines that behavior.

## Legacy Minion Roster

- Use **Minion Control** as the supported roster for group encounters. Continue to use individual Minion Actors, Summons and Sidekicks in their respective workflows.
- Hide the legacy roster from new-actor creation and the normal play path after confirming a safe compatibility path. Keep legacy documents and embedded state readable; don't delete or silently convert them. Provide an explicit conversion option later only if it can preserve each recoverable member and report anything it cannot map. GM-Granted Minions on Heroes are a distinct optional house-rule lane, not the retired legacy actor roster.

## Acceptance check

In a test world, create but don't start an unlinked encounter, link a valid Scene Actor, add multiple participants, start at round one, make a hero active from the compact tracker, then mark that hero done from the Scene. Verify both views (including the pop-out) update, the next character is chosen manually, and an ordinary encounter needs no initiative dice. Repeat with a Doomsday participant, a hidden target, and a reloaded second client. Open an existing legacy roster and verify that its data has not changed.


## Visual GYRO tracker

Place a reusable, bright comic splash tracker above the two-panel combat tracker. Use the same component for the Scene Actor's compact **Tracker Card** to the right of its manual **Scene Tracker** controls (stack vertically at narrow widths), and for posted tracker cards where supported. The manual panel keeps Standard/Prolonged/Epic presets, Hide/Show Settings, and Post Tracker. Each Green, Yellow and Red lane supports up to ten numbered spaces. A numbered splash and its matching manual control must change the same Scene Actor clock, not create a second set of checkboxes. Mark spent spaces with a bold comic slash/claw pattern, while preserving text/accessible state and a readable number. Use saturated zone colors, dark outlines and sheet-style halftones; do not rely on color alone.

