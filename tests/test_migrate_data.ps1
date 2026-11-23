$ErrorActionPreference = "Stop"

$scriptPath = Join-Path $PSScriptRoot "..\installer\MigrateData.ps1"
$scriptPath = [System.IO.Path]::GetFullPath($scriptPath)
if (!(Test-Path -LiteralPath $scriptPath -PathType Leaf)) {
    throw "Migration script not found: $scriptPath"
}

function Assert-True {
    param([bool]$Condition, [string]$Message)
    if (!$Condition) { throw $Message }
}

$testRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("AnimeLoRA-MigrationTest-" + [guid]::NewGuid().ToString("N"))
$source = Join-Path $testRoot "OldInstall"
$target = Join-Path $testRoot "NewInstall"

try {
    New-Item -ItemType Directory -Force -Path (Join-Path $source "config"), (Join-Path $source "downloads"), (Join-Path $source "logs"), (Join-Path $target "downloads") | Out-Null

    $modelName = "sample.safetensors"
    Set-Content -LiteralPath (Join-Path $source "downloads\$modelName") -Value "source model" -NoNewline
    Set-Content -LiteralPath (Join-Path $target "downloads\$modelName") -Value "keep destination model" -NoNewline
    Set-Content -LiteralPath (Join-Path $source "logs\app.log") -Value "migration log" -NoNewline

    $externalModel = "E:\ExistingLoRAs\external.safetensors"
    $oldPathWithDifferentCase = $source.ToUpperInvariant() + "\downloads\sample.safetensors"
    $settings = @{
        old_install_model = $oldPathWithDifferentCase
        external_model = $externalModel
    } | ConvertTo-Json -Compress
    Set-Content -LiteralPath (Join-Path $source "config\settings.json") -Value $settings -NoNewline

    & $scriptPath -TargetRoot $target -SourceRoot $source

    Assert-True (Test-Path -LiteralPath (Join-Path $target "logs\app.log") -PathType Leaf) "Expected log file was not copied."
    $existingContent = Get-Content -LiteralPath (Join-Path $target "downloads\$modelName") -Raw
    Assert-True ($existingContent -eq "keep destination model") "Migration overwrote an existing destination model."

    $migratedSettings = Get-Content -LiteralPath (Join-Path $target "config\settings.json") -Raw | ConvertFrom-Json
    $expectedNewModelPath = Join-Path $target "downloads\$modelName"
    Assert-True ($migratedSettings.old_install_model -ieq $expectedNewModelPath) "Escaped, differently-cased old path was not rewritten."
    Assert-True ($migratedSettings.external_model -eq $externalModel) "An external LoRA path was unexpectedly changed."

    $sameRootTarget = $source.ToUpperInvariant()
    & $scriptPath -TargetRoot $sameRootTarget -SourceRoot $source
    Assert-True (Test-Path -LiteralPath (Join-Path $source "downloads\$modelName") -PathType Leaf) "Same-root guard damaged source data."

    $nestedTarget = Join-Path $source "NestedDestination"
    & $scriptPath -TargetRoot $nestedTarget -SourceRoot $source
    Assert-True (!(Test-Path -LiteralPath $nestedTarget)) "Nested destination was created despite overlap guard."

    $outerTarget = Join-Path $testRoot "OuterTarget"
    $nestedSource = Join-Path $outerTarget "NestedSource"
    New-Item -ItemType Directory -Force -Path (Join-Path $nestedSource "downloads") | Out-Null
    Set-Content -LiteralPath (Join-Path $nestedSource "downloads\inner.safetensors") -Value "inner" -NoNewline
    & $scriptPath -TargetRoot $outerTarget -SourceRoot $nestedSource
    Assert-True (!(Test-Path -LiteralPath (Join-Path $outerTarget "config"))) "Overlapping source/destination was migrated."

    Write-Host "PASS: migration copy, overwrite protection, escaped case-insensitive path rewrite, external path preservation, and overlap guards."
}
finally {
    if (Test-Path -LiteralPath $testRoot) {
        Remove-Item -LiteralPath $testRoot -Recurse -Force
    }
}
