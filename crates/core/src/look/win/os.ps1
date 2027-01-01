$day = '(TimeCreated[timediff(@SystemTime) <= 86400000])'; $month = '(TimeCreated[timediff(@SystemTime) <= 2592000000])'
part os {
  $v = key 'SOFTWARE\Microsoft\Windows NT\CurrentVersion'
  put "name=$($v.GetValue('ProductName'))"; put "release=$($v.GetValue('DisplayVersion', $v.GetValue('ReleaseId')))"; put "type=$($v.GetValue('InstallationType'))"
  put "build=$($v.GetValue('CurrentMajorVersionNumber', 6)).$($v.GetValue('CurrentMinorVersionNumber', 3)).$($v.GetValue('CurrentBuildNumber')).$($v.GetValue('UBR'))"
  put "installed=$($v.GetValue('InstallDate'))"; put "zone=$([TimeZoneInfo]::Local.DisplayName)"; put "language=$((Get-Culture).Name)"
  $o = cim 'SELECT LastBootUpTime,OSArchitecture FROM Win32_OperatingSystem'; put "boot=$(stamp $o.LastBootUpTime)"; put "bits=$($o.OSArchitecture)"
  $c = cim 'SELECT Domain,DomainRole,Manufacturer,Model,HypervisorPresent FROM Win32_ComputerSystem'; put "domain=$($c.Domain)"; put "role=$($c.DomainRole)"; put "maker=$($c.Manufacturer)"; put "model=$($c.Model)"
  put "serial=$((cim 'SELECT SerialNumber FROM Win32_BIOS').SerialNumber)"
}
part waits {
  foreach ($p in 'Component Based Servicing\RebootPending', 'WindowsUpdate\Auto Update\RebootRequired') { if (key "SOFTWARE\Microsoft\Windows\CurrentVersion\$p") { put $(if ($p -like 'W*') { 'update' } else { 'parts' }) } }
  foreach ($f in (key 'SYSTEM\CurrentControlSet\Control\Session Manager').GetValue('PendingFileRenameOperations')) { if ($f) { put 'file' ($f -replace '^[*!\\?]+', '') } }
}
part time { foreach ($l in w32tm /query /status) { put $l } }
part updates { $r = (New-Object -ComObject Microsoft.Update.AutoUpdate).Results; put $r.LastSearchSuccessDate $r.LastInstallationSuccessDate }
part fixes { foreach ($h in cim 'SELECT HotFixID,Description,InstalledOn,InstalledBy FROM Win32_QuickFixEngineering') { $d = $h.InstalledOn; if ($d -is [string]) { try { $d = [datetime]::Parse($d, [Globalization.CultureInfo]::InvariantCulture) } catch {} }; put $d $h.HotFixID $h.Description $h.InstalledBy } }
part programs {
  $v = [Microsoft.Win32.RegistryView]
  foreach ($r in 'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall', 'SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall') {
    $k = key $r; if (!$k) { continue }
    foreach ($n in $k.GetSubKeyNames()) { $x = $k.OpenSubKey($n); if ($x.GetValue('DisplayName') -and !$x.GetValue('SystemComponent') -and !$x.GetValue('ParentKeyName')) { put $x.GetValue('InstallDate') $x.GetValue('DisplayName') $x.GetValue('DisplayVersion') $x.GetValue('Publisher') $x.GetValue('EstimatedSize') } }
  }
}
part users {
  if ((cim 'SELECT DomainRole FROM Win32_ComputerSystem').DomainRole -ge 4) { put 'domain controller' } else {
    foreach ($u in Get-LocalUser) { put $u.Name $u.SID $u.Enabled $u.LastLogon $u.PasswordLastSet $u.PasswordExpires $u.PasswordRequired $u.Description }
  }
}
# Those whose members can do more than others
part groups {
  foreach ($id in 'S-1-5-32-544', 'S-1-5-32-555', 'S-1-5-32-580', 'S-1-5-32-551', 'S-1-5-32-578') {
    $name = (name $id).Split('\')[-1]; if ($name -eq $id) { continue }; $in = $false; $who = @()
    foreach ($l in net localgroup $name) { if ($l -match '^-{20,}') { $in = $true } elseif ($in -and $l.Trim()) { $who += $l.Trim() } }
    # The last line says that the command went well.
    foreach ($w in $who | Select-Object -SkipLast 1) { put $id $name $w }
  }
}
part now { foreach ($l in quser) { put $l } }
part ssh {
  $q = New-Object Diagnostics.Eventing.Reader.EventLogQuery 'OpenSSH/Operational', 'LogName', "*[System[EventID=4 and $month]]"; $q.ReverseDirection = $true; $from = New-Object Diagnostics.Eventing.Reader.EventLogReader $q; $n = 0
  while ($n -lt 3000 -and $clock.ElapsedMilliseconds -lt 9000 -and ($e = $from.ReadEvent())) { $l = "$($e.Properties[1].Value)"; if ($l -match '^(Accepted|Failed|Invalid user|Disconnected from|Connection (closed|reset))') { $n++; put $e.TimeCreated $e.ProcessId $l } }
}
# Somebody at the machine or over Remote Desktop. Windows itself signs in for its own windows as well.
part came {
  $q = New-Object Diagnostics.Eventing.Reader.EventLogQuery 'Security', 'LogName', "*[System[EventID=4624 and $month]][EventData[Data[@Name='LogonType']='2' or Data[@Name='LogonType']='10' or Data[@Name='LogonType']='11']]"; $q.ReverseDirection = $true
  $from = New-Object Diagnostics.Eventing.Reader.EventLogReader $q; $n = 0
  while ($n -lt 60 -and $clock.ElapsedMilliseconds -lt 12000 -and ($e = $from.ReadEvent())) { $p = $e.Properties; if ("$($p[6].Value)" -notin 'Window Manager', 'Font Driver Host') { $n++; put $e.TimeCreated $p[8].Value "$($p[6].Value)\$($p[5].Value)" $p[18].Value } }
}
part failed {
  $q = New-Object Diagnostics.Eventing.Reader.EventLogQuery 'Security', 'LogName', "*[System[EventID=4625 and $day]]"; $q.ReverseDirection = $true
  $from = New-Object Diagnostics.Eventing.Reader.EventLogReader $q; $n = 0; $all = @{}
  while ($n -lt 5000 -and ($e = $from.ReadEvent())) { $n++; $p = $e.Properties; $k = "$($p[19].Value)`t$($p[5].Value)`t$($p[10].Value)"; $all[$k] = 1 + $all[$k] }
  foreach ($k in $all.Keys) { $f = $k.Split("`t"); put $all[$k] $f[0] $f[1] $f[2] }
}
part boots {
  $q = New-Object Diagnostics.Eventing.Reader.EventLogQuery 'System', 'LogName', "*[System[(EventID=1074 or EventID=6008 or EventID=41 or EventID=12 or EventID=1001) and (Provider[@Name='User32' or @Name='EventLog' or @Name='Microsoft-Windows-Kernel-Power' or @Name='Microsoft-Windows-Kernel-General' or @Name='Microsoft-Windows-WER-SystemErrorReporting'])]]"; $q.ReverseDirection = $true
  $from = New-Object Diagnostics.Eventing.Reader.EventLogReader $q; $n = 0
  while ($n -lt 40 -and ($e = $from.ReadEvent())) { $n++; put $e.TimeCreated $e.Id (@($e.Properties | ForEach-Object { $space.Replace("$($_.Value)", ' ') }) -join '|') }
}
# Files that decide how the machine behaves, where they changed lately
part files {
  $sys = "$env:windir\System32"; $since = [DateTime]::UtcNow.AddDays(-30); $n = 0
  $in = @("$sys\drivers\etc", "$sys\inetsrv\config", "$env:ProgramData\ssh", "$sys\GroupPolicy\Machine", "$env:windir\Microsoft.NET\Framework64\v4.0.30319\Config")
  foreach ($d in $in) { try { foreach ($f in (New-Object IO.DirectoryInfo $d).EnumerateFiles()) { if ($f.LastWriteTimeUtc -gt $since -and $f.Extension -notin '.pid', '.log') { put $f.LastWriteTimeUtc $f.FullName } } } catch {} }
  foreach ($r in "$env:SystemDrive\inetpub", "$sys\Tasks") { try { foreach ($f in (New-Object IO.DirectoryInfo $r).EnumerateFiles($(if ($r -like '*Tasks') { '*' } else { '*.config' }), 'AllDirectories')) { if ($f.LastWriteTimeUtc -gt $since -and ++$n -le 200 -and $f.FullName -notlike "$sys\Tasks\Microsoft\Windows\*") { put $f.LastWriteTimeUtc $f.FullName } } } catch {} }
}
# Services that were added, and people
part news { values 'System' "EventID=7045 and $month" 60 { param($e, $p) put $e.TimeCreated $p[0].Value $p[1].Value $p[4].Value } }
# Whom, which group, by whom. Every new account joins the group Users, which says nothing.
part people {
  values 'Security' "(EventID=4720 or EventID=4726 or EventID=4732 or EventID=4733 or EventID=4724) and $month" 90 {
    param($e, $p)
    if ($e.Id -notin 4732, 4733) { put $e.TimeCreated $e.Id $p[0].Value '' $p[4].Value } elseif ("$($p[4].Value)" -ne 'S-1-5-32-545') { put $e.TimeCreated $e.Id (name "$($p[1].Value)") $p[2].Value $p[6].Value }
  }
}
part units {
  $all = key 'SYSTEM\CurrentControlSet\Services'
  foreach ($x in cim "SELECT Name,DisplayName,State,StartMode,DelayedAutoStart,ExitCode,ServiceSpecificExitCode,PathName FROM Win32_Service WHERE StartMode='Auto' AND State<>'Running'") {
    $by = [int][bool]$all.OpenSubKey("$($x.Name)\TriggerInfo")
    put $x.Name $x.State $x.StartMode $x.DelayedAutoStart $by 0 (reason $x $by) $x.ServiceSpecificExitCode '' '' $x.DisplayName
  }
}
# Tasks other than the hundred and fifty that come with Windows
part tasks {
  $s = New-Object -ComObject Schedule.Service; $s.Connect(); $todo = New-Object Collections.Stack; $todo.Push($s.GetFolder('\'))
  while ($todo.Count) {
    $f = $todo.Pop(); if ($f.Path -eq '\Microsoft\Windows') { continue }
    foreach ($t in $f.GetTasks(1)) {
      $d = $t.Definition; $do = @($d.Actions | ForEach-Object { if ($_.Type -eq 0) { "$($_.Path) $($_.Arguments)".Trim() } elseif ($_.Type -eq 5) { "COM $($_.ClassId)" } else { "loại $($_.Type)" } }) -join '; '
      $on = @($d.Triggers | ForEach-Object { "$($_.Type),$($_.StartBoundary),$($_.Repetition.Interval),$($_.DaysOfWeek),$($_.DaysInterval),$($_.Enabled)" }) -join ';'
      put $t.Path $t.State $t.Enabled $t.LastRunTime $t.LastTaskResult $t.NextRunTime $t.NumberOfMissedRuns $d.Principal.UserId $d.Principal.RunLevel $on $do
    }
    foreach ($g in $f.GetFolders(0)) { $todo.Push($g) }
  }
}
part start {
  foreach ($r in 'SOFTWARE\Microsoft\Windows\CurrentVersion\Run', 'SOFTWARE\Microsoft\Windows\CurrentVersion\RunOnce', 'SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run') { $k = key $r; if ($k) { foreach ($n in $k.GetValueNames()) { put $n $k.GetValue($n) "HKLM\$r" } } }
  foreach ($x in (New-Object IO.DirectoryInfo "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\StartUp").EnumerateFiles()) { if ($x.Name -ne 'desktop.ini') { put $x.Name $x.FullName 'Startup' } }
}
part roles {
  $k = key 'SOFTWARE\Microsoft\ServerManager\ServicingStorage\ServerComponentCache'
  if ($k) { foreach ($n in $k.GetSubKeyNames()) { if ($k.OpenSubKey($n).GetValue('InstallState') -eq 1) { put $n } } }
}
part certs { foreach ($c in Get-ChildItem Cert:\LocalMachine\My) { put $c.NotAfter $c.Subject $c.Issuer $c.HasPrivateKey $c.Thumbprint $c.FriendlyName (@($c.DnsNameList | ForEach-Object { $_.Unicode }) -join ' ') } }
# Which of them stand behind a port of HTTP.sys: IIS, WinRM and others
part bound {
  foreach ($n in 'SslBindingInfo', 'SslSniBindingInfo') {
    $k = key "SYSTEM\CurrentControlSet\Services\HTTP\Parameters\$n"; if (!$k) { continue }
    foreach ($b in $k.GetSubKeyNames()) { $h = $k.OpenSubKey($b).GetValue('SslCertHash'); if ($h) { put $b ([BitConverter]::ToString($h).Replace('-', '')) } }
  }
}
part guard { $d = cim 'SELECT AntivirusEnabled,RealTimeProtectionEnabled,AntivirusSignatureLastUpdated,AMRunningMode FROM MSFT_MpComputerStatus' 'root/Microsoft/Windows/Defender'; put $d.AntivirusEnabled $d.RealTimeProtectionEnabled $d.AntivirusSignatureLastUpdated $d.AMRunningMode }
foreach ($log in 'System', 'Application') { part "log$log" { events $log "(Level=1 or Level=2) and $day" 200 } }
