function look { foreach ($p in cim 'SELECT Name,PercentProcessorTime,PercentPrivilegedTime,PercentInterruptTime,PercentDPCTime,Timestamp_Sys100NS FROM Win32_PerfRawData_PerfOS_Processor') { put $p.Name $p.PercentProcessorTime $p.PercentPrivilegedTime $p.PercentInterruptTime $p.PercentDPCTime $p.Timestamp_Sys100NS } }
function used { put 'now' ([DateTime]::UtcNow.Ticks); foreach ($p in cim 'SELECT ProcessId,KernelModeTime,UserModeTime FROM Win32_Process') { put $p.ProcessId ($p.KernelModeTime + $p.UserModeTime) } }
function busy { $x = cim 'SELECT ProcessorQueueLength,ContextSwitchesPersec,Processes,Threads,Timestamp_PerfTime,Frequency_PerfTime FROM Win32_PerfRawData_PerfOS_System'; put $x.ProcessorQueueLength $x.ContextSwitchesPersec $x.Processes $x.Threads $x.Timestamp_PerfTime $x.Frequency_PerfTime }
part a1 { look }; part b1 { used }; part q1 { busy }; $t = $clock.ElapsedMilliseconds
part chip { foreach ($c in cim 'SELECT Name,NumberOfCores,NumberOfLogicalProcessors,MaxClockSpeed,CurrentClockSpeed,SocketDesignation,L3CacheSize FROM Win32_Processor') { put $c.Name $c.NumberOfCores $c.NumberOfLogicalProcessors $c.MaxClockSpeed $c.CurrentClockSpeed $c.SocketDesignation $c.L3CacheSize } }
part box { $c = cim 'SELECT Manufacturer,Model,HypervisorPresent FROM Win32_ComputerSystem'; put $c.Manufacturer $c.Model $c.HypervisorPresent }
part power { put (key 'SYSTEM\CurrentControlSet\Control\Power\User\PowerSchemes').GetValue('ActivePowerScheme') }
processes; services
$gap = 800 - ($clock.ElapsedMilliseconds - $t); if ($gap -gt 0) { Start-Sleep -Milliseconds $gap }
part a2 { look }; part b2 { used }; part q2 { busy }
$was = @{}; $most = @(); if ($wmi) { foreach ($p in cim 'SELECT ProcessId,KernelModeTime,UserModeTime FROM Win32_Process WHERE ProcessId<>0') { $most += [pscustomobject]@{ i = [int]$p.ProcessId; t = $p.KernelModeTime + $p.UserModeTime } } }
users @($most | Sort-Object t -Descending | Select-Object -First 40 | ForEach-Object { $_.i })
