# The logs Windows keeps. Empty ones are 68 KB, and their names are those of the files.
part logs { foreach ($f in (New-Object IO.DirectoryInfo "$env:windir\System32\winevt\Logs").EnumerateFiles('*.evtx')) { if ($f.Length -gt 69632 -or $f.BaseName -in 'System', 'Application', 'Security', 'Setup') { put $f.BaseName.Replace('%4', '/') $f.Length $f.LastWriteTimeUtc } } }
if ($arg) {
  part info { $c = New-Object Diagnostics.Eventing.Reader.EventLogConfiguration $arg; $i = [Diagnostics.Eventing.Reader.EventLogSession]::GlobalSession.GetLogInformation($arg, 'LogName'); put $c.IsEnabled $c.MaximumSizeInBytes "$($c.LogMode)" $i.RecordCount $i.FileSize $i.OldestRecordNumber $i.CreationTime $c.LogFilePath }
  part old { $r = New-Object Diagnostics.Eventing.Reader.EventLogReader (New-Object Diagnostics.Eventing.Reader.EventLogQuery $arg, 'LogName'); $e = $r.ReadEvent(); if ($e) { put $e.TimeCreated } }
  part bad { events $arg '(Level=1 or Level=2 or Level=3) and TimeCreated[timediff(@SystemTime) <= 604800000]' 400 }
  part list { events $arg '' 300 }
}
