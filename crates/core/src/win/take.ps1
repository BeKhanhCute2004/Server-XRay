# $arg: what to hand over. A folder goes as a zip that is made on the way, so nothing is written on the server.
# After the line "@@K body SIZE WHEN KIND" come the bytes and nothing else. SIZE is - when nobody can know it before.
function say { $wire.Write("`n@@$K $([string]::Join(' ', $args))`n"); $wire.Flush() }
$path = $arg.Replace('/', '\'); $out = [Console]::OpenStandardOutput(); $b = New-Object byte[] 262144
# Its time is up when nothing has moved for a minute, not when there is much to carry.
function pour($from, $to, [long]$most) { $n = [long]0; while ($n -lt $most) { $bell.CancelAfter(60000); $k = $from.Read($b, 0, [Math]::Min([long]$b.Length, $most - $n)); if (!$k) { break }; $to.Write($b, 0, $k); $n += $k } }
function reach([string]$p) { New-Object IO.FileStream $p, 'Open', 'Read', 'ReadWrite, Delete' }
function pack {
  $null = [Reflection.Assembly]::LoadWithPartialName('System.IO.Compression')
  $zip = New-Object IO.Compression.ZipArchive $out, 'Create', $true; $cut = [IO.Path]::GetDirectoryName($path).TrimEnd('\').Length + 1
  $todo = New-Object 'Collections.Generic.Stack[string]'; $todo.Push($path); $bad = 0
  while ($todo.Count) {
    $d = $todo.Pop()
    try { $all = @((New-Object IO.DirectoryInfo $d).GetFileSystemInfos()) } catch { $bad++; [Console]::Error.WriteLine($d); continue }
    if (!$all.Count) { $null = $zip.CreateEntry($d.Substring($cut).Replace('\', '/') + '/') }
    foreach ($i in $all) {
      # A folder that is really a link may lead back to where it came from.
      if ($i -is [IO.DirectoryInfo]) { if (!([int]$i.Attributes -band 1024)) { $todo.Push($i.FullName) }; continue }
      try { $f = reach $i.FullName } catch { $bad++; [Console]::Error.WriteLine($i.FullName); continue }
      try {
        $e = $zip.CreateEntry($i.FullName.Substring($cut).Replace('\', '/'), 'Fastest'); try { $e.LastWriteTime = $i.LastWriteTime } catch {}
        $s = $e.Open(); try { pour $f $s $f.Length } finally { $s.Dispose() }
      } finally { $f.Dispose() }
    }
  }
  $zip.Dispose(); $bad
}
$code = 0
if ([IO.Directory]::Exists($path)) { say body - 0 zip; $code = [int][bool](pack | Select-Object -Last 1) }
elseif ([IO.File]::Exists($path)) {
  try { $f = reach $path } catch { $f = $null; $code = 1; $x = $_.Exception.GetBaseException(); say denied ($space.Replace($x.Message, ' ')) }
  if ($f) { $most = $f.Length; say body $most (stamp ([IO.File]::GetLastWriteTimeUtc($path))) file; pour $f $out $most; $f.Dispose() }
} else { say gone; $code = 1 }
$out.Flush(); $wire.Write("`n@@$K done`n`n@@$E done $code`n"); $wire.Flush()
