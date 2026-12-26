// The page hidden during a pass (window 6, 26 Dec 2026, 5-MESURE-ECRAN-QUI-CHANGE-PAS-VU-F6; Hugo at 02:03: « J'ai éteint mes écrans. Est-ce que
// c'est peut-être pour ça que des trucs sont faux »). When Windows says the screen is off, or the session locked, Chromium marks every window of
// the app as covered (native_window_occlusion_tracker_win.cc, 150.0.7871.250): the page is hidden, nothing is drawn any more, its times are not
// the app's. The graphics card said « Disabled » with his screens on: it sees nothing. Chromium keeps the history of the page by itself
// (« visibility-state » entries): read once, when the probe closes the app — no listener, no second client during the pass.
//   node -r ./page-cachee.cjs <probe> …     with PAGE_CACHEE=<file>
// One line per hidden time after the first visible one (the window is made hidden, then shown): « cachée de 01:58:03 à 01:58:41 ». Nothing
// hidden: « vue de bout en bout ». Never visible at all: « jamais vue ». Not readable: « illisible : … », and nobody judges the pass on it.
// Not seen: what came before a page loaded again in the middle of a pass (measure-fiches-rouvertes.cjs alone does it), its history starts over.
'use strict';
const fs = require('node:fs');

const heure = (ms) => new Date(ms).toTimeString().slice(0, 8);

/** The hidden times of one page: [{ de, a }] in ms since 1970, `a` null when it was still hidden at the end. */
function cachees({ origine, etats }) {
    const out = [];
    let vue = false;
    for (const { etat, a } of etats) {
        const der = out.at(-1);
        if (etat === 'visible') {
            vue = true;
            if (der && der.a === null) der.a = origine + a;
        } else if (vue && !(der && der.a === null)) {
            out.push({ de: origine + a, a: null });
        }
    }
    return out;
}

/** A page that was never visible is not one seen from end to end: the screens were off before the exe opened. */
function dire(page) {
    if (!page.etats.some((e) => e.etat === 'visible')) return 'jamais vue';
    const temps = cachees(page);
    return temps.length
        ? temps
              .map(
                  (t) =>
                      `cachée de ${heure(t.de)} à ${t.a === null ? 'la fin' : heure(t.a)}`
              )
              .join('\n')
        : 'vue de bout en bout';
}

async function lire(nav, sortie) {
    let dit;
    let limite;
    try {
        const pages = nav
            .contexts()
            .flatMap((c) => c.pages())
            .filter((p) => p.url().startsWith('file://'));
        if (!pages.length) throw new Error('aucune page de l’app');
        const lues = await Promise.race([
            Promise.all(
                pages.map((p) =>
                    p.evaluate(() => ({
                        origine: performance.timeOrigin,
                        etats: performance
                            .getEntriesByType('visibility-state')
                            .map((e) => ({ etat: e.name, a: e.startTime })),
                    }))
                )
            ),
            new Promise((_, non) => {
                limite = setTimeout(
                    () => non(new Error('pas de réponse en 3 s')),
                    3000
                );
            }),
        ]);
        // The app's own page alone: the small floating window is hidden and shown by the app itself.
        const page = lues.find((l) => l.etats.length) ?? lues[0];
        if (!page.etats.length)
            throw new Error('ce Chromium ne garde pas l’histoire de la page');
        dit = dire(page);
    } catch (e) {
        dit = `illisible : ${String(e.message ?? e).split('\n')[0]}`;
    } finally {
        // Left running, it would keep the probe open 3 s more at every pass.
        clearTimeout(limite);
    }
    try {
        fs.writeFileSync(sortie, `${dit}\n`);
    } catch {
        // No file: pass.sh judges nothing, as without a card.
    }
}

/** Every browser this process connects to is read just before the probe asks it to close. */
function brancher(chromium, sortie) {
    const joindre = chromium.connectOverCDP;
    chromium.connectOverCDP = async function (...args) {
        const nav = await joindre.apply(this, args);
        const ouvrir = nav.newBrowserCDPSession;
        nav.newBrowserCDPSession = async function (...rien) {
            const cdp = await ouvrir.apply(nav, rien);
            const envoyer = cdp.send;
            cdp.send = async function (methode, ...reste) {
                if (methode === 'Browser.close') await lire(nav, sortie);
                return envoyer.call(cdp, methode, ...reste);
            };
            return cdp;
        };
        return nav;
    };
}

if (process.env.PAGE_CACHEE) {
    const sortie = process.env.PAGE_CACHEE;
    // For the probe alone: a program it starts, or a worker, must not load this again.
    delete process.env.PAGE_CACHEE;
    let chromium = null;
    try {
        ({ chromium } = require('@playwright/test'));
    } catch {
        // No Playwright here: no file, nothing is judged — never a probe that falls for this.
    }
    if (chromium) brancher(chromium, sortie);
}

module.exports = { brancher, cachees, dire, lire };
