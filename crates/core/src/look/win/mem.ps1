part os { $o = cim 'SELECT TotalVisibleMemorySize,FreePhysicalMemory FROM Win32_OperatingSystem'; put $o.TotalVisibleMemorySize $o.FreePhysicalMemory }
# Free, standby (three queues), changed and not written yet, promised, how much may be promised, what the kernel holds on to, its file cache, its
# drivers and own code, and how many pages were read from and written to the paging file so far
function look {
  $m = tally 4 @(1676, 1682, 1680, 1684, 1678, 26, 30, 58, 66, 76, 74, 70, 822, 48)
  put $m[1] ($m[2] + $m[3] + $m[4]) $m[5] $m[6] $m[7] $m[8] $m[9] $m[10] ($m[11] + $m[12]) $m[13] $m[14] $tick $beat
}
part m1 { look }; $t = $clock.ElapsedMilliseconds
part page { foreach ($p in cim 'SELECT Name,AllocatedBaseSize,CurrentUsage,PeakUsage FROM Win32_PageFileUsage') { put $p.Name $p.AllocatedBaseSize $p.CurrentUsage $p.PeakUsage }; put 'auto' (cim 'SELECT AutomaticManagedPagefile FROM Win32_ComputerSystem').AutomaticManagedPagefile }
part chips { foreach ($c in cim 'SELECT DeviceLocator,Capacity,Speed,Manufacturer,PartNumber FROM Win32_PhysicalMemory') { put $c.DeviceLocator $c.Capacity $c.Speed $c.Manufacturer $c.PartNumber } }
processes; services
# What each keeps for itself alone
part own { foreach ($p in tally 230 @(784, 1478)) { if ($p[1]) { put $p[1] $p[2] } } }
part out { events 'System' "Provider[@Name='Microsoft-Windows-Resource-Exhaustion-Detector'] and EventID=2004 and TimeCreated[timediff(@SystemTime) <= 2592000000]" 20 '' 900 }
$gap = 700 - ($clock.ElapsedMilliseconds - $t); if ($gap -gt 0) { Start-Sleep -Milliseconds $gap }
part m2 { look }
if ($wmi) { users @(Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 60 | ForEach-Object { $_.Id }) }
