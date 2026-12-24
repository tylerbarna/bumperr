; Installs for the current user only, so Windows doesn't ask for an administrator.
; Built by scripts/package.sh:  makensis -DVERSION=x -DEXE=path -DLOADER=path -DOUT=path installer.nsi
Unicode true
!include MUI2.nsh
!include LogicLib.nsh
!include x64.nsh
!include WinVer.nsh

!define NAME "Plex for Handhelds (Unofficial)"
!define TITLE "Plex for Handhelds (Unofficial)"
!define ID "PlexForHandhelds"
!define UNKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${ID}"

Name "${NAME}"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\${ID}"
RequestExecutionLevel user
SetCompressor /SOLID lzma
VIProductVersion "${VERSION}.0"
VIAddVersionKey ProductName "${NAME}"
VIAddVersionKey FileDescription "Setup for ${NAME}"
VIAddVersionKey FileVersion "${VERSION}"
VIAddVersionKey ProductVersion "${VERSION}"
VIAddVersionKey LegalCopyright "MIT License"

!define MUI_ICON "..\assets\icon.ico"
!define MUI_UNICON "..\assets\icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TEXT "This installs ${NAME} for you. No administrator rights are needed.$\r$\n$\r$\nIt shows Plex's own web app full screen and adds controller support. It is not made by or connected to Plex Inc."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\plex-for-handhelds.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Open it now"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

; Asks an open copy to close, and waits for it.
!macro CLOSE_APP un
Function ${un}CloseApp
  StrCpy $1 0
  ${Do}
    FindWindow $0 "" "${TITLE}"
    ${If} $0 = 0
      ${ExitDo}
    ${EndIf}
    SendMessage $0 16 0 0 /TIMEOUT=2000
    Sleep 400
    IntOp $1 $1 + 1
  ${LoopUntil} $1 > 12
  Sleep 300
FunctionEnd
!macroend
!insertmacro CLOSE_APP ""
!insertmacro CLOSE_APP "un."

Function .onInit
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    MessageBox MB_ICONSTOP "This needs 64-bit Windows 10 or 11." /SD IDOK
    Abort
  ${EndIf}
FunctionEnd

Section
  Call CloseApp
  SetOutPath "$INSTDIR"
  ; A program that is still running can't be replaced. Say so, instead of
  ; reporting success with the old version in place.
  again:
  ClearErrors
  Delete "$INSTDIR\plex-for-handhelds.exe"
  ${If} ${Errors}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "${NAME} is still open. Close it, then try again." /SD IDCANCEL IDRETRY again
    SetErrorLevel 2
    Abort "Not installed: the app is still open."
  ${EndIf}
  File "/oname=plex-for-handhelds.exe" "${EXE}"
  File "/oname=WebView2Loader.dll" "${LOADER}"
  File "/oname=License.txt" "..\LICENSE"
  File "/oname=Third-party notices.txt" "..\THIRD_PARTY_NOTICES.md"
  WriteUninstaller "$INSTDIR\uninstall.exe"
  CreateShortcut "$SMPROGRAMS\${NAME}.lnk" "$INSTDIR\plex-for-handhelds.exe"
  WriteRegStr HKCU "${UNKEY}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNKEY}" "DisplayIcon" "$INSTDIR\plex-for-handhelds.exe"
  WriteRegStr HKCU "${UNKEY}" "Publisher" "${NAME}"
  WriteRegStr HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr HKCU "${UNKEY}" "QuietUninstallString" '"$INSTDIR\uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1
  SectionGetSize 0 $0
  WriteRegDWORD HKCU "${UNKEY}" "EstimatedSize" $0

  ; WebView2 is part of Windows 11. Older systems may not have it.
  ReadRegStr $0 HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  ${If} $0 == ""
    ReadRegStr $0 HKCU "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  ${EndIf}
  ${If} $0 == ""
    MessageBox MB_YESNO|MB_ICONINFORMATION "One part of Windows is missing: Microsoft Edge WebView2. Open Microsoft's download page?" /SD IDNO IDNO +2
    ExecShell "open" "https://developer.microsoft.com/microsoft-edge/webview2/consumer/"
  ${EndIf}
SectionEnd

Section "Uninstall"
  Call un.CloseApp
  Delete "$SMPROGRAMS\${NAME}.lnk"
  Delete "$INSTDIR\plex-for-handhelds.exe"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\License.txt"
  Delete "$INSTDIR\Third-party notices.txt"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNKEY}"
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also remove your Plex sign-in, settings and paired phones from this device?" /SD IDNO IDNO keep
    RMDir /r "$LOCALAPPDATA\PlexForHandhelds"
  keep:
SectionEnd
