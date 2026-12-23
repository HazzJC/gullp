; The Gullp! installer for Windows. scripts/installer.mjs passes in VERSION, APP, ART, FILES, ICON and OUTPUT.
; Everything is installed for the current user only, so Windows never asks for an administrator.
; Command line: /S installs silently, /D=C:\path (last, unquoted) picks the folder.

Unicode true
!ifdef FAST
  SetCompressor zlib
!else
  SetCompressor /SOLID lzma
  SetCompressorDictSize 64
!endif

!include LogicLib.nsh
!include FileFunc.nsh
!include nsDialogs.nsh
!include WinMessages.nsh
!include WinVer.nsh
!include x64.nsh
!include Win\COM.nsh
!include Win\Propkey.nsh
!include "${FILES}"

!define APP_ID "app.gullp" ; Matches appId in desktop/main.cjs.
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Gullp"
!define TYPES_KEY "Software\Classes\SystemFileAssociations"
!define IDENTITY_KEY "Software\Classes\AppUserModelId\${APP_ID}"
!define START_LINK "$SMPROGRAMS\Gullp!.lnk"
!define DESKTOP_LINK "$DESKTOP\Gullp!.lnk"

!define INK 0x193551
!define MUTED 0x4B6478
!define PAPER 0xFFFFFF
!define WIDTH 500
!define HEIGHT 414
!define UNINSTALL_HEIGHT 214
!define ART_HEIGHT 200
!define FOOTER 58

Name "Gullp!"
OutFile "${OUTPUT}"
Icon "${ICON}"
UninstallIcon "${ICON}"
InstallDir "$LOCALAPPDATA\Programs\Gullp"
InstallDirRegKey HKCU "${UNINSTALL_KEY}" "InstallLocation"
RequestExecutionLevel user
ManifestDPIAware true
ManifestSupportedOS Win10
XPStyle on
SetFont "Segoe UI" 9
BrandingText " "
AutoCloseWindow true
ShowInstDetails nevershow
InstProgressFlags smooth
ShowUninstDetails nevershow
AllowSkipFiles off
Caption "Gullp! Setup"
UninstallCaption "Uninstall Gullp!"

VIProductVersion "${VERSION}.0"
VIFileVersion "${VERSION}.0"
VIAddVersionKey ProductName "Gullp!"
VIAddVersionKey CompanyName "Gullp!"
VIAddVersionKey FileDescription "Gullp! Setup"
VIAddVersionKey FileVersion "${VERSION}"
VIAddVersionKey ProductVersion "${VERSION}"
VIAddVersionKey LegalCopyright ""

Var Scale ; Display scale in percent
Var ArtScale ; The nearest scene size that fits
Var Installed ; Version that is already in the chosen folder
Var WantDesktop
Var WantMenu
Var DesktopBox
Var MenuBox
Var FolderText
Var DataBox
Var DropData
Var Finished
Var TitleFont

; ---------- Layout ----------
!macro Px out value
  IntOp ${out} ${value} * $Scale
  IntOp ${out} ${out} / 100
!macroend
!define Px "!insertmacro Px"

; Adds a control to the current nsDialogs page and leaves its handle in $0.
!macro Add type x y w h text
  ${Px} $1 ${x}
  ${Px} $2 ${y}
  ${Px} $3 ${w}
  ${Px} $4 ${h}
  nsDialogs::CreateControl ${__NSD_${type}_CLASS} ${__NSD_${type}_STYLE} ${__NSD_${type}_EXSTYLE} $1 $2 $3 $4 "${text}"
  Pop $0
!macroend
!define Add "!insertmacro Add"

!macro Colour color
  SetCtlColors $0 ${color} ${PAPER}
!macroend
!define Colour "!insertmacro Colour"

!macro Title y text
  ${Add} Label 28 ${y} 444 30 "${text}"
  ${Colour} ${INK}
  SendMessage $0 ${WM_SETFONT} $TitleFont 1
!macroend
!define Title "!insertmacro Title"

