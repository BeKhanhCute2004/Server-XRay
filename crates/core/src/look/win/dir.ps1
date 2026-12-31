$path = $arg.Replace('/', '\')
if ($path -eq '\') { part drives { foreach ($v in [IO.DriveInfo]::GetDrives()) { if ($v.IsReady) { put $v.Name $v.DriveFormat $v.TotalSize $v.TotalFreeSpace "$($v.DriveType)" $v.VolumeLabel } else { put $v.Name '' 0 0 "$($v.DriveType)" '' } } } } else {
  part self { $i = Get-Item -LiteralPath $path -Force; put $(if ($i.PSIsContainer) { 'dir' } else { 'file' }) ([int]$i.Attributes) $i.CreationTimeUtc $i.LastWriteTimeUtc $(if ($i.Attributes -band 1024) { "$($i.Target)" }) }
  part acl { rights (New-Object IO.DirectoryInfo $path) }
  part fs { $v = New-Object IO.DriveInfo $path.Substring(0, 1); put $v.Name $v.DriveFormat $v.TotalSize $v.TotalFreeSpace $v.AvailableFreeSpace }
  # kind, size, changed, attributes, name, where a link leads to
  part list {
    $n = 0
    foreach ($x in (New-Object IO.DirectoryInfo $path).EnumerateFileSystemInfos()) {
      if (++$n -gt 5000) { continue }
      $a = [int]$x.Attributes; put $(if ($a -band 16) { 'd' } else { 'f' }) $(if ($a -band 16) { 0 } else { $x.Length }) $x.LastWriteTimeUtc $a $x.Name $(if ($a -band 1024) { "$($x.Target)" })
    }
    if ($n -gt 5000) { put 'total' $n }
  }
}
