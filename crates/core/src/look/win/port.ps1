# $proto, $port and $at (the address it listens on, or empty) come from outside
part listen { if ($proto -eq 'tcp') { foreach ($c in tcp " AND LocalPort=$port") { put $c.State $c.LocalAddress $c.LocalPort $c.RemoteAddress $c.RemotePort $c.OwningProcess (stamp $c.CreationTime) } } }
part udp { if ($proto -eq 'udp') { foreach ($c in cim "SELECT LocalAddress,LocalPort,OwningProcess FROM MSFT_NetUDPEndpoint WHERE LocalPort=$port" 'root/StandardCimv2') { put $c.LocalAddress $c.LocalPort $c.OwningProcess } } }
processes; services
part web { foreach ($l in netsh http show servicestate view=requestq) { put $l } }
# Rules that speak of this port, and those that speak of a program and leave the port open. Which of them fit the program is seen later.
part fw {
  $f = New-Object -ComObject HNetCfg.FwPolicy2; put 'now' $f.CurrentProfileTypes
  foreach ($p in 1, 2, 4) { put 'profile' $p $f.FirewallEnabled($p) $f.DefaultInboundAction($p) $f.BlockAllInboundTraffic($p) }
  $kind = if ($proto -eq 'tcp') { 6 } else { 17 }; $want = [int]$port
  foreach ($r in $f.Rules) {
    if (!$r.Enabled -or $r.Direction -ne 1 -or $r.Protocol -notin $kind, 256) { continue }
    $has = "$($r.LocalPorts)"; $fit = !$has -or $has -eq '*'
    if (!$fit) { foreach ($x in $has.Split(',')) { $a, $b = $x.Trim().Split('-'); if ($a -match '^\d+$' -and $want -ge [int]$a -and $want -le [int]$(if ($b) { $b } else { $a })) { $fit = $true } } }
    if ($fit) { put 'rule' $r.Action $r.Profiles $has $r.RemoteAddresses ([Environment]::ExpandEnvironmentVariables("$($r.ApplicationName)")) $r.serviceName $r.Name }
  }
}
if ($proto -eq 'tcp') {
  part tls {
    $c = New-Object Net.Sockets.TcpClient; $go = $c.BeginConnect($(if ($at) { $at } else { '127.0.0.1' }), [int]$port, $null, $null)
    if (!$go.AsyncWaitHandle.WaitOne(1500)) { $c.Close(); return }; $c.EndConnect($go); $c.SendTimeout = $c.ReceiveTimeout = 2000
    try {
      $s = New-Object Net.Security.SslStream $c.GetStream(), $false, { $true }; $s.AuthenticateAsClient([Net.Dns]::GetHostName())
      $x = New-Object Security.Cryptography.X509Certificates.X509Certificate2 $s.RemoteCertificate; $names = @($x.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.17' } | ForEach-Object { $_.Format($false) }) -join ', '
      put $x.Subject $x.Issuer $x.NotBefore $x.NotAfter "$($s.SslProtocol)" $names $x.Thumbprint
    } finally { $c.Close() }
  }
}
