$q = wql $arg; $sc = 'root/StandardCimv2'
$card = [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() | Where-Object { $_.Name -eq $arg } | Select-Object -First 1
function count { $s = $card.GetIPStatistics(); put ([DateTime]::UtcNow.Ticks) $s.BytesReceived $s.BytesSent $s.UnicastPacketsReceived $s.UnicastPacketsSent $s.IncomingPacketsWithErrors $s.OutgoingPacketsWithErrors $s.IncomingPacketsDiscarded $s.OutgoingPacketsDiscarded }
part one {
  if (!$card) { throw (New-Object IO.FileNotFoundException "Không có card $arg") }
  $i = $card.GetIPProperties(); $script:own = @($i.UnicastAddresses | ForEach-Object { "$($_.Address)".Split('%')[0] })
  put "about=$($card.Description)"; put "state=$($card.OperationalStatus)"; put "speed=$($card.Speed)"; put "mac=$(($card.GetPhysicalAddress().GetAddressBytes() | ForEach-Object { $_.ToString('x2') }) -join ':')"
  foreach ($a in $i.UnicastAddresses) { put "addr=$("$($a.Address)".Split('%')[0])/$($a.PrefixLength)" }
  foreach ($a in $i.GatewayAddresses) { put "gate=$("$($a.Address)".Split('%')[0])" }; foreach ($a in $i.DnsAddresses) { put "dns=$("$a".Split('%')[0])" }
  put "suffix=$($i.DnsSuffix)"; try { $v = $i.GetIPv4Properties(); put "index=$($v.Index)"; put "mtu=$($v.Mtu)"; put "dhcp=$([int]$v.IsDhcpEnabled)" } catch {}
}
part c1 { count }; $t = $clock.ElapsedMilliseconds
part card { foreach ($c in cim "SELECT InterfaceDescription,DriverProvider,DriverVersionString,DriverDate,InterfaceAdminStatus,MediaConnectState,FullDuplex,Virtual,VlanID,MtuSize,PnPDeviceID FROM MSFT_NetAdapter WHERE Name='$q'" $sc) { put $c.DriverProvider $c.DriverVersionString $c.DriverDate $c.InterfaceAdminStatus $c.MediaConnectState $c.FullDuplex $c.Virtual $c.VlanID $c.MtuSize } }
part routes { foreach ($r in cim "SELECT DestinationPrefix,NextHop,RouteMetric,InterfaceMetric,InterfaceAlias FROM MSFT_NetRoute WHERE InterfaceAlias='$q'" $sc) { put $r.DestinationPrefix $r.NextHop ($r.RouteMetric + $r.InterfaceMetric) $r.InterfaceAlias } }
part neigh { foreach ($n in cim "SELECT IPAddress,LinkLayerAddress,State FROM MSFT_NetNeighbor WHERE InterfaceAlias='$q'" $sc) { put $n.IPAddress $n.LinkLayerAddress $n.State $arg } }
part listen { foreach ($c in tcp) { if ($c.State -eq 2 -or $c.LocalAddress -in $own) { put $c.State $c.LocalAddress $c.LocalPort $c.RemoteAddress $c.RemotePort $c.OwningProcess } } }
$gap = 800 - ($clock.ElapsedMilliseconds - $t); if ($gap -gt 0) { Start-Sleep -Milliseconds $gap }
part c2 { count }
