$path = $arg.Replace('/', '\')
# Naming a file takes robocopy far longer than counting it. So it only adds up, in one run for each folder, three at a time.
part sizes {
  $root = $path.TrimEnd('\'); $first = list $path '/NFL /LEV:1'; $n = total $first; $files = $n[0]; $all = $n[1]; $big = @{}
  function under([string]$at) { try { foreach ($d in (New-Object IO.DirectoryInfo "$at\").GetDirectories()) { if (!($d.Attributes -band 1024)) { $d.Name } } } catch {} }
  function weigh([string]$at, [string[]]$names, [int]$until, [scriptblock]$each) {
    for ($i = 0; $i -lt $names.Length; $i += 3) {
      if ($clock.ElapsedMilliseconds -gt $until) { return }
      $run = @(foreach ($name in $names[$i..($i + 2)]) { if ($name) { , @($name, (list "$at\$name" '/NFL')) } }); foreach ($r in $run) { $n = total $r[1]; & $each $r[0] $n[0] $n[1] }
    }
  }
  $top = @(under $root); weigh $root $top 30000 { param($name, $count, $size) $big[$name] = $size; put 'in' $size $name }
  foreach ($k in $big.Keys) { $all += $big[$k] }; if ($big.Count -lt $top.Count) { put 'cut' }; put '.' $all
  # One level further down for the biggest ones, as long as that takes no time
  foreach ($k in $big.Keys | Sort-Object { -$big[$_] } | Select-Object -First 8) {
    $in = @(under "$root\$k"); if ($in.Count -le 150 -and $big[$k]) { weigh "$root\$k" $in 9000 { param($name, $count, $size) put 'in' $size "$k\$name" } }
  }
}
