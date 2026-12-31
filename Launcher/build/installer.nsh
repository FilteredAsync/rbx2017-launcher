; Extra steps for Radon Player's installer (electron-builder NSIS).
;
; Up to 2.2.0 this was the "RobloxClient Launcher". The .exe, the install folder
; and the folder in %APPDATA% keep that name (package.json executableName,
; main.js APP_DATA): updates, taskbar pins and firewall rules follow the .exe.
; An update renames the shortcuts itself (shortcutName).
;
; Installing a new version first removes the old one. Normally that deletes
; the whole install folder, which would lose each player's settings
; (config\client.json: server address and username), the download cache and
; the game files and Roblox Studio the launcher downloaded (Client\, Studio\),
; the game's own settings (profile\: sound, mouse, graphics, and Studio's), and
; offline play's server, places and saves (Offline\, offline-data\).
; On an update this keeps all of those (the full
; installer then lays its own client files over it); a real uninstall still
; removes everything. The install
; folder is always the launcher's own subfolder (the installer adds it to
; whatever folder is picked).
;
; It is the OLD version's uninstaller that runs during an update, with the list
; it was built with, and up to 1.26.1 that list had no profile\, Offline\ and
; offline-data\. So the installer also puts those three in config\update-keep
; just before that uninstaller runs (every version keeps config\) and back
; once the new files are there. An update that was cut off in between is put
; right when the launcher starts (cleanup.js restoreKept).
;
; The installer asks how to install: the launcher, or standalone, only Radon
; Player and Radon Studio in the Start menu (Launcher/installmode.js). That is
; kept in config\install.ini. Silent installs and updates never ask: they go by
; that file, and an update leaves the shortcuts as they are.
;
; A real uninstall also removes what the launcher kept outside its folder:
; its app data (%APPDATA%\RobloxClient Launcher, with launcher.log; done by
; "deleteAppDataOnUninstall" in package.json), its update downloads
; (%LOCALAPPDATA%\robloxclient-launcher-updater), and the logs and crash
; reports the 2017 game and Studio wrote to %LOCALAPPDATA%\Roblox\logs. That
; folder is shared with the real Roblox, so only the 2017 names go
; (log_<hex>_<n>.txt and "log_<hex> 0, 299, 0, <build>.*"; today's Roblox
; names its logs <version>_<time>_..._last.log). Keep in step with cleanup.js.

; electron-builder's hook for closing a running launcher is the last one before
; the old uninstaller. Defining it replaces its own steps, so those come first,
; with the two things it leaves out then (allowOnlyOneInstallerInstance.nsh).
!include "getProcessInfo.nsh"
Var pid

!ifndef STUDIO_LINK
  !define STUDIO_LINK "$SMPROGRAMS\Radon Studio.lnk"
!endif

!ifndef BUILD_UNINSTALLER
  Var keptIn
  Var installKind ; "launcher", "standalone", or nothing: not asked
  Var pickLauncher
  Var pickStandalone

  ; Pages and functions come here, after the page for the folder: before that
  ; the window's own macros are not there yet.
  !macro customPageAfterChangeDir
    !include "nsDialogs.nsh"
    Page custom installKindPage installKindLeave

    Function installKindPage
      ${If} ${isUpdated}
        Abort
      ${EndIf}
      ; Installed before: as it is now.
      ${If} $installKind == ""
        ReadINIStr $installKind "$INSTDIR\config\install.ini" "install" "mode"
      ${EndIf}
      ${If} $installKind == ""
        ReadINIStr $installKind "$INSTDIR\${APP_FILENAME}\config\install.ini" "install" "mode"
      ${EndIf}
      !insertmacro MUI_HEADER_TEXT "Choose what to install" "You can change this later in the settings."
      nsDialogs::Create 1018
      Pop $0
      ${If} $0 == "error"
        Abort
      ${EndIf}
      ${NSD_CreateRadioButton} 0 12u 100% 12u "Launcher"
      Pop $pickLauncher
      ${NSD_CreateLabel} 12u 26u 95% 20u "Games, friends, chat and your avatar in a window of its own."
      Pop $0
      ${NSD_CreateRadioButton} 0 54u 100% 12u "Standalone"
      Pop $pickStandalone
      ${NSD_CreateLabel} 12u 68u 95% 20u "Radon Player and Radon Studio in the Start menu. You play from the website."
      Pop $0
      ${If} $installKind == "standalone"
        ${NSD_Check} $pickStandalone
        ${NSD_SetFocus} $pickStandalone
      ${Else}
        ${NSD_Check} $pickLauncher
        ${NSD_SetFocus} $pickLauncher
      ${EndIf}
      nsDialogs::Show
    FunctionEnd

    Function installKindLeave
      ${NSD_GetState} $pickStandalone $0
      ${If} $0 == ${BST_CHECKED}
        StrCpy $installKind "standalone"
      ${Else}
        StrCpy $installKind "launcher"
      ${EndIf}
    FunctionEnd
  !macroend

  ; The shortcuts were just made as the launcher's.
  !macro standaloneShortcut LINK
    ${If} ${FileExists} "${LINK}"
      CreateShortCut "${LINK}" "$appExe" "--player" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
      WinShell::SetLnkAUMI "${LINK}" "${APP_ID}"
    ${EndIf}
  !macroend

  !macro applyInstallKind
    ${If} $installKind == ""
      ReadINIStr $installKind "$INSTDIR\config\install.ini" "install" "mode"
    ${Else}
      CreateDirectory "$INSTDIR\config"
      WriteINIStr "$INSTDIR\config\install.ini" "install" "mode" "$installKind"
    ${EndIf}
    ${If} $keepShortcuts == "false"
      ${If} $installKind == "standalone"
        !insertmacro standaloneShortcut "$newStartMenuLink"
        !insertmacro standaloneShortcut "$newDesktopLink"
        CreateShortCut "${STUDIO_LINK}" "$appExe" "--studio" "$INSTDIR\studio.ico" 0 "" "" "Make games with the 2017 Studio."
        WinShell::SetLnkAUMI "${STUDIO_LINK}" "${APP_ID}"
      ${Else}
        Delete "${STUDIO_LINK}"
      ${EndIf}
    ${EndIf}
    ClearErrors
  !macroend

  !macro keepOverUpdate NAME
    ${If} ${FileExists} "$R2\${NAME}\*.*"
      RMDir /r "$keptIn\${NAME}"
      CreateDirectory "$keptIn"
      ClearErrors
      Rename "$R2\${NAME}" "$keptIn\${NAME}"
    ${EndIf}
  !macroend

  !macro putBackAfterUpdate NAME
    ${If} ${FileExists} "$keptIn\${NAME}\*.*"
      ClearErrors
      ${IfNot} ${FileExists} "$INSTDIR\${NAME}\*.*"
        Rename "$keptIn\${NAME}" "$INSTDIR\${NAME}"
      ${EndIf}
      ; Something of it was in use and is still there, or it goes to another drive.
      ${If} ${FileExists} "$keptIn\${NAME}\*.*"
        CreateDirectory "$INSTDIR\${NAME}"
        CopyFiles /SILENT "$keptIn\${NAME}\*.*" "$INSTDIR\${NAME}"
      ${EndIf}
    ${EndIf}
  !macroend

  !macro customInstall
    !insertmacro putBackAfterUpdate "profile"
    !insertmacro putBackAfterUpdate "Offline"
    !insertmacro putBackAfterUpdate "offline-data"
    RMDir /r "$keptIn"
    ClearErrors
    !insertmacro applyInstallKind
  !macroend
