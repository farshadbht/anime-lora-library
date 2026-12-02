import { execFile, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EMBEDDED_APP_ASSETS } from "./embeddedAssets.js";
import { isCompiledBinary } from "./runtimePaths.js";

function encodePowerShellScript(script: string): string {
  return Buffer.from(script, "utf16le").toString("base64");
}

function psSingleQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export function isSetupLaunch(): boolean {
  if (!isCompiledBinary() || process.platform !== "win32") return false;
  if (process.argv.includes("--app") || process.argv.includes("--portable")) return false;
  if (process.argv.includes("--install")) return true;
  const exeName = path.basename(process.execPath || "").toLowerCase();
  return exeName.includes("setup") || exeName.includes("installer");
}

export function isUninstallLaunch(): boolean {
  return isCompiledBinary() && process.platform === "win32" && process.argv.includes("--uninstall");
}

function writeTempIconFile(): string {
  const icoPath = path.join(os.tmpdir(), "AnimeLoRALibrary_app_icon.ico");
  const ico = EMBEDDED_APP_ASSETS["app_icon.ico"]?.data;
  if (ico) {
    try {
      fs.writeFileSync(icoPath, ico);
      return icoPath;
    } catch {
      return "";
    }
  }
  return "";
}

export function handleWindowsLifecycleIfNeeded(): boolean {
  if (isUninstallLaunch()) {
    runWindowsUninstaller();
    return true;
  }
  if (isSetupLaunch()) {
    runWindowsInstallerWizard();
    return true;
  }
  return false;
}

function runWindowsInstallerWizard(): void {
  const installerExe = path.resolve(process.execPath);
  const installerDir = path.dirname(installerExe);
  const localAppData =
    process.env.LOCALAPPDATA?.trim() || path.join(os.homedir(), "AppData", "Local");
  const defaultInstallDir = path.join(localAppData, "Programs", "Anime LoRA Library");
  const defaultDataDir = path.join(localAppData, "AnimeLoRALibrary");
  const tempIcon = writeTempIconFile();

  const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$InstallerExe = ${psSingleQuote(installerExe)}
$InstallerDir = ${psSingleQuote(installerDir)}
$DefaultInstallDir = ${psSingleQuote(defaultInstallDir)}
$DefaultDataDir = ${psSingleQuote(defaultDataDir)}
$TempIconPath = ${psSingleQuote(tempIcon)}

$form = New-Object System.Windows.Forms.Form
$form.Text = 'Anime LoRA Library Setup'
$form.Size = New-Object System.Drawing.Size(540, 390)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.BackColor = [System.Drawing.Color]::FromArgb(26, 27, 36)
$form.ForeColor = [System.Drawing.Color]::FromArgb(240, 240, 246)
if ($TempIconPath -and (Test-Path $TempIconPath)) {
  try { $form.Icon = New-Object System.Drawing.Icon($TempIconPath) } catch {}
}

$title = New-Object System.Windows.Forms.Label
$title.Text = 'Install Anime LoRA Library'
$title.Font = New-Object System.Drawing.Font('Segoe UI', 14, [System.Drawing.FontStyle]::Bold)
$title.Location = New-Object System.Drawing.Point(22, 18)
$title.AutoSize = $true
$form.Controls.Add($title)

$sub = New-Object System.Windows.Forms.Label
$sub.Text = 'Installs the standalone desktop application and local LoRA library server.'
$sub.Font = New-Object System.Drawing.Font('Segoe UI', 9.5)
$sub.ForeColor = [System.Drawing.Color]::FromArgb(170, 174, 190)
$sub.Location = New-Object System.Drawing.Point(22, 48)
$sub.AutoSize = $true
$form.Controls.Add($sub)

$lblDir = New-Object System.Windows.Forms.Label
$lblDir.Text = 'Destination Folder:'
$lblDir.Font = New-Object System.Drawing.Font('Segoe UI', 9.5, [System.Drawing.FontStyle]::Bold)
$lblDir.Location = New-Object System.Drawing.Point(22, 86)
$lblDir.AutoSize = $true
$form.Controls.Add($lblDir)

$txtDir = New-Object System.Windows.Forms.TextBox
$txtDir.Text = $DefaultInstallDir
$txtDir.Location = New-Object System.Drawing.Point(22, 110)
$txtDir.Size = New-Object System.Drawing.Size(392, 26)
$txtDir.BackColor = [System.Drawing.Color]::FromArgb(19, 20, 26)
$txtDir.ForeColor = [System.Drawing.Color]::White
$form.Controls.Add($txtDir)

$btnBrowse = New-Object System.Windows.Forms.Button
$btnBrowse.Text = 'Browse...'
$btnBrowse.Location = New-Object System.Drawing.Point(422, 109)
$btnBrowse.Size = New-Object System.Drawing.Size(84, 26)
$btnBrowse.FlatStyle = 'Flat'
$btnBrowse.BackColor = [System.Drawing.Color]::FromArgb(46, 48, 62)
$btnBrowse.Add_Click({
  $dlg = New-Object System.Windows.Forms.FolderBrowserDialog
  $dlg.SelectedPath = $txtDir.Text
  $dlg.ShowNewFolderButton = $true
  if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    $txtDir.Text = $dlg.SelectedPath
  }
})
$form.Controls.Add($btnBrowse)