; Resizes the wizard to a clean page with two buttons along the bottom.
!macro ShapeWindow height
  System::Call 'user32::GetDC(p 0)p.r0'
  System::Call 'gdi32::GetDeviceCaps(p r0, i 88)i.r1'
  System::Call 'user32::ReleaseDC(p 0, p r0)'
  IntOp $Scale $1 * 100
  IntOp $Scale $Scale / 96
  CreateFont $TitleFont "Segoe UI Semibold" 15 400
  SetCtlColors $HWNDPARENT "" ${PAPER}

  ; Grow the frame by however much the client area is short.
  System::Call '*(i,i,i,i)p.r9'
  System::Call 'user32::GetClientRect(p $HWNDPARENT, p r9)'
  System::Call '*$9(i,i,i.r1,i.r2)'
  System::Call 'user32::GetWindowRect(p $HWNDPARENT, p r9)'
  System::Call '*$9(i.r3,i.r4,i.r5,i.r6)'
  IntOp $5 $5 - $3
  IntOp $6 $6 - $4
  ${Px} $7 ${WIDTH}
  ${Px} $8 ${height}
  IntOp $5 $5 - $1
  IntOp $5 $5 + $7
  IntOp $6 $6 - $2
  IntOp $6 $6 + $8
  System::Call 'user32::SystemParametersInfo(i 0x30, i 0, p r9, i 0)' ; Work area
  System::Call '*$9(i.r1,i.r2,i.r3,i.r4)'
  System::Free $9
  IntOp $1 $1 + $3
  IntOp $1 $1 - $5
  IntOp $1 $1 / 2
  IntOp $2 $2 + $4
  IntOp $2 $2 - $6
  IntOp $2 $2 / 2
  System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i r1, i r2, i r5, i r6, i 0x14)'

  ; Pages fill everything above the buttons.
  GetDlgItem $0 $HWNDPARENT 1018
  ${Px} $1 ${FOOTER}
  IntOp $2 $8 - $1
  System::Call 'user32::SetWindowPos(p r0, p 0, i 0, i 0, i r7, i r2, i 0x14)'
  ShowWindow $0 ${SW_HIDE}

  ${Px} $3 128
  ${Px} $4 34
  ${Px} $5 24
  IntOp $6 $7 - $5
  IntOp $6 $6 - $3
  GetDlgItem $0 $HWNDPARENT 1
  System::Call 'user32::SetWindowPos(p r0, p 0, i r6, i r2, i r3, i r4, i 0x14)'
  ${Px} $5 10
  ${Px} $3 92
  IntOp $6 $6 - $5
  IntOp $6 $6 - $3
  GetDlgItem $0 $HWNDPARENT 2
  System::Call 'user32::SetWindowPos(p r0, p 0, i r6, i r2, i r3, i r4, i 0x14)'
  GetDlgItem $0 $HWNDPARENT 3
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 1028
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 65535 ; The line above the buttons
  ShowWindow $0 ${SW_HIDE}
!macroend

!macro HideBack
  GetDlgItem $0 $HWNDPARENT 3
  ShowWindow $0 ${SW_HIDE}
!macroend

!macro ButtonText id text
  GetDlgItem $0 $HWNDPARENT ${id}
  SendMessage $0 ${WM_SETTEXT} 0 "STR:${text}"
!macroend
!define ButtonText "!insertmacro ButtonText"

; ---------- Scenes ----------
!define ANIMATE_STYLE 0x50000005 ; Child, visible, centred, autoplay

!macro PlayScene parent name
  ${Px} $1 ${WIDTH}
  ${Px} $2 ${ART_HEIGHT}
  System::Call 'user32::CreateWindowEx(i 0, w "SysAnimate32", w "", i ${ANIMATE_STYLE}, i 0, i 0, i r1, i r2, p ${parent}, p 0, p 0, p 0)p.r0'
  System::Call 'user32::SendMessageW(p r0, i ${ACM_OPENW}, p 0, w "$PLUGINSDIR\${name}.avi")'
