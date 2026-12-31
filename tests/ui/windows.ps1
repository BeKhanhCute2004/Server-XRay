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
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern void keybd_event(byte k, byte s, uint f, UIntPtr x);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern short VkKeyScan(char c);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref Point p);
  public struct Point { public int X, Y; }
  public static List<KeyValuePair<IntPtr, string>> Of(uint pid) {
    var all = new List<KeyValuePair<IntPtr, string>>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid && IsWindowVisible(h)) { var s = new StringBuilder(512); GetWindowText(h, s, 512); if (s.Length > 0) all.Add(new KeyValuePair<IntPtr, string>(h, s.ToString())); } return true; }, IntPtr.Zero);
    return all;
  }
  // Windows only lets the program in front hand this over; a tap on Alt counts as a person asking for it. In a window that is already in front
  // it would open the menu, and that would take the next letter.
  public static bool Front(IntPtr h) { if (GetForegroundWindow() == h) return true; keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero); return SetForegroundWindow(h); }
  // With its scan code, as a keyboard sends it. Insert is the one beside the letters, not the one among the numbers.
  static void Key(int k, bool up) { keybd_event((byte)k, (byte)MapVirtualKey((uint)k, 0), (k == 0x2D ? 1u : 0u) | (up ? 2u : 0u), UIntPtr.Zero); }
  public static void Press(int[] keys, int rest) {
    foreach (int k in keys) Key(k, false);
    System.Threading.Thread.Sleep(rest);
    for (int i = keys.Length - 1; i >= 0; i--) Key(keys[i], true);
    System.Threading.Thread.Sleep(rest);
  }
  [StructLayout(LayoutKind.Sequential)] struct Stroke { public ushort Key, Scan; public uint Flags, Time; public UIntPtr Extra; }
  [StructLayout(LayoutKind.Explicit, Size = 40)] struct Input { [FieldOffset(0)] public uint Kind; [FieldOffset(8)] public Stroke Key; }
  [DllImport("user32.dll")] static extern uint SendInput(uint n, Input[] all, int size);
  // A letter no key has, the way UniKey and other input methods send it
  static void Letter(char c) {
    var all = new Input[2]; for (int i = 0; i < 2; i++) { all[i].Kind = 1; all[i].Key.Scan = c; all[i].Key.Flags = i == 0 ? 4u : 6u; }
    SendInput(2, all, 40); System.Threading.Thread.Sleep(16);
  }
  public static void Type(string text) {
    foreach (char c in text) {
      int v = VkKeyScan(c), held = v >> 8; var keys = new List<int>();
      if (v == -1 || c > 126) { Letter(c); continue; }
      if ((held & 1) != 0) keys.Add(0x10); if ((held & 2) != 0) keys.Add(0x11); if ((held & 4) != 0) keys.Add(0x12);
      keys.Add(v & 255); Press(keys.ToArray(), 8);
    }
  }
  public static Point Corner(IntPtr h) { var p = new Point(); ClientToScreen(h, ref p); return p; }
  public static void Click(int x, int y, bool right, int times) {
    SetCursorPos(x, y); System.Threading.Thread.Sleep(80);
    for (int i = 0; i < times; i++) { mouse_event(right ? 8u : 2u, 0, 0, 0, UIntPtr.Zero); mouse_event(right ? 16u : 4u, 0, 0, 0, UIntPtr.Zero); System.Threading.Thread.Sleep(50); }
  }
}
'@
[void][Win]::SetProcessDPIAware()
function Mine { Get-Process server-xray -ErrorAction SilentlyContinue | ForEach-Object { [Win]::Of($_.Id) } }
# Only one program at a time may have the clipboard open, and whatever watches it has a look after every change.
function Held([scriptblock]$do) { foreach ($i in 1..5) { try { return & $do } catch { if ($i -eq 5) { throw }; Start-Sleep -Milliseconds 200 } } }
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $r = $null
  try {
    $c = $line | ConvertFrom-Json
    switch ($c.op) {
      'pid' { $p = Get-Process server-xray -ErrorAction SilentlyContinue | Select-Object -First 1; $r = if ($p) { $p.Id } else { 0 } }
      'titles' { $r = @(Mine | ForEach-Object { $_.Value }) }
      'front' { $w = Mine | Where-Object { $_.Value -like $c.title } | Select-Object -First 1; $r = if ($w) { [Win]::Front($w.Key) } else { $false } }
      'keys' { [Win]::Press([int[]]$c.keys, 40) }
      'write' { [Win]::Type($c.text) }
      'copy' { Held { [System.Windows.Forms.Clipboard]::SetText($c.text) } }
      'pasted' { $r = Held { [System.Windows.Forms.Clipboard]::GetText() } }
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
