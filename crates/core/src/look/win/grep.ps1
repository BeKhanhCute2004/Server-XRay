$path = $arg.Replace('/', '\')
part self { put $(if ((Get-Item -LiteralPath $path -Force).PSIsContainer) { 'dir' } else { 'file' }) }
# Own search instead of findstr, which cannot read UTF-16 and knows no letters outside of English. Links and mounted folders are not followed.
part hits {
  $buffer = New-Object char[] 4194304; $told = 0; $files = 0; $shut = 0; $ordinal = [StringComparison]::OrdinalIgnoreCase
  $todo = New-Object Collections.Generic.Stack[IO.FileSystemInfo]; $todo.Push((Get-Item -LiteralPath $path -Force))
  while ($todo.Count -and $told -lt 1000) {
    if ($clock.ElapsedMilliseconds -gt 30000) { put 'cut' $files; break }
    $i = $todo.Pop()
    if ($i -is [IO.DirectoryInfo]) {
      try { $in = $i.GetFileSystemInfos() } catch { $shut++; continue }
      # The last one in is the first one out: the files by name, then the folders by name.
      foreach ($folder in $true, $false) {
        for ($k = $in.Length - 1; $k -ge 0; $k--) {
          $d = $in[$k]; if (($d -is [IO.DirectoryInfo]) -ne $folder) { continue }
          if ($folder) { if (!($d.Attributes -band 1024)) { $todo.Push($d) } } elseif ($d.Length -and !($d.Attributes -band 0x401000)) { $todo.Push($d) }
        }
      }
      continue
    }
    try { $f = New-Object IO.StreamReader ([IO.File]::Open($i.FullName, 'Open', 'Read', 'ReadWrite, Delete')), ([Text.Encoding]::UTF8), $true, 65536 } catch { $shut++; continue }
    try {
      $files++; $line = 1; $rest = ''; $first = $true
      while (($n = $f.ReadBlock($buffer, 0, $buffer.Length)) -gt 0) {
        $s = $rest + (New-Object string $buffer, 0, $n)
        # What has no text in it is not text.
        if ($first) { $first = $false; if ($s.IndexOf([char]0, 0, [Math]::Min(4096, $s.Length)) -ge 0) { break } }
        $end = if ($f.EndOfStream) { $s.Length } else { [Math]::Max($s.LastIndexOf("`n") + 1, $s.Length - 1048576) }; $at = 0; $seen = 0
        while ($at -lt $end -and ($at = $s.IndexOf($text, $at, $end - $at, $ordinal)) -ge 0) {
          $a = $s.LastIndexOf("`n", $at) + 1; $b = $s.IndexOf("`n", $at); if ($b -lt 0) { $b = $s.Length }
          while ($seen -lt $a -and ($k = $s.IndexOf("`n", $seen, $a - $seen)) -ge 0) { $line++; $seen = $k + 1 }
          $l = $s.Substring($a, [Math]::Min(1000, $b - $a)); put $i.FullName $line $l; $at = $b + 1
          if (++$told -ge 1000) { break }
        }
        if ($told -ge 1000 -or $clock.ElapsedMilliseconds -gt 30000) { break }
        while ($seen -lt $end -and ($k = $s.IndexOf("`n", $seen, $end - $seen)) -ge 0) { $line++; $seen = $k + 1 }; $rest = $s.Substring($end)
      }
    } catch { $shut++ } finally { $f.Dispose() }
  }
  if ($shut) { put 'shut' $shut }; put 'read' $files
}
