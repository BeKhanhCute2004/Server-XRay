$q = wql $arg
part show {
  $x = cim "SELECT Name,DisplayName,Description,State,Status,StartMode,DelayedAutoStart,ProcessId,ExitCode,ServiceSpecificExitCode,StartName,PathName,ServiceType,AcceptStop FROM Win32_Service WHERE Name='$q'"
  if (!$x) { throw (New-Object IO.FileNotFoundException "Không có service $arg") }
  $script:one = $x; foreach ($n in 'Name', 'DisplayName', 'Description', 'State', 'StartMode', 'DelayedAutoStart', 'ProcessId', 'ExitCode', 'ServiceSpecificExitCode', 'StartName', 'PathName', 'ServiceType', 'AcceptStop') { put "$n=$($x.$n)" }; if (!(there $x.PathName)) { put 'Gone=1' }
  $k = key "SYSTEM\CurrentControlSet\Services\$arg"; $v = $k.GetValue('FailureActions'); if ($v) { put "FailureActions=$([BitConverter]::ToString($v))" }
  put "FailureCommand=$($k.GetValue('FailureCommand'))"; put "Trigger=$([int][bool]$k.OpenSubKey('TriggerInfo'))"
  $d = $k.OpenSubKey('Parameters'); $d = if ($d) { $d.GetValue('ServiceDll') }; if (!$d) { $d = $k.GetValue('ServiceDll') }; put "ServiceDll=$d"
}
part ties {
  $s = try { Get-Service -Name $arg } catch { if ($adm) { throw }; throw (New-Object UnauthorizedAccessException 'Windows chỉ cho tài khoản trong nhóm Administrators hỏi về service') }
  foreach ($x in $s.ServicesDependedOn) { put 'needs' $x.Name "$($x.Status)" $x.DisplayName }; foreach ($x in $s.DependentServices) { put 'for' $x.Name "$($x.Status)" $x.DisplayName }
}
processes; services
part log {
  $name = "$($one.DisplayName)".Replace("'", ''); $ago = 'TimeCreated[timediff(@SystemTime) <= 2592000000]'
  if ($name) { events 'System' "Provider[@Name='Service Control Manager'] and $ago" 80 "[EventData[Data='$name']]" }
  $from = @($arg, $name, $arg.Split('$')[0]) | Select-Object -Unique; $has = [Diagnostics.Eventing.Reader.EventLogSession]::GlobalSession.GetProviderNames()
  $from = @($from | Where-Object { $has -contains $_ } | ForEach-Object { "@Name='$($_.Replace("'", ''))'" }); if ($from) { events 'Application' "Provider[$($from -join ' or ')] and $ago" 120 }
}
part listen { foreach ($c in tcp) { put $c.State $c.LocalAddress $c.LocalPort $c.RemoteAddress $c.RemotePort $c.OwningProcess (stamp $c.CreationTime) } }
part udp { foreach ($c in cim 'SELECT LocalAddress,LocalPort,OwningProcess FROM MSFT_NetUDPEndpoint' 'root/StandardCimv2') { put $c.LocalAddress $c.LocalPort $c.OwningProcess } }
part web { foreach ($l in netsh http show servicestate view=requestq) { put $l } }
$sys = "$env:windir\System32"
switch -Regex ($arg) {
  '^(W3SVC|WAS)$' {
    part sites {
      $x = ([xml][IO.File]::ReadAllText("$sys\inetsrv\config\applicationHost.config")).configuration.'system.applicationHost'
      foreach ($s in $x.sites.site) {
        put 'site' $s.name $s.id (@($s.bindings.binding | ForEach-Object { "$($_.protocol) $($_.bindingInformation)" }) -join ';') $s.serverAutoStart "$($s.logFile.directory)"
        foreach ($a in $s.application) { put 'app' $s.name $a.path "$($a.applicationPool)" ([Environment]::ExpandEnvironmentVariables("$(@($a.virtualDirectory | Where-Object { $_.path -eq '/' })[0].physicalPath)")) }
      }
      foreach ($p in $x.applicationPools.add) { put 'pool' $p.name "$($p.managedRuntimeVersion)" "$($p.processModel.identityType)" "$($p.processModel.userName)" }
      put 'default' "$($x.sites.applicationDefaults.applicationPool)" "$($x.sites.siteDefaults.logFile.directory)"
    }
    foreach ($w in 'site', 'apppool', 'wp') { part "now$w" { foreach ($l in & "$sys\inetsrv\appcmd.exe" list $w /xml) { put $l } } }
  }
  '^MSSQL(SERVER$|\$)' {
    part sql {
      $name = if ($arg -match '\$(.+)$') { $Matches[1] } else { 'MSSQLSERVER' }; $r = 'SOFTWARE\Microsoft\Microsoft SQL Server'; $id = (key "$r\Instance Names\SQL").GetValue($name)
      $k = key "$r\$id\Setup"; foreach ($n in 'Edition', 'Version', 'PatchLevel', 'SQLDataRoot', 'Collation') { put "$n=$($k.GetValue($n))" }
      $k = key "$r\$id\MSSQLServer"; put "LoginMode=$($k.GetValue('LoginMode'))"; put "Backup=$($k.GetValue('BackupDirectory'))"
      $t = $k.OpenSubKey('SuperSocketNetLib\Tcp\IPAll'); put "Port=$($t.GetValue('TcpPort'))"; put "Dynamic=$($t.GetValue('TcpDynamicPorts'))"
      $p = $k.OpenSubKey('Parameters'); foreach ($n in $p.GetValueNames()) { put "Arg=$($p.GetValue($n))"; if ($p.GetValue($n) -like '-e*') { $script:errors = $p.GetValue($n).Substring(2) } }
    }
    part sqllog { $f = New-Object IO.FileStream $errors, 'Open', 'Read', 'ReadWrite, Delete'; $n = [Math]::Min($f.Length, 120000); $null = $f.Seek(-$n, 'End'); $b = New-Object byte[] $n; $null = $f.Read($b, 0, $n); $f.Close(); $wire.Write([Text.Encoding]::Unicode.GetString($b, $n % 2, $n - $n % 2)) }
  }
  '^LanmanServer$' {
    part shares { foreach ($s in cim 'SELECT Name,Path,Description,CurrentUsers,EncryptData,Special FROM MSFT_SmbShare' 'root/Microsoft/Windows/SMB') { put $s.Name $s.Path $s.CurrentUsers $s.EncryptData $s.Special $s.Description } }
    part access { foreach ($a in cim 'SELECT Name,AccountName,AccessControlType,AccessRight FROM MSFT_SmbShareAccessControlEntry' 'root/Microsoft/Windows/SMB') { put $a.Name $a.AccountName $a.AccessControlType $a.AccessRight } }
    part guests { foreach ($s in cim 'SELECT ClientComputerName,ClientUserName,NumOpens,SecondsExists,SecondsIdle,Dialect FROM MSFT_SmbSession' 'root/Microsoft/Windows/SMB') { put $s.ClientComputerName $s.ClientUserName $s.NumOpens $s.SecondsExists $s.SecondsIdle $s.Dialect } }
    part opened { $n = 0; foreach ($s in cim 'SELECT ClientComputerName,ClientUserName,Path,Permissions FROM MSFT_SmbOpenFile' 'root/Microsoft/Windows/SMB') { if (++$n -le 300) { put $s.ClientComputerName $s.ClientUserName $s.Permissions $s.Path } } }
    part rules { $c = cim 'SELECT EnableSMB1Protocol,RequireSecuritySignature,EncryptData FROM MSFT_SmbServerConfiguration' 'root/Microsoft/Windows/SMB'; put $c.EnableSMB1Protocol $c.RequireSecuritySignature $c.EncryptData }
  }
  '^TermService$' {
    part now { foreach ($l in quser) { put $l } }
    part rdp { $k = key 'SYSTEM\CurrentControlSet\Control\Terminal Server'; put $k.GetValue('fDenyTSConnections') $k.GetValue('fSingleSessionPerUser'); $w = $k.OpenSubKey('WinStations\RDP-Tcp'); put $w.GetValue('PortNumber') $w.GetValue('UserAuthentication') $w.GetValue('SecurityLayer') $w.GetValue('MinEncryptionLevel') }
    part visits { values 'Microsoft-Windows-TerminalServices-LocalSessionManager/Operational' "(EventID=21 or EventID=23 or EventID=24 or EventID=25) and $('TimeCreated[timediff(@SystemTime) <= 2592000000]')" 80 { param($e, $p) put $e.TimeCreated $e.Id $p[0].Value $p[2].Value } }
  }
  '^vmms$' { part vms { foreach ($v in cim "SELECT Name,ElementName,EnabledState,HealthState,OnTimeInMilliseconds,TimeOfLastStateChange FROM Msvm_ComputerSystem WHERE Name<>'$env:COMPUTERNAME'" 'root/virtualization/v2') { put $v.ElementName $v.EnabledState $v.HealthState $v.OnTimeInMilliseconds $v.Name } } }
  '^WinDefend$' {
    part guard { $d = cim 'SELECT * FROM MSFT_MpComputerStatus' 'root/Microsoft/Windows/Defender'; put $d.AntivirusEnabled $d.RealTimeProtectionEnabled $d.AntivirusSignatureLastUpdated $d.QuickScanEndTime $d.FullScanEndTime $d.AMRunningMode $d.IsTamperProtected }
    part caught { events 'Microsoft-Windows-Windows Defender/Operational' '(EventID=1116 or EventID=1117 or EventID=5001 or EventID=5007 or EventID=2001)' 60 '' 700 }
  }
  '^docker$' { part boxes {
    $p = New-Object IO.Pipes.NamedPipeClientStream '.', 'docker_engine', 'InOut'
    # The door of a Docker that is down is not there. Looking for it until the time is up says nothing about how fast this server is.
    try { $p.Connect(1500) } catch [TimeoutException] { throw (New-Object IO.FileNotFoundException 'Docker không trả lời') }
    $b = [Text.Encoding]::ASCII.GetBytes("GET /containers/json?all=1 HTTP/1.0`r`nHost: d`r`n`r`n"); $p.Write($b, 0, $b.Length); $t = (New-Object IO.StreamReader $p).ReadToEnd(); $wire.Write($t.Substring($t.IndexOf("`r`n`r`n") + 4)); $p.Dispose()
  } }
  '^sshd$' { part ssh { events 'OpenSSH/Operational' '' 200 '' 300 }; part keys { foreach ($f in "$env:ProgramData\ssh\sshd_config", "$env:ProgramData\ssh\administrators_authorized_keys") { if (Test-Path -LiteralPath $f) { put $f } } } }
  '^DNS$' { part zones { foreach ($z in cim 'SELECT Name,ZoneType,DsIntegrated,Reverse,Paused,Shutdown FROM MicrosoftDNS_Zone' 'root/MicrosoftDNS') { put $z.Name $z.ZoneType $z.DsIntegrated $z.Reverse $z.Paused } } }
  '^Spooler$' { part printers { foreach ($p in cim 'SELECT Name,DriverName,PortName,Shared,PrinterStatus,Default FROM Win32_Printer') { put $p.Name $p.DriverName $p.PortName $p.Shared $p.PrinterStatus $p.Default } } }
  '^W32Time$' { part time { foreach ($l in w32tm /query /status) { put $l } } }
}
if ($one.ProcessId) { users @([int]$one.ProcessId) }
