$sc = 'root/StandardCimv2'; $env = 'SYSTEM\CurrentControlSet\Services\Tcpip\Parameters'
part addr { foreach ($n in [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) { $i = $n.GetIPProperties(); put $n.Name "$($n.OperationalStatus)" "$($n.NetworkInterfaceType)" (@($i.UnicastAddresses | ForEach-Object { "$("$($_.Address)".Split('%')[0])/$($_.PrefixLength)" }) -join ' ') (@($i.GatewayAddresses | ForEach-Object { "$($_.Address)" }) -join ' ') (@($i.DnsAddresses | ForEach-Object { "$_".Split('%')[0] }) -join ' ') $n.Description } }
part name { $p = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties(); put $p.HostName $p.DomainName; $k = key $env; put $k.GetValue('SearchList') $k.GetValue('Domain') $k.GetValue('DhcpDomain') $k.GetValue('IPEnableRouter') }
part routes { foreach ($r in cim 'SELECT DestinationPrefix,NextHop,RouteMetric,InterfaceMetric,InterfaceAlias FROM MSFT_NetRoute' $sc) { put $r.DestinationPrefix $r.NextHop ($r.RouteMetric + $r.InterfaceMetric) $r.InterfaceAlias } }
part neigh { foreach ($n in cim 'SELECT IPAddress,LinkLayerAddress,State,InterfaceAlias FROM MSFT_NetNeighbor' $sc) { put $n.IPAddress $n.LinkLayerAddress $n.State $n.InterfaceAlias } }
part hosts { foreach ($l in [IO.File]::ReadAllLines("$env:windir\System32\drivers\etc\hosts")) { put $l } }
part place { foreach ($p in cim 'SELECT Name,InterfaceAlias,NetworkCategory,IPv4Connectivity FROM MSFT_NetConnectionProfile' $sc) { put $p.Name $p.InterfaceAlias $p.NetworkCategory $p.IPv4Connectivity } }
part fw {
  $f = New-Object -ComObject HNetCfg.FwPolicy2; put 'now' $f.CurrentProfileTypes
  foreach ($p in 1, 2, 4) { put 'profile' $p $f.FirewallEnabled($p) $f.DefaultInboundAction($p) $f.DefaultOutboundAction($p) $f.BlockAllInboundTraffic($p) }
  foreach ($r in $f.Rules) { if ($r.Enabled) { put 'rule' $r.Direction $r.Action $r.Profiles $r.Protocol $r.LocalPorts $r.RemotePorts $r.RemoteAddresses $r.ApplicationName $r.serviceName $r.Grouping $r.Name } }
}
part proxy { foreach ($l in netsh winhttp show proxy) { put $l } }
part listen { foreach ($c in tcp) { put $c.State $c.LocalAddress $c.LocalPort $c.RemoteAddress $c.RemotePort $c.OwningProcess } }
part count { foreach ($k in 'TCPv4', 'TCPv6') { $x = cim "SELECT SegmentsSentPersec,SegmentsRetransmittedPersec,ConnectionFailures,ConnectionsReset FROM Win32_PerfRawData_Tcpip_$k"; put $k $x.SegmentsSentPersec $x.SegmentsRetransmittedPersec $x.ConnectionFailures $x.ConnectionsReset } }
part shares { foreach ($s in cim 'SELECT Name,Path,Description,Type FROM Win32_Share') { put $s.Name $s.Path $s.Type $s.Description } }
part cache { $n = 0; foreach ($c in cim 'SELECT Entry,Data,Type,Status FROM MSFT_DNSClientCache' $sc) { if (++$n -le 200) { put $c.Entry $c.Data $c.Type $c.Status } } }
