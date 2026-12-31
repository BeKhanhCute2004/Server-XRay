part os { $o = cim 'SELECT TotalVisibleMemorySize,FreePhysicalMemory FROM Win32_OperatingSystem'; put $o.TotalVisibleMemorySize $o.FreePhysicalMemory }
function look { $m = cim 'SELECT FreeAndZeroPageListBytes,StandbyCacheNormalPriorityBytes,StandbyCacheReserveBytes,StandbyCacheCoreBytes,ModifiedPageListBytes,CommittedBytes,CommitLimit,PoolNonpagedBytes,PoolPagedResidentBytes,SystemCacheResidentBytes,SystemDriverResidentBytes,SystemCodeResidentBytes,PagesInputPersec,PagesOutputPersec,Timestamp_PerfTime,Frequency_PerfTime FROM Win32_PerfRawData_PerfOS_Memory'
  put $m.FreeAndZeroPageListBytes ($m.StandbyCacheNormalPriorityBytes + $m.StandbyCacheReserveBytes + $m.StandbyCacheCoreBytes) $m.ModifiedPageListBytes $m.CommittedBytes $m.CommitLimit $m.PoolNonpagedBytes $m.PoolPagedResidentBytes $m.SystemCacheResidentBytes ($m.SystemDriverResidentBytes + $m.SystemCodeResidentBytes) $m.PagesInputPersec $m.PagesOutputPersec $m.Timestamp_PerfTime $m.Frequency_PerfTime }
part m1 { look }; $t = $clock.ElapsedMilliseconds
part page { foreach ($p in cim 'SELECT Name,AllocatedBaseSize,CurrentUsage,PeakUsage FROM Win32_PageFileUsage') { put $p.Name $p.AllocatedBaseSize $p.CurrentUsage $p.PeakUsage }; put 'auto' (cim 'SELECT AutomaticManagedPagefile FROM Win32_ComputerSystem').AutomaticManagedPagefile }
part chips { foreach ($c in cim 'SELECT DeviceLocator,Capacity,Speed,Manufacturer,PartNumber FROM Win32_PhysicalMemory') { put $c.DeviceLocator $c.Capacity $c.Speed $c.Manufacturer $c.PartNumber } }
processes; services
# What each keeps for itself alone. The first question for these numbers takes Windows a moment.
part own { foreach ($p in cim 'SELECT IDProcess,WorkingSetPrivate FROM Win32_PerfRawData_PerfProc_Process WHERE IDProcess<>0') { put $p.IDProcess $p.WorkingSetPrivate } }
part out { events 'System' "Provider[@Name='Microsoft-Windows-Resource-Exhaustion-Detector'] and EventID=2004 and TimeCreated[timediff(@SystemTime) <= 2592000000]" 20 '' 900 }
$gap = 700 - ($clock.ElapsedMilliseconds - $t); if ($gap -gt 0) { Start-Sleep -Milliseconds $gap }
part m2 { look }
if ($wmi) { users @(Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 60 | ForEach-Object { $_.Id }) }