!macroend
!define PlayScene "!insertmacro PlayScene"

!macro ReserveScene name
  ReserveFile "${ART}\${name}-100.avi"
  ReserveFile "${ART}\${name}-125.avi"
  ReserveFile "${ART}\${name}-150.avi"
  ReserveFile "${ART}\${name}-175.avi"
  ReserveFile "${ART}\${name}-200.avi"
!macroend
!insertmacro ReserveScene press
!insertmacro ReserveScene deliver
!insertmacro ReserveScene cheer

!macro UnpackSceneAt name scale
  ${If} $ArtScale = ${scale}
    File "/oname=$PLUGINSDIR\${name}.avi" "${ART}\${name}-${scale}.avi"
  ${EndIf}
!macroend
!macro UnpackScene name
  !insertmacro UnpackSceneAt ${name} 100
  !insertmacro UnpackSceneAt ${name} 125
  !insertmacro UnpackSceneAt ${name} 150
  !insertmacro UnpackSceneAt ${name} 175
  !insertmacro UnpackSceneAt ${name} 200
!macroend

; ---------- Closing a running copy ----------
; Restart Manager finds the processes that hold these exact files, so another copy of Gullp! is left alone.
!macro DefineAppInUse un
; Pushes how many processes are using the app. Pass 1 on the stack to close them first.
Function ${un}AppInUse
  Exch $5
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  StrCpy $2 0
  System::Call 'rstrtmgr::RmStartSession(*i .r1, i 0, w .r3)i.r0'
  ${If} $0 == 0
    System::Call 'rstrtmgr::RmRegisterResources(i r1, i 1, *w "$INSTDIR\Gullp.exe", i 0, p 0, i 0, p 0)i.r0'
    System::Call 'rstrtmgr::RmRegisterResources(i r1, i 1, *w "$INSTDIR\resources\ffmpeg\ffmpeg.exe", i 0, p 0, i 0, p 0)i.r0'
    ${If} $5 = 1
      System::Call 'rstrtmgr::RmShutdown(i r1, i 1, p 0)i.r0'
    ${EndIf}
    System::Call 'rstrtmgr::RmGetList(i r1, *i .r2, *i 0, p 0, *i .r4)i.r0'
    System::Call 'rstrtmgr::RmEndSession(i r1)'
  ${EndIf}
  StrCpy $5 $2
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
  Exch $5
FunctionEnd

; Asks first unless the install is silent. Pushes 1 when the files are free, or 0 to stay put.
Function ${un}FreeFiles
  Push $0
  ${IfNot} ${FileExists} "$INSTDIR\Gullp.exe"
    StrCpy $0 1
    Goto done
  ${EndIf}
  Push 0
  Call ${un}AppInUse
  Pop $0
  ${If} $0 = 0
    StrCpy $0 1
    Goto done
  ${EndIf}
  MessageBox MB_OKCANCEL|MB_ICONINFORMATION "Gullp! is open.$\r$\n$\r$\nSave anything you want to keep, then choose OK to close it and carry on." /SD IDOK IDOK close
  StrCpy $0 0
  Goto done
close:
  Push 1
  Call ${un}AppInUse
  Pop $0
  ; That session still counts what it closed, so look again, and give helpers a moment to exit.
  Push $1
  ${For} $1 1 10
    Push 0
    Call ${un}AppInUse
    Pop $0
    ${If} $0 = 0
      ${ExitFor}
    ${EndIf}
    Sleep 300
  ${Next}
  Pop $1
  ${If} $0 = 0
    StrCpy $0 1
  ${Else}
    MessageBox MB_OK|MB_ICONEXCLAMATION "Gullp! is still running. Close it, then try again." /SD IDOK
    StrCpy $0 0
  ${EndIf}
done:
  Exch $0
FunctionEnd
!macroend
!insertmacro DefineAppInUse ""
!insertmacro DefineAppInUse "un."

