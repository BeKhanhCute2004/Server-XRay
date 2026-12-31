$path = $arg.Replace('/', '\')
part self { $i = Get-Item -LiteralPath $path -Force; put $(if ($i.PSIsContainer) { 'dir' } else { 'file' }) ([int]$i.Attributes) $i.CreationTimeUtc $i.LastWriteTimeUtc $i.LastAccessTimeUtc $i.Length $(if ($i.Attributes -band 1024) { "$($i.Target)" }) }
part acl { rights (New-Object IO.FileInfo $path) }
# 64 KB from the place asked for, or the last page and what stands before it. Programs that write to the file right now are not in the way, nor this in theirs.
$file = $null
part body {
  $script:file = New-Object IO.FileStream $path, 'Open', 'Read', 'ReadWrite, Delete'; $n = $file.Length; $one = 65536
  $k = if ($page -eq 'end') { [Math]::Max(0, [Math]::Floor($n / $one) - 1) } else { [long]$page }; $at = [Math]::Min($k * $one, $n); if ($page -eq 'end') { $one = 131072 }
  $null = $file.Seek($at, 'Begin'); $b = New-Object byte[] $one; $m = 0; do { $r = $file.Read($b, $m, $one - $m); $m += $r } while ($r -and $m -lt $one)
  put $n $k $m; put ([Convert]::ToBase64String($b, 0, $m))
}
part sum { if ($file.Length -gt 64MB) { throw 'big' }; $null = $file.Seek(0, 'Begin'); put ([BitConverter]::ToString((New-Object Security.Cryptography.SHA256CryptoServiceProvider).ComputeHash($file)).Replace('-', '').ToLower()) }
if ($path -match '\.(exe|dll|sys|ocx|cpl|scr|msi|cat|ps1|psm1|psd1|vbs|cab)$') {
  part version { $v = [Diagnostics.FileVersionInfo]::GetVersionInfo($path); put $v.FileDescription $v.CompanyName $v.ProductName $v.FileVersion $v.ProductVersion $v.OriginalFilename }
  part sign { $s = Get-AuthenticodeSignature -LiteralPath $path; put "$($s.Status)" $s.SignerCertificate.Subject $s.SignerCertificate.NotAfter }
}
# Files from the internet carry a note that says so.
part zone { Get-Content -LiteralPath $path -Stream Zone.Identifier -ErrorAction SilentlyContinue | ForEach-Object { put $_ } }
part held { foreach ($x in cim "SELECT ProcessId,Name FROM Win32_Process WHERE ExecutablePath='$(wql $path)'") { put $x.ProcessId $x.Name } }
if ($file) { $file.Close() }
