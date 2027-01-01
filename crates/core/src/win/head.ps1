# server-xray: read-only. Sent over stdin, never written to disk on the server.
# Every section is framed as: @@$K <name> / lines, fields parted by tabs / @@$E <name> <code>
$ProgressPreference = 'SilentlyContinue'; $WarningPreference = 'SilentlyContinue'; $ErrorActionPreference = 'Stop'
$own = [Diagnostics.Process]::GetCurrentProcess()
# Windows lets a command run on after the line is cut, so this one ends itself when its time is up.
$bell = New-Object Threading.CancellationTokenSource ($W * 1000); $null = $bell.Token.Register([Delegate]::CreateDelegate([Action], $own, 'Kill'))
$wire = New-Object IO.StreamWriter ([Console]::OpenStandardOutput()), (New-Object Text.UTF8Encoding $false), 65536
$space = [regex]'[\t\r\n]+'
$adm = (New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

# Seconds since 1970, in UTC
function stamp($t) { if ($t -is [datetime] -and $t.Year -gt 1601) { [long][Math]::Floor(($t.ToUniversalTime().Ticks - 621355968000000000) / 10000000) } else { 0 } }
# One line. Whatever would break it apart becomes a space.
function put {
  $a = New-Object string[] $args.Count
  for ($i = 0; $i -lt $a.Length; $i++) {
    $v = $args[$i]
    $a[$i] = if ($null -eq $v) { '' } elseif ($v -is [string]) { $space.Replace($v, ' ') } elseif ($v -is [bool]) { [string][int]$v } elseif ($v -is [datetime]) { [string](stamp $v) } else { $space.Replace([string]$v, ' ') }
  }
  $wire.Write([string]::Join("`t", $a)); $wire.Write("`n")
}
# What went wrong, in Windows' own words, and as a number: 13 not allowed, 127 not there, 124 no answer in time, 32 held by another program, 1 anything else
function wrong($e) {
  $x = $e.Exception.GetBaseException(); $t = $space.Replace($x.Message, ' ').Trim(); $n = $x.HResult; $c = "$($x.NativeErrorCode)$($x.StatusCode)"
  if ($t) { $wire.Write($t); $wire.Write("`n") }
  if ($x -is [UnauthorizedAccessException] -or $x -is [Security.SecurityException] -or $n -in -2147024891, -2147217405 -or $c -match '^5$|AccessDenied') { 13 }
  elseif ($e.FullyQualifiedErrorId -match '^CommandNotFound|PathNotFound' -or $n -in -2147217394, -2147217392, -2147221164, -2147024894 -or $c -match '^(2|3|1060)$|InvalidNamespace|InvalidClass|NotFound') { 127 }
  elseif ($n -in 262148, -2147209215 -or $t -match 'timed out|timeout' -or $x -is [TimeoutException]) { 124 } elseif ($n -in -2147024864, -2147024863) { 32 } else { 1 }
}
function part([string]$name, [scriptblock]$do) {
  $wire.Write("`n@@$K $name`n"); $code = 0
  try { $null = & $do } catch { $code = wrong $_ }
  $wire.Write("`n@@$E $name $code`n"); $wire.Flush()
}
# WMI. An account without rights waits five seconds for every single refusal, so it is asked for only once.
$wmi = $adm; if (!$wmi) { try { $null = Get-CimInstance -Query 'SELECT Name FROM Win32_ComputerSystem' -OperationTimeoutSec 1; $wmi = $true } catch {} }
function cim([string]$q, [string]$at = 'root/cimv2', [int]$s = 8) {
  if (!$wmi) { throw (New-Object UnauthorizedAccessException 'Windows chỉ cho tài khoản trong nhóm Administrators hỏi WMI') }
  Get-CimInstance -Namespace $at -Query $q -OperationTimeoutSec $s
}
# What Windows counts, straight from where it keeps it. $what is the number of the thing, $want are those of its counters; they are the same on
# every Windows. Through WMI the first question for these takes ten seconds and more on a machine that was just started. Each row is a name
# and then the values. The number of times that belongs to an average goes by the same number as the average, here with a minus in front.
function tally([int]$what, [int[]]$want) {
  # Taken inside the braces: what comes out of them would be a list of single bytes, and every look into that costs a copy of all of it.
  try { $b = [Microsoft.Win32.Registry]::PerformanceData.GetValue("$what") } catch [UnauthorizedAccessException] { throw (New-Object UnauthorizedAccessException 'Windows chỉ cho tài khoản trong nhóm Administrators hoặc Performance Monitor Users xem số đo này') }
  $o = [BitConverter]::ToInt32($b, 24); $k = [BitConverter]::ToInt32($b, 28)
  while ($k -gt 0 -and [BitConverter]::ToInt32($b, $o + 12) -ne $what) { $k--; $o += [BitConverter]::ToInt32($b, $o) }
  if ($k -le 0) { throw (New-Object IO.FileNotFoundException 'Bộ đếm này của Windows đang tắt') }
  $script:when = [BitConverter]::ToInt64($b, 72); $script:tick = [BitConverter]::ToInt64($b, 56); $script:beat = [BitConverter]::ToInt64($b, 64)
  $c = $o + [BitConverter]::ToInt32($b, $o + 8); $at = @{}
  for ($n = [BitConverter]::ToInt32($b, $o + 32); $n -gt 0; $n--) {
    $id = [BitConverter]::ToInt32($b, $c + 4); if ([BitConverter]::ToInt32($b, $c + 28) -eq 0x40030402) { $id = -$id }
    # A clock may follow under the same number as what it was read for: the first one is meant.
    if (!$at.ContainsKey($id)) { $at[$id] = [BitConverter]::ToInt32($b, $c + 36), ([BitConverter]::ToInt32($b, $c + 32) -eq 8) }; $c += [BitConverter]::ToInt32($b, $c)
  }
  # A thing there is only one of has no rows, just the values.
  $p = $o + [BitConverter]::ToInt32($b, $o + 4); $n = [BitConverter]::ToInt32($b, $o + 40); $one = $n -lt 0; if ($one) { $n = 1 }
  for (; $n -gt 0; $n--) {
    $who = ''; if (!$one) { $who = [Text.Encoding]::Unicode.GetString($b, $p + [BitConverter]::ToInt32($b, $p + 16), [BitConverter]::ToInt32($b, $p + 20)).TrimEnd([char]0); $p += [BitConverter]::ToInt32($b, $p) }
    , @($who; foreach ($id in $want) { $a = $at[$id]; if (!$a) { '' } elseif ($a[1]) { [BitConverter]::ToInt64($b, $p + $a[0]) } else { [BitConverter]::ToUInt32($b, $p + $a[0]) } })
    $p += [BitConverter]::ToInt32($b, $p)
  }
}
function key([string]$path) { [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey($path) }
# Whether the program of a service is still there. Without quotes a path may hold spaces, and Windows tries one piece after the other.
# Only on this machine's own drives: a dead share would hold everything up.
function there([string]$line) {
  $p = [Environment]::ExpandEnvironmentVariables($line).Trim(); if ($p -notmatch '^"?[a-z]:\\') { return $true }; if ($p[0] -eq '"') { return [IO.File]::Exists($p.Split('"')[1]) }
  $x = ''; foreach ($w in $p.Split(' ')) { $x = "$x $w".Trim(); if ([IO.File]::Exists($x) -or [IO.File]::Exists("$x.exe")) { return $true } }; $false
}
# Why a service is down. Windows keeps no number for one whose program is gone, it only writes that in its log. Nobody waits for one that starts
# late or when something calls for it ($by).
function reason($x, $by) { if ($x.ExitCode -in 0, 1077 -and $x.StartMode -eq 'Auto' -and $x.State -eq 'Stopped' -and !$x.DelayedAutoStart -and !$by -and !(there $x.PathName)) { 2 } else { $x.ExitCode } }
