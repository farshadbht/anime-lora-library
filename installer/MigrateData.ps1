param(
  [string]$SourceDir = ""
)

$ErrorActionPreference = "SilentlyContinue"
$LocalAppData = if ($env:LOCALAPPDATA) { $env:LOCALAPPDATA } else { Join-Path $env:USERPROFILE "AppData\Local" }
$TargetDataDir = Join-Path $LocalAppData "AnimeLoRALibrary"

function Copy-MissingTree([string]$Src, [string]$Dst) {
  if (-not $Src -or -not (Test-Path $Src)) { return }
  New-Item -ItemType Directory -Force -Path $Dst | Out-Null
  Get-ChildItem -LiteralPath $Src -Force | ForEach-Object {
    $Target = Join-Path $Dst $_.Name
    if ($_.PSIsContainer) {
      Copy-MissingTree $_.FullName $Target
    } elseif (-not (Test-Path $Target)) {
      Copy-Item -LiteralPath $_.FullName -Destination $Target -Force
    }
  }
}

New-Item -ItemType Directory -Force -Path $TargetDataDir | Out-Null
if ($SourceDir -and ($SourceDir -ne $TargetDataDir)) {
  Copy-MissingTree (Join-Path $SourceDir "config") (Join-Path $TargetDataDir "config")
  Copy-MissingTree (Join-Path $SourceDir "downloads") (Join-Path $TargetDataDir "downloads")
}
