# $arg: the file, $was: its checksum when it was opened, $new: what to write, $copy: a name for a copy of the old text, $keep: stay with the new text whatever the test says
$path = $arg.Replace('/', '\'); $sha = New-Object Security.Cryptography.SHA256CryptoServiceProvider
function all { $f = New-Object IO.FileStream $path, 'Open', 'Read', 'ReadWrite, Delete'; try { $m = New-Object IO.MemoryStream; $f.CopyTo($m); , $m.ToArray() } finally { $f.Dispose() } }
function sum($b) { [BitConverter]::ToString($sha.ComputeHash($b)).Replace('-', '').ToLower() }
# Into the same file, so that it keeps its owner, rights and links. Room for a longer text is taken first: a full disk then says no before anything is lost.
function fill($b) {
  $f = New-Object IO.FileStream $path, 'Open', 'Write', 'Read'
  try { if ($b.Length -gt $f.Length) { $f.SetLength($b.Length) }; $f.Write($b, 0, $b.Length); $f.SetLength($b.Length); $f.Flush($true) } finally { $f.Dispose() }
}
function back { part back { fill $old; if ((sum (all)) -ne $was) { throw 'Nội dung đọc lại không giống bản cũ' } } }
function main {
  $script:old = $null; part closed { $script:old = all }; if ($null -eq $old) { return }
  if ((sum $old) -ne $was) { part changed {}; return }
  $text = [Convert]::FromBase64String($new); $script:ok = $false
  if ($copy) {
    part copy {
      $to = $copy.Replace('/', '\'); if (Test-Path -LiteralPath $to) { throw "Đã có $to" }; [IO.File]::Copy($path, $to)
      # A copy takes on the rights of the folder. This one may hold what not everybody in there should read.
      $r = New-Object Security.AccessControl.FileSecurity; $r.SetSecurityDescriptorSddlForm([IO.File]::GetAccessControl($path, 'Access').GetSecurityDescriptorSddlForm('Access'), 'Access'); [IO.File]::SetAccessControl($to, $r); $script:ok = $true
    }
    if (!$ok) { return }
  }
  $script:ok = $false; part write { fill $text; if ((sum (all)) -ne (sum $text)) { throw 'Nội dung đọc lại không giống bản mới' }; $script:ok = $true }
  if (!$ok) { back } else {
    $script:bad = $false
    if ($test) { part check { try { & $test } catch { $script:bad = $true; throw } } }
    if ($bad -and !$keep) { back }
  }
  part sum { put (sum (all)) }
}
main