$lblData = New-Object System.Windows.Forms.Label
$lblData.Text = "Library & downloads folder: $DefaultDataDir"
$lblData.Font = New-Object System.Drawing.Font('Segoe UI', 8.5)
$lblData.ForeColor = [System.Drawing.Color]::FromArgb(165, 168, 184)
$lblData.Location = New-Object System.Drawing.Point(22, 144)
$lblData.Size = New-Object System.Drawing.Size(485, 22)
$form.Controls.Add($lblData)

$chkDesktop = New-Object System.Windows.Forms.CheckBox
$chkDesktop.Text = 'Create Desktop shortcut'
$chkDesktop.Checked = $true
$chkDesktop.Location = New-Object System.Drawing.Point(24, 178)
$chkDesktop.AutoSize = $true
$form.Controls.Add($chkDesktop)

$chkStart = New-Object System.Windows.Forms.CheckBox
$chkStart.Text = 'Create Start Menu shortcut'
$chkStart.Checked = $true
$chkStart.Location = New-Object System.Drawing.Point(24, 206)
$chkStart.AutoSize = $true
$form.Controls.Add($chkStart)

$chkMigrate = New-Object System.Windows.Forms.CheckBox
$chkMigrate.Text = 'Migrate existing config/downloads next to installer (if found)'
$chkMigrate.Checked = $true
$chkMigrate.Location = New-Object System.Drawing.Point(24, 234)
$chkMigrate.AutoSize = $true
$form.Controls.Add($chkMigrate)

$chkLaunch = New-Object System.Windows.Forms.CheckBox
$chkLaunch.Text = 'Launch Anime LoRA Library after installation'
$chkLaunch.Checked = $true
$chkLaunch.Location = New-Object System.Drawing.Point(24, 262)
$chkLaunch.AutoSize = $true
$form.Controls.Add($chkLaunch)

$btnInstall = New-Object System.Windows.Forms.Button
$btnInstall.Text = 'Install'
$btnInstall.Location = New-Object System.Drawing.Point(324, 306)
$btnInstall.Size = New-Object System.Drawing.Size(92, 32)
$btnInstall.FlatStyle = 'Flat'
$btnInstall.BackColor = [System.Drawing.Color]::FromArgb(155, 112, 208)
$btnInstall.ForeColor = [System.Drawing.Color]::FromArgb(17, 13, 24)
$btnInstall.Font = New-Object System.Drawing.Font('Segoe UI', 9.5, [System.Drawing.FontStyle]::Bold)
$form.Controls.Add($btnInstall)

$btnCancel = New-Object System.Windows.Forms.Button
$btnCancel.Text = 'Cancel'
$btnCancel.Location = New-Object System.Drawing.Point(424, 306)
$btnCancel.Size = New-Object System.Drawing.Size(82, 32)
$btnCancel.FlatStyle = 'Flat'
$btnCancel.BackColor = [System.Drawing.Color]::FromArgb(46, 48, 62)
$btnCancel.Add_Click({ $form.Close() })
$form.Controls.Add($btnCancel)

function Copy-MissingTree([string]$src, [string]$dst) {
  if (-not (Test-Path $src)) { return }
  New-Item -ItemType Directory -Force -Path $dst | Out-Null
  Get-ChildItem -LiteralPath $src -Force | ForEach-Object {
    $target = Join-Path $dst $_.Name
    if ($_.PSIsContainer) {
      Copy-MissingTree $_.FullName $target
    } elseif (-not (Test-Path $target)) {
      Copy-Item -LiteralPath $_.FullName -Destination $target -Force
    }
  }
}

