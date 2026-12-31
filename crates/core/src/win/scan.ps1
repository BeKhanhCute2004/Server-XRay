# Counters are read at the start and again at the end; the difference is the current speed. The first time anybody asks, Windows takes long
# to get these numbers together, so that happens on the side.
$count = {
  $s = 8; $z = [char]9
  foreach ($n in [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) { if ("$($n.NetworkInterfaceType)" -ne 'Loopback') { $x = $n.GetIPStatistics(); "net$z$([DateTime]::UtcNow.Ticks)$z$($x.BytesReceived)$z$($x.BytesSent)$z$($n.Name)" } }
  foreach ($p in Get-CimInstance -Query 'SELECT ProcessId,KernelModeTime,UserModeTime FROM Win32_Process' -OperationTimeoutSec $s) { "proc$z$($p.ProcessId)$z$($p.KernelModeTime + $p.UserModeTime)" }
  "now$z$([DateTime]::UtcNow.Ticks)"
  foreach ($p in Get-CimInstance -Query 'SELECT Name,PercentProcessorTime,Timestamp_Sys100NS FROM Win32_PerfRawData_PerfOS_Processor' -OperationTimeoutSec $s) { "cpu$z$($p.Name)$z$($p.PercentProcessorTime)$z$($p.Timestamp_Sys100NS)" }
  foreach ($p in Get-CimInstance -Query 'SELECT Name,DiskReadBytesPersec,DiskWriteBytesPersec,PercentIdleTime,Timestamp_Sys100NS FROM Win32_PerfRawData_PerfDisk_PhysicalDisk' -OperationTimeoutSec $s) { "disk$z$($p.Name)$z$($p.DiskReadBytesPersec)$z$($p.DiskWriteBytesPersec)$z$($p.PercentIdleTime)$z$($p.Timestamp_Sys100NS)" }
}
if ($wmi) { $side = [PowerShell]::Create(); $null = $side.AddScript($count.ToString()); $first = $side.BeginInvoke() }

part host {
  $v = key 'SOFTWARE\Microsoft\Windows NT\CurrentVersion'; $now = Get-Date
  $boot = $now.AddSeconds(-[Diagnostics.Stopwatch]::GetTimestamp() / [Diagnostics.Stopwatch]::Frequency)
  if ($wmi) { $sys = cim 'SELECT LastBootUpTime,TotalVisibleMemorySize,FreePhysicalMemory,SizeStoredInPagingFiles FROM Win32_OperatingSystem'; $boot = $sys.LastBootUpTime }
  put 'system=Windows'
  put "hostname=$([Net.Dns]::GetHostName())"
  put "domain=$([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().DomainName)"
  put "kernel=$($v.GetValue('CurrentMajorVersionNumber', 6)).$($v.GetValue('CurrentMinorVersionNumber', 3)).$($v.GetValue('CurrentBuildNumber')).$($v.GetValue('UBR'))"
  put "name=$($v.GetValue('ProductName'))"; put "release=$($v.GetValue('DisplayVersion', $v.GetValue('ReleaseId')))"; put "type=$($v.GetValue('InstallationType'))"
  put "cores=$([Environment]::ProcessorCount)"; put "uptime=$([long]($now - $boot).TotalSeconds)"
  put "admin=$([int]$adm)"; put "pid=$PID"; put "visitor=$("$env:SSH_CONNECTION".Split(' ')[0])"
  put "now=$(stamp $now) $($now.ToString('zzz').Replace(':', ''))"
  if ($wmi) {
    put "mem=$($sys.TotalVisibleMemorySize) $($sys.FreePhysicalMemory)"
    foreach ($p in cim 'SELECT AllocatedBaseSize,CurrentUsage FROM Win32_PageFileUsage') { put "page=$($p.AllocatedBaseSize) $($p.CurrentUsage)" }
  } else { Add-Type -AssemblyName Microsoft.VisualBasic; $m = New-Object Microsoft.VisualBasic.Devices.ComputerInfo; put "mem=$([long]($m.TotalPhysicalMemory / 1KB)) $([long]($m.AvailablePhysicalMemory / 1KB))" }
  foreach ($p in 'Component Based Servicing\RebootPending', 'WindowsUpdate\Auto Update\RebootRequired') { if (key "SOFTWARE\Microsoft\Windows\CurrentVersion\$p") { put 'reboot=1' } }
}
part addr {
  foreach ($n in [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
    if ("$($n.NetworkInterfaceType)" -ne 'Loopback') { put $n.Name $n.Description "$($n.OperationalStatus)" $n.Speed (@($n.GetIPProperties().UnicastAddresses | ForEach-Object { "$($_.Address)".Split('%')[0] }) -join ' ') }
  }
}
part svc {
  if (!$wmi) { throw (New-Object UnauthorizedAccessException 'Windows chỉ cho tài khoản trong nhóm Administrators xem service nào đang chạy') }
  $all = key 'SYSTEM\CurrentControlSet\Services'
  foreach ($x in cim 'SELECT Name,DisplayName,State,StartMode,DelayedAutoStart,ProcessId,ExitCode,ServiceSpecificExitCode,StartName,PathName FROM Win32_Service') {
    $by = if ($x.StartMode -eq 'Auto' -and $x.State -ne 'Running') { [int][bool]$all.OpenSubKey("$($x.Name)\TriggerInfo") } else { 0 }
    put $x.Name $x.State $x.StartMode $x.DelayedAutoStart $by $x.ProcessId (reason $x ($x.DelayedAutoStart -or $by)) $x.ServiceSpecificExitCode $x.StartName $x.PathName $x.DisplayName
  }
}
part proc {
  if ($wmi) {
    $who = @{}; if ($adm) { foreach ($p in Get-Process -IncludeUserName) { $who[$p.Id] = $p.UserName } }
    foreach ($p in cim 'SELECT ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine,CreationDate,WorkingSetSize,PrivatePageCount,ThreadCount,HandleCount,SessionId FROM Win32_Process') {
      put $p.ProcessId $p.ParentProcessId $p.SessionId $p.ThreadCount $p.HandleCount ([long]($p.WorkingSetSize / 1KB)) ([long]($p.PrivatePageCount / 1KB)) $p.CreationDate $who[[int]$p.ProcessId] $p.Name $p.ExecutablePath $p.CommandLine
    }
  } else {
    foreach ($p in Get-Process) {
      $end = if ($p.ProcessName -in 'Idle', 'System', 'Registry', 'Secure System', 'Memory Compression') { '' } else { '.exe' }
      put $p.Id '' $p.SessionId $p.Threads.Count $p.HandleCount ([long]($p.WorkingSet64 / 1KB)) ([long]($p.PrivateMemorySize64 / 1KB)) '' '' "$($p.ProcessName)$end" '' ''
    }
  }
}
# State numbers as in the TCP standard for Windows: 2 listens, 3 calls, 5 open, 11 just closed
function tcp([string]$only) {
  if ($wmi) { cim "SELECT LocalAddress,LocalPort,RemoteAddress,RemotePort,State,OwningProcess FROM MSFT_NetTCPConnection WHERE State$only" 'root/StandardCimv2'; return }
  foreach ($l in $(netstat -ano -p TCP; netstat -ano -p TCPv6)) {
    $f = $l.Trim() -split '\s+'; if ($f.Count -lt 4 -or $f[0] -ne 'TCP') { continue }
    $a = $f[1].LastIndexOf(':'); $b = $f[2].LastIndexOf(':'); $t = $f[2].Substring($b + 1)
    $st = if ($t -eq '0') { 2 } elseif ("$($f[3])" -match 'TIME') { 11 } elseif ("$($f[3])" -match 'SYN_S') { 3 } else { 5 }
    @{ State = $st; LocalAddress = $f[1].Substring(0, $a).Trim('[]'); LocalPort = $f[1].Substring($a + 1); RemoteAddress = $f[2].Substring(0, $b).Trim('[]'); RemotePort = $t; OwningProcess = $f[-1] }
  }
}
$calls = @{}
# The ports of databases, which nobody wants to have open to the world
$risky = '3306', '5432', '6379', '27017', '9200', '11211', '2375'; $open = @{}
part conn {
  $n = 0
  foreach ($c in tcp '<>100') {
    if ($c.State -eq 3) { $calls.any = 1 }
    if ($c.State -eq 2 -and $c.LocalAddress -in '0.0.0.0', '::' -and "$($c.LocalPort)" -in $risky) { $open["$($c.LocalPort)"] = 1 }
    if ($c.State -ne 5 -or ++$n -le 5000) { put $c.State $c.LocalAddress $c.LocalPort $c.RemoteAddress $c.RemotePort $c.OwningProcess }
  }
  if ($n -gt 5000) { put 'total' $n }
}
part udp { foreach ($c in cim 'SELECT LocalAddress,LocalPort,OwningProcess FROM MSFT_NetUDPEndpoint' 'root/StandardCimv2') { put $c.LocalAddress $c.LocalPort $c.OwningProcess } }
# Open to the world is such a port only when the firewall lets the world in. Its rules come straight from where Windows keeps them; asking Windows for each takes far longer.
if ($open.Count) {
  part wall {
    $f = New-Object -ComObject HNetCfg.FwPolicy2; put 'now' $f.CurrentProfileTypes
    foreach ($p in 1, 2, 4) { put 'profile' $p $f.FirewallEnabled($p) $f.DefaultInboundAction($p) $f.BlockAllInboundTraffic($p) }
    foreach ($at in 'SYSTEM\CurrentControlSet\Services\SharedAccess\Parameters\FirewallPolicy\FirewallRules', 'SOFTWARE\Policies\Microsoft\WindowsFirewall\FirewallRules') {
      $k = key $at; if (!$k) { continue }
      foreach ($n in $k.GetValueNames()) {
        $r = "$($k.GetValue($n))"
        if (!$r.Contains('|Active=TRUE|') -or !$r.Contains('|Dir=In|') -or $r.Contains('|Name=@{') -or $r -match '\|Protocol=(?!6\|)') { continue }
        if ($r.Contains('|LPort=') -and !$r.Contains('|LPort2_10=') -and !@($open.Keys | Where-Object { $r.Contains("|LPort=$_|") }).Count) { continue }
        put 'rule' ([Environment]::ExpandEnvironmentVariables($r))
      }
    }
  }
}
# Web ports belong to the kernel; only it knows which programs stand behind them. A queue starts at the left edge, its programs and addresses follow.
part http {
  $q = @(); $urls = @()
  foreach ($l in @(netsh http show servicestate view=requestq) + 'end') {
    if ($l -match '^\S') { foreach ($u in $urls) { put $u ($q -join ' ') }; $q = @(); $urls = @() }
    elseif ($l -match '^\s+\S*:?\s*(\d+),.*\.exe\s*$') { $q += $Matches[1] } elseif ($l -match '^\s+(https?://\S+)') { $urls += $Matches[1] }
  }
}
part vol {
  if ($wmi) { foreach ($v in cim 'SELECT Name,DriveLetter,DriveType,Label,FileSystem,Capacity,FreeSpace,BootVolume,PageFilePresent FROM Win32_Volume WHERE DriveType=3 OR DriveType=2') { if ($v.Capacity) { put $v.Name $v.FileSystem $v.Capacity $v.FreeSpace $v.BootVolume $v.PageFilePresent $v.Label } } }
  else { foreach ($v in [IO.DriveInfo]::GetDrives()) { if ($v.IsReady -and "$($v.DriveType)" -in 'Fixed', 'Removable') { put $v.Name $v.DriveFormat $v.TotalSize $v.TotalFreeSpace 0 0 $v.VolumeLabel } } }
}
part drive { foreach ($d in cim 'SELECT Index,Model,Size,InterfaceType,Status FROM Win32_DiskDrive') { put $d.Index $d.Size $d.InterfaceType $d.Status $d.Model } }
part log {
  $n = 0; $t = [Diagnostics.Stopwatch]::StartNew()
  foreach ($name in 'System', 'Application') {
    $q = New-Object Diagnostics.Eventing.Reader.EventLogQuery $name, 'LogName', '*[System[(Level=1 or Level=2) and TimeCreated[timediff(@SystemTime) <= 86400000]]]'; $q.ReverseDirection = $true
    $from = New-Object Diagnostics.Eventing.Reader.EventLogReader $q; $m = 0
    while ($m -lt 150 -and ($e = $from.ReadEvent())) {
      $m++; $say = if ($t.ElapsedMilliseconds -lt 1500) { try { $e.FormatDescription() } catch { '' } } else { '' }
      if (!$say) { $say = @($e.Properties | Select-Object -First 6 | ForEach-Object { "$($_.Value)" }) -join ' ' }; $say = $space.Replace("$say", ' ')
      # Which service it is about, by the name it carries and not by a sentence in the language of this Windows
      $who = if ($e.ProviderName -eq 'Service Control Manager' -and $e.Properties.Count) { "$($e.Properties[0].Value)" } else { '' }
      put $e.TimeCreated $e.Level $name $e.ProviderName $e.Id $say.Substring(0, [Math]::Min(400, $say.Length)) $who
    }
  }
}
# A cheap fingerprint of what decides who may do what: size, time, owner and a checksum, never the contents. Then who belongs to the powerful groups.
part marks {
  $sum = New-Object Security.Cryptography.SHA256CryptoServiceProvider; $s = "$env:windir\System32"
  $list = @("$s\drivers\etc\hosts", "$env:ProgramData\ssh\sshd_config", "$env:ProgramData\ssh\administrators_authorized_keys", "$s\inetsrv\config\applicationHost.config")
  $list += @([IO.Directory]::GetDirectories((Split-Path $env:PUBLIC)) | ForEach-Object { "$_\.ssh\authorized_keys" })
  foreach ($f in $list) {
    try {
      $i = New-Object IO.FileInfo $f; if (!$i.Exists -or $i.Length -gt 4MB) { continue }; $o = ''; $k = ''
      try { $o = "$($i.GetAccessControl('Owner').GetOwner([Security.Principal.NTAccount]))" } catch {}
      try { $r = New-Object IO.FileStream $f, 'Open', 'Read', 'ReadWrite, Delete'; try { $k = [BitConverter]::ToUInt32($sum.ComputeHash($r), 0) } finally { $r.Close() } } catch {}
      put 'f' $i.LastWriteTimeUtc $i.Length $o $k $f
    } catch {}
  }
  $soft = foreach ($p in 'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall', 'SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall') { $r = key $p; if ($r) { foreach ($n in $r.GetSubKeyNames()) { $x = $r.OpenSubKey($n); if ($x.GetValue('DisplayName')) { "$($x.GetValue('DisplayName')) $($x.GetValue('DisplayVersion'))" } } } }
  put 'p' @($soft).Count ([BitConverter]::ToUInt32($sum.ComputeHash([Text.Encoding]::UTF8.GetBytes((@($soft | Sort-Object) -join "`n"))), 0))
  if ($wmi) {
    # On a domain controller this would be everybody in the domain.
    if ((cim 'SELECT DomainRole FROM Win32_ComputerSystem').DomainRole -lt 4) { foreach ($u in cim 'SELECT Name,SID,Disabled FROM Win32_UserAccount WHERE LocalAccount=True') { put 'u' $u.Name $u.SID $u.Disabled } }
  }
  foreach ($id in 'S-1-5-32-544', 'S-1-5-32-555', 'S-1-5-32-580') {
    $name = (New-Object Security.Principal.SecurityIdentifier $id).Translate([Security.Principal.NTAccount]).Value.Split('\')[-1]; $in = $false; $who = @()
    foreach ($l in net localgroup $name) { if ($l -match '^-{20,}') { $in = $true } elseif ($in -and $l.Trim()) { $who += $l.Trim() } }
    # The last line says that the command went well.
    put 'g' $name ((@($who | Select-Object -SkipLast 1)) -join ',')
  }
}
if ($wmi) {
  $was = @($side.EndInvoke($first)); part c1 { foreach ($l in $was) { $wire.Write("$l`n") } }
  $gap = 500 - ([DateTime]::UtcNow.Ticks - [long]("$(@($was) -match '^now')".Split([char]9)[1])) / 10000; if ($gap -gt 0) { Start-Sleep -Milliseconds $gap }
  part c2 { foreach ($l in . $count) { $wire.Write("$l`n") } }
  part ram { foreach ($m in cim 'SELECT FreeAndZeroPageListBytes,StandbyCacheNormalPriorityBytes,StandbyCacheReserveBytes,StandbyCacheCoreBytes,ModifiedPageListBytes,CommittedBytes,CommitLimit FROM Win32_PerfRawData_PerfOS_Memory') { put $m.FreeAndZeroPageListBytes ($m.StandbyCacheNormalPriorityBytes + $m.StandbyCacheReserveBytes + $m.StandbyCacheCoreBytes) $m.ModifiedPageListBytes $m.CommittedBytes $m.CommitLimit } }
}
# Whoever is called and has not answered by now, more than half a second later
if ($calls.any) { part wait { foreach ($c in tcp '=3') { if ($c.State -eq 3) { put $c.LocalAddress $c.LocalPort $c.RemoteAddress $c.RemotePort } } } }
part done {}
