# 仅统计本次创建的宿主及其 WebView2 子进程。私有字节不重复计算共享代码页。
$ErrorActionPreference = 'Stop'
# WebView 初始化时可能先出现临时顶层窗口，不能用进程的第一个窗口句柄计时。
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class StartupWindow {
    delegate bool Visit(IntPtr handle, IntPtr state);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visit visit, IntPtr state);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr handle, out uint pid);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr handle);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern int GetClassName(IntPtr handle, StringBuilder name, int capacity);
    public static bool Visible(int id) {
        bool found = false;
        EnumWindows((handle, state) => {
            GetWindowThreadProcessId(handle, out uint pid);
            if (id != pid || !IsWindowVisible(handle)) return true;
            var name = new StringBuilder(128);
            GetClassName(handle, name, name.Capacity);
            found = name.ToString() == "MokiDownEditorWindow";
            return !found;
        }, IntPtr.Zero);
        return found;
    }
}
'@
$launch = [System.Diagnostics.ProcessStartInfo]::new($env:MOKIDOWN_BENCH_BINARY)
$launch.UseShellExecute = $false
$launch.CreateNoWindow = $true
$launch.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
# 通过应用已有的入口跳过启动动画，主窗口仍然等真实首帧就绪后显示。
$launch.ArgumentList.Add('--moki-after-update')
$clock = [System.Diagnostics.Stopwatch]::StartNew()
$app = [System.Diagnostics.Process]::Start($launch)
try {
    while (-not [StartupWindow]::Visible($app.Id)) {
        if ($app.HasExited -or $clock.ElapsedMilliseconds -gt 20000) { throw '未检测到测试主窗口' }
        Start-Sleep -Milliseconds 10
    }
    $visibleMs = $clock.ElapsedMilliseconds
    Start-Sleep -Seconds 5
    $tree = Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" -Property ProcessId,ParentProcessId
    $ids = [System.Collections.Generic.HashSet[int]]::new()
    [void]$ids.Add($app.Id)
    do {
        $previous = $ids.Count
        foreach ($child in $tree) {
            if ($ids.Contains($child.ParentProcessId)) { [void]$ids.Add($child.ProcessId) }
        }
    } while ($ids.Count -gt $previous)
    $members = @(Get-Process -Id @($ids) -ErrorAction SilentlyContinue)
    if ($members.Count -lt 2 -or $app.HasExited) { throw '没有采集到完整的 WebView2 进程树' }
    $bytes = ($members | Measure-Object -Property PrivateMemorySize64 -Sum).Sum
    [PSCustomObject]@{ visibleMs = $visibleMs; processes = $members.Count; privateMiB = [math]::Round($bytes / 1MB, 1) } | ConvertTo-Json -Compress
} finally {
    if (-not $app.HasExited) {
        [void]$app.CloseMainWindow()
        if (-not $app.WaitForExit(5000)) { $app.Kill() }
    }
    $app.Dispose()
}
