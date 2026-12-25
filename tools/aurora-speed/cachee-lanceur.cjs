'use strict';
// Put on the exe's hidden desktop by measure-cachee.cjs (window 3, 25 Dec 2026, 5-ROUVRIR-AURORA-CACHEE-F3): what it starts stays there (a program
// inherits its parent's desktop), Chromium finds the Aurora already open on its own desktop only, and a window is only reached from its desktop.
//   node cachee-lanceur.cjs <port> <the program> [its arguments…]
//   GET /       : { pret }
//   GET /croix  : the program's window closed by its cross (WM_CLOSE, what the cross sends) — { code }: 0 done, 2 not one window alone (with the ones
//                 seen), 3 refused, 4 the windows could not be read
//   GET /go     : the program started once more, answered when it has left — { t0, fin, code }
//   GET /fin    : leaves
const http = require('node:http');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');

const USER32 = `Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class Fenetres {
    delegate bool Une(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(Une une, IntPtr l);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint quoi);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder t, int n);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
    public static string Toutes() {
        var r = new StringBuilder();
        EnumWindows((h, l) => {
            uint pid; GetWindowThreadProcessId(h, out pid);
            var c = new StringBuilder(256); GetClassName(h, c, 256);
            r.Append(h.ToInt64()).Append(' ').Append(pid).Append(IsWindowVisible(h) ? " vue " : " non ").Append(GetWindow(h, 4).ToInt64()).Append(' ').Append(c).Append('\\n');
            return true;
        }, IntPtr.Zero);
        return r.ToString();
    }
}
'@
`;

/** Every window of this desktop, topmost first, out of « number, process, vue or non, owner, class » a line; Windows' high numbers read negative. */
function lireFenetres(texte) {
    return texte
        .split(/\r?\n/)
        .map((ligne) =>
            /^(-?\d+) (\d+) (vue|non) (-?\d+) (.+)$/.exec(ligne.trim())
        )
        .filter(Boolean)
        .map(([, h, pid, vue, de, classe]) => ({
            h,
            pid: Number(pid),
            vue: vue === 'vue',
            de,
            classe,
        }));
}

/**
 * The program's own window, Chromium's; null when it is not one alone. Not Process.CloseMainWindow: it closes the first window seen, and Windows 11
 * adds its own to the program's, above it (« UAC Input Indicator », 25 Dec 2026, 07:50): the cross went to them, Aurora stayed open.
 */
function fenetreDuProgramme(fenetres) {
    const siennes = fenetres.filter(
        (f) => f.classe === 'Chrome_WidgetWin_1' && f.vue && f.de === '0'
    );
    return siennes.length === 1 ? siennes[0] : null;
}

/** A PowerShell script, its code and what it printed; stopped after 20 s. */
function powershell(script) {
    const encode = Buffer.from(script, 'utf16le').toString('base64');
    return new Promise((ok) =>
        execFile(
            'powershell.exe',
            ['-NoProfile', '-EncodedCommand', encode],
            { windowsHide: true, timeout: 20000 },
            (erreur, texte) =>
                ok({ code: erreur ? erreur.code || 1 : 0, texte })
        )
    );
}

/** The cross of the program called `nom`. */
async function fermerParLaCroix(nom) {
    const lu = await powershell(
        `$ErrorActionPreference = 'Stop'; ${USER32}[Fenetres]::Toutes(); 'pids ' + (@(Get-Process -Name '${nom.replace(/'/g, "''")}' -ErrorAction SilentlyContinue | ForEach-Object { $_.Id }) -join ' ')`
    );
    const pids = /^pids ?(.*?)\r?$/m.exec(lu.texte);
    if (lu.code !== 0 || !pids) return { code: 4, lu: lu.code };
    const lesPids = pids[1].split(' ').filter(Boolean).map(Number);
    const vues = lireFenetres(lu.texte).filter((f) => lesPids.includes(f.pid));
    const elle = fenetreDuProgramme(vues);
    if (!elle) return { code: 2, vues };
    const { code } = await powershell(
        `${USER32}if (-not [Fenetres]::PostMessage([IntPtr]${elle.h}, 0x10, [IntPtr]::Zero, [IntPtr]::Zero)) { exit 3 }`
    );
    return { code };
}

/** Starts a program, answers when it has left; stopped after 20 s. */
function lancer(quoi, args) {
    return new Promise((ok) => {
        const t0 = Date.now();
        const enfant = spawn(quoi, args, {
            stdio: 'ignore',
            windowsHide: true,
        });
        const garde = setTimeout(() => enfant.kill(), 20000);
        const rendre = (r) => {
            clearTimeout(garde);
            ok({ t0, fin: Date.now(), ...r });
        };
        enfant.once('error', (e) => rendre({ erreur: String(e) }));
        enfant.once('exit', (code, signal) => rendre({ code, signal }));
    });
}

function servir([port, programme, ...options]) {
    const nom = path.basename(programme).replace(/\.exe$/i, '');
    const serveur = http.createServer(async (req, res) => {
        if (req.url === '/fin') {
            res.end('{}');
            setTimeout(() => process.exit(0), 100);
        } else if (req.url === '/go')
            res.end(JSON.stringify(await lancer(programme, options)));
        else if (req.url === '/croix')
            res.end(JSON.stringify(await fermerParLaCroix(nom)));
        else res.end('{"pret":true}');
    });
    serveur.listen(Number(port), '127.0.0.1');
    // Never left behind a measure that was cut.
    setTimeout(() => process.exit(3), 5 * 60000).unref();
}

module.exports = { fenetreDuProgramme, lireFenetres };

if (require.main === module) servir(process.argv.slice(2));
