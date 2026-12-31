# $arg: the file, $most: how big it may be
$path = $arg.Replace('/', '\'); $sha = New-Object Security.Cryptography.SHA256CryptoServiceProvider
function all { $f = New-Object IO.FileStream $path, 'Open', 'Read', 'ReadWrite, Delete'; try { $m = New-Object IO.MemoryStream; $f.CopyTo($m); , $m.ToArray() } finally { $f.Dispose() } }
function sum($b) { [BitConverter]::ToString($sha.ComputeHash($b)).Replace('-', '').ToLower() }
part stat { $i = Get-Item -LiteralPath $path -Force; put $(if ($i.PSIsContainer) { 'dir' } else { 'file' }) $i.Length ([int]$i.Attributes) $(try { name $i.GetAccessControl('Owner').GetOwner([Security.Principal.SecurityIdentifier]) } catch { '' }) }
if ($i = New-Object IO.FileInfo $path | Where-Object { $_.Exists -and $_.Length -le $most }) {
  # Opened for writing and closed again: nothing in it changes, not even its date.
  part can { ([IO.File]::Open($path, 'Open', 'ReadWrite', 'ReadWrite, Delete')).Dispose() }
  part body { $b = all; put (sum $b); put ([Convert]::ToBase64String($b)) }
  # Read twice: a file that is being written right now should not be edited.
  part again { put (sum (all)) }
}
