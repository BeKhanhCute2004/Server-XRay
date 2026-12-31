$sc = 'root/StandardCimv2'; $month = 'TimeCreated[timediff(@SystemTime) <= 2592000000]'
part listen { foreach ($c in tcp) { if ($c.State -eq 2 -or "$($c.RemoteAddress)".Split('%')[0] -eq $arg) { put $c.State $c.LocalAddress $c.LocalPort $c.RemoteAddress $c.RemotePort $c.OwningProcess (stamp $c.CreationTime) } } }
processes; services
part web { foreach ($l in netsh http show servicestate view=requestq) { put $l } }
part neigh { foreach ($n in cim "SELECT IPAddress,LinkLayerAddress,State,InterfaceAlias FROM MSFT_NetNeighbor WHERE IPAddress='$arg'" $sc) { put $n.IPAddress $n.LinkLayerAddress $n.State $n.InterfaceAlias } }
part routes { foreach ($r in cim 'SELECT DestinationPrefix,NextHop,RouteMetric,InterfaceMetric,InterfaceAlias FROM MSFT_NetRoute' $sc) { put $r.DestinationPrefix $r.NextHop ($r.RouteMetric + $r.InterfaceMetric) $r.InterfaceAlias } }
part cache { foreach ($c in cim "SELECT Entry,Data FROM MSFT_DNSClientCache WHERE Data='$arg'" $sc) { put $c.Entry } }
part name { $w = [Net.Dns]::BeginGetHostEntry($arg, $null, $null); if ($w.AsyncWaitHandle.WaitOne(1200)) { put ([Net.Dns]::EndGetHostEntry($w)).HostName } }
# Who came from there: over Remote Desktop, a share, or SSH
part came {
  $q = New-Object Diagnostics.Eventing.Reader.EventLogQuery 'Security', 'LogName', "*[System[(EventID=4624 or EventID=4625) and $month]][EventData[Data[@Name='IpAddress']='$arg']]"; $q.ReverseDirection = $true
  $from = New-Object Diagnostics.Eventing.Reader.EventLogReader $q; $n = 0
  while ($n -lt 80 -and $clock.ElapsedMilliseconds -lt 9000 -and ($e = $from.ReadEvent())) { $n++; $p = $e.Properties; if ($e.Id -eq 4624) { put $e.TimeCreated 'ok' $p[8].Value "$($p[6].Value)\$($p[5].Value)" } else { put $e.TimeCreated 'no' $p[10].Value "$($p[6].Value)\$($p[5].Value)" } }
}
part ssh { $q = New-Object Diagnostics.Eventing.Reader.EventLogQuery 'OpenSSH/Operational', 'LogName', "*[System[$month]]"; $q.ReverseDirection = $true; $from = New-Object Diagnostics.Eventing.Reader.EventLogReader $q; $n = 0; $k = 0; while ($n -lt 100 -and ++$k -lt 4000 -and ($e = $from.ReadEvent())) { $l = "$($e.Properties[1].Value)"; if ($l.Contains($arg)) { $n++; put $e.TimeCreated $l } } }
part smb { foreach ($s in cim 'SELECT ClientComputerName,ClientUserName,NumOpens,SecondsExists FROM MSFT_SmbSession' 'root/Microsoft/Windows/SMB') { if ("$($s.ClientComputerName)".Trim('[]') -eq $arg) { put $s.ClientUserName $s.NumOpens $s.SecondsExists } } }
