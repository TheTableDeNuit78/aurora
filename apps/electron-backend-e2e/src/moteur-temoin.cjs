'use strict';
// THROWAWAY (window 1, Dec 25): never on master. Loaded with `-r` after e2e-main-loader.cjs: what the app's own process does at a launch.
// It notes the hours only; nothing is asked of the page. `bloc`: from the page's start to the first moment the thread is free again.
const { app } = require('electron');
const { writeFileSync } = require('node:fs');

const out = process.env.AURORA_MOTEUR_SORTIE;
const now = () => performance.timeOrigin + performance.now();
const read = () => Object.keys(require.cache).length;
const hours = { programme: process.getCreationTime() };
const files = {};
const note = (what) => {
    hours[what] ??= now();
};
const save = () => {
    if (out) writeFileSync(out, JSON.stringify({ files, hours }));
};
// The deferred group runs in the microtasks of the event: forty turns of them later, it is over.
const after = (turns, then) =>
    turns ? queueMicrotask(() => after(turns - 1, then)) : then();

if (out) {
    app.once('ready', () => note('prete'));
    app.on('browser-window-created', (_event, window) => {
        const page = window.webContents;
        note('creee');
        page.on('did-start-loading', () => {
            if (hours.libre) return;
            const from = now();
            const before = read();
            after(40, () => {
                if (read() === before) return;
                hours.navigation = from;
                note('libre');
                files.avant = before;
                files.apres = read();
            });
        });
        page.once('did-navigate', () => note('livree'));
        page.once('dom-ready', () => note('lue'));
        page.once('did-finish-load', () => {
            note('chargee');
            setTimeout(save, 2500);
        });
        window.once('show', () => note('montree'));
    });
    app.on('will-quit', () => {
        save();
        // What V8 compiled is kept for the next launch, as when Hugo closes the app.
        require('node:module').flushCompileCache?.();
    });
}