; ---------- Folder ----------
; The app always gets a folder of its own called Gullp, so nothing else can be mixed up with it.
Function OwnFolder
  Push $0
  Push $1
  StrCpy $0 $INSTDIR 1 -1
  ${If} $0 == "\"
    StrCpy $INSTDIR $INSTDIR -1
  ${EndIf}
  ${GetFileName} "$INSTDIR" $1
  ${If} $1 != "Gullp"
    StrCpy $INSTDIR "$INSTDIR\Gullp"
  ${EndIf}
  StrCpy $Installed ""
  ${If} ${FileExists} "$INSTDIR\Gullp.exe"
    ReadRegStr $0 HKCU "${UNINSTALL_KEY}" "InstallLocation"
    ReadRegStr $1 HKCU "${UNINSTALL_KEY}" "DisplayVersion"
    ${If} $0 == $INSTDIR
    ${AndIf} $1 != ""
      StrCpy $Installed $1
    ${Else}
      StrCpy $Installed "portable"
    ${EndIf}
  ${EndIf}
  Pop $1
  Pop $0
FunctionEnd

; Pushes a reason the folder cannot be used, or an empty string.
Function FolderProblem
  Push $0
  Push $1
  Push $2
  StrCpy $2 ""
  ${If} $Installed == ""
  ${AndIf} ${FileExists} "$INSTDIR\*.*"
    ${DirState} "$INSTDIR" $0
    ${If} $0 = 1
      StrCpy $2 "$INSTDIR already has other files in it. Please choose a different folder."
    ${EndIf}
  ${EndIf}
  ${If} $2 == ""
    ClearErrors
    CreateDirectory "$INSTDIR"
    GetTempFileName $0 "$INSTDIR"
    ${If} ${Errors}
    ${OrIfNot} ${FileExists} $0
      StrCpy $2 "Windows would not let Gullp! save files in $INSTDIR. Please choose a different folder."
    ${Else}
      Delete $0
      ${GetRoot} "$INSTDIR" $0
      ${DriveSpace} "$0\" "/D=F /S=M" $1
      ${If} $1 != ""
      ${AndIf} $1 < ${SIZE_MB}
      ${AndIf} $Installed == ""
        StrCpy $2 "Gullp! needs ${SIZE_MB} MB, but $0 only has $1 MB free."
      ${EndIf}
    ${EndIf}
    ; Only removes the folder when it is empty.
    RMDir "$INSTDIR"
  ${EndIf}
  StrCpy $0 $2
  Pop $2
  Pop $1
  Exch $0
FunctionEnd

; ---------- Shortcuts ----------
; Windows matches a shortcut to the running app by its app ID. Without one, a pinned icon and the
; open window appear as two separate taskbar buttons.
Function MakeShortcut
  Exch $9
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
  ${If} $0 P<> 0
    ${IShellLink::SetPath} $0 '("$INSTDIR\Gullp.exe")'
    ${IShellLink::SetWorkingDirectory} $0 '("$INSTDIR")'
    ${IShellLink::SetDescription} $0 '("Compress videos to fit Discord")'
    ${IUnknown::QueryInterface} $0 '("${IID_IPropertyStore}",.r1)'
    ${If} $1 P<> 0
      System::Call '*(&w32 "${APP_ID}")p.r4'
      System::Call '*${SYSSTRUCT_PROPERTYKEY}(${PKEY_AppUserModel_ID})p.r2'
      System::Call '*(&i2 ${VT_LPWSTR}, &i2 0, &i4 0, p r4, p 0)p.r3'
      ${IPropertyStore::SetValue} $1 '($2,$3)'
      ${IPropertyStore::Commit} $1 ""
      System::Free $2
      System::Free $3
      System::Free $4
      ${IUnknown::Release} $1 ""
    ${EndIf}
    ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}",.r1)'
    ${If} $1 P<> 0
      ${IPersistFile::Save} $1 '("$9",1)'
      ${IUnknown::Release} $1 ""
    ${EndIf}
    ${IUnknown::Release} $0 ""
  ${EndIf}
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
  Pop $9
FunctionEnd

