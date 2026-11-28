#define MyAppName "Anime LoRA Library"
#define MyAppVersion "1.0.0"
#define MyAppExeName "AnimeLoRALibrary.exe"

[Setup]
AppId={{B1A3C8D2-4F67-49A1-9E35-7D2C8B6F1042}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher=Anime LoRA Library
DefaultDirName={localappdata}\Programs\Anime LoRA Library
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
UninstallDisplayIcon={app}\{#MyAppExeName}
OutputDir=..\installer_output
OutputBaseFilename=AnimeLoRALibrarySetup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
SetupIconFile=..\assets\app_icon.ico
CloseApplications=yes
; Intentionally no UninstallDelete entries:
; config, downloads, and logs are preserved when the application is uninstalled.

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "..\dist\AnimeLoRALibrary\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "MigrateData.ps1"; DestDir: "{tmp}"; Flags: deleteafterinstall

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"

[Run]
Filename: "powershell.exe"; Parameters: "-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File ""{tmp}\MigrateData.ps1"" ""{app}"" ""{code:GetSourceRoot}"""; Flags: runhidden waituntilterminated; StatusMsg: "Migrating your existing library and settings..."

Filename: "{app}\{#MyAppExeName}"; Description: "Launch Anime LoRA Library"; Flags: postinstall nowait skipifsilent

[Code]
var
  PreviousInstallPage: TWizardPage;
  PreviousInstallEdit: TNewEdit;
  PreviousInstallBrowseButton: TNewButton;

procedure BrowsePreviousInstallClick(Sender: TObject);
var
  Directory: String;
begin
  Directory := PreviousInstallEdit.Text;
  if BrowseForFolder(
    'Select the folder containing your previous Anime LoRA Library data',
    Directory,
    False
  ) then
    PreviousInstallEdit.Text := Directory;
end;

procedure InitializeWizard();
var
  DescriptionLabel: TNewStaticText;
begin
  { Use a custom edit instead of TInputDirWizardPage: the latter validates
    the directory as a required input and prevents a fresh install when blank. }
  PreviousInstallPage := CreateCustomPage(
    wpSelectDir,
    'Previous installation',
    'Optional: migrate data from an earlier installation'
  );

  DescriptionLabel := TNewStaticText.Create(PreviousInstallPage);
  DescriptionLabel.Parent := PreviousInstallPage.Surface;
  DescriptionLabel.Left := ScaleX(0);
  DescriptionLabel.Top := ScaleY(8);
  DescriptionLabel.Width := PreviousInstallPage.SurfaceWidth;
  DescriptionLabel.Height := ScaleY(42);
  DescriptionLabel.AutoSize := False;
  DescriptionLabel.WordWrap := True;
  DescriptionLabel.Caption :=
    'If you previously used Anime LoRA Library or Civitai Downloader, ' +
    'select its old installation folder. Leave this field empty for a fresh installation.';

  PreviousInstallEdit := TNewEdit.Create(PreviousInstallPage);
  PreviousInstallEdit.Parent := PreviousInstallPage.Surface;
  PreviousInstallEdit.Left := ScaleX(0);
  PreviousInstallEdit.Top := ScaleY(58);
  PreviousInstallEdit.Width := PreviousInstallPage.SurfaceWidth - ScaleX(92);
  PreviousInstallEdit.Height := ScaleY(23);
  PreviousInstallEdit.Text := '';

  PreviousInstallBrowseButton := TNewButton.Create(PreviousInstallPage);
  PreviousInstallBrowseButton.Parent := PreviousInstallPage.Surface;
  PreviousInstallBrowseButton.Left := PreviousInstallEdit.Left + PreviousInstallEdit.Width + ScaleX(8);
  PreviousInstallBrowseButton.Top := PreviousInstallEdit.Top - ScaleY(1);
  PreviousInstallBrowseButton.Width := ScaleX(84);
  PreviousInstallBrowseButton.Height := ScaleY(25);
  PreviousInstallBrowseButton.Caption := 'Browse...';
  PreviousInstallBrowseButton.OnClick := @BrowsePreviousInstallClick;

  if DirExists('C:\CivitaiDownloader') then
    PreviousInstallEdit.Text := 'C:\CivitaiDownloader';
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  SourceRoot: String;
begin
  Result := True;

  if CurPageID = PreviousInstallPage.ID then
  begin
    SourceRoot := Trim(PreviousInstallEdit.Text);

    { Empty is valid and means skip migration. Only reject a non-empty bad path. }
    if (SourceRoot <> '') and (not DirExists(SourceRoot)) then
    begin
      MsgBox(
        'The selected previous installation folder does not exist. ' +
        'Please select a valid folder or leave the field empty to skip migration.',
        mbError,
        MB_OK
      );
      Result := False;
    end;
  end;
end;

function GetSourceRoot(Param: String): String;
begin
  Result := Trim(PreviousInstallEdit.Text);
end;
