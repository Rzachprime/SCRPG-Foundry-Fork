# SCRPG Foundry v14 alpha: local repository handoff

This repository is the consolidated **superhero SCRPG** system, not the separate fantasy design. The source baseline, v14 port, villain and lieutenant sheets, individual and group minions, summons, portrait-to-token controls, and Hero Summons tab are all on main. See [PORTING.md](PORTING.md), [NPCS.md](NPCS.md), and [MINIONS.md).

## Private compendiums stay local

Git excludes the rulebook, dice workbook, rulebook-derived compendiums, named NPC packs, personal worlds, and private ZIPs. The manifest registers only the upstream scene-status macros. The separate private edition and source packs are unchanged. To stage the private packs for your own use, run this in PowerShell 7:

    pwsh -File .\scripts\Stage-PrivateCompendiums.ps1 -PrivateData "<private pack directory>" -Destination "<new folder outside this repo>"

Do not copy the private staging folder into Git. Test it only in an isolated Foundry data directory or copied world.

## Verification

Run node --test tests/*.test.mjs with Node 24. Set FOUNDRY_APP_ROOT to the installed Foundry app root to also check the manifest and Handlebars. SCRPG_PRIVATE_TEST_ROOT is optional and points to the staged private system. Live Foundry 14.371 and world migration remain untested.

## GitHub Desktop

Use **File > Add Local Repository** if the folder isn't listed. No remote was configured and nothing was uploaded. This unofficial system includes code from [RabidRaccoon's SCRPG](https://gitlab.com/RabidRaccoon/scrpg). No redistribution license was found in the upstream snapshot or public repository. Confirm permission before publishing the repository or a release. Credits and private visibility do not themselves grant redistribution rights. Do not add a license for upstream code without permission.

See [GitHub's Desktop instructions](https://docs.github.com/en/desktop/adding-and-cloning-repositories/adding-an-existing-project-to-github-using-github-desktop) when publication is cleared.