; ---------- Right-click menu ----------
; The same keys as setContextMenu in desktop/main.cjs, so the switch in Settings keeps working.
!macro AddType ext
  WriteRegStr HKCU "${TYPES_KEY}\.${ext}\shell\Gullp" "" "Compress with Gullp!"
  WriteRegStr HKCU "${TYPES_KEY}\.${ext}\shell\Gullp" "Icon" "$INSTDIR\Gullp.exe"
  WriteRegStr HKCU "${TYPES_KEY}\.${ext}\shell\Gullp\command" "" '"$INSTDIR\Gullp.exe" "%1"'
!macroend
!macro RemoveType ext
  DeleteRegKey HKCU "${TYPES_KEY}\.${ext}\shell\Gullp"
  DeleteRegKey /ifempty HKCU "${TYPES_KEY}\.${ext}\shell"
  DeleteRegKey /ifempty HKCU "${TYPES_KEY}\.${ext}"
!macroend
!macro RefreshExplorer
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

; ---------- Install ----------
Page custom WelcomePage WelcomeLeave
Page instfiles "" InstallShow
Page custom FinishPage FinishLeave

Function .onInit
  ${IfNot} ${AtLeastWin10}
  ${OrIfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "Gullp! needs 64-bit Windows 10 or later." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  System::Call 'kernel32::CreateMutex(p 0, i 0, w "GullpSetup")p.r0 ?e'
  Pop $0
  ${If} $0 = 183
    MessageBox MB_OK|MB_ICONINFORMATION "Gullp! Setup is already open." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  SetShellVarContext current
  Call OwnFolder

  ; An update keeps whatever was chosen last time.
  StrCpy $WantDesktop 1
  StrCpy $WantMenu 1
  ReadRegStr $0 HKCU "${UNINSTALL_KEY}" "DisplayVersion"
  ${If} $0 != ""
    ${IfNot} ${FileExists} "${DESKTOP_LINK}"
      StrCpy $WantDesktop 0
    ${EndIf}
    ReadRegStr $0 HKCU "${TYPES_KEY}\.mp4\shell\Gullp\command" ""
    ${If} $0 == ""
      StrCpy $WantMenu 0
    ${EndIf}
  ${EndIf}
FunctionEnd

Function .onGUIInit
  !insertmacro ShapeWindow ${HEIGHT}
  StrCpy $ArtScale 100
  ${If} $Scale >= 200
    StrCpy $ArtScale 200
  ${ElseIf} $Scale >= 175
    StrCpy $ArtScale 175
  ${ElseIf} $Scale >= 150
    StrCpy $ArtScale 150
  ${ElseIf} $Scale >= 125
    StrCpy $ArtScale 125
  ${EndIf}
  InitPluginsDir
  !insertmacro UnpackScene press
  !insertmacro UnpackScene deliver
  !insertmacro UnpackScene cheer
FunctionEnd

Function WelcomePage
  nsDialogs::Create 1018
  Pop $9
  SetCtlColors $9 "" ${PAPER}
  ${PlayScene} $9 press
  ${If} $Installed == ""
    ${Title} 214 "Meet Gullp!"
    ${ButtonText} 1 "Install"
  ${ElseIf} $Installed == "${VERSION}"
    ${Title} 214 "Reinstall Gullp! ${VERSION}"
    ${ButtonText} 1 "Reinstall"
  ${Else}
    ${Title} 214 "Update to Gullp! ${VERSION}"
    ${ButtonText} 1 "Update"
  ${EndIf}
  ${Add} Label 28 245 444 20 "The seagull crew squashes videos to fit Discord, right on your PC."
  ${Colour} ${MUTED}

  ${Add} CheckBox 28 272 200 22 "Add a desktop shortcut"
  ${Colour} ${INK}
  StrCpy $DesktopBox $0
  ${NSD_SetState} $DesktopBox $WantDesktop
  ${Add} CheckBox 236 272 240 22 "Add to the right-click menu for videos"
  ${Colour} ${INK}
  StrCpy $MenuBox $0
  ${NSD_SetState} $MenuBox $WantMenu

  ${Add} Label 28 309 352 34 ""
  ${Colour} ${MUTED}
  StrCpy $FolderText $0
  Call ShowFolder
  ${Add} Button 392 304 84 28 "Change..."
  ${NSD_OnClick} $0 ChooseFolder
  ${If} $Installed != ""
  ${AndIf} $Installed != "portable"
    EnableWindow $0 0
  ${EndIf}

  !insertmacro HideBack
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $HWNDPARENT ${WM_NEXTDLGCTL} $0 1
  nsDialogs::Show
FunctionEnd

Function ShowFolder
  ${NSD_SetText} $FolderText "$INSTDIR$\r$\nUses ${SIZE_MB} MB"
FunctionEnd

Function ChooseFolder
  Pop $0
  nsDialogs::SelectFolderDialog "Choose where to install Gullp!" "$INSTDIR"
  Pop $0
  ${If} $0 != error
    StrCpy $INSTDIR $0
    Call OwnFolder
    Call ShowFolder
  ${EndIf}
FunctionEnd

Function WelcomeLeave
  ${NSD_GetState} $DesktopBox $WantDesktop
  ${NSD_GetState} $MenuBox $WantMenu
  Call FolderProblem
  Pop $0
  ${If} $0 != ""
    MessageBox MB_OK|MB_ICONEXCLAMATION "$0"
    Abort
  ${EndIf}
  Call FreeFiles
  Pop $0
  ${If} $0 = 0
    Abort
  ${EndIf}
FunctionEnd

; Windows only colours a progress bar that has no theme. The colours are blue, green, red.
!macro PaintBar
  System::Call 'uxtheme::SetWindowTheme(p r0, w " ", w " ")'
  System::Call 'user32::SetWindowLong(p r0, i -20, i 0)' ; No sunken edge
  SendMessage $0 ${PBM_SETBARCOLOR} 0 0x827D00
  SendMessage $0 ${PBM_SETBKCOLOR} 0 0xF2EDE4
!macroend

!macro FillPage height
  ${Px} $1 ${WIDTH}
  ${Px} $2 ${height}
  ${Px} $3 ${FOOTER}
  IntOp $2 $2 - $3
  System::Call 'user32::SetWindowPos(p r9, p 0, i 0, i 0, i r1, i r2, i 0x14)'
!macroend

; Reuses the standard progress page, with the details list replaced by a scene.
Function InstallShow
  FindWindow $9 "#32770" "" $HWNDPARENT
  !insertmacro FillPage ${HEIGHT}
  SetCtlColors $9 "" ${PAPER}
  GetDlgItem $0 $9 1016
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $9 1027
  ShowWindow $0 ${SW_HIDE}
  ${PlayScene} $9 deliver
  ${Px} $1 28
  ${Px} $2 226
  ${Px} $3 444
  ${Px} $4 30
  System::Call 'user32::CreateWindowEx(i 0, w "Static", w "Flying in...", i 0x50000000, i r1, i r2, i r3, i r4, p r9, p 0, p 0, p 0)p.r0'
  SendMessage $0 ${WM_SETFONT} $TitleFont 1
  ${Colour} ${INK}
  ${Px} $2 262
  ${Px} $4 20
  GetDlgItem $0 $9 1006
  System::Call 'user32::SetWindowPos(p r0, p 0, i r1, i r2, i r3, i r4, i 0x14)'
  ${Colour} ${MUTED}
  ${Px} $2 298
  ${Px} $4 10
  GetDlgItem $0 $9 1004
  !insertmacro PaintBar
  System::Call 'user32::SetWindowPos(p r0, p 0, i r1, i r2, i r3, i r4, i 0x14)'
  GetDlgItem $0 $HWNDPARENT 1
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 2
  ShowWindow $0 ${SW_HIDE}
  !insertmacro HideBack
FunctionEnd

!macro Say text
  SetDetailsPrint textonly
  DetailPrint "${text}"
  SetDetailsPrint none
!macroend
!define Say "!insertmacro Say"

Section
  ; The window has already checked this. A silent install checks here.
  ${If} ${Silent}
    Call FolderProblem
    Pop $0
    ${If} $0 != ""
      SetErrorLevel 2
      Abort "$0"
    ${EndIf}
    Call FreeFiles
    Pop $0
    ${If} $0 = 0
      SetErrorLevel 2
      Abort "Gullp! is still running."
    ${EndIf}
  ${EndIf}

  ; File names change between versions, so clear the old app first.
  ${If} $Installed != ""
    RMDir /r "$INSTDIR\resources\app"
    RMDir /r "$INSTDIR\resources\ffmpeg"
    RMDir /r "$INSTDIR\resources\speech"
    RMDir /r "$INSTDIR\locales"
  ${EndIf}
  SetOutPath "$INSTDIR\resources\app"
  ${Say} "Waking up the seagulls"
  File /r "${APP}\resources\app\*"
  SetOutPath "$INSTDIR"
  ${Say} "Building the harbour"
  File /r /x resources "${APP}\*"
  SetOutPath "$INSTDIR\resources\ffmpeg"
  ${Say} "Bolting down the video press"
  File /r "${APP}\resources\ffmpeg\*"
  SetOutPath "$INSTDIR\resources\speech"
  ${Say} "Teaching the gulls to listen"
  File /r "${APP}\resources\speech\*"
  SetOutPath "$INSTDIR"
  ${Say} "Tidying the dock"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "Gullp!"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\Gullp.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "Gullp!"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "URLInfoAbout" "https://github.com/HazzJC/gullp"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "EstimatedSize" ${SIZE_KB}
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1

  ; The app also writes these on every launch. Doing it here names the very first notification.
  WriteRegStr HKCU "${IDENTITY_KEY}" "DisplayName" "Gullp!"
  WriteRegStr HKCU "${IDENTITY_KEY}" "IconUri" "$INSTDIR\resources\app\assets\icon.png"
  WriteRegStr HKCU "${IDENTITY_KEY}" "IconBackgroundColor" "FF0B1728"

  Push "${START_LINK}"
  Call MakeShortcut
  ${If} $WantDesktop = 1
    Push "${DESKTOP_LINK}"
    Call MakeShortcut
  ${Else}
    Delete "${DESKTOP_LINK}"
  ${EndIf}
  ${If} $WantMenu = 1
    !insertmacro EachVideoType AddType
  ${Else}
    !insertmacro EachVideoType RemoveType
  ${EndIf}
  !insertmacro RefreshExplorer
SectionEnd

Function FinishPage
  StrCpy $Finished 1
  nsDialogs::Create 1018
  Pop $9
  SetCtlColors $9 "" ${PAPER}
  ${PlayScene} $9 cheer
  ${Title} 226 "Gullp! is ready"
  ${Add} Label 28 262 444 20 "Drop in a video, pick a size, and drag the result into Discord."
  ${Colour} ${MUTED}
  ${If} $WantMenu = 1
    ${Add} Label 28 286 444 20 "Or right-click any video and choose Compress with Gullp!"
    ${Colour} ${MUTED}
  ${EndIf}
  ${ButtonText} 1 "Open Gullp!"
  ${ButtonText} 2 "Close"
  GetDlgItem $0 $HWNDPARENT 2
  ShowWindow $0 ${SW_SHOW}
  EnableWindow $0 1
  ; The progress page turned off the title bar's close button.
  System::Call 'user32::GetSystemMenu(p $HWNDPARENT, i 0)p.r1'
  System::Call 'user32::EnableMenuItem(p r1, i 0xF060, i 0)'
  !insertmacro HideBack
  GetDlgItem $0 $HWNDPARENT 1
  ShowWindow $0 ${SW_SHOW}
  EnableWindow $0 1
  SendMessage $HWNDPARENT ${WM_NEXTDLGCTL} $0 1
  nsDialogs::Show
FunctionEnd

; Closing the last page is not a cancelled install.
Function .onUserAbort
  ${If} $Finished = 1
    SetErrorLevel 0
  ${EndIf}
FunctionEnd

Function FinishLeave
  SetOutPath "$INSTDIR"
  Exec '"$INSTDIR\Gullp.exe"'
FunctionEnd

; ---------- Uninstall ----------
UninstPage custom un.ConfirmPage un.ConfirmLeave
UninstPage instfiles "" un.RemoveShow

Function un.onInit
  SetShellVarContext current
  StrCpy $DropData 0
  ${IfNot} ${FileExists} "$INSTDIR\Gullp.exe"
    MessageBox MB_OK|MB_ICONSTOP "Gullp! could not be found in $INSTDIR." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
FunctionEnd

Function un.onGUIInit
  !insertmacro ShapeWindow ${UNINSTALL_HEIGHT}
FunctionEnd

Function un.ConfirmPage
  nsDialogs::Create 1018
  Pop $9
  SetCtlColors $9 "" ${PAPER}
  ${Title} 24 "Say goodbye to Gullp!?"
  ${Add} Label 28 58 444 36 "This removes the app and its shortcuts. Videos you have saved stay where they are."
  ${Colour} ${MUTED}
  ${Add} CheckBox 28 104 444 22 "Also delete my settings and downloaded caption models"
  ${Colour} ${INK}
  StrCpy $DataBox $0
  ${ButtonText} 1 "Uninstall"
  !insertmacro HideBack
  nsDialogs::Show
FunctionEnd

Function un.ConfirmLeave
  ${NSD_GetState} $DataBox $DropData
  Call un.FreeFiles
  Pop $0
  ${If} $0 = 0
    Abort
  ${EndIf}
FunctionEnd

Function un.RemoveShow
  FindWindow $9 "#32770" "" $HWNDPARENT
  !insertmacro FillPage ${UNINSTALL_HEIGHT}
  SetCtlColors $9 "" ${PAPER}
  GetDlgItem $0 $9 1016
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $9 1027
  ShowWindow $0 ${SW_HIDE}
  ${Px} $1 28
  ${Px} $3 444
  ${Px} $2 40
  ${Px} $4 20
  GetDlgItem $0 $9 1006
  System::Call 'user32::SetWindowPos(p r0, p 0, i r1, i r2, i r3, i r4, i 0x14)'
  ${Colour} ${MUTED}
  ${Px} $2 72
  ${Px} $4 10
  GetDlgItem $0 $9 1004
  !insertmacro PaintBar
  System::Call 'user32::SetWindowPos(p r0, p 0, i r1, i r2, i r3, i r4, i 0x14)'
  !insertmacro HideBack
FunctionEnd

Section Uninstall
  ${If} ${Silent}
    Call un.FreeFiles
    Pop $0
    ${If} $0 = 0
      SetErrorLevel 2
      Abort "Gullp! is still running."
    ${EndIf}
  ${EndIf}
  ${Say} "Packing up the harbour"
  SetOutPath "$TEMP"
  !insertmacro RemoveFiles
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"

  Delete "${START_LINK}"
  Delete "${DESKTOP_LINK}"
  ; Leave the menu and app name alone if they now belong to a portable copy somewhere else.
  ReadRegStr $0 HKCU "${TYPES_KEY}\.mp4\shell\Gullp\command" ""
  ${If} $0 == '"$INSTDIR\Gullp.exe" "%1"'
    !insertmacro EachVideoType RemoveType
  ${EndIf}
  ReadRegStr $0 HKCU "${IDENTITY_KEY}" "IconUri"
  ${If} $0 == "$INSTDIR\resources\app\assets\icon.png"
    DeleteRegKey HKCU "${IDENTITY_KEY}"
  ${EndIf}
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  ${If} $DropData = 1
    RMDir /r "$APPDATA\Gullp!"
  ${EndIf}
  !insertmacro RefreshExplorer
SectionEnd
