# One topic at a time, as lines that say the same thing the same way on every machine
function values([string]$path, [string[]]$only) { $k = key $path; if ($k) { foreach ($n in $k.GetValueNames()) { if (!$only -or $n -in $only) { $v = $k.GetValue($n); put "$path\$n" $(if ($v -is [byte[]]) { [BitConverter]::ToString($v).Replace('-', '') } elseif ($v -is [array]) { $v -join '; ' } else { "$v" }) } } } }
function under([string]$path) { values $path; $k = key $path; if ($k) { foreach ($n in $k.GetSubKeyNames()) { under "$path\$n" } } }
$hash = New-Object Security.Cryptography.SHA256CryptoServiceProvider
function sums([string[]]$files) { foreach ($f in $files) { try { $i = New-Object IO.FileInfo $f; if ($i.Exists) { $s = ''; try { $r = New-Object IO.FileStream $f, 'Open', 'Read', 'ReadWrite, Delete'; try { $s = [BitConverter]::ToString($hash.ComputeHash($r)).Replace('-', '').ToLower() } finally { $r.Close() } } catch {}; put $i.Length $s $f } } catch {} } }
$sc = 'root/StandardCimv2'
switch ($arg) {
  'os' {
    part os {
      $v = key 'SOFTWARE\Microsoft\Windows NT\CurrentVersion'; put 'name' "$($v.GetValue('ProductName')) $($v.GetValue('DisplayVersion', $v.GetValue('ReleaseId')))"; put 'type' $v.GetValue('InstallationType')
      put 'build' "$($v.GetValue('CurrentMajorVersionNumber', 6)).$($v.GetValue('CurrentMinorVersionNumber', 3)).$($v.GetValue('CurrentBuildNumber')).$($v.GetValue('UBR'))"
      put 'zone' "$([TimeZoneInfo]::Local.Id) ($((Get-Date).ToString('zzz')))"; put 'language' "$((Get-Culture).Name), $([Globalization.CultureInfo]::InstalledUICulture.Name)"
      put 'net' (key 'SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full').GetValue('Release'); put 'powershell' $PSVersionTable.PSVersion; put 'power' (key 'SYSTEM\CurrentControlSet\Control\Power\User\PowerSchemes').GetValue('ActivePowerScheme')
      $c = cim 'SELECT Domain,DomainRole,Manufacturer,Model,AutomaticManagedPagefile FROM Win32_ComputerSystem'; put 'domain' $c.Domain; put 'role' $c.DomainRole; put 'model' "$($c.Manufacturer) $($c.Model)"
      put 'page' "$(if ($c.AutomaticManagedPagefile) { 'auto ' })$(@(cim 'SELECT Name,AllocatedBaseSize FROM Win32_PageFileUsage' | ForEach-Object { "$($_.Name)" }) -join ', ')"
      put 'time' "$((key 'SYSTEM\CurrentControlSet\Services\W32Time\Parameters').GetValue('Type')) $((key 'SYSTEM\CurrentControlSet\Services\W32Time\Parameters').GetValue('NtpServer'))"
      $w = key 'SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate'; if ($w) { put 'wsus' $w.GetValue('WUServer') }
    }
    part boot { foreach ($l in bcdedit /enum '{current}') { put $l } }
    part env { values 'SYSTEM\CurrentControlSet\Control\Session Manager\Environment' }
  }
  'hw' {
    part chip { foreach ($c in cim 'SELECT Name,NumberOfCores,NumberOfLogicalProcessors,MaxClockSpeed FROM Win32_Processor') { put $c.Name $c.NumberOfCores $c.NumberOfLogicalProcessors $c.MaxClockSpeed } }
    part box { $c = cim 'SELECT Manufacturer,Model,TotalPhysicalMemory FROM Win32_ComputerSystem'; put $c.Manufacturer $c.Model $c.TotalPhysicalMemory; $b = cim 'SELECT SMBIOSBIOSVersion FROM Win32_BIOS'; put $b.SMBIOSBIOSVersion }
    part disks { foreach ($d in cim 'SELECT Index,Model,Size,InterfaceType FROM Win32_DiskDrive') { put $d.Index $d.Size $d.InterfaceType $d.Model } }
    part vols { foreach ($v in cim 'SELECT Name,Label,FileSystem,Capacity,BlockSize,Compressed FROM Win32_Volume WHERE DriveType=3') { put $v.Name $v.Label $v.FileSystem $v.Capacity $v.BlockSize $v.Compressed } }
    part nics { foreach ($c in cim 'SELECT Name,InterfaceDescription,DriverProvider,DriverVersionString,ReceiveLinkSpeed,MtuSize FROM MSFT_NetAdapter' $sc) { put $c.Name $c.DriverProvider $c.DriverVersionString $c.ReceiveLinkSpeed $c.MtuSize $c.InterfaceDescription } }
  }
  'kernel' {
    # What decides how it speaks TLS, who may sign in and how, and how the network behaves
    part keys {
      under 'SYSTEM\CurrentControlSet\Control\SecurityProviders\SCHANNEL'; values 'SYSTEM\CurrentControlSet\Control\Lsa'; values 'SYSTEM\CurrentControlSet\Control\Lsa\MSV1_0'
      values 'SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System'; values 'SYSTEM\CurrentControlSet\Services\LanmanServer\Parameters'; values 'SYSTEM\CurrentControlSet\Services\LanmanWorkstation\Parameters'
      values 'SYSTEM\CurrentControlSet\Services\Tcpip\Parameters'; values 'SYSTEM\CurrentControlSet\Services\HTTP\Parameters'; values 'SYSTEM\CurrentControlSet\Control\Terminal Server' 'fDenyTSConnections', 'fSingleSessionPerUser'
      values 'SYSTEM\CurrentControlSet\Control\Terminal Server\WinStations\RDP-Tcp' 'PortNumber', 'UserAuthentication', 'SecurityLayer', 'MinEncryptionLevel'; values 'SYSTEM\CurrentControlSet\Control\FileSystem'; values 'SYSTEM\CurrentControlSet\Control\PriorityControl'
      foreach ($f in 'v4.0.30319', 'v2.0.50727') { foreach ($p in 'SOFTWARE\Microsoft', 'SOFTWARE\WOW6432Node\Microsoft') { values "$p\.NETFramework\$f" 'SchUseStrongCrypto', 'SystemDefaultTlsVersions' } }
    }
    part mods { foreach ($d in cim "SELECT Name,PathName,DisplayName FROM Win32_SystemDriver WHERE State='Running'") { put $d.Name $d.PathName $d.DisplayName } }
  }
  'pkgs' {
    part programs { foreach ($r in 'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall', 'SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall') { $k = key $r; if ($k) { foreach ($n in $k.GetSubKeyNames()) { $x = $k.OpenSubKey($n); if ($x.GetValue('DisplayName') -and !$x.GetValue('SystemComponent') -and !$x.GetValue('ParentKeyName')) { put $x.GetValue('DisplayName') $x.GetValue('DisplayVersion') $x.GetValue('Publisher') } } } } }
    part fixes { foreach ($h in cim 'SELECT HotFixID,Description FROM Win32_QuickFixEngineering') { put $h.HotFixID $h.Description } }
    part roles { $k = key 'SOFTWARE\Microsoft\ServerManager\ServicingStorage\ServerComponentCache'; if ($k) { foreach ($n in $k.GetSubKeyNames()) { if ($k.OpenSubKey($n).GetValue('InstallState') -eq 1) { put $n } } } }
  }
  'units' { part all { $k = key 'SYSTEM\CurrentControlSet\Services'; foreach ($x in cim 'SELECT Name,DisplayName,State,StartMode,DelayedAutoStart,ProcessId,ExitCode,ServiceSpecificExitCode,StartName,PathName FROM Win32_Service') { $by = [int][bool]$k.OpenSubKey("$($x.Name)\TriggerInfo"); put $x.Name $x.State $x.StartMode $x.DelayedAutoStart $by $x.ProcessId (reason $x $by) $x.ServiceSpecificExitCode $x.StartName $x.PathName $x.DisplayName } } }
  'cron' {
    part tasks {
      $s = New-Object -ComObject Schedule.Service; $s.Connect(); $todo = New-Object Collections.Stack; $todo.Push($s.GetFolder('\'))
      while ($todo.Count) {
        $f = $todo.Pop()
        foreach ($t in $f.GetTasks(1)) {
          $d = $t.Definition; $do = @($d.Actions | ForEach-Object { if ($_.Type -eq 0) { "$($_.Path) $($_.Arguments)".Trim() } elseif ($_.Type -eq 5) { "COM $($_.ClassId)" } else { "loại $($_.Type)" } }) -join '; '
          $on = @($d.Triggers | ForEach-Object { "$($_.Type),$($_.StartBoundary),$($_.Repetition.Interval),$($_.DaysOfWeek),$($_.DaysInterval),$($_.Enabled)" }) -join ';'
          put $t.Path $t.State $t.Enabled '' $t.LastTaskResult '' 0 "$($d.Principal.UserId)$($d.Principal.GroupId)" $d.Principal.RunLevel $on $do
        }
        foreach ($g in $f.GetFolders(0)) { $todo.Push($g) }
      }
    }
    part start { foreach ($r in 'SOFTWARE\Microsoft\Windows\CurrentVersion\Run', 'SOFTWARE\Microsoft\Windows\CurrentVersion\RunOnce', 'SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run') { $k = key $r; if ($k) { foreach ($n in $k.GetValueNames()) { put $n $k.GetValue($n) "HKLM\$r" } } } }
  }
  'users' {
    part users { if ((cim 'SELECT DomainRole FROM Win32_ComputerSystem').DomainRole -ge 4) { put 'domain controller' } else { foreach ($u in Get-LocalUser) { put $u.Name $u.SID $u.Enabled '' '' $u.PasswordExpires $u.PasswordRequired $u.Description } } }
    part groups { foreach ($g in cim 'SELECT Name,SID FROM Win32_Group WHERE LocalAccount=True') { $in = $false; $who = @(); foreach ($l in net localgroup $g.Name) { if ($l -match '^-{20,}') { $in = $true } elseif ($in -and $l.Trim()) { $who += $l.Trim() } }; foreach ($w in $who | Select-Object -SkipLast 1) { put $g.SID $g.Name $w } } }
    part keys { foreach ($f in @("$env:ProgramData\ssh\administrators_authorized_keys") + @([IO.Directory]::GetDirectories((Split-Path $env:PUBLIC)) | ForEach-Object { "$_\.ssh\authorized_keys" })) { if (Test-Path -LiteralPath $f) { foreach ($l in ssh-keygen -lf $f) { put $f $l } } } }
  }
  'ssh' {
    part eff { foreach ($l in & "$env:windir\System32\OpenSSH\sshd.exe" -T) { put $l } }
    part file { foreach ($l in [IO.File]::ReadAllLines("$env:ProgramData\ssh\sshd_config")) { put $l } }
    part host { foreach ($f in [IO.Directory]::GetFiles("$env:ProgramData\ssh", 'ssh_host_*_key.pub')) { put $f (ssh-keygen -lf $f) } }
  }
  'net' {
    part addr { foreach ($n in [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) { $i = $n.GetIPProperties(); $m = ''; try { $m = $i.GetIPv4Properties().Mtu } catch {}; put $n.Name "$($n.OperationalStatus)" $m (@($i.UnicastAddresses | ForEach-Object { "$("$($_.Address)".Split('%')[0])/$($_.PrefixLength)" }) -join ' ') (@($i.DnsAddresses | ForEach-Object { "$_".Split('%')[0] }) -join ' ') "$($n.NetworkInterfaceType)" } }
    part routes { foreach ($r in cim 'SELECT DestinationPrefix,NextHop,RouteMetric,InterfaceMetric,InterfaceAlias FROM MSFT_NetRoute' $sc) { put $r.DestinationPrefix $r.NextHop ($r.RouteMetric + $r.InterfaceMetric) $r.InterfaceAlias } }
    part name { $k = key 'SYSTEM\CurrentControlSet\Services\Tcpip\Parameters'; put 'search' $k.GetValue('SearchList'); put 'domain' $k.GetValue('Domain'); put 'forward' $k.GetValue('IPEnableRouter') }
    part hosts { foreach ($l in [IO.File]::ReadAllLines("$env:windir\System32\drivers\etc\hosts")) { put $l } }
    part proxy { foreach ($l in netsh winhttp show proxy) { put $l } }
  }
  'fw' {
    part fw {
      $f = New-Object -ComObject HNetCfg.FwPolicy2; put 'now' $f.CurrentProfileTypes
      foreach ($p in 1, 2, 4) { put 'profile' $p $f.FirewallEnabled($p) $f.DefaultInboundAction($p) $f.DefaultOutboundAction($p) $f.BlockAllInboundTraffic($p) }
      foreach ($r in $f.Rules) { put 'rule' $r.Direction $r.Action $r.Profiles $r.Protocol $r.LocalPorts $r.RemotePorts $r.RemoteAddresses $r.ApplicationName $r.serviceName $r.Grouping $r.Name $r.Enabled }
    }
  }
}
