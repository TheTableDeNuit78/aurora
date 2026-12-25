# La 4, 25 dec. 2026 : reduire (ou rendre) la fenetre d'un programme qui vit sur un bureau cache. Rien ne passe au premier plan de Hugo :
# le fil qui parle a la fenetre est pose sur le bureau cache, le seul endroit d'ou elle l'entend.
#   powershell -NoProfile -File reduire.ps1 -Bureau aurora-mesure-speed-f4 -Id <pid du principal> -Geste reduire|rendre
# Ecrit « fenetres N, reduites N » ; code 1 : aucune fenetre visible trouvee.
param(
    [Parameter(Mandatory = $true)] [string] $Bureau,
    [Parameter(Mandatory = $true)] [uint32] $Id,
    [ValidateSet('reduire', 'rendre')] [string] $Geste = 'reduire'
)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;
public static class SurLeBureau {
    delegate bool Vu(IntPtr hwnd, IntPtr l);
    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr OpenDesktop(string name, int flags, bool inherit, uint access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll", SetLastError = true)] static extern bool SetThreadDesktop(IntPtr desktop);
    [DllImport("user32.dll")] static extern bool EnumDesktopWindows(IntPtr desktop, Vu vu, IntPtr l);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr hwnd, int cmd);
    public static string Faire(string bureau, uint id, bool reduire) {
        string dit = "";
        Thread fil = new Thread(() => {
            IntPtr d = OpenDesktop(bureau, 0, false, 0x10000000);
            if (d == IntPtr.Zero) { dit = "bureau introuvable : " + Marshal.GetLastWin32Error(); return; }
            if (!SetThreadDesktop(d)) { dit = "bureau refuse : " + Marshal.GetLastWin32Error(); CloseDesktop(d); return; }
            List<IntPtr> siennes = new List<IntPtr>();
            EnumDesktopWindows(d, (h, l) => {
                uint pid; GetWindowThreadProcessId(h, out pid);
                if (pid == id && IsWindowVisible(h) && GetWindow(h, 4) == IntPtr.Zero) siennes.Add(h);
                return true;
            }, IntPtr.Zero);
            foreach (IntPtr h in siennes) ShowWindowAsync(h, reduire ? 6 : 9);
            Thread.Sleep(700);
            int n = 0;
            foreach (IntPtr h in siennes) if (IsIconic(h)) n++;
            dit = "fenetres " + siennes.Count + ", reduites " + n;
        });
        fil.Start();
        fil.Join();
        return dit;
    }
}
'@
$dit = [SurLeBureau]::Faire($Bureau, $Id, $Geste -eq 'reduire')
Write-Output $dit
if ($dit -notmatch '^fenetres [1-9]') { exit 1 }
