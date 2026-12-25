'use strict';
// Aurora hidden by its cross, then brought back by its Desktop icon (window 3, 25 Dec 2026, 5-ROUVRIR-AURORA-CACHEE-F3): in THE EXE, on the hidden
// desktop. The icon starts a second Aurora.exe, there only to bring the first one's window back; it used to load the whole program before asking.
// Every time starts at the launch of that second program (cachee-lanceur.cjs), on this PC's clock:
//   revenue : the page knows it is seen again (the window is shown);
//   image   : its first image since then is finished, layout and painting included — the « contenu » the ceilings read;
//   fini    : the second program has left (nobody waits for it).
// Two steps, « aurora-rouverte »: tour 1 the first reopening of the pass (the program's files may be cold), tour 2 the middle of the others.
// The witness, the Settings page, is opened first: nothing of this in its click. No film, no provider.
// Three traps, two seen before the first pass (25 Dec 2026, 01:25), the last one by it (07:19):
//   - Playwright holds every page it drives « visible » (Emulation.setFocusEmulationEnabled): a hidden window would never be seen. Its own
//     session must let go; ours cannot undo it (apps/electron-backend-e2e/src/real-window-state.fixture.ts);
//   - window.close() is not the cross: the page plays its own end first, and says « hidden » ever after. The cross sends WM_CLOSE to the window;
//   - on the hidden desktop the page is never told « hidden », its window never seen for real: pass.sh starts this probe's exe with a covered window
//     counted as seen.
//   node measure-cachee.cjs <port> <out.json> [--sans-animations]     (called by pass.sh; SPEED_WINDOW, AURORA_MAIN and CACHEE_EXE set)
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { ECRANS, etapeDansLaPage } = require('./measure-pages.cjs');

const FOIS = Number(process.env.CACHEE_FOIS || 6);
const CACHEE_MS = Number(process.env.CACHEE_MS || 3000);
const PORT_LANCEUR = 9399;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function jusqua(quoi, fait, delai = 15000) {
    const fin = Date.now() + delai;
    for (;;) {
        const r = await fait();
        if (r) return r;
        if (Date.now() > fin)
            throw new Error(`jamais vu en ${delai / 1000} s : ${quoi}`);
        await pause(50);
    }
}

/** What the launcher on the exe's desktop answers. */
function demanderA(port) {
    return (chemin, delai = 25000) =>
        new Promise((ok, non) => {
            const r = http.get(
                { host: '127.0.0.1', port, path: chemin, timeout: delai },
                (res) => {
                    let texte = '';
                    res.on('data', (d) => (texte += d));
                    res.on('end', () => ok(JSON.parse(texte)));
                }
            );
            r.on('timeout', () =>
                r.destroy(new Error(`le lanceur ne répond pas (${chemin})`))
            );
            r.on('error', non);
        });
}

/** The page sees its window as it is: Playwright's own session lets go of the focus it plays. */
async function voirLaVraieFenetre(page) {
    const session =
        page._connection?.toImpl?.(page)?.delegate?._mainFrameSession?._client;
    if (typeof session?.send !== 'function')
        throw new Error(
            'la session de Playwright n’est plus là où la 1.66.1 la garde (real-window-state.fixture.ts)'
        );
    await session.send('Emulation.setFocusEmulationEnabled', {
        enabled: false,
    });
}

/** In the page: notes when its window leaves, when it is back, and when its first image since is finished. False when it already says hidden. */
function guetterLeRetour() {
    if (document.visibilityState === 'hidden') return false;
    const vue = { cachee: null, revenue: null, image: null };
    window.__cachee = vue;
    const guet = () => {
        if (document.visibilityState === 'hidden') {
            vue.cachee = Date.now();
            return;
        }
        if (vue.cachee === null) return;
        vue.revenue = Date.now();
        document.removeEventListener('visibilitychange', guet);
        requestAnimationFrame(() => {
            const canal = new MessageChannel();
            canal.port1.onmessage = () => (vue.image = Date.now());
            canal.port2.postMessage(0);
        });
    };
    document.addEventListener('visibilitychange', guet);
    return true;
}

