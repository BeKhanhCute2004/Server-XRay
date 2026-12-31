# $arg: where it goes, $size: how many bytes will come, $over: 1 when it may take the place of what is there.
# Everything goes first into a file of its own beside it. What is there stays whole until the new one has arrived whole.
function tell($e) { $x = $e.Exception.GetBaseException(); if ($x -isnot [UnauthorizedAccessException]) { $space.Replace($x.Message, ' ').Trim() } }
function main {
  $path = $arg.Replace('/', '\'); $dir = [IO.Path]::GetDirectoryName($path); $size = [long]$size
  if (![IO.Directory]::Exists($dir)) { say gone; return }
  if ([IO.Directory]::Exists($path)) { say folder; return }
  $old = New-Object IO.FileInfo $path
  if ($old.Exists -and $over -ne '1') { say there $old.Length (stamp $old.LastWriteTimeUtc); return }
  if ($old.Exists -and $old.IsReadOnly) { say fixed; return }
  try { $left = (New-Object IO.DriveInfo $path.Substring(0, 1)).AvailableFreeSpace } catch { $left = [long]::MaxValue }
  if ($left -le $size) { say full $left; return }
  $name = ".xray-$([Guid]::NewGuid().ToString('N').Substring(0, 8))"; $mine = "$dir\$name"; $next = "$mine.new"
  # It goes away together with its handle. OpenSSH kills this program when somebody presses stop, so tidying up afterwards would come too late.
  # Both types are spelled out: there are three ways to make a FileStream out of six words, and PowerShell would quietly take the wrong one.
  try { $f = New-Object IO.FileStream $mine, 'CreateNew', ([IO.FileAccess]::Write), 'Read, Delete', 65536, ([IO.FileOptions]::DeleteOnClose) } catch { say denied (tell $_); return }
  try {
    say ready
    # The same reader the script itself came through: see `boot` for why it is not the usual one.
    $in = New-Object IO.FileStream (New-Object Microsoft.Win32.SafeHandles.SafeFileHandle ([IntPtr]-10), $false), 'Read', 1
    $n = pour $in $f $size; if ($n -ne $size) { $f.Dispose(); say short $n; return }; $f.Flush()
    # Now that it is whole it gets a second name, which stays. A drive that knows no second names (FAT) gets a copy.
    try { [Environment]::CurrentDirectory = $dir; Set-Location -LiteralPath $dir; $null = New-Item -ItemType HardLink -Path "$name.new" -Value $name }
    catch { $r = reach $mine; $w = New-Object IO.FileStream $next, 'CreateNew', 'Write', 'Read, Delete'; try { $null = pour $r $w $size } finally { $r.Dispose(); $w.Dispose() } }
    # The new one takes over the rights and marks of the old one.
    $f.Dispose(); if ($old.Exists) { [IO.File]::Replace($next, $path, [NullString]::Value) } else { [IO.File]::Move($next, $path) }
    say kept (New-Object IO.FileInfo $path).Length
  } catch { $f.Dispose(); say broken (tell $_) } finally { $f.Dispose(); foreach ($x in $mine, $next) { if ([IO.File]::Exists($x)) { [IO.File]::Delete($x) } } }
}
main
part done {}
