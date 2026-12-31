# Around one command that changes something. $kind and $arg: what is meant, $verb: what is done to it, $guard: when the process began, $test: the command's own test
function state {
  $s = New-Object ServiceProcess.ServiceController $arg; $k = key "SYSTEM\CurrentControlSet\Services\$arg"; $q = cim "SELECT ExitCode,ServiceSpecificExitCode,ProcessId FROM Win32_Service WHERE Name='$(wql $arg)'"
  put "State=$($s.Status)"; put "Start=$($k.GetValue('Start'))"; put "ExitCode=$($q.ExitCode)"; put "ServiceSpecificExitCode=$($q.ServiceSpecificExitCode)"; put "ProcessId=$($q.ProcessId)"
}
function there { $p = Get-Process -Id $arg -ErrorAction SilentlyContinue; $p -and !$p.HasExited -and "$(stamp $p.StartTime)" -eq $guard }
# These hold up Windows itself: without any one of them it stops with a blue screen or starts anew.
$never = '^(Idle|System|Registry|Secure System|Memory Compression|smss|csrss|wininit|winlogon|services|lsass|lsaiso|svchost)$'
function main {
  if ($kind -eq 'pid') {
    if (!(there)) { part gone {}; return }
    if ((Get-Process -Id $arg).ProcessName -match $never) { part never {}; return }
  }
  if ($test -and (Test-Path -LiteralPath $test[0])) {
    $script:bad = $false
    part check { $ErrorActionPreference = 'Continue'; $say = @(& $test[0] $test[1..9] 2>&1); if ($LASTEXITCODE) { $script:bad = $true; foreach ($l in $say) { put "$l" }; throw "$(Split-Path $test[0] -Leaf): $LASTEXITCODE" } }
    if ($bad) { return }
  }
  $from = Get-Date; part run $do
  if ($kind -eq 'pid') { for ($i = 0; $i -lt 10 -and (there); $i++) { Start-Sleep -Milliseconds 200 }; part after { if (there) { put 'there' } }; return }
  # Something that starts well may still fall over right away.
  if ($verb -in 'start', 'restart') { Start-Sleep -Milliseconds 1200 }
  part after { state }
  part log {
    $name = "$((New-Object ServiceProcess.ServiceController $arg).DisplayName)".Replace("'", ''); $ago = 'TimeCreated[timediff(@SystemTime) <= 180000]'
    events 'System' "Provider[@Name='Service Control Manager'] and $ago" 15 "[EventData[Data='$name']]"
    $has = [Diagnostics.Eventing.Reader.EventLogSession]::GlobalSession.GetProviderNames()
    $by = @(@($arg, $name, $arg.Split('$')[0]) | Select-Object -Unique | Where-Object { $has -contains $_ } | ForEach-Object { "@Name='$($_.Replace("'", ''))'" }); if ($by) { events 'Application' "Provider[$($by -join ' or ')] and $ago" 25 }
  }
}
main
