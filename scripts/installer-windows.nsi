; EchoFlow Standalone Windows Installer (NSIS)
; Pré-requisito de build: executar `npm run bundle` (com runtime\node.exe embutido em artifacts\dist-bundle)
; Compilar com: makensis /DVERSION=0.2.0 scripts\installer-windows.nsi

!ifndef VERSION
  !define VERSION "0.2.0"
!endif
!ifndef BUNDLE_DIR
  !define BUNDLE_DIR "..\artifacts\dist-bundle"
!endif

Name "EchoFlow ${VERSION}"
OutFile "..\artifacts\EchoFlow-Setup-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\EchoFlow"
RequestExecutionLevel user

Page directory
Page instfiles

Section "EchoFlow" SecMain
  SetOutPath "$INSTDIR"
  File /r "${BUNDLE_DIR}\*.*"

  CreateDirectory "$SMPROGRAMS\EchoFlow"
  IfFileExists "$INSTDIR\EchoFlow.vbs" 0 +3
    CreateShortcut "$SMPROGRAMS\EchoFlow\EchoFlow.lnk" "$SYSDIR\wscript.exe" '"$INSTDIR\EchoFlow.vbs"' "$INSTDIR\EchoFlow.cmd" 0
    Goto +2
  CreateShortcut "$SMPROGRAMS\EchoFlow\EchoFlow.lnk" "$INSTDIR\EchoFlow.cmd" "" "$INSTDIR\EchoFlow.cmd" 0

  CreateShortcut "$SMPROGRAMS\EchoFlow\Desinstalar EchoFlow.lnk" "$INSTDIR\Uninstall.exe"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
SectionEnd

Section "Uninstall"
  Delete "$SMPROGRAMS\EchoFlow\EchoFlow.lnk"
  Delete "$SMPROGRAMS\EchoFlow\Desinstalar EchoFlow.lnk"
  RMDir "$SMPROGRAMS\EchoFlow"
  RMDir /r "$INSTDIR"
SectionEnd
