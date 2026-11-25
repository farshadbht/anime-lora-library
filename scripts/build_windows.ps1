$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$Python = Join-Path $RepoRoot ".venv\Scripts\python.exe"
$Requirements = Join-Path $RepoRoot "requirements-build.txt"
$EntryPoint = Join-Path $RepoRoot "src\desktop_app.py"
$InstallerScript = Join-Path $RepoRoot "installer\AnimeLoRALibrary.iss"
$DataFolder = Join-Path $RepoRoot "data"
$AssetFolder = Join-Path $RepoRoot "assets"
$SourceFolder = Join-Path $RepoRoot "src"
$DistFolder = Join-Path $RepoRoot "dist\AnimeLoRALibrary"
$LogoFile = Join-Path $AssetFolder "app_logo.png"
$IconPngFile = Join-Path $AssetFolder "app_icon.png"
$IconFile = Join-Path $AssetFolder "app_icon.ico"
$IconPreparationScript = Join-Path $PSScriptRoot "prepare_brand_icon.ps1"

if (!(Test-Path -LiteralPath $Python)) {
    throw "Project virtual environment not found. Create .venv and install requirements-build.txt first."
}
if (!(Test-Path -LiteralPath $DataFolder)) {
    throw "The application data folder is missing: $DataFolder"
}
$GenerateLibraryModule = Join-Path $RepoRoot "src\generate_library.py"
$UserDataModule = Join-Path $RepoRoot "src\user_data.py"
foreach ($RequiredModule in @($GenerateLibraryModule, $UserDataModule)) {
    if (!(Test-Path -LiteralPath $RequiredModule)) {
        throw "A required application module is missing: $RequiredModule"
    }
}
foreach ($RequiredAsset in @($LogoFile, $IconPngFile, $IconPreparationScript)) {
    if (!(Test-Path -LiteralPath $RequiredAsset)) {
        throw "A required branding asset is missing: $RequiredAsset"
    }
}

Write-Host "Preparing the Windows application icon..."
& powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File $IconPreparationScript -InputPath $IconPngFile -OutputPath $IconFile
if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $IconFile)) {
    throw "Windows application icon preparation failed."
}

Write-Host "Installing the runtime and packaging dependencies..."
& $Python -m pip install -r $Requirements
if ($LASTEXITCODE -ne 0) { throw "Dependency installation failed." }

Write-Host "Running the consolidated regression test suite..."
& $Python -m unittest discover -s (Join-Path $RepoRoot "tests") -v
if ($LASTEXITCODE -ne 0) { throw "Regression tests failed." }

Write-Host "Building the Windows desktop application..."
$PyInstallerArgs = @(
    "-m", "PyInstaller",
    "--noconfirm", "--clean", "--onedir", "--contents-directory", ".", "--windowed",
    "--name", "AnimeLoRALibrary",
    "--icon", $IconFile,
    "--distpath", (Join-Path $RepoRoot "dist"),
    "--workpath", (Join-Path $RepoRoot "build"),
    "--specpath", (Join-Path $RepoRoot "build"),
    "--collect-all", "webview",
    # library_server imports this module at runtime; explicitly collect it so
    # the frozen onedir build cannot omit it from the application archive.
    "--hidden-import=generate_library",
    "--hidden-import=user_data",
    "--paths", $SourceFolder,
    # Keep source modules beside the frozen app as a runtime import fallback.
    # desktop_app.py adds <install folder>\src to sys.path when frozen.
    "--add-data", "$SourceFolder;src",
    "--add-data", "$DataFolder;data",
    "--add-data", "$AssetFolder;assets",
    $EntryPoint
)
& $Python @PyInstallerArgs
if ($LASTEXITCODE -ne 0) { throw "PyInstaller build failed." }

$PackagedGenerateLibrary = Join-Path $DistFolder "src\generate_library.py"
$PackagedUserData = Join-Path $DistFolder "src\user_data.py"
foreach ($PackagedModule in @($PackagedGenerateLibrary, $PackagedUserData)) {
    if (!(Test-Path -LiteralPath $PackagedModule)) {
        throw "The frozen application is missing its runtime source fallback: $PackagedModule"
    }
}

$PackagedCatalogSeed = Join-Path $DistFolder "data\franchise_catalog_seed.json"
if (!(Test-Path -LiteralPath $PackagedCatalogSeed)) {
    throw "The frozen application is missing its runtime catalog seed: $PackagedCatalogSeed"
}

$Compiler = $null
$Command = Get-Command "ISCC.exe" -ErrorAction SilentlyContinue
if ($Command) { $Compiler = $Command.Source }
if (!$Compiler) {
    $ProgramFilesX86 = [Environment]::GetFolderPath("ProgramFilesX86")
    $Candidates = @(
        (Join-Path $env:ProgramFiles "Inno Setup 6\ISCC.exe"),
        (Join-Path $ProgramFilesX86 "Inno Setup 6\ISCC.exe")
    )
    foreach ($Candidate in $Candidates) {
        if ($Candidate -and (Test-Path -LiteralPath $Candidate)) {
            $Compiler = $Candidate
            break
        }
    }
}
if (!$Compiler) {
    throw "Inno Setup 6 was not found. Install it, then run this script again."
}

Write-Host "Creating the Windows installer..."
& $Compiler $InstallerScript
if ($LASTEXITCODE -ne 0) { throw "Inno Setup compilation failed." }

$Output = Join-Path $RepoRoot "installer_output\AnimeLoRALibrarySetup.exe"
if (!(Test-Path -LiteralPath $Output)) {
    throw "Installer compilation completed but the expected output was not found: $Output"
}
Write-Host "Build complete: $Output"
