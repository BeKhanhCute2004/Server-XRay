$path = $arg.Replace('/', '\')
part big {
  $p = list $path '/FP /NJS /MIN:20971520'; $from = told $p; $all = New-Object Collections.ArrayList; $s = 0L
  while ($null -ne ($l = $from.ReadLine())) {
    $a = $l.LastIndexOf("`t"); if ($a -gt 0 -and [long]::TryParse($l.Substring(0, $a), [ref]$s)) { $null = $all.Add([pscustomobject]@{ s = $s; p = $l.Substring($a + 1) }) }
    if ($clock.ElapsedMilliseconds -gt 32000) { $p.Kill(); put 'cut'; break }
  }
  put 'n' $all.Count
  foreach ($x in $all | Sort-Object s -Descending | Select-Object -First 100) { $f = New-Object IO.FileInfo $x.p; put 'f' $x.s $f.LastWriteTimeUtc $(try { name $f.GetAccessControl('Owner').GetOwner([Security.Principal.SecurityIdentifier]) } catch { '' }) $x.p }
}
