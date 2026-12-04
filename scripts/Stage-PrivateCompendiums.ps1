param(
    [Parameter(Mandatory)] [string] $PrivateData,
    [Parameter(Mandatory)] [string] $Destination
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if (Test-Path -LiteralPath $Destination) { throw 'Choose an empty, new staging directory.' }
$privateRoot = (Resolve-Path -LiteralPath $PrivateData).Path
$stage = New-Item -ItemType Directory -Path $Destination
$root = New-Item -ItemType Directory -Path (Join-Path $stage.FullName 'scrpg')
foreach ($name in @('SCRPG.js','README.md','PORTING.md','NPCS.md','MINIONS.md','system.json','template.json','SCSS','dist','lang','module','packs','templates')) {
    Copy-Item -LiteralPath (Join-Path $repo $name) -Destination $root.FullName -Recurse
}
$target = Join-Path $root.FullName 'system.json'
$system = Get-Content -LiteralPath $target -Raw | ConvertFrom-Json -AsHashtable
$catalog = Get-Content -LiteralPath (Join-Path $privateRoot 'manifest-packs.json') -Raw | ConvertFrom-Json -AsHashtable
$registered = @($system.packs.name)
foreach ($pack in $catalog) {
    if ($pack.name -notmatch '^[a-z][a-z0-9-]+$' -or $pack.path -ne ('packs/' + $pack.name) -or $registered -contains $pack.name) {
        throw 'Invalid or duplicate compendium path.'
    }
    if ($pack.type -notin @('Actor','Item') -or $pack.system -ne 'scrpg') { throw 'Invalid compendium descriptor.' }
    $source = Join-Path $privateRoot ($pack.name + '.db')
    Copy-Item -LiteralPath $source -Destination (Join-Path $root.FullName ($pack.path + '.db'))
    $pack.Remove('count')
    $registered += $pack.name
    $system.packs += $pack
}
$system | ConvertTo-Json -Depth 15 | Set-Content -LiteralPath $target -Encoding utf8
"Private test system staged at $($root.FullName)."
