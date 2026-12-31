# What a file on its way needs in both directions. Every word to the app stands on a line of its own, the bytes come after it as they are.
$b = New-Object byte[] 262144
function say { $wire.Write("`n@@$K $([string]::Join(' ', $args))`n"); $wire.Flush() }
# Its time is up when nothing has moved for a minute, not when there is much to carry. Tells how much there was.
function pour($from, $to, [long]$most) {
  $n = [long]0; while ($n -lt $most) { $bell.CancelAfter(60000); $got = $from.Read($b, 0, [Math]::Min([long]$b.Length, $most - $n)); if (!$got) { break }; $to.Write($b, 0, $got); $n += $got }
  $bell.CancelAfter(60000); $n
}
function reach([string]$p) { New-Object IO.FileStream $p, 'Open', 'Read', 'ReadWrite, Delete' }
