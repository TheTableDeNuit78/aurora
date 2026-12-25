'use strict';
// Put on the exe's hidden desktop by measure-cachee.cjs (window 3, 25 Dec 2026, 5-ROUVRIR-AURORA-CACHEE-F3): what it starts stays there (a program
// inherits its parent's desktop), Chromium finds the Aurora already open on its own desktop only, and a window is only reached from its desktop.
//   node cachee-lanceur.cjs <port> <the program> [its arguments…]
//   GET /       : { pret }
//   GET /croix  : the program's window closed by its cross (WM_CLOSE, what the cross sends) — { code }: 0 done, 2 not one window alone, 3 refused
//   GET /go     : the program started once more, answered when it has left — { t0, fin, code }
//   GET /fin    : leaves
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');

const [port, programme, ...options] = process.argv.slice(2);
const NOM = path.basename(programme).replace(/\.exe$/i, '');
const CROIX = [
    `$f = @(Get-Process -Name '${NOM.replace(/'/g, "''")}' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })`,
    'if ($f.Count -ne 1) { exit 2 }',
    'if (-not $f[0].CloseMainWindow()) { exit 3 }',
].join('; ');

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

const serveur = http.createServer(async (req, res) => {
    if (req.url === '/fin') {
        res.end('{}');
        setTimeout(() => process.exit(0), 100);
    } else if (req.url === '/go')
        res.end(JSON.stringify(await lancer(programme, options)));
    else if (req.url === '/croix')
        res.end(
            JSON.stringify(
                await lancer('powershell.exe', [
                    '-NoProfile',
                    '-Command',
                    CROIX,
                ])
            )
        );
    else res.end('{"pret":true}');
});
serveur.listen(Number(port), '127.0.0.1');
// Never left behind a measure that was cut.
setTimeout(() => process.exit(3), 5 * 60000).unref();
