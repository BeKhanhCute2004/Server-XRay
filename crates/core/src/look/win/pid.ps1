$no = [int]$arg
part one {
  $p = cim "SELECT Name,ExecutablePath,CommandLine,CreationDate,ParentProcessId,SessionId,Priority,ThreadCount,HandleCount,WorkingSetSize,PeakWorkingSetSize,PrivatePageCount,PeakPageFileUsage,KernelModeTime,UserModeTime,ReadTransferCount,WriteTransferCount FROM Win32_Process WHERE ProcessId=$no"
  if (!$p) { throw (New-Object IO.FileNotFoundException "Không còn tiến trình $no") }
  $script:exe = $p.ExecutablePath
  foreach ($n in 'Name', 'ExecutablePath', 'CommandLine', 'ParentProcessId', 'SessionId', 'Priority', 'ThreadCount', 'HandleCount', 'WorkingSetSize', 'PeakWorkingSetSize', 'PrivatePageCount', 'PeakPageFileUsage', 'KernelModeTime', 'UserModeTime', 'ReadTransferCount', 'WriteTransferCount') { put "$n=$($p.$n)" }; put "CreationDate=$(stamp $p.CreationDate)"
  $w = cim "SELECT WorkingSetPrivate FROM Win32_PerfRawData_PerfProc_Process WHERE IDProcess=$no"; put "WorkingSetPrivate=$($w.WorkingSetPrivate)"
}
processes; services; users @($no)
part threads { foreach ($t in (Get-Process -Id $no).Threads) { put $t.Id "$($t.ThreadState)" $(if ("$($t.ThreadState)" -eq 'Wait') { "$($t.WaitReason)" }) ([long]$t.TotalProcessorTime.TotalMilliseconds) } }
part listen { foreach ($c in tcp " AND OwningProcess=$no") { put $c.State $c.LocalAddress $c.LocalPort $c.RemoteAddress $c.RemotePort $c.OwningProcess (stamp $c.CreationTime) } }
part udp { foreach ($c in cim "SELECT LocalAddress,LocalPort FROM MSFT_NetUDPEndpoint WHERE OwningProcess=$no" 'root/StandardCimv2') { put $c.LocalAddress $c.LocalPort $no } }
if ($exe) {
  part version { $v = [Diagnostics.FileVersionInfo]::GetVersionInfo($exe); put $v.FileDescription $v.CompanyName $v.ProductName $v.FileVersion $v.ProductVersion $v.OriginalFilename }
  part sign { $s = Get-AuthenticodeSignature -LiteralPath $exe; put "$($s.Status)" $s.SignerCertificate.Subject $s.SignerCertificate.NotAfter }
}
part libs { foreach ($m in (Get-Process -Id $no).Modules) { $v = if ($clock.ElapsedMilliseconds -lt 8000) { $m.FileVersionInfo }; put $m.FileName $v.CompanyName $v.FileVersion $m.ModuleMemorySize } }
