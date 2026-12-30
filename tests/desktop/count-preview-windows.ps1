# 仅枚举本轮测试进程的主窗口子控件，分别返回网页宿主总数和可见数。
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;

public static class PreviewWindows {
    delegate bool Visit(IntPtr child, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, Visit visit, IntPtr data);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr child);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern int GetClassName(IntPtr child, StringBuilder name, int capacity);

    public static string Count(IntPtr parent) {
        int total = 0, visible = 0;
        EnumChildWindows(parent, (child, data) => {
            var name = new StringBuilder(128);
            GetClassName(child, name, name.Capacity);
            if (String.Equals(name.ToString(), "Static", StringComparison.OrdinalIgnoreCase)) {
                total++;
                if (IsWindowVisible(child)) visible++;
            }
            return true;
        }, IntPtr.Zero);
        return total + "," + visible;
    }
}
'@
$handle = (Get-Process -Id ([int]$env:MOKIDOWN_PREVIEW_TEST_PID)).MainWindowHandle
if (-not $handle) { throw 'Missing main window' }
[PreviewWindows]::Count($handle)