$btnInstall.Add_Click({
  $installDir = $txtDir.Text.Trim()
  if (-not $installDir) {
    [System.Windows.Forms.MessageBox]::Show('Choose a valid installation folder.', 'Anime LoRA Library Setup', 'OK', 'Warning') | Out-Null
    return
  }
  $btnInstall.Enabled = $false
  $btnCancel.Enabled = $false
  try {
    New-Item -ItemType Directory -Force -Path $installDir | Out-Null
    $targetExe = Join-Path $installDir 'AnimeLoRALibrary.exe'
    $targetIco = Join-Path $installDir 'app_icon.ico'

    Get-Process -Name 'AnimeLoRALibrary' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 250

    Copy-Item -LiteralPath $InstallerExe -Destination $targetExe -Force
    if ($TempIconPath -and (Test-Path $TempIconPath)) {
      Copy-Item -LiteralPath $TempIconPath -Destination $targetIco -Force
    }

    if ($chkMigrate.Checked) {
      New-Item -ItemType Directory -Force -Path $DefaultDataDir | Out-Null
      if ($InstallerDir -ne $DefaultDataDir) {
        Copy-MissingTree (Join-Path $InstallerDir 'config') (Join-Path $DefaultDataDir 'config')
        Copy-MissingTree (Join-Path $InstallerDir 'downloads') (Join-Path $DefaultDataDir 'downloads')
      }
    }

    $wsh = New-Object -ComObject WScript.Shell
    if ($chkDesktop.Checked) {
      $desktop = [Environment]::GetFolderPath('Desktop')
      $lnk = $wsh.CreateShortcut((Join-Path $desktop 'Anime LoRA Library.lnk'))
      $lnk.TargetPath = $targetExe
      $lnk.WorkingDirectory = $installDir
      if (Test-Path $targetIco) { $lnk.IconLocation = "$targetIco,0" }
      $lnk.Save()
    }
    if ($chkStart.Checked) {
      $startDir = Join-Path ([Environment]::GetFolderPath('Programs')) 'Anime LoRA Library'
      New-Item -ItemType Directory -Force -Path $startDir | Out-Null
      $lnk = $wsh.CreateShortcut((Join-Path $startDir 'Anime LoRA Library.lnk'))
      $lnk.TargetPath = $targetExe
      $lnk.WorkingDirectory = $installDir
      if (Test-Path $targetIco) { $lnk.IconLocation = "$targetIco,0" }
      $lnk.Save()

      $unLnk = $wsh.CreateShortcut((Join-Path $startDir 'Uninstall Anime LoRA Library.lnk'))
      $unLnk.TargetPath = $targetExe
      $unLnk.Arguments = '--uninstall'
      $unLnk.WorkingDirectory = $installDir
      if (Test-Path $targetIco) { $unLnk.IconLocation = "$targetIco,0" }
      $unLnk.Save()
    }

    $regPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\AnimeLoRALibrary'
    New-Item -Path $regPath -Force | Out-Null
    Set-ItemProperty -Path $regPath -Name 'DisplayName' -Value 'Anime LoRA Library'
    Set-ItemProperty -Path $regPath -Name 'DisplayVersion' -Value '1.0.0'
    Set-ItemProperty -Path $regPath -Name 'Publisher' -Value 'Anime LoRA Library'
    Set-ItemProperty -Path $regPath -Name 'InstallLocation' -Value $installDir
    if (Test-Path $targetIco) { Set-ItemProperty -Path $regPath -Name 'DisplayIcon' -Value $targetIco }
    Set-ItemProperty -Path $regPath -Name 'UninstallString' -Value ('"' + $targetExe + '" --uninstall')
    Set-ItemProperty -Path $regPath -Name 'NoModify' -Value 1 -Type DWord
    Set-ItemProperty -Path $regPath -Name 'NoRepair' -Value 1 -Type DWord

    if ($chkLaunch.Checked) {
      Start-Process -FilePath $targetExe -WorkingDirectory $installDir
    } else {
      [System.Windows.Forms.MessageBox]::Show(('Anime LoRA Library has been installed to:' + [Environment]::NewLine + $installDir), 'Installation Complete', 'OK', 'Information') | Out-Null
    }
    $form.Close()
  } catch {
    [System.Windows.Forms.MessageBox]::Show(('Installation failed:' + [Environment]::NewLine + $_.Exception.Message), 'Anime LoRA Library Setup', 'OK', 'Error') | Out-Null
    $btnInstall.Enabled = $true
    $btnCancel.Enabled = $true
  }
})

[void]$form.ShowDialog()
`;

  try {
    execFileSync(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-STA", "-EncodedCommand", encodePowerShellScript(psScript)],
      { windowsHide: false }
    );
  } finally {
    process.exit(0);
  }
}

function runWindowsUninstaller(): void {
  const installDir = path.dirname(path.resolve(process.execPath));
  const localAppData =
    process.env.LOCALAPPDATA?.trim() || path.join(os.homedir(), "AppData", "Local");
  const dataDir = path.join(localAppData, "AnimeLoRALibrary");

  const psScript = `
