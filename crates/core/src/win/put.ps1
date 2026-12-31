# $arg: where it goes, $size: how many bytes will come, $over: 1 when it may take the place of what is there.
# Everything goes first into a file of its own beside it. What is there stays whole until the new one has arrived whole.
function say { $wire.Write("`n@@$K $([string]::Join(' ', $args))`n"); $wire.Flush() }
function tell($e) { $space.Replace($e.Exception.GetBaseException().Message, ' ').Trim() }
function main {
  $path = $arg.Replace('/', '\'); $dir = [IO.Path]::GetDirectoryName($path); $size = [long]$size
  if (![IO.Directory]::Exists($dir)) { say gone; return }
  if ([IO.Directory]::Exists($path)) { say folder; return }
  $old = New-Object IO.FileInfo $path
  if ($old.Exists -and $over -ne '1') { say there $old.Length (stamp $old.LastWriteTimeUtc); return }
  try { $left = (New-Object IO.DriveInfo $path.Substring(0, 1)).AvailableFreeSpace } catch { $left = [long]::MaxValue }
  if ($left -le $size) { say full $left; return }
  $new = New-Object IO.FileInfo "$dir\.xray-$([Guid]::NewGuid().ToString('N').Substring(0, 8))"
  try { $f = $new.Open('CreateNew', 'Write', 'Read, Delete') } catch { say denied (tell $_); return }
  # Windows lets this run on after the line is cut. When nothing has come for a minute it takes the half of a file with it.
  $null = $bell.Token.Register([Delegate]::CreateDelegate([Action], $new, 'Delete')); $mine = $new.FullName
  try {
    say ready
    $in = [Console]::OpenStandardInput(); $b = New-Object byte[] 262144; $n = [long]0
    while ($n -lt $size) { $bell.CancelAfter(60000); $k = $in.Read($b, 0, [Math]::Min([long]$b.Length, $size - $n)); if (!$k) { break }; $f.Write($b, 0, $k); $n += $k }
    $bell.CancelAfter(60000); $f.Dispose()
    if ($n -ne $size) { say short $n; return }
    # The new one takes over the rights and marks of the old one.
    if ($old.Exists) { [IO.File]::Replace($mine, $path, [NullString]::Value) } else { [IO.File]::Move($mine, $path) }
    say kept (New-Object IO.FileInfo $path).Length
  } catch { $f.Dispose(); say broken (tell $_) } finally { $f.Dispose(); if ([IO.File]::Exists($mine)) { [IO.File]::Delete($mine) } }
}
main
part done {}
