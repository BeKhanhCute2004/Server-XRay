$no = [int]($arg -replace '\D')
# Bytes read and written, times read and written, idle time, how long a read and a write took with how often that was measured, the queue
function look { foreach ($p in tally 234 @(220, 222, 214, 216, 1482, 208, -208, 210, -210, 198)) { if ($p[0].Split(' ')[0] -eq "$no") { put $p[0] $p[1] $p[2] $p[3] $p[4] $p[5] $p[6] $p[7] $p[8] $p[9] $p[10] $when $beat } } }
part d1 { look }; $t = $clock.ElapsedMilliseconds; processes
part disk { $d = cim "SELECT Model,SerialNumber,Size,InterfaceType,MediaType,Status,FirmwareRevision,PNPDeviceID FROM Win32_DiskDrive WHERE Index=$no"; if (!$d) { throw (New-Object IO.FileNotFoundException 'không có ổ này') }; put $d.Model $d.SerialNumber $d.Size $d.InterfaceType $d.MediaType $d.Status $d.FirmwareRevision }
part health { foreach ($d in cim "SELECT FriendlyName,MediaType,BusType,HealthStatus,OperationalStatus,SpindleSpeed FROM MSFT_PhysicalDisk WHERE DeviceId='$no'" 'root/Microsoft/Windows/Storage' 15) { put $d.FriendlyName $d.MediaType $d.BusType $d.HealthStatus (@($d.OperationalStatus) -join ',') $d.SpindleSpeed } }
part wear { foreach ($d in cim "SELECT Temperature,Wear,PowerOnHours,ReadErrorsTotal,ReadErrorsUncorrected,WriteErrorsTotal,WriteErrorsUncorrected FROM MSFT_StorageReliabilityCounter WHERE DeviceId='$no'" 'root/Microsoft/Windows/Storage' 15) { put $d.Temperature $d.Wear $d.PowerOnHours $d.ReadErrorsTotal $d.ReadErrorsUncorrected $d.WriteErrorsTotal $d.WriteErrorsUncorrected } }
part parts { foreach ($p in cim "SELECT DeviceID,Type,Size,StartingOffset,BootPartition FROM Win32_DiskPartition WHERE DiskIndex=$no") { put $p.DeviceID $p.Type $p.Size $p.StartingOffset $p.BootPartition } }
part letters { foreach ($p in cim 'SELECT * FROM Win32_LogicalDiskToPartition') { put $p.Antecedent.DeviceID $p.Dependent.DeviceID } }
part vols { foreach ($v in cim 'SELECT Name,Label,FileSystem,Capacity,FreeSpace FROM Win32_Volume WHERE DriveType=3 OR DriveType=2') { put $v.Name $v.Label $v.FileSystem $v.Capacity $v.FreeSpace } }
part kernel { events 'System' "(Provider[@Name='disk' or @Name='Ntfs' or @Name='Microsoft-Windows-Ntfs' or @Name='volmgr' or @Name='volsnap' or @Name='partmgr' or @Name='storahci' or @Name='stornvme' or @Name='iaStorA' or @Name='mpio' or @Name='iScsiPrt' or @Name='Microsoft-Windows-StorPort' or @Name='Microsoft-Windows-WHEA-Logger']) and (Level=1 or Level=2 or Level=3) and TimeCreated[timediff(@SystemTime) <= 2592000000]" 120 }
$gap = 1000 - ($clock.ElapsedMilliseconds - $t); if ($gap -gt 0) { Start-Sleep -Milliseconds $gap }
part d2 { look }
part io { foreach ($p in cim 'SELECT ProcessId,ReadTransferCount,WriteTransferCount FROM Win32_Process') { put $p.ProcessId $p.ReadTransferCount $p.WriteTransferCount } }
part gap { put ($clock.ElapsedMilliseconds - $t) }; services
