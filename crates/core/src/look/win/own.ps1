part all { $k = key 'SYSTEM\CurrentControlSet\Services'; foreach ($x in cim 'SELECT Name,DisplayName,State,StartMode,DelayedAutoStart,ProcessId,ExitCode,ServiceSpecificExitCode,StartName,PathName FROM Win32_Service') { $by = [int][bool]$k.OpenSubKey("$($x.Name)\TriggerInfo"); put $x.Name $x.State $x.StartMode $x.DelayedAutoStart $by $x.ProcessId (reason $x $by) $x.ServiceSpecificExitCode $x.StartName $x.PathName $x.DisplayName } }
processes
part listen { foreach ($c in tcp ' AND State=2') { put $c.State $c.LocalAddress $c.LocalPort $c.RemoteAddress $c.RemotePort $c.OwningProcess } }
