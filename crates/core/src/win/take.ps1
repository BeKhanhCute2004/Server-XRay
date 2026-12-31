# $arg: what to hand over. A folder goes as a zip that is made on the way, so nothing is written on the server.
# After the line "@@K body SIZE WHEN KIND" come the bytes and nothing else. SIZE is - when nobody can know it before.
$path = $arg.Replace('/', '\').TrimEnd('\'); $out = [Console]::OpenStandardOutput()
# Numbers one after the other, the lowest byte first, each as many bytes wide as $wide says
function num($to, [string]$wide, [long[]]$v) { for ($i = 0; $i -lt $v.Length; $i++) { $to.Write([BitConverter]::GetBytes($v[$i]), 0, [int]$wide.Substring($i, 1)) } }
# A folder as a zip. Windows can write one itself, but only where it can ask how far it is, and nobody can ask a pipe that.
# GZipStream does the hard part: 10 bytes of its own, then what belongs in a zip as it is, then the checksum and the size.
function pack {
  $utf = New-Object Text.UTF8Encoding $false; $cut = [IO.Path]::GetDirectoryName($path).TrimEnd('\').Length + 1; $top = 4294967295
  $at = [long]0; $n = [long]0; $bad = 0; $h = New-Object IO.MemoryStream; $list = New-Object IO.MemoryStream; $mem = New-Object IO.MemoryStream 400000
  $todo = New-Object 'Collections.Generic.Stack[IO.DirectoryInfo]'; $todo.Push((New-Object IO.DirectoryInfo $path))
  while ($todo.Count) {
    $d = $todo.Pop()
    try { $all = @($d.GetFileSystemInfos()) } catch { $bad++; [Console]::Error.WriteLine($d.FullName); continue }
    $none = !$all.Count; if ($none) { $all = @($d) }
    foreach ($i in $all) {
      $f = $null; $size = $got = $kept = $crc = [long]0; $name = $i.FullName.Substring($cut).Replace('\', '/')
      if ($none) { $name += '/' }
      # A folder that is really a link may lead back to where it came from.
      elseif ($i -is [IO.DirectoryInfo]) { if (!([int]$i.Attributes -band 1024)) { $todo.Push($i) }; continue }
      else { try { $f = reach $i.FullName; $size = $f.Length } catch { $bad++; [Console]::Error.WriteLine($i.FullName); continue } }
      $raw = $utf.GetBytes($name); $t = $i.LastWriteTime; $start = $at; $far = $size -ge 4000000000; $some = $size -gt 0; $mark = (0, $top)[$far]
      $kind = (20, 45)[$far], (0x800, 0x808)[$some], (0, 8)[$some], ($t.Hour * 2048 + $t.Minute * 32 + [Math]::Floor($t.Second / 2)), (([Math]::Min(2107, [Math]::Max(1980, $t.Year)) - 1980) * 512 + $t.Month * 32 + $t.Day)
      $h.SetLength(0); num $h '42222244422' (@(0x04034b50) + $kind + (0, $mark, $mark, $raw.Length, (0, 20)[$far])); $h.Write($raw, 0, $raw.Length); if ($far) { num $h '2288' (1, 16, 0, 0) }
      $h.WriteTo($out); $at += $h.Length
      if ($some) {
        $mem.SetLength(0); $z = New-Object IO.Compression.GZipStream $mem, ([IO.Compression.CompressionLevel]::Fastest), $true; $skip = 10
        while ($got -lt $size) {
          $bell.CancelAfter(60000); try { $r = $f.Read($b, 0, [Math]::Min([long]$b.Length, $size - $got)) } catch { $r = 0; $bad++; [Console]::Error.WriteLine($i.FullName) }
          if (!$r) { break }; $got += $r; $z.Write($b, 0, $r); $end = $mem.Length - 8
          # The last 8 bytes stay behind, since they may be the checksum and the size already.
          if ($end -gt 65536) { $m = $mem.GetBuffer(); $out.Write($m, $skip, $end - $skip); $kept += $end - $skip; [Buffer]::BlockCopy($m, $end, $m, 0, 8); $mem.SetLength(8); $mem.Position = 8; $skip = 0 }
        }
        $z.Dispose(); $f.Dispose()
        # A file that became empty in the meantime: this is how nothing looks when it is packed.
        if (!$got) { $out.Write([byte[]](3, 0), 0, 2); $kept = 2 }
        else { $m = $mem.GetBuffer(); $end = $mem.Length - 8; $out.Write($m, $skip, $end - $skip); $kept += $end - $skip; $crc = [long][BitConverter]::ToUInt32($m, $end) }
        # What came of it is only known now, so it stands behind the bytes.
        $h.SetLength(0); num $h ('4444', '4488')[$far] (0x08074b50, $crc, $kept, $got); $h.WriteTo($out); $at += $kept + $h.Length
      } elseif ($f) { $f.Dispose() }
      $far = $far -or $start -ge $top -or $kept -ge $top; if ($far) { $kind[0] = 45; $s = $top, $top, $top } else { $s = $kept, $got, $start }
      num $list '42222224442222244' (@(0x02014b50, 45) + $kind + ($crc, $s[0], $s[1], $raw.Length, (0, 28)[$far], 0, 0, 0, (0x20, 0x10)[$none], $s[2])); $list.Write($raw, 0, $raw.Length)
      if ($far) { num $list '22888' (1, 24, $got, $kept, $start) }; $n++
    }
  }
  $size = $list.Length; $few = [Math]::Min($n, 65535); $h.SetLength(0)
  if ($few -eq 65535 -or $at + $size -ge $top) { num $h '4822448888' (0x06064b50, 44, 45, 45, 0, 0, $n, $n, $size, $at); num $h '4484' (0x07064b50, 0, ($at + $size), 1) }
  num $h '42222442' (0x06054b50, 0, 0, $few, $few, [Math]::Min($size, $top), [Math]::Min($at, $top), 0); $list.WriteTo($out); $h.WriteTo($out); $bad
}
$code = 0
if ([IO.Directory]::Exists($path)) { say body - 0 zip; $code = [int][bool](pack | Select-Object -Last 1) }
elseif ([IO.File]::Exists($path)) {
  try { $f = reach $path } catch { $f = $null; $code = 1; $x = $_.Exception.GetBaseException(); if ($x -is [UnauthorizedAccessException]) { say denied } else { say unread ($space.Replace($x.Message, ' ')) } }
  if ($f) { $most = $f.Length; say body $most (stamp ([IO.File]::GetLastWriteTimeUtc($path))) file; $null = pour $f $out $most; $f.Dispose() }
} else { say gone; $code = 1 }
$out.Flush(); $wire.Write("`n@@$K done`n`n@@$E done $code`n"); $wire.Flush()
