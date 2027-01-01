; Makes "Calradia Companion Setup.exe" from the folder that build.py put together. Needs Inno Setup 6.
;   ISCC /DTree=C:\path\to\tree /O<output folder> setup\installer.iss
#define Name "Calradia Companion"
[Setup]
AppId={{6F0E2D5B-7C0B-4E0C-9B55-3C1B6A9D7E21}
AppName={#Name}
AppVersion=1.0
AppPublisher={#Name}
; Only for the current user: no administrator needed, and the app may update itself
PrivilegesRequired=lowest
DefaultDirName={localappdata}\Programs\{#Name}
DisableProgramGroupPage=yes
DisableDirPage=auto
OutputBaseFilename=Calradia.Companion.Setup
SetupIconFile=icon.ico
UninstallDisplayIcon={app}\{#Name}.exe
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0

[Tasks]
Name: desktopicon; Description: "Put a shortcut on the desktop"

[InstallDelete]
Type: filesandordirs; Name: "{app}\app"
Type: filesandordirs; Name: "{app}\python"
Type: filesandordirs; Name: "{app}\update"

[Files]
Source: "{#Tree}\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[Icons]
Name: "{autoprograms}\{#Name}"; Filename: "{app}\{#Name}.exe"
Name: "{autodesktop}\{#Name}"; Filename: "{app}\{#Name}.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\{#Name}.exe"; Description: "Start {#Name}"; Flags: nowait postinstall skipifsilent

; Files that came with updates. Designs and settings lie in another folder and stay.
[UninstallDelete]
Type: filesandordirs; Name: "{app}\app"
Type: filesandordirs; Name: "{app}\python"
Type: filesandordirs; Name: "{app}\update"
Type: filesandordirs; Name: "{app}\update-old"
Type: files; Name: "{app}\files.json"
Type: files; Name: "{app}\{#Name}.exe"
