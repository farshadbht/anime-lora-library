param(
    [Parameter(Mandatory = $true)]
    [string]$TargetRoot,

    [string]$SourceRoot = ""
)

$ErrorActionPreference = "Stop"

function Get-NormalizedPath {
    param([string]$Path)

    $fullPath = [System.IO.Path]::GetFullPath($Path)
    $pathRoot = [System.IO.Path]::GetPathRoot($fullPath)

    # Remove trailing separators without turning a drive/UNC root into a drive-relative path.
    while ($fullPath.Length -gt $pathRoot.Length -and
           ($fullPath.EndsWith('\') -or $fullPath.EndsWith('/'))) {
        $fullPath = $fullPath.Substring(0, $fullPath.Length - 1)
    }

    return $fullPath
}

function Test-PathWithin {
    param(
        [string]$ParentPath,
        [string]$ChildPath
    )

    $prefix = $ParentPath.TrimEnd([char[]]@('\', '/')) + '\'
    return $ChildPath.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)
}

function Replace-PathIgnoreCase {
    param(
        [string]$Text,
        [string]$OldValue,
        [string]$NewValue
    )

    if ([string]::IsNullOrEmpty($OldValue)) {
        return $Text
    }

    $pattern = [System.Text.RegularExpressions.Regex]::Escape($OldValue)
    return [System.Text.RegularExpressions.Regex]::Replace(
        $Text,
        $pattern,
        [System.Text.RegularExpressions.MatchEvaluator]{
            param($match)
            return $NewValue
        },
        [System.Text.RegularExpressions.RegexOptions]::IgnoreCase -bor
        [System.Text.RegularExpressions.RegexOptions]::CultureInvariant
    )
}

# No previous installation selected: skip migration.
if ([string]::IsNullOrWhiteSpace($SourceRoot)) {
    Write-Host "No previous installation selected. Skipping migration."
    exit 0
}

$SourceRoot = Get-NormalizedPath $SourceRoot
$TargetRoot = Get-NormalizedPath $TargetRoot

# Windows paths are case-insensitive. Refuse identical or overlapping roots:
# either direction could otherwise copy a directory into itself or recurse.
if ([string]::Equals($SourceRoot, $TargetRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
    Write-Host "Source and destination are identical. Skipping migration."
    exit 0
}

if ((Test-PathWithin -ParentPath $SourceRoot -ChildPath $TargetRoot) -or
    (Test-PathWithin -ParentPath $TargetRoot -ChildPath $SourceRoot)) {
    Write-Host "Source and destination overlap (one is inside the other). Skipping migration."
    exit 0
}

if (!(Test-Path -LiteralPath $SourceRoot -PathType Container)) {
    Write-Host "Previous installation folder not found. Skipping migration."
    exit 0
}

Write-Host "Migrating data from: $SourceRoot"
Write-Host "Migrating data to:   $TargetRoot"

foreach ($folder in @("config", "downloads", "logs")) {
    $source = Join-Path $SourceRoot $folder
    $target = Join-Path $TargetRoot $folder

    if (!(Test-Path -LiteralPath $source -PathType Container)) {
        continue
    }

    New-Item -ItemType Directory -Force -Path $target | Out-Null

    $copied = 0
    $skipped = 0

    Get-ChildItem -LiteralPath $source -Force -Recurse | ForEach-Object {
        $relative = $_.FullName.Substring($source.Length).TrimStart([char[]]@('\', '/'))
        $destination = Join-Path $target $relative

        if ($_.PSIsContainer) {
            New-Item -ItemType Directory -Force -Path $destination | Out-Null
        }
        elseif (Test-Path -LiteralPath $destination) {
            $skipped++
        }
        else {
            $parent = Split-Path $destination -Parent
            New-Item -ItemType Directory -Force -Path $parent | Out-Null

            Copy-Item -LiteralPath $_.FullName -Destination $destination
            $copied++
        }
    }

    Write-Host "$folder : copied $copied files; skipped $skipped existing files."
}

# Library entries and settings can contain absolute paths rooted in the old install folder.
# Rewrite only references to that old root; external model folders remain untouched.
$SourceJsonPath = $SourceRoot.TrimEnd([char[]]@('\', '/')).Replace('\', '\\') + '\\'
$TargetJsonPath = $TargetRoot.TrimEnd([char[]]@('\', '/')).Replace('\', '\\') + '\\'
$SourceForwardPath = $SourceRoot.TrimEnd([char[]]@('\', '/')) + '/'
$TargetForwardPath = $TargetRoot.TrimEnd([char[]]@('\', '/')) + '/'
$Utf8NoBom = New-Object -TypeName System.Text.UTF8Encoding -ArgumentList $false

foreach ($relativeFile in @("config\settings.json", "config\library.json")) {
    $filePath = Join-Path $TargetRoot $relativeFile
    if (!(Test-Path -LiteralPath $filePath -PathType Leaf)) {
        continue
    }

    $original = [System.IO.File]::ReadAllText($filePath)
    $updated = Replace-PathIgnoreCase -Text $original -OldValue $SourceJsonPath -NewValue $TargetJsonPath
    $updated = Replace-PathIgnoreCase -Text $updated -OldValue $SourceForwardPath -NewValue $TargetForwardPath
    if ($updated -ne $original) {
        [System.IO.File]::WriteAllText($filePath, $updated, $Utf8NoBom)
        Write-Host "Updated migrated paths in: $relativeFile"
    }
}

Write-Host "Migration completed."
