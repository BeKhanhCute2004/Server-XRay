$path = $arg.Replace('/', '\')
part self { $i = Get-Item -LiteralPath $path -Force; put $(if ($i.PSIsContainer) { 'dir' } else { 'file' }) }
# kind, size, changed, attributes, checksum, name below the folder, where a link leads to. In the order of the alphabet, so that two machines stop at the same name.
part tree {
  $root = $path.TrimEnd('\') + '\'; $sum = New-Object Security.Cryptography.SHA256CryptoServiceProvider; $list = New-Object Collections.ArrayList; $todo = New-Object Collections.Stack; $todo.Push((New-Object IO.DirectoryInfo $path))
  while ($todo.Count -and $list.Count -lt 60000) {
    $d = $todo.Pop()
    try { foreach ($x in $d.EnumerateFileSystemInfos()) { $null = $list.Add($x); if (([int]$x.Attributes -band 16) -and !([int]$x.Attributes -band 1024)) { $todo.Push($x) } } } catch { put 'shut' 0 0 0 '' $d.FullName.Substring([Math]::Min($root.Length, $d.FullName.Length)) '' }
  }
  if ($todo.Count) { put 'more' $list.Count }; $n = 0
  foreach ($x in $list | Sort-Object { $_.FullName.Substring($root.Length).Replace('\', '/') } -Culture '') {
    if (++$n -gt 12000) { put 'more' $list.Count; break }
    $a = [int]$x.Attributes; $h = ''; $name = $x.FullName.Substring($root.Length)
    if ($a -band 1024) { put 'l' 0 $x.LastWriteTimeUtc $a '' $name "$($x.Target)"; continue }; if ($a -band 16) { put 'd' 0 $x.LastWriteTimeUtc $a '' $name ''; continue }
    if ($x.Length -le 32MB -and $clock.ElapsedMilliseconds -lt 28000) { try { $r = New-Object IO.FileStream $x.FullName, 'Open', 'Read', 'ReadWrite, Delete'; try { $h = [BitConverter]::ToString($sum.ComputeHash($r), 0, 8).Replace('-', '').ToLower() } finally { $r.Close() } } catch {} }
    put 'f' $x.Length $x.LastWriteTimeUtc $a $h $name ''
  }
}
