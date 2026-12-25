'use strict';
// THROWAWAY (window 4, Dec 25): never on master. The main-process half of carte.ts, loaded with `-r` after e2e-main-loader.cjs.
// Nobody is attached to the app: the trace is Electron's own, started at the native `ready`, before the window exists.
// It notes when the window is navigated, loaded and shown, waits for the page's own witness, takes the picture of the end, turns the wheel
// on the home page, saves the trace, and closes the app.
const { app, contentTracing } = require('electron');
const { writeFileSync } = require('node:fs');
const {
    startContentTraceBeforeTheAppIsReady,
} = require('./performance/e2e-content-trace.cjs');

const out = process.env.AURORA_CARTE_SORTIE;
const hours = {};
const note = (what) => {
    hours[what] ??= performance.timeOrigin + performance.now();
};
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

const started = startContentTraceBeforeTheAppIsReady(app, contentTracing, {
    config: {
        recording_mode: 'record-as-much-as-possible',
        trace_buffer_size_in_kb: 400000,
        included_categories: (
            process.env.AURORA_CARTE_CATEGORIES ?? 'devtools.timeline'
        ).split(','),
        excluded_categories: ['*'],
    },
});

const READ = `window.__carte && window.__carte.demarrage
    ? ({ ...window.__carte, origine: performance.timeOrigin })
    : null`;
const WHERE = `(() => {
    const deepest = Math.max(0, ...[...document.querySelectorAll('*')].map((e) => e.scrollTop));
    return { bas: Math.round(deepest), haut: innerHeight, large: innerWidth, mouvement: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'réduites' : 'normales' };
})()`;

async function finish(window) {
    const page = window.webContents;
    // The intro is over about 3.6 s after the page's start: nothing is asked of the page before.
    await wait(5000);
    const until = Date.now() + 30_000;
    let lu = null;
    while (!lu) {
        if (Date.now() > until) throw new Error('the page never said its times');
        lu = await page.executeJavaScript(READ);
        if (!lu) await wait(500);
    }
    await wait(1500);
    writeFileSync(`${out}.png`, (await page.capturePage()).toPNG());
    const avant = await page.executeJavaScript(
        `performance.mark('carte-descente'), ${WHERE}`
    );
    for (let i = 0; i < 12; i++) {
        page.sendInputEvent({
            type: 'mouseWheel',
            x: Math.round(avant.large / 2),
            y: Math.round(avant.haut * 0.7),
            deltaX: 0,
            deltaY: -200,
            canScroll: true,
        });
        await wait(80);
    }
    await wait(1200);
    const apres = await page.executeJavaScript(
        `performance.mark('carte-fin'), ${WHERE}`
    );
    const traced = await started;
    if (traced) await contentTracing.stopRecording(`${out}.trace.json`);
    writeFileSync(
        `${out}.json`,
        JSON.stringify({
            ...lu,
            descente: [avant.bas, apres.bas],
            fenetre: `${avant.large}x${avant.haut}, animations ${avant.mouvement}`,
            heures: hours,
            puce: app.getGPUFeatureStatus(),
            trace: traced,
        })
    );
    app.exit(0);
}

if (out)
    app.on('browser-window-created', (_event, window) => {
        const page = window.webContents;
        note('creee');
        // Heard from the start: VC shows the window before its page.
        window.once('show', () => note('montree'));
        page.once('did-navigate', (_navigated, url) => {
            if (!/\/web\/(?:browser\/)?index\.html/.test(url)) return;
            note('navigue');
            window.once('ready-to-show', () => note('prete'));
            page.once('did-finish-load', () => {
                note('chargee');
                finish(window).catch((error) => {
                    writeFileSync(
                        `${out}.json`,
                        JSON.stringify({ erreur: String(error), heures: hours })
                    );
                    app.exit(1);
                });
            });
        });
    });
