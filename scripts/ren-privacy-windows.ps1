# Enumerate every visible top-level window on the desktop. Collecting windows on
# other displays is deliberately conservative: an excluded app cannot be missed
# because a monitor's coordinate system changed.
$ErrorActionPreference = 'Stop'
$source = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;

public static class RenWindowInventory {
    public sealed class AppWindow {
        public string bundle { get; set; }
        public string name { get; set; }
    }
    private delegate bool WindowCallback(IntPtr window, IntPtr state);
    [DllImport("user32.dll", SetLastError = true)] private static extern bool EnumWindows(WindowCallback callback, IntPtr state);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll", SetLastError = true)] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [StructLayout(LayoutKind.Sequential)] private struct Rect { public int left, top, right, bottom; }

    public static List<AppWindow> VisibleApps() {
        var result = new List<AppWindow>();
        var seen = new HashSet<uint>();
        if (!EnumWindows((window, state) => {
            if (!IsWindowVisible(window)) return true;
            Rect rect;
            if (!GetWindowRect(window, out rect)) {
                result.Add(new AppWindow { bundle = "", name = "Unknown" });
                return true;
            }
            if (rect.right <= rect.left || rect.bottom <= rect.top) return true;
            uint processId;
            if (GetWindowThreadProcessId(window, out processId) == 0 || processId == 0) {
                result.Add(new AppWindow { bundle = "", name = "Unknown" });
                return true;
            }
            if (!seen.Add(processId)) return true;
            try {
                var process = Process.GetProcessById((int)processId);
                var name = process.ProcessName;
                result.Add(new AppWindow { bundle = "win32." + name.ToLowerInvariant(), name = name });
            } catch {
                // The caller rejects unknown ownership and stops capture.
                result.Add(new AppWindow { bundle = "", name = "Unknown" });
            }
            return true;
        }, IntPtr.Zero)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
        return result;
    }
}
'@
Add-Type -TypeDefinition $source -ErrorAction Stop
$apps = [RenWindowInventory]::VisibleApps()
$json = ConvertTo-Json -InputObject @($apps) -Compress -Depth 3
Write-Output "REN_PRIVACY_INVENTORY:$json"
