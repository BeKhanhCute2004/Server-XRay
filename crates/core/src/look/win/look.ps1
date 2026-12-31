# What every closer look starts with: who asks, the time over there, the script's own process, and what the machine is called
part who { put $(if ($adm) { 0 } else { 1 }); $t = Get-Date; put "$(stamp $t) $($t.ToString('zzz').Replace(':', ''))"; put $PID; put $env:COMPUTERNAME }
$OutputEncoding = New-Object Text.UTF8Encoding $false
$clock = [Diagnostics.Stopwatch]::StartNew()
function wql([string]$s) { $s.Replace('\', '\\').Replace("'", "\'") }
function name([string]$sid) { try { (New-Object Security.Principal.SecurityIdentifier $sid).Translate([Security.Principal.NTAccount]).Value } catch { $sid } }
# Events of one log, newest first: time, level, source, number, text. Finding the words for an event is the slow part, so that ends after a while.
function events([string]$log, [string]$only, [int]$max = 100, [string]$more = '', [int]$wide = 500) {
  $q = New-Object Diagnostics.Eventing.Reader.EventLogQuery $log, 'LogName', "*$(if ($only) { "[System[$only]]" })$more"; $q.ReverseDirection = $true
  $from = New-Object Diagnostics.Eventing.Reader.EventLogReader $q; $n = 0; $t = [Diagnostics.Stopwatch]::StartNew()
  try {
    while ($n -lt $max -and ($e = $from.ReadEvent())) {
      $n++; $say = if ($t.ElapsedMilliseconds -lt 2500) { try { $e.FormatDescription() } catch { '' } } else { '' }
      if (!$say) { $say = @($e.Properties | Select-Object -First 8 | ForEach-Object { "$($_.Value)" }) -join ' ' }; $say = $space.Replace("$say", ' ')
      put $e.TimeCreated $e.Level $e.ProviderName $e.Id $say.Substring(0, [Math]::Min($wide, $say.Length))
    }
  } finally { $from.Dispose() }
}
# The values of events, where text would not do: it is in the language of Windows, and finding its words is slow
function values([string]$log, [string]$only, [int]$max, [scriptblock]$row) {
  $q = New-Object Diagnostics.Eventing.Reader.EventLogQuery $log, 'LogName', "*[System[$only]]"; $q.ReverseDirection = $true
  $from = New-Object Diagnostics.Eventing.Reader.EventLogReader $q; $n = 0
  try { while ($n -lt $max -and ($e = $from.ReadEvent())) { $n++; & $row $e $e.Properties } } finally { $from.Dispose() }
}
# Every process: pid, parent, start, RAM, private memory, threads, handles, session, processor time, read, written, name, path, command line
function processes {
  part ps {
    if ($wmi) {
      foreach ($p in cim 'SELECT ProcessId,ParentProcessId,CreationDate,WorkingSetSize,PrivatePageCount,ThreadCount,HandleCount,SessionId,KernelModeTime,UserModeTime,ReadTransferCount,WriteTransferCount,Name,ExecutablePath,CommandLine FROM Win32_Process') {
        put $p.ProcessId $p.ParentProcessId $p.CreationDate $p.WorkingSetSize $p.PrivatePageCount $p.ThreadCount $p.HandleCount $p.SessionId ([long](($p.KernelModeTime + $p.UserModeTime) / 10000)) $p.ReadTransferCount $p.WriteTransferCount $p.Name $p.ExecutablePath $p.CommandLine
      }
    } else { foreach ($p in Get-Process) { put $p.Id 0 0 $p.WorkingSet64 $p.PrivateMemorySize64 $p.Threads.Count $p.HandleCount $p.SessionId 0 0 0 "$($p.ProcessName)$(if ($p.ProcessName -notin 'Idle', 'System', 'Registry', 'Secure System', 'Memory Compression') { '.exe' })" '' '' } }
  }
}
# Which services live in which process
function services { part sv { foreach ($x in cim 'SELECT ProcessId,Name,PathName,DisplayName FROM Win32_Service WHERE ProcessId<>0') { put $x.ProcessId $x.Name $x.PathName $x.DisplayName } } }
# Whose they are. Asking for one is quick, asking for all of them is not.
function users([int[]]$ids) { part us { if (!$adm) { throw (New-Object UnauthorizedAccessException 'Chỉ tài khoản trong nhóm Administrators xem được tiến trình của người khác') }; foreach ($p in Get-Process -Id $ids -IncludeUserName -ErrorAction SilentlyContinue) { put $p.Id $p.UserName } } }
# Who may do what with a file, a folder
function rights($i) {
  $by = [Security.Principal.SecurityIdentifier]; $s = $i.GetAccessControl('Access, Owner'); put 'owner' (name $s.GetOwner($by))
  foreach ($r in $s.GetAccessRules($true, $true, $by)) { put "$($r.AccessControlType)" (name $r.IdentityReference) ([int]$r.FileSystemRights) $r.IsInherited ([int]$r.InheritanceFlags) ([int]$r.PropagationFlags) "$($r.IdentityReference)" }
}
function tcp([string]$only) { cim "SELECT LocalAddress,LocalPort,RemoteAddress,RemotePort,State,OwningProcess,CreationTime FROM MSFT_NetTCPConnection WHERE State<>100$only" 'root/StandardCimv2' }
# robocopy is made for copying, but can also just list or add up: a hundred thousand files a second. It stays on this side of links and mounted
# folders, and passes by what is closed to this account.
function list([string]$path, [string]$more) {
  if (!(Test-Path -LiteralPath $path -PathType Container)) { throw (New-Object IO.DirectoryNotFoundException "Không có thư mục $path") }
  $i = New-Object Diagnostics.ProcessStartInfo 'robocopy.exe', "`"$($path.TrimEnd('\'))\.`" C:\x-ray-only-lists /L /S /XJ /R:0 /W:0 /NDL /NC /NJH /NP /BYTES /UNICODE $more"
  $i.UseShellExecute = $false; $i.RedirectStandardOutput = $true; [Diagnostics.Process]::Start($i)
}
# It puts the mark of UTF-16 in front of what is UTF-8, so nothing may be guessed from that.
function told($p) { New-Object IO.StreamReader $p.StandardOutput.BaseStream, (New-Object Text.UTF8Encoding $false), $false, 65536 }
# What it adds up at the end: files and bytes. The words in front depend on the language of Windows, the order does not.
function total($p) {
  $n = @(foreach ($l in (told $p).ReadToEnd().Split("`n")) { if ($l -match '^\s*[^:]+:\s+(\d+)\s+\d+\s+\d+\s+\d+\s+\d+\s+\d+') { [long]$Matches[1] } })
  if ($n.Count -ge 3) { $n[1]; $n[2] } else { 0L; 0L }
}
