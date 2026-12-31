# Makes a Windows Server ready for winserver.mjs: its SSH server, two accounts, a few services with real troubles, and Defender switched on.
# It changes the machine, so it is only for one that is thrown away afterwards: a runner, or a VM with a snapshot to go back to.
#   pwsh tests/e2e/winserver.ps1 ; node tests/e2e/winserver.mjs
param([string]$Out = 'C:\xray-test')
$ErrorActionPreference = 'Continue'; $ProgressPreference = 'SilentlyContinue'
$home2 = 'C:\DichVu'; $keys = 'C:\ProgramData\ssh\keys'
New-Item -ItemType Directory -Force $Out, $keys, $home2 | Out-Null

'SSH server'
if (!(Get-Service sshd -ErrorAction Ignore)) { Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0 | Out-Null }
if (!(Test-Path "$Out\key")) { ssh-keygen -q -t ed25519 -N '' -C thu -f "$Out\key" }
$pub = Get-Content "$Out\key.pub" -Raw
$word = (-join ((48..57) + (65..90) + (97..122) | Get-Random -Count 16 | ForEach-Object { [char]$_ })) + '-Aa1'
Set-Content "$Out\password.txt" $word -NoNewline
$secret = ConvertTo-SecureString $word -AsPlainText -Force
foreach ($u in @('quantri', 'Quản trị'), @('thuong', 'Người thường')) {
  if (Get-LocalUser $u[0] -ErrorAction Ignore) { Set-LocalUser $u[0] -Password $secret } else { New-LocalUser $u[0] -Password $secret -FullName $u[1] | Out-Null }
  # By their numbers, since the names of these groups are in the language of Windows.
  Add-LocalGroupMember -SID S-1-5-32-545 $u[0] -ErrorAction Ignore
  if (Get-LocalGroup 'OpenSSH Users' -ErrorAction Ignore) { Add-LocalGroupMember 'OpenSSH Users' $u[0] -ErrorAction Ignore }
  Set-Content "$keys\$($u[0])" $pub -NoNewline
  icacls "$keys\$($u[0])" /inheritance:r /grant '*S-1-5-32-544:F' /grant '*S-1-5-18:F' /grant "$($u[0]):R" | Out-Null
}
Add-LocalGroupMember -SID S-1-5-32-544 quantri -ErrorAction Ignore
Set-Content C:\ProgramData\ssh\administrators_authorized_keys $pub -NoNewline
icacls C:\ProgramData\ssh\administrators_authorized_keys /inheritance:r /grant '*S-1-5-32-544:F' /grant '*S-1-5-18:F' | Out-Null
Start-Service sshd; Start-Sleep 2
$c = 'C:\ProgramData\ssh\sshd_config'
(Get-Content $c) -replace '^\s*#?\s*AuthorizedKeysFile\s+\.ssh.*$', 'AuthorizedKeysFile __PROGRAMDATA__/ssh/keys/%u' | Set-Content $c
Restart-Service sshd

