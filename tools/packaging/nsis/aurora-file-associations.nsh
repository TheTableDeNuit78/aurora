; Aurora gives .m3u and .m3u8 back to the app that opened them before it.
;
; electron-builder's APP_ASSOCIATE (app-builder-lib FileAssociation.nsh) takes
; the extension's default class; its APP_UNASSOCIATE only deletes Aurora's own
; class. Measured on Hugo's PC on 3 Dec 2026 (an installer with another GUID,
; everything restored after): once Aurora was uninstalled, .m3u still pointed
; at "Aurora M3U Playlist", a class that no longer existed, and Windows asked
; again which app opens a playlist, while IPTVnator's class was still there.
;
; - customInit (.onInit, before anything is written) reads the class each
;   extension has, for the current user and for all users: the install mode
;   page may still change which of the two is used;
; - customInstall (after the association) keeps it in the extension's key, as
;   the value "AuroraPrevious", unless it already is Aurora's own class (an
;   update, or a reinstall): then the one kept by the first install stays;
; - customUnInstall gives it back on a real uninstall, never during an update
;   (the old version's uninstaller runs then, and the new version associates
;   again right after), and only while the extension is still Aurora's (a
;   choice made since in Windows stays).
;
; ASCII only: makensis reads this file without a byte order mark.

!ifndef BUILD_UNINSTALLER
  Var auroraPreviousM3uUser
  Var auroraPreviousM3uAll
  Var auroraPreviousM3u8User
  Var auroraPreviousM3u8All
!endif

!macro auroraKeepPrevious EXT CLASS USER ALL
  ${if} $installMode == "all"
    StrCpy $R9 ${ALL}
  ${else}
    StrCpy $R9 ${USER}
  ${endIf}
  ${if} $R9 != "${CLASS}"
    WriteRegStr SHELL_CONTEXT "Software\Classes\.${EXT}" "AuroraPrevious" "$R9"
  ${endIf}
!macroend

!macro auroraGiveBack EXT CLASS
  ReadRegStr $R8 SHELL_CONTEXT "Software\Classes\.${EXT}" ""
  ${if} $R8 == "${CLASS}"
    ClearErrors
    ReadRegStr $R9 SHELL_CONTEXT "Software\Classes\.${EXT}" "AuroraPrevious"
    ${ifNot} ${Errors}
      ${if} $R9 == ""
        DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}" ""
      ${else}
        WriteRegStr SHELL_CONTEXT "Software\Classes\.${EXT}" "" "$R9"
      ${endIf}
    ${endIf}
  ${endIf}
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}" "AuroraPrevious"
!macroend

!macro customInit
  ReadRegStr $auroraPreviousM3uUser HKCU "Software\Classes\.m3u" ""
  ReadRegStr $auroraPreviousM3uAll HKLM "Software\Classes\.m3u" ""
  ReadRegStr $auroraPreviousM3u8User HKCU "Software\Classes\.m3u8" ""
  ReadRegStr $auroraPreviousM3u8All HKLM "Software\Classes\.m3u8" ""
!macroend

!macro customInstall
  Push $R9
  !insertmacro auroraKeepPrevious "m3u" "Aurora M3U Playlist" $auroraPreviousM3uUser $auroraPreviousM3uAll
  !insertmacro auroraKeepPrevious "m3u8" "Aurora M3U8 Playlist" $auroraPreviousM3u8User $auroraPreviousM3u8All
  Pop $R9
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    Push $R8
    Push $R9
    !insertmacro auroraGiveBack "m3u" "Aurora M3U Playlist"
    !insertmacro auroraGiveBack "m3u8" "Aurora M3U8 Playlist"
    Pop $R9
    Pop $R8
  ${endIf}
!macroend
