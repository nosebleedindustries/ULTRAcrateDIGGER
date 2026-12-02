Unicode True
!include "MUI2.nsh"
!ifndef APP_DIR
  !error "APP_DIR is required"
!endif
!ifndef OUTPUT
  !error "OUTPUT is required"
!endif

Name "AUTO_CRATE DIGGER"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\AUTO_CRATE_DIGGER"
RequestExecutionLevel user
SetCompressor /SOLID zlib
CRCCheck force
ManifestSupportedOS Win10
!define MUI_ABORTWARNING
!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\AUTO_CRATE_DIGGER.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Abrir AUTO_CRATE DIGGER"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Spanish"

Section "AUTO_CRATE DIGGER" Main
  SetOutPath "$INSTDIR"
  File /r "${APP_DIR}\*.*"
  WriteUninstaller "$INSTDIR\Desinstalar AUTO_CRATE DIGGER.exe"
  CreateDirectory "$SMPROGRAMS\AUTO_CRATE DIGGER"
  CreateShortcut "$SMPROGRAMS\AUTO_CRATE DIGGER\AUTO_CRATE DIGGER.lnk" "$INSTDIR\AUTO_CRATE_DIGGER.exe"
  CreateShortcut "$DESKTOP\AUTO_CRATE DIGGER.lnk" "$INSTDIR\AUTO_CRATE_DIGGER.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\AUTO_CRATE_DIGGER" "DisplayName" "AUTO_CRATE DIGGER"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\AUTO_CRATE_DIGGER" "DisplayVersion" "1.0.0"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\AUTO_CRATE_DIGGER" "Publisher" "AUTO_CRATE DIGGER"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\AUTO_CRATE_DIGGER" "DisplayIcon" "$INSTDIR\AUTO_CRATE_DIGGER.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\AUTO_CRATE_DIGGER" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\AUTO_CRATE_DIGGER" "UninstallString" '"$INSTDIR\Desinstalar AUTO_CRATE DIGGER.exe"'
SectionEnd

Section "Uninstall"
  RMDir /r "$INSTDIR"
  RMDir /r "$SMPROGRAMS\AUTO_CRATE DIGGER"
  Delete "$DESKTOP\AUTO_CRATE DIGGER.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\AUTO_CRATE_DIGGER"
SectionEnd