'Services'
# One program for all of them. It dies when its settings say so, answers on a port, and calls a database that is not there.
Set-Content "$home2\dich-vu.cs" -Encoding utf8 @'
using System; using System.IO; using System.Net; using System.Net.Sockets; using System.ServiceProcess; using System.Threading;
public class DichVu : ServiceBase {
  static string home = AppDomain.CurrentDomain.BaseDirectory; TcpListener door; volatile bool on = true;
  protected override void OnStart(string[] a) {
    string ini = File.ReadAllText(Path.Combine(home, ServiceName + ".ini"));
    if (ini.Contains("hong")) { EventLog.WriteEntry("Khong doc duoc cau hinh " + ServiceName + ".ini", System.Diagnostics.EventLogEntryType.Error); Environment.Exit(7); }
    foreach (string l in ini.Split('\n')) {
      string[] p = l.Trim().Split('=');
      if (p[0] == "port") { door = new TcpListener(IPAddress.Any, int.Parse(p[1])); door.Start(); Run2(delegate { using (var c = door.AcceptTcpClient()) c.GetStream().WriteByte(33); }); }
      if (p[0] == "call") { string to = p[1]; Run2(delegate { try { using (var c = new TcpClient()) c.Connect(to.Split(':')[0], int.Parse(to.Split(':')[1])); } catch (SocketException) { } Thread.Sleep(200); }); }
    }
  }
  void Run2(Action f) { var t = new Thread(delegate() { while (on) try { f(); } catch (Exception) { Thread.Sleep(500); } }); t.IsBackground = true; t.Start(); }
  protected override void OnStop() { on = false; if (door != null) door.Stop(); }
  static void Main(string[] a) { Run(new DichVu { ServiceName = a[0] }); }
}
'@
& "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /codepage:65001 /out:"$home2\dich-vu.exe" /r:System.ServiceProcess.dll "$home2\dich-vu.cs"
Set-Content "$home2\CuaHangSvc.ini" "port=8099`r`nmat_khau=Bi-mat-cua-hang`r`n" -NoNewline
Set-Content "$home2\GoiDbSvc.ini" "call=192.0.2.10:1433`r`n" -NoNewline
Set-Content "$home2\ChetSvc.ini" "hong`r`n" -NoNewline
New-Service CuaHangSvc -BinaryPathName "$home2\dich-vu.exe CuaHangSvc --token=Bi-mat-dong-lenh" -DisplayName 'Cửa hàng' -Description 'Nhận đơn của cửa hàng' -StartupType Automatic | Out-Null
New-Service GoiDbSvc -BinaryPathName "$home2\dich-vu.exe GoiDbSvc" -DisplayName 'Gọi database' -DependsOn CuaHangSvc -StartupType Automatic | Out-Null
New-Service ChetSvc -BinaryPathName "$home2\dich-vu.exe ChetSvc" -DisplayName 'Chết ngay khi chạy' -StartupType Automatic | Out-Null
New-Service MatFileSvc -BinaryPathName "C:\KeToan\khong-con.exe" -DisplayName 'Mất file chương trình' -StartupType Automatic | Out-Null
Start-Service CuaHangSvc; Start-Service GoiDbSvc
foreach ($x in 'ChetSvc', 'MatFileSvc') { Start-Service $x -ErrorAction Ignore 2>$null }
# A database that listens on every address, if this machine has one.
Get-Service postgresql* -ErrorAction Ignore | ForEach-Object { Set-Service $_.Name -StartupType Manual; Start-Service $_.Name }
schtasks /create /f /tn SaoLuuDem /tr 'cmd /c exit 3' /sc daily /st 02:00 /ru SYSTEM | Out-Null; schtasks /run /tn SaoLuuDem | Out-Null
# A container, if there is Docker and an image can be had
if (Get-Service docker -ErrorAction Ignore) {
  $tag = if ([Environment]::OSVersion.Version.Build -ge 26100) { 'ltsc2025' } else { 'ltsc2022' }
  docker run -d --name hop-thu "mcr.microsoft.com/windows/nanoserver:$tag" ping -t 127.0.0.1 2>&1 | Select-Object -Last 1
}

'Files'
$null = New-Item -ItemType Directory -Force "$home2\sâu\hơn nữa"
if (!(Test-Path "$home2\vòng")) { New-Item -ItemType Junction "$home2\vòng" -Target $home2 | Out-Null }
[IO.File]::WriteAllText("$home2\ghi chú.txt", "dòng một`r`ncó tiếng Việt và ERROR ở đây`r`nmật khẩu password=abc12345`r`n")
[IO.File]::WriteAllText("$home2\sâu\unicode.log", "một`r`nhai Error`r`nTiếng Việt`r`n", [Text.Encoding]::Unicode)
[IO.File]::WriteAllBytes("$home2\sâu\hơn nữa\nhị phân.bin", [byte[]](0, 1, 2, 101, 114, 114, 111, 114, 0, 5) * 1000)
[IO.File]::WriteAllText("$home2\chỉ đọc.txt", "một`r`nhai`r`n"); [IO.File]::SetAttributes("$home2\chỉ đọc.txt", 'ReadOnly')
[IO.File]::WriteAllText("$home2\kín.txt", "một`r`nhai`r`n"); icacls "$home2\kín.txt" /inheritance:r /grant '*S-1-5-32-544:F' | Out-Null

'Defender'
# A runner comes with it asleep and told to look away, unlike any server at work.
if (Get-Command Set-MpPreference -ErrorAction Ignore) {
  Set-MpPreference -DisableRealtimeMonitoring $false -DisableScriptScanning $false -DisableBehaviorMonitoring $false -DisableIOAVProtection $false -DisableArchiveScanning $false -MAPSReporting Disabled -SubmitSamplesConsent NeverSend -ErrorAction Continue
  $p = Get-MpPreference; foreach ($x in $p.ExclusionPath) { Remove-MpPreference -ExclusionPath $x }; foreach ($x in $p.ExclusionProcess) { Remove-MpPreference -ExclusionProcess $x }; foreach ($x in $p.ExclusionExtension) { Remove-MpPreference -ExclusionExtension $x }
  Start-Sleep 5; Get-MpComputerStatus | Select-Object AMServiceEnabled, RealTimeProtectionEnabled, BehaviorMonitorEnabled, IoavProtectionEnabled, AMRunningMode, AntivirusSignatureLastUpdated | Format-List | Out-String | ForEach-Object Trim
}
Get-Service sshd, CuaHangSvc, GoiDbSvc, ChetSvc, MatFileSvc, postgresql*, docker, W3SVC, WinDefend -ErrorAction Ignore | Format-Table Name, Status, StartType | Out-String | ForEach-Object Trim
exit 0