/** One reopening, out of what the page saw and of what the second program did. */
function lireReouverture(vue, second) {
    if (second.erreur || second.code !== 0)
        throw new Error(`le second programme : ${JSON.stringify(second)}`);
    if (vue.revenue < second.t0)
        throw new Error('la fenêtre est revenue avant le second programme');
    return {
        revenue: vue.revenue - second.t0,
        image: vue.image - second.t0,
        fini: second.fin - second.t0,
    };
}

async function uneReouverture(page, demander, cacheeMs) {
    if (!(await page.evaluate(guetterLeRetour)))
        throw new Error('la page se dit cachée avant la croix');
    const croix = await demander('/croix');
    if (croix.code !== 0)
        throw new Error(`la croix : ${JSON.stringify(croix)}`);
    await jusqua(
        'la fenêtre cachée par la croix',
        () => page.evaluate(() => window.__cachee.cachee !== null),
        5000
    );
    await pause(cacheeMs);
    const second = demander('/go');
    second.catch(() => undefined); // read below; the page's own wait may fail first
    const vue = await jusqua('la fenêtre revenue', () =>
        page.evaluate(() =>
            window.__cachee.image === null ? null : window.__cachee
        )
    );
    return lireReouverture(vue, await second);
}

function milieu(valeurs) {
    const v = [...valeurs].sort((a, b) => a - b);
    const m = v.length >> 1;
    return v.length % 2 ? v[m] : Math.round((v[m - 1] + v[m]) / 2);
}

/** The two steps the ceilings read; a pass with fewer reopenings than asked for is an error, never a time. */
function enEtapes(gestes, fois, erreur = null) {
    const ecran = 'aurora-rouverte';
    const manque =
        erreur ||
        (gestes.length < fois
            ? `${gestes.length} réouverture(s) sur ${fois}`
            : null);
    if (manque) return [1, 2].map((tour) => ({ ecran, tour, erreur: manque }));
    const lire = (tour, liste) => ({
        ecran,
        tour,
        contenu: milieu(liste.map((g) => g.image)),
        revenue: milieu(liste.map((g) => g.revenue)),
        fini: milieu(liste.map((g) => g.fini)),
    });
    return [lire(1, gestes.slice(0, 1)), lire(2, gestes.slice(1))];
}

/** Hidden, then brought back, `fois` times; `demander` speaks to the launcher. Stops at the first one that fails, and says why. */
async function mesurer(
    page,
    demander,
    { fois = FOIS, cacheeMs = CACHEE_MS, noter = () => undefined } = {}
) {
    const gestes = [];
    let erreur = null;
    try {
        await voirLaVraieFenetre(page);
        for (let n = 1; n <= fois; n++) {
            const geste = {
                fois: n,
                ...(await uneReouverture(page, demander, cacheeMs)),
            };
            gestes.push(geste);
            noter(geste);
            await pause(700);
        }
    } catch (e) {
        erreur = String(e?.message ?? e).split('\n')[0];
    }
    return { gestes, erreur, etapes: enEtapes(gestes, fois, erreur) };
}

module.exports = { demanderA, enEtapes, lireReouverture, mesurer };

async function connecter(port) {
    const { chromium } = require('@playwright/test');
    for (let i = 0; i < 240; i++) {
        try {
            return await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        } catch {
            await pause(250); // the exe does not listen yet
        }
    }
    throw new Error(`CDP ${port} jamais prêt (60 s)`);
}

/** The launcher, on the exe's own hidden desktop: Chromium finds the Aurora already open on its own desktop only. */
function ouvrirLeLanceur(exe) {
    const principal = path.resolve(process.env.AURORA_MAIN);
    const fenetre = process.env.SPEED_WINDOW;
    const bureau = path.join(
        principal,
        'notes',
        'mesures-hooks',
        'bureau-cache.ps1'
    );
    const profil = path.join(
        principal,
        '.aurora',
        `profil-mesure-speed-${fenetre}`
    );
    for (const f of [exe, bureau, profil])
        if (!fs.existsSync(f)) throw new Error(`introuvable : ${f}`);
    const ligne = [
        process.execPath,
        path.join(__dirname, 'cachee-lanceur.cjs'),
        String(PORT_LANCEUR),
        exe,
        '--mute-audio',
    ];
    spawn(
        'powershell.exe',
        [
            '-NoProfile',
            '-WindowStyle',
            'Hidden',
            '-ExecutionPolicy',
            'Bypass',
            '-File',
            bureau,
            '-Bureau',
            `aurora-mesure-speed-${fenetre}`,
            '-Dossier',
            __dirname,
            '-Ligne',
            ligne.map((mot) => `"${mot}"`).join(' '),
        ],
        {
            stdio: 'inherit',
            windowsHide: true,
            env: { ...process.env, IPTVNATOR_E2E_DATA_DIR: profil },
        }
    );
}