!endif

!macro customCheckAppRunning
  !insertmacro IS_POWERSHELL_AVAILABLE
  !insertmacro _CHECK_APP_RUNNING
  !ifndef BUILD_UNINSTALLER
    ReadRegStr $R2 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${If} $R2 == ""
      StrCpy $R2 "$INSTDIR"
    ${EndIf}
    StrCpy $keptIn "$R2\config\update-keep"
    !insertmacro keepOverUpdate "profile"
    ${If} ${FileExists} "$R2\profile\*.*"
      ; Studio is open and holds files in it: at least the settings themselves.
      CreateDirectory "$keptIn\profile\AppData\Local\Roblox"
      CopyFiles /SILENT "$R2\profile\AppData\Local\Roblox\*.xml" "$keptIn\profile\AppData\Local\Roblox"
      ${If} ${FileExists} "$R2\profile\Documents\*.*"
        CopyFiles /SILENT "$R2\profile\Documents" "$keptIn\profile"
      ${EndIf}
    ${EndIf}
    !insertmacro keepOverUpdate "Offline"
    !insertmacro keepOverUpdate "offline-data"
    ClearErrors
  !endif
!macroend

!macro removeOld2017Logs DIR
  Delete "${DIR}\log_*_*.txt"
  Delete "${DIR}\log_* 0, 299, 0, *"
  Delete "${DIR}\log_* 0, 300, 0, *"
!macroend

!macro customUnInstall
  ${IfNot} ${isKeepShortcuts}
    WinShell::UninstShortcut "${STUDIO_LINK}"
    Delete "${STUDIO_LINK}"
  ${EndIf}
!macroend

!macro customRemoveFiles
  SetOutPath $TEMP
  ${if} ${isUpdated}
    FindFirst $R0 $R1 "$INSTDIR\*.*"
    ${DoUntil} $R1 == ""
      ${If} $R1 != "."
      ${AndIf} $R1 != ".."
      ${AndIf} $R1 != "config"
      ${AndIf} $R1 != "cache"
      ${AndIf} $R1 != "Client"
      ${AndIf} $R1 != "Studio"
      ${AndIf} $R1 != "profile"
      ${AndIf} $R1 != "Offline"
      ${AndIf} $R1 != "offline-data"
        ${If} ${FileExists} "$INSTDIR\$R1\*.*"
          RMDir /r "$INSTDIR\$R1"
        ${Else}
          Delete "$INSTDIR\$R1"
        ${EndIf}
      ${EndIf}
      FindNext $R0 $R1
    ${Loop}
    FindClose $R0
  ${else}
    RMDir /r $INSTDIR
    ; Per-user folders (the launcher installs per user).
    RMDir /r "$LOCALAPPDATA\robloxclient-launcher-updater"
    !insertmacro removeOld2017Logs "$LOCALAPPDATA\Roblox\logs"
    !insertmacro removeOld2017Logs "$LOCALAPPDATA\Roblox\logs\archive"
  ${endif}
!macroend
