param([Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$target = [IO.Path]::GetFullPath($Destination, (Get-Location).ProviderPath)
if ([IO.Path]::GetFileName($target) -ne 'scrpg.zip') { throw 'The release asset must be named scrpg.zip.' }
if (Test-Path -LiteralPath $target) { throw 'Choose a new release ZIP path.' }
if (-not (Test-Path -LiteralPath (Split-Path -Parent $target))) { throw 'Create the release output folder first.' }
$status = git -C $repo status --porcelain
if ($LASTEXITCODE -ne 0 -or $status) { throw 'Commit the changes to package before building.' }

# Explicit allowlist: tests, private packs, git history, and staging are excluded.
$files = @('SCRPG.js','README.md','CREDITS.md','PORTING.md','V14-MIGRATION.md','NPCS.md','MINIONS.md',
    'GITHUB_DESKTOP.md','system.json','dist','lang','module','packs/macros','packs/twist-examples','templates')
git -C $repo archive --format=zip --prefix=scrpg/ --output=$target HEAD -- $files
if ($LASTEXITCODE -ne 0) { throw 'Git archive failed.' }

Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($target)
try {
    $files = @($archive.Entries | Where-Object { -not $_.FullName.EndsWith('/') })
    $names = @($files.FullName)
    if ($names -contains 'scrpg/template.json' -or $names -notcontains 'scrpg/system.json' -or
            $names -notcontains 'scrpg/packs/macros/CURRENT' -or $names -notcontains 'scrpg/packs/twist-examples/CURRENT') { throw 'Unexpected release ZIP layout.' }
    if ($names | Where-Object { $_ -like 'scrpg/packs/*' -and $_ -notlike 'scrpg/packs/macros/*' -and $_ -notlike 'scrpg/packs/twist-examples/*' }) {
        throw 'Only native macros and original Twist examples are allowed in the release ZIP.'
    }
    $reader = [IO.StreamReader]::new($archive.GetEntry('scrpg/system.json').Open())
    try { $manifest = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
    if ($manifest.id -ne 'scrpg' -or $manifest.compatibility.minimum -ne '14') { throw 'Wrong release manifest.' }
    foreach ($entry in @($manifest.esmodules) + @($manifest.styles) + @($manifest.languages.path)) {
        if ($names -notcontains ('scrpg/' + $entry)) { throw "Missing release file: $entry" }
    }
    "Verified $($files.Count) packaged files for SCRPG $($manifest.version)."
} finally {
    $archive.Dispose()
}
Get-FileHash -LiteralPath $target -Algorithm SHA256
