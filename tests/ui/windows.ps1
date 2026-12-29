# Hands and eyes for window.mjs on Windows: real keys, the mouse, window titles, the clipboard and pictures of the screen.
# Reads one JSON command per line and answers each with one line of JSON.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class Win {
  public delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern void keybd_event(byte k, byte s, uint f, UIntPtr x);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref Point p);
  public struct Point { public int X, Y; }
  public static List<KeyValuePair<IntPtr, string>> Of(uint pid) {
    var all = new List<KeyValuePair<IntPtr, string>>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid && IsWindowVisible(h)) { var s = new StringBuilder(512); GetWindowText(h, s, 512); if (s.Length > 0) all.Add(new KeyValuePair<IntPtr, string>(h, s.ToString())); } return true; }, IntPtr.Zero);
    return all;
  }
  // Windows only lets the program in front hand this over; a tap on Alt counts as a person asking for it.
  public static bool Front(IntPtr h) { keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero); return SetForegroundWindow(h); }
  public static Point Corner(IntPtr h) { var p = new Point(); ClientToScreen(h, ref p); return p; }
  public static void Click(int x, int y, bool right, int times) {
    SetCursorPos(x, y); System.Threading.Thread.Sleep(80);
    for (int i = 0; i < times; i++) { mouse_event(right ? 8u : 2u, 0, 0, 0, UIntPtr.Zero); mouse_event(right ? 16u : 4u, 0, 0, 0, UIntPtr.Zero); System.Threading.Thread.Sleep(50); }
  }
}
'@
[void][Win]::SetProcessDPIAware()
function Mine { $p = Get-Process server-xray -ErrorAction SilentlyContinue | Select-Object -First 1; if ($p) { [Win]::Of($p.Id) } }
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $r = $null
  try {
    $c = $line | ConvertFrom-Json
    switch ($c.op) {
      'pid' { $p = Get-Process server-xray -ErrorAction SilentlyContinue | Select-Object -First 1; $r = if ($p) { $p.Id } else { 0 } }
      'titles' { $r = @(Mine | ForEach-Object { $_.Value }) }
      'front' { $w = Mine | Where-Object { $_.Value -like $c.title } | Select-Object -First 1; $r = if ($w) { [Win]::Front($w.Key) } else { $false } }
      'keys' { [System.Windows.Forms.SendKeys]::SendWait($c.text) }
      'copy' { [System.Windows.Forms.Clipboard]::SetText($c.text) }
      'pasted' { $r = [System.Windows.Forms.Clipboard]::GetText() }
      'click' { $w = Mine | Where-Object { $_.Value -like '*server-xray' } | Select-Object -First 1; $p = [Win]::Corner($w.Key); [Win]::Click($p.X + $c.x, $p.Y + $c.y, $c.right, $c.times) }
      'ports' { $r = @(Get-NetTCPConnection -State Listen -OwningProcess $c.pid -ErrorAction SilentlyContinue).Count }
      'shot' {
        $b = [System.Windows.Forms.SystemInformation]::VirtualScreen; $i = [System.Drawing.Bitmap]::new($b.Width, $b.Height); $g = [System.Drawing.Graphics]::FromImage($i)
        $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); $i.Save($c.file); $g.Dispose(); $i.Dispose()
      }
    }
    [Console]::Out.WriteLine((@{ ok = $true; value = $r } | ConvertTo-Json -Compress -Depth 4))
  } catch { [Console]::Out.WriteLine((@{ ok = $false; value = "$_" } | ConvertTo-Json -Compress)) }
}
