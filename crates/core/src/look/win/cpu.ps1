# Per processor: idle, in the kernel, in interrupts, in what interrupts left for later
function look { foreach ($p in tally 238 @(6, 144, 698, 696)) { put $p[0] $p[1] $p[2] $p[3] $p[4] $when } }
function used { put 'now' ([DateTime]::UtcNow.Ticks); foreach ($p in cim 'SELECT ProcessId,KernelModeTime,UserModeTime FROM Win32_Process') { put $p.ProcessId ($p.KernelModeTime + $p.UserModeTime) } }
# How many threads wait for a processor, switches from one to another, processes, threads
function busy { $x = tally 2 @(44, 146, 248, 250); put $x[1] $x[2] $x[3] $x[4] $tick $beat }
part a1 { look }; part b1 { used }; part q1 { busy }; $t = $clock.ElapsedMilliseconds
part chip { foreach ($c in cim 'SELECT Name,NumberOfCores,NumberOfLogicalProcessors,MaxClockSpeed,CurrentClockSpeed,SocketDesignation,L3CacheSize FROM Win32_Processor') { put $c.Name $c.NumberOfCores $c.NumberOfLogicalProcessors $c.MaxClockSpeed $c.CurrentClockSpeed $c.SocketDesignation $c.L3CacheSize } }
part box { $c = cim 'SELECT Manufacturer,Model,HypervisorPresent FROM Win32_ComputerSystem'; put $c.Manufacturer $c.Model $c.HypervisorPresent }
part power { put (key 'SYSTEM\CurrentControlSet\Control\Power\User\PowerSchemes').GetValue('ActivePowerScheme') }
processes; services
$gap = 800 - ($clock.ElapsedMilliseconds - $t); if ($gap -gt 0) { Start-Sleep -Milliseconds $gap }
part a2 { look }; part b2 { used }; part q2 { busy }
$was = @{}; $most = @(); if ($wmi) { foreach ($p in cim 'SELECT ProcessId,KernelModeTime,UserModeTime FROM Win32_Process WHERE ProcessId<>0') { $most += [pscustomobject]@{ i = [int]$p.ProcessId; t = $p.KernelModeTime + $p.UserModeTime } } }
users @($most | Sort-Object t -Descending | Select-Object -First 40 | ForEach-Object { $_.i })
