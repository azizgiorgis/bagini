!macro customInstall
  ; Register Bagin for the current Windows user. Windows 11 still asks the
  ; user to choose it in Default apps; these keys make it discoverable there.
  WriteRegStr HKCU "Software\Classes\BaginURL" "" "Bagin Browser URL"
  WriteRegStr HKCU "Software\Classes\BaginURL" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\BaginURL\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\BaginURL\shell\open\command" "" "$\"$INSTDIR\${APP_EXECUTABLE_FILENAME}$\" $\"%1$\""

  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Bagin" "" "Bagin Browser"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Bagin\shell\open\command" "" "$\"$INSTDIR\${APP_EXECUTABLE_FILENAME}$\""
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Bagin\Capabilities" "ApplicationName" "Bagin Browser"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Bagin\Capabilities" "ApplicationDescription" "Yerel ve gizlilik odaklı masaüstü tarayıcısı"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Bagin\Capabilities" "ApplicationIcon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Bagin\Capabilities\URLAssociations" "http" "BaginURL"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Bagin\Capabilities\URLAssociations" "https" "BaginURL"
  WriteRegStr HKCU "Software\RegisteredApplications" "Bagin" "Software\Clients\StartMenuInternet\Bagin\Capabilities"
!macroend

!macro customUnInstall
  DeleteRegValue HKCU "Software\RegisteredApplications" "Bagin"
  DeleteRegKey HKCU "Software\Clients\StartMenuInternet\Bagin"
  DeleteRegKey HKCU "Software\Classes\BaginURL"
!macroend