async function passage(port, sortie, option) {
    const exe = path.join(path.resolve(process.env.CACHEE_EXE), 'Aurora.exe');
    const demander = demanderA(PORT_LANCEUR);
    const resultat = {
        port,
        debut: new Date().toISOString(),
        sansAnimations: option === '--sans-animations',
        cacheeMs: CACHEE_MS,
        etapes: [],
        gestes: [],
        erreur: null,
    };
    const nav = await connecter(port);
    try {
        const page = await jusqua(
            'la page de l’app',
            () =>
                nav
                    .contexts()[0]
                    ?.pages()
                    .find((p) => p.url().startsWith('file://')),
            60000
        );
        await page.waitForLoadState('domcontentloaded');
        if (resultat.sansAnimations)
            await page.emulateMedia({ reducedMotion: 'reduce' });
        const accueil = () =>
            page.evaluate(
                () =>
                    !document.querySelector('.aurora-intro') &&
                    [...document.querySelectorAll('.rails-page img')].some(
                        (i) => i.complete && i.naturalWidth > 0
                    )
            );
        await jusqua('l’Accueil', accueil, 60000);
        await pause(4000);
        resultat.vue = await page.evaluate(() => ({
            largeur: innerWidth,
            hauteur: innerHeight,
            dpr: devicePixelRatio,
        }));
        const temoin = await page.evaluate(etapeDansLaPage, {
            ecran: 'reglages-page',
            ...ECRANS.reglages,
        });
        resultat.etapes.push({ ...temoin, tour: 1 });
        console.log(JSON.stringify(temoin));
        await page.locator(ECRANS.accueil.cible).first().click();
        await jusqua('l’Accueil, après les Réglages', accueil);
        await pause(2000);
        ouvrirLeLanceur(exe);
        await jusqua(
            'le lanceur',
            () => demander('/', 1000).catch(() => null),
            20000
        );
        const lu = await mesurer(page, demander, {
            noter: (geste) => console.log(JSON.stringify(geste)),
        });
        resultat.etapes.push(...lu.etapes);
        resultat.gestes = lu.gestes;
        resultat.erreur = lu.erreur;
    } catch (e) {
        resultat.erreur = String(e?.message ?? e).split('\n')[0];
        // Not a hole in the table: the step says why it is missing.
        if (!resultat.etapes.some((e2) => e2.ecran === 'aurora-rouverte'))
            resultat.etapes.push(...enEtapes([], FOIS, resultat.erreur));
    }
    resultat.fin = new Date().toISOString();
    fs.writeFileSync(sortie, `${JSON.stringify(resultat, null, 1)}\n`);
    if (resultat.erreur) console.error('ERREUR', resultat.erreur);
    await demander('/fin', 2000).catch(() => null);
    // Browser.close quits for real, a hidden window too.
    const cdp = await nav.newBrowserCDPSession().catch(() => null);
    await cdp?.send('Browser.close').catch(() => null);
    return resultat.erreur ||
        resultat.etapes.some((e) => e.erreur || typeof e.contenu !== 'number')
        ? 1
        : 0;
}

if (require.main === module) {
    const [port, sortie, option] = process.argv.slice(2);
    if (!port || !sortie || !process.env.CACHEE_EXE) {
        console.error(
            'usage : CACHEE_EXE=<dossier de l’exe> node measure-cachee.cjs <port> <sortie.json> [--sans-animations]'
        );
        process.exit(2);
    }
    passage(port, sortie, option).then(
        (code) => process.exit(code),
        (e) => {
            console.error('ERREUR', e.message);
            process.exit(1);
        }
    );
}