Add-Type -AssemblyName System.Windows.Forms
$InstallDir = ${psSingleQuote(installDir)}
$DataDir = ${psSingleQuote(dataDir)}

$ans = [System.Windows.Forms.MessageBox]::Show(
  ('Uninstall Anime LoRA Library from:' + [Environment]::NewLine + $InstallDir + '?'),
  'Uninstall Anime LoRA Library',
  'YesNo',
  'Question'
)
if ($ans -ne [System.Windows.Forms.DialogResult]::Yes) { exit 0 }

$keepData = [System.Windows.Forms.MessageBox]::Show(
  ('Keep your downloaded LoRA library and settings in:' + [Environment]::NewLine + $DataDir + '?' + [Environment]::NewLine + [Environment]::NewLine + 'Choose Yes to keep your data, or No to delete all library data too.'),
  'Uninstall Anime LoRA Library',
  'YesNo',
  'Question'
)

$desktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Anime LoRA Library.lnk'
if (Test-Path $desktopLnk) { Remove-Item -LiteralPath $desktopLnk -Force -ErrorAction SilentlyContinue }

$startDir = Join-Path ([Environment]::GetFolderPath('Programs')) 'Anime LoRA Library'
if (Test-Path $startDir) { Remove-Item -LiteralPath $startDir -Recurse -Force -ErrorAction SilentlyContinue }

Remove-Item -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\AnimeLoRALibrary' -Recurse -Force -ErrorAction SilentlyContinue

if ($keepData -eq [System.Windows.Forms.DialogResult]::No -and (Test-Path $DataDir)) {
  Remove-Item -LiteralPath $DataDir -Recurse -Force -ErrorAction SilentlyContinue
}

$cmdLine = '/c timeout /t 2 /nobreak >nul & rmdir /s /q "' + $InstallDir + '"'
Start-Process -FilePath 'cmd.exe' -ArgumentList $cmdLine -WindowStyle Hidden
[System.Windows.Forms.MessageBox]::Show('Anime LoRA Library has been uninstalled.', 'Uninstall Complete', 'OK', 'Information') | Out-Null
`;

  try {
    execFileSync(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-STA", "-EncodedCommand", encodePowerShellScript(psScript)],
      { windowsHide: false }
    );
  } finally {
    process.exit(0);
  }
}

function findChromiumBrowser(): string | null {
  const candidates: string[] = [];
  const pf86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
  const pf = process.env["ProgramFiles"] || "C:\\Program Files";
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");

  candidates.push(
    path.join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(localApp, "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(pf, "Google", "Chrome", "Application", "chrome.exe"),
    path.join(pf86, "Google", "Chrome", "Application", "chrome.exe"),
    path.join(localApp, "Google", "Chrome", "Application", "chrome.exe")
  );

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      continue;
    }
  }
  return null;
}

export function launchDesktopWindow(
  url: string,
  dataRoot: string,
  onWindowClosed: () => void
): void {
  if (process.platform !== "win32" || process.env.ANIME_LORA_NO_BROWSER === "1") {
    return;
  }

  const browserExe = findChromiumBrowser();
  if (browserExe) {
    const webShellDir = path.join(dataRoot, "WebShell");
    try {
      fs.mkdirSync(webShellDir, { recursive: true });
    } catch {
      // ignore
    }
    const launchedAt = Date.now();
    const child = spawn(
      browserExe,
      [
        `--app=${url}`,
        `--user-data-dir=${webShellDir}`,
        "--no-first-run",
        "--no-default-browser-check",
      ],
      { detached: false, stdio: "ignore", windowsHide: false }
    );
    child.on("exit", () => {
      if (Date.now() - launchedAt >= 4000) {
        onWindowClosed();
      }
    });
    return;
  }

  // Fallback to default system browser
  execFile("cmd.exe", ["/c", "start", "", url], { windowsHide: true }, () => {
    // keep running
  });
}

export function pickWindowsFolderDialog(initialDir?: string): string | null {
  if (process.platform !== "win32") {
    throw new Error(
      "A native folder picker is unavailable in the web workspace. Enter the folder path directly in the text box."
    );
  }
  const startPath = initialDir && fs.existsSync(initialDir) ? initialDir : os.homedir();
  const psScript = `
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = 'Select folder'
$dlg.SelectedPath = ${psSingleQuote(startPath)}
$dlg.ShowNewFolderButton = $true
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  Write-Output $dlg.SelectedPath
}
`;
  const output = execFileSync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-STA", "-EncodedCommand", encodePowerShellScript(psScript)],
    { encoding: "utf-8", windowsHide: true }
  );
  const selected = String(output || "").trim();
  return selected || null;
}
