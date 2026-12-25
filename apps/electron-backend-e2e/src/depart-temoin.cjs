'use strict';
// THROWAWAY (window 8, Dec 25): never on master. The main-process half of depart-nuit.ts, loaded with `-r` after e2e-main-loader.cjs.
// Nobody is attached to the app. It gives the page the PC's own witness (depart-preload.cjs), hears its times once, adds the hour the
// program was started, and closes the app: at once, or after AURORA_DEPART_RESTE ms (the launches that only warm a profile).
const { app, ipcMain, session } = require('electron');
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');

const out = process.env.AURORA_DEPART_SORTIE;
const stay = Number(process.env.AURORA_DEPART_RESTE) || 0;
const hours = {};
const now = () => performance.timeOrigin + performance.now();

if (out) {
    app.once('ready', () => {
        session.defaultSession.registerPreloadScript({
            id: 'aurora-depart',
            type: 'frame',
            filePath: join(__dirname, 'depart-preload.cjs'),
        });
    });
    app.on('browser-window-created', (_event, window) => {
        window.once('show', () => {
            hours.montree ??= now();
        });
    });
    ipcMain.once('aurora-depart', (_event, said) => {
        writeFileSync(
            out,
            JSON.stringify({
                ...said,
                montree: hours.montree ?? null,
                programme: process.getCreationTime(),
            })
        );
        if (!stay) {
            app.exit(0);
            return;
        }
        setTimeout(() => app.quit(), stay);
        setTimeout(() => app.exit(0), stay + 8000);
    });
}
