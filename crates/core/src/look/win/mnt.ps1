$path = $arg.Replace('/', '\').TrimEnd('\') + '\'; $letter = $path.Substring(0, 2)
part vol {
  if ($wmi) {
    $v = @(cim "SELECT Name,Label,FileSystem,Capacity,FreeSpace,BootVolume,SystemVolume,PageFilePresent,DirtyBitSet,BlockSize,Compressed,DriveType FROM Win32_Volume WHERE Name='$(wql $path)'")[0]
    if (!$v) { throw (New-Object IO.DriveNotFoundException "Không có ổ $path") }
    put $v.Capacity $v.FreeSpace $v.FileSystem $v.Label $v.BlockSize $v.BootVolume $v.SystemVolume $v.PageFilePresent $v.DirtyBitSet $v.Compressed $v.DriveType
  } else { $v = New-Object IO.DriveInfo $letter; put $v.TotalSize $v.TotalFreeSpace $v.DriveFormat $v.VolumeLabel 0 0 0 0 0 0 '' }
}
part disks { foreach ($p in cim 'SELECT * FROM Win32_LogicalDiskToPartition') { if ($p.Dependent.DeviceID -eq $letter) { put $p.Antecedent.DeviceID } } }
part models { foreach ($d in cim 'SELECT Index,Model,Size FROM Win32_DiskDrive') { put $d.Index $d.Model $d.Size } }
part shadows {
  $id = (cim "SELECT DeviceID FROM Win32_Volume WHERE Name='$(wql $path)'").DeviceID
  foreach ($s in cim 'SELECT * FROM Win32_ShadowStorage') { if ($s.Volume.DeviceID -eq $id) { put 'room' $s.UsedSpace $s.AllocatedSpace $s.MaxSpace } }
  foreach ($s in cim 'SELECT InstallDate,VolumeName FROM Win32_ShadowCopy') { if ($s.VolumeName -eq $id) { put 'copy' $s.InstallDate } }
}
# What Windows keeps for itself, and what piles up unseen. Counted by robocopy, which can list without copying and is quick at it.
part eats {
  foreach ($f in 'pagefile.sys', 'swapfile.sys', 'hiberfil.sys', 'Windows\MEMORY.DMP') { foreach ($x in $(try { (New-Object IO.DirectoryInfo (Split-Path "$path$f")).EnumerateFiles((Split-Path $f -Leaf)) } catch {})) { put 'f' $x.Length 1 $x.FullName } }
  foreach ($f in '$Recycle.Bin', 'Windows.old', 'Windows\Temp', 'Windows\SoftwareDistribution\Download', 'Windows\Minidump', 'Windows\Logs', 'Windows\System32\winevt\Logs', 'Windows\System32\LogFiles', 'inetpub\logs', 'ProgramData\Microsoft\Windows\WER') {
    if (!(Test-Path -LiteralPath "$path$f") -or $clock.ElapsedMilliseconds -gt 9000) { continue }
    $n = total (list "$path$f" '/NFL'); if ($n[1]) { put 'd' $n[1] $n[0] "$path$f" }
  }
}
