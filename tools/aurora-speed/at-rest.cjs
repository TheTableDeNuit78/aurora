// La 4, 25 déc. 2026 (Hugo #2876, #2877 ; « 2e tour » de freins-2512/FAMILLES.md) — CE QUE L'APP COÛTE QUAND ON N'Y TOUCHE PAS, jamais mesuré :
// le processeur et la mémoire de chaque processus, qui réveille la page, l'app réduite, et ce que la mémoire garde après cinq tours des écrans.
// Dans L'EXE, bureau caché, copie du profil ; aucune chaîne ni film joué.
//   processeur : SystemInfo.getProcessInfo (le temps de processeur de chaque processus, lu par Chromium), deux lectures, rien entre les deux.
//                En % d'UN cœur : 100 = un cœur entier.
//   mémoire    : lue APRÈS chaque attente, jamais pendant (Windows : Get-Process ; Linux : /proc).
//   qui        : dans une trace de 20 s, chaque réveil de la page, sa cadence, son temps et le début de son code. Après l'attente : tracer coûte.
//   tours      : films, séries, Direct, Favoris, Historique, Téléchargements, Accueil ; à la fin de chaque tour, la mémoire ramassée, puis comptée.
//   réduite    : la fenêtre réduite pour de vrai (reduire.ps1), prouvée par document.visibilityState ; en dernier, Playwright débranché.
// TÉMOINS : la page occupée 30 % du temps, puis 5 000 éléments et 10 Mo gardés exprès. Pas vus : rien à conclure.
//   node sonde.cjs <port> <sortie.json> [--sans-animations]      VITE=0.1 : toutes les attentes au dixième (l'essai à blanc)
//   Code 0 : tout mesuré ; 1 : une partie ratée, dite ; 4 : refusé.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const VITE = Number(process.env.VITE || 1);
const S = (s) => Math.max(300, Math.round(s * 1000 * VITE));
const TOURS = Number(process.env.TOURS || 5);
const T = (id) => `[data-test-id="${id}"]`;
const onglet = (cle) => `${T(`bar-tab-${cle}`)}, ${T(`rail-more-tab-${cle}`)}`;
const CARTE = 'app-grid-list mat-card:not(.grid-card--tile)';
// va : le clic qui ouvre ; jusqua : ce qui doit se voir (plein ou vide, l'écran est là)
const ECRANS = {
    accueil: { va: T('bar-brand'), jusqua: '.rails-page' },
    films: { va: onglet('movies'), jusqua: CARTE },
    series: { va: onglet('series'), jusqua: CARTE },
    direct: { va: onglet('live'), jusqua: '.channel-tile-name' },
    favoris: {
        va: onglet('favorites'),
        jusqua: '.fav-family__title, .fav-empty__title',
    },
    historique: {
        va: onglet('history'),
        jusqua: '.hist-day .hist-row, .hist-empty__title',
    },
    telechargements: { va: onglet('downloads'), jusqua: T('downloads-tabs') },
    reglages: { va: T('bar-settings'), jusqua: T('settings-page-header') },
};
const AU_REPOS = ['films', 'direct', 'telechargements', 'reglages'];
const TOUR = [
    'films',
    'series',
    'direct',
    'favoris',
    'historique',
    'telechargements',
    'accueil',
];
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const arrondi = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
const court = (x) => String(x.message).split('\n')[0].slice(0, 200);

/** Les processus de l'app : { pid: { type, cpu } }, `cpu` en secondes depuis le départ de chacun. */
async function processus(cdp) {
    const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
    return Object.fromEntries(
        processInfo.map((p) => [p.id, { type: p.type, cpu: p.cpuTime }])
    );
}

/** Le % d'un cœur que chaque processus a pris entre deux lectures ; né ou parti entre les deux : dit, jamais compté. */
function partDuProcesseur(avant, apres, ms) {
    const chacun = [];
    const changes = [];
    for (const [pid, { type, cpu }] of Object.entries(apres)) {
        if (!avant[pid]) changes.push(`${type} né`);
        else
            chacun.push({
                type,
                pid: Number(pid),
                pourcent: arrondi(
                    (100 * (cpu - avant[pid].cpu)) / (ms / 1000),
                    2
                ),
            });
    }
    for (const [pid, { type }] of Object.entries(avant))
        if (!apres[pid]) changes.push(`${type} parti`);
    return {
        total: arrondi(
            chacun.reduce((s, p) => s + p.pourcent, 0),
            2
        ),
        chacun,
        changes,
    };
}

/** La mémoire de chaque processus, en Mo : `prive` (à lui seul) et `presente` (en mémoire vive, les morceaux partagés compris). */
function memoire(pids) {
    if (process.platform === 'win32') {
        const lu = execFileSync(
            'powershell.exe',
            [
                '-NoProfile',
                '-WindowStyle',
                'Hidden',
                '-Command',
                `Get-Process -Id ${pids.join(',')} -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Id) $($_.PrivateMemorySize64) $($_.WorkingSet64)" }`,
            ],
            { encoding: 'utf8', windowsHide: true }
        );
        return Object.fromEntries(
            lu
                .trim()
                .split(/\r?\n/)
                .map((l) => l.split(' ').map(Number))
                .map(([pid, p, w]) => [
                    pid,
                    {
                        prive: Math.round(p / 1048576),
                        presente: Math.round(w / 1048576),
                    },
                ])
        );
    }
    const champ = (t, nom) =>
        Math.round(
            Number(
                (new RegExp(`^${nom}:\\s+(\\d+)`, 'm').exec(t) || [])[1] || 0
            ) / 1024
        );
    return Object.fromEntries(
        pids.map((pid) => {
            const t = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
            return [
                pid,
                { prive: champ(t, 'RssAnon'), presente: champ(t, 'VmRSS') },
            ];
        })
    );
}

/** Ouvrir l'écran par son bouton (passé sous « ⋯ » : l'ouvrir d'abord), puis 2 s. */
async function ouvrir(page, nom) {
    const { va, jusqua } = ECRANS[nom];
    const vu = async (s) => {
        for (const l of await page.locator(s).all())
            if (await l.isVisible().catch(() => false)) return l;
        return null;
    };
    let bouton = null;
    for (let i = 0; i < 60 && !bouton; i++) {
        bouton = await vu(va);
        if (!bouton && i === 10) await (await vu(T('rail-more')))?.click();
        if (!bouton) await pause(100);
    }
    if (!bouton) throw new Error(`rien à toucher : ${va}`);
    await bouton.evaluate((e) => e.click());
    await page
        .locator(jusqua)
        .filter({ visible: true })
        .first()
        .waitFor({ timeout: 20000 });
    await pause(S(2));
}

/** Ce qu'une trace de Chromium dit de la page au repos : combien de fois chaque chose, et son temps. */
function lireTrace(texte) {
    const { traceEvents } = JSON.parse(texte);
    const GARDES = new Set([
        'TimerFire',
        'FireAnimationFrame',
        'FunctionCall',
        'UpdateLayoutTree',
        'Layout',
        'Paint',
        'Commit',
        'DrawFrame',
        'EventDispatch',
        'MajorGC',
        'MinorGC',
        'RunTask',
        'FireIdleCallback',
    ]);
    const r = {};
    for (const e of traceEvents) {
        if (!GARDES.has(e.name) || !['X', 'I', 'i'].includes(e.ph)) continue;
        const v = (r[e.name] ??= { fois: 0, ms: 0 });
        v.fois++;
        v.ms += (e.dur || 0) / 1000;
    }
    for (const v of Object.values(r)) v.ms = arrondi(v.ms);
    return r;
}

/**
 * Qui réveille la page, lu dans une trace : chaque réveil (minuterie, image, évènement, message) sous la première fonction qu'il lance.
 * L'app n'a pas zone.js (performance-build-config.spec.ts). Une minuterie posée avant la trace n'y dit pas son délai : sa cadence est
 * alors comptée, et porte un « ~ ».
 */
function quiReveille(texte, secondes) {
    const NOMS = {
        TimerFire: 'minuterie',
        FireAnimationFrame: 'image',
        EventDispatch: 'évènement',
        FireIdleCallback: 'temps libre',
        FunctionCall: 'message',
    };
    const delais = new Map();
    const fils = new Map();
    for (const e of JSON.parse(texte).traceEvents) {
        if (e.name === 'TimerInstall' && e.args?.data)
            delais.set(`${e.pid}.${e.args.data.timerId}`, e.args.data.timeout);
        if (e.ph !== 'X' || !NOMS[e.name]) continue;
        const fil = `${e.pid}.${e.tid}`;
        if (!fils.has(fil)) fils.set(fil, []);
        fils.get(fil).push(e);
    }
    const vus = new Map();
    const compter = ({ e, appel }) => {
        const d = e.args?.data ?? {};
        const ou = appel
            ? `${String(appel.url ?? '')
                  .split('/')
                  .pop()}:${appel.lineNumber}:${appel.columnNumber} ${appel.functionName || '(sans nom)'}`
            : 'aucune fonction';
        const source = `${NOMS[e.name]}${e.name === 'EventDispatch' ? ` ${d.type}` : ''}`;
        const delai =
            e.name === 'TimerFire'
                ? (delais.get(`${e.pid}.${d.timerId}`) ?? null)
                : null;
        const cle = `${source}|${delai}|${ou}`;
        const v = vus.get(cle) ?? {
            source,
            delai,
            ou,
            code: ou,
            script: appel?.scriptId,
            ligne: appel?.lineNumber,
            colonne: appel?.columnNumber,
            fois: 0,
            ms: 0,
        };
        v.fois++;
        v.ms += (e.dur || 0) / 1000;
        vus.set(cle, v);
    };
    for (const l of fils.values()) {
        l.sort((a, b) => a.ts - b.ts || (b.dur || 0) - (a.dur || 0));
        let racine = null;
        for (const e of l) {
            if (racine && e.ts < racine.fin) {
                if (e.name === 'FunctionCall') racine.appel ??= e.args?.data;
                continue;
            }
            if (racine) compter(racine);
            racine = {
                e,
                fin: e.ts + (e.dur || 0),
                appel: e.name === 'FunctionCall' ? e.args?.data : null,
            };
        }
        if (racine) compter(racine);
    }
    return [...vus.values()]
        .map((v) => ({
            ...v,
            ms: arrondi(v.ms, 2),
            delai: v.delai ?? `~${Math.round((secondes * 1000) / v.fois)}`,
        }))
        .sort((a, b) => b.ms - a.ms);
}

/** Une liaison à Chromium sans Playwright : elle n'imite rien, la page réduite se dit alors « hidden ». */
async function brancher(url) {
    const ws = new WebSocket(url);
    const attend = new Map();
    const ecoute = new Map();
    let n = 0;
    await new Promise((ok, non) => {
        ws.addEventListener('open', ok, { once: true });
        ws.addEventListener(
            'error',
            () => non(new Error(`liaison refusée : ${url}`)),
            { once: true }
        );
    });
    ws.addEventListener('message', ({ data }) => {
        const m = JSON.parse(String(data));
        if (m.method) return ecoute.get(m.method)?.(m.params);
        const [ok, non] = attend.get(m.id) ?? [];
        attend.delete(m.id);
        if (m.error) non?.(new Error(m.error.message));
        else ok?.(m.result);
    });
    return {
        quand: (methode, faire) => ecoute.set(methode, faire),
        send: (method, params = {}) =>
            new Promise((ok, non) => {
                attend.set(++n, [ok, non]);
                ws.send(JSON.stringify({ id: n, method, params }));
            }),
    };
}

/** Les chiffres en peu de lignes, pour une image. */
function resume(r) {
    return [
        `ratés : ${r.rates.join(' ; ') || 'aucun'} | réduire : ${r.reduire} | témoins : ${JSON.stringify([r.temoinProcesseur, r.temoinMemoire])}`,
        ...r.phases.map(
            (p) =>
                `${p.nom} : ${p.processeur.total} % (${p.processeur.chacun.map((c) => `${c.type} ${c.pourcent}`).join(', ')}) ; ${p.memoireTotale.prive} Mo ; ${JSON.stringify(p.page)} ; ${p.demandes} demande(s)`
        ),
        `trace : ${JSON.stringify(r.trace)}`,
        `animations : ${(r.animations || []).join(' ; ')}`,
        ...r.tours.map((x) => JSON.stringify(x)),
        ...(r.qui || [])
            .slice(0, 14)
            .map(
                (q) =>
                    `${q.source} ${q.delai} : ${q.fois} fois, ${q.ms} ms — ${q.code.slice(0, 90)}`
            ),
    ].join('\n');
}

async function mesurer(port, sortie, sansAnimations) {
    const { chromium } = require('@playwright/test');
    let nav = null;
    for (let i = 0; i < 600 && !nav; i++)
        nav = await chromium
            .connectOverCDP(`http://127.0.0.1:${port}`)
            .catch(() => pause(100));
    if (!nav) throw new Error(`CDP ${port} jamais prêt (60 s)`);
    let page = null;
    for (let i = 0; i < 600 && !page; i++) {
        page = nav
            .contexts()[0]
            ?.pages()
            .find((p) => p.url().startsWith('file://'));
        if (!page) await pause(100);
    }
    let tout = await nav.newBrowserCDPSession();
    const r = {
        debut: new Date().toISOString(),
        systeme: process.platform,
        sansAnimations,
        vite: VITE,
        phases: [],
        tours: [],
        rates: [],
    };
    const finir = async (code) => {
        r.fin = new Date().toISOString();
        fs.writeFileSync(sortie, JSON.stringify(r, null, 1));
        process.exitCode = code;
        await tout.send('Browser.close').catch(() => undefined); // panne voulue : déjà fermé
        process.exit();
    };
    if (!page) {
        r.rates.push('aucune page file:// de l’app');
        return finir(1);
    }
    if (sansAnimations) await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(
        (s) =>
            document.querySelector(s) &&
            !document.querySelector('.aurora-intro'),
        '[data-test-id="bar-brand"]',
        { timeout: 60000 }
    );
    let dedans = await page.context().newCDPSession(page);
    await dedans.send('Performance.enable');
    const compteurs = async () =>
        Object.fromEntries(
            (await dedans.send('Performance.getMetrics')).metrics.map((m) => [
                m.name,
                m.value,
            ])
        );
    let demandes = 0;
    page.on('request', (q) => {
        if (/^https?:/.test(q.url())) demandes++;
    });
    const essayer = async (nom, quoi) => {
        try {
            return await quoi();
        } catch (e) {
            r.rates.push(`${nom} : ${court(e)}`);
            console.log(`${nom} : RATÉ — ${court(e)}`);
            return null;
        }
    };

    /** Une attente de `s` secondes sans rien toucher : le processeur entre ses deux bouts, la mémoire après. */
    const repos = async (nom, s) => {
        const c0 = await compteurs();
        const p0 = await processus(tout);
        const d0 = demandes;
        const t0 = process.hrtime.bigint();
        await pause(S(s));
        const p1 = await processus(tout);
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        const c1 = await compteurs();
        const par = (k, f = 1) =>
            arrondi(((c1[k] - c0[k]) * f) / (ms / 1000), 2);
        const m = memoire(Object.keys(p1));
        const phase = {
            nom,
            ms: Math.round(ms),
            processeur: partDuProcesseur(p0, p1, ms),
            page: {
                travailMsParS: par('TaskDuration', 1000),
                codeMsParS: par('ScriptDuration', 1000),
                stylesParS: par('RecalcStyleCount'),
                misesEnPageParS: par('LayoutCount'),
            },
            demandes: demandes - d0,
            memoire: Object.entries(m).map(([pid, v]) => ({
                type: p1[pid]?.type,
                pid: Number(pid),
                ...v,
            })),
        };
        phase.memoireTotale = phase.memoire.reduce(
            (t, v) => ({
                prive: t.prive + v.prive,
                presente: t.presente + v.presente,
            }),
            { prive: 0, presente: 0 }
        );
        r.phases.push(phase);
        console.log(
            `${nom} : ${phase.processeur.total} % d'un cœur, ${phase.memoireTotale.prive} Mo à elle, ${phase.demandes} demande(s)`
        );
        return phase;
    };
    const tracer = async (nom, s) => {
        await nav.startTracing(page, {
            categories: [
                'devtools.timeline',
                'disabled-by-default-devtools.timeline',
                'disabled-by-default-devtools.timeline.frame',
                'toplevel',
                'v8',
            ],
        });
        const t = Date.now();
        await pause(S(s));
        const secondes = (Date.now() - t) / 1000;
        const texte = (await nav.stopTracing()).toString('utf8');
        return {
            nom,
            s: arrondi(secondes),
            ...lireTrace(texte),
            qui: quiReveille(texte, secondes),
        };
    };
    const ramasser = async () => {
        for (let i = 0; i < 3; i++) {
            await dedans.send('HeapProfiler.collectGarbage');
            await pause(300);
        }
        const d = await dedans.send('Memory.getDOMCounters');
        return {
            tasMo: arrondi((await compteurs()).JSHeapUsedSize / 1048576),
            elements: d.nodes,
            ecouteurs: d.jsEventListeners,
            documents: d.documents,
        };
    };

    // 1. La minute d'après le lancement (ce qui se prépare), puis le vrai repos.
    await repos('après le lancement', 60);
    await repos('accueil', 120);
    // 2. Qui réveille la page, l'attente mesurée finie.
    const { qui = [], ...trace } =
        (await essayer('la trace', () => tracer('accueil', 20))) ?? {};
    r.trace = trace;
    r.animations = await page.evaluate(() =>
        document
            .getAnimations()
            .filter((a) => a.playState === 'running')
            .map((a) =>
                `${a.animationName || a.transitionProperty || a.id || '?'} sur ${a.effect?.target?.className?.baseVal ?? a.effect?.target?.className ?? '?'}`.slice(
                    0,
                    120
                )
            )
    );
    await essayer('qui', async () => {
        if (!qui.length) throw new Error('aucun réveil lu dans la trace');
        // Le début du code de chacun, là où il commence dans son fichier construit.
        await dedans.send('Debugger.enable');
        const sources = new Map();
        for (const v of qui.slice(0, 25)) {
            if (v.script === undefined) continue;
            if (!sources.has(v.script))
                sources.set(
                    v.script,
                    (
                        await dedans
                            .send('Debugger.getScriptSource', {
                                scriptId: String(v.script),
                            })
                            .catch(() => ({ scriptSource: '' }))
                    ).scriptSource.split('\n')
                );
            const lignes = sources.get(v.script);
            const debut = (lignes[v.ligne] ?? lignes[v.ligne - 1] ?? '')
                .slice(Math.max(0, v.colonne - 1))
                .replace(/\s+/g, ' ')
                .slice(0, 160);
            v.code = `${v.ou} ${debut}`;
        }
        await dedans.send('Debugger.disable');
        r.qui = qui;
    });
    // 3. Quatre autres écrans laissés ouverts.
    for (const nom of AU_REPOS)
        await essayer(nom, async () => {
            await ouvrir(page, nom);
            await pause(S(5));
            await repos(nom, 20);
        });
    // 4. Les tours : ce que la mémoire garde des écrans quittés.
    await essayer('les tours', async () => {
        await ouvrir(page, 'accueil');
        r.tours.push({ tour: 0, ...(await ramasser()) });
        for (let n = 1; n <= TOURS; n++) {
            for (const nom of TOUR) await ouvrir(page, nom);
            r.tours.push({ tour: n, ...(await ramasser()) });
            console.log(JSON.stringify(r.tours.at(-1)));
        }
    });
    await essayer('accueil après les tours', () =>
        repos('accueil après les tours', 30)
    );
    // 5. Les témoins.
    await essayer('témoin du processeur', async () => {
        await page.evaluate(() => {
            window.__temoin = setInterval(() => {
                const t = performance.now();
                while (performance.now() - t < 30);
            }, 100);
        });
        const p = await repos('témoin (page occupée 30 %)', 10);
        await page.evaluate(() => clearInterval(window.__temoin));
        const vu = p.processeur.chacun
            .filter((c) => c.type === 'renderer')
            .reduce((s, c) => s + c.pourcent, 0);
        r.temoinProcesseur = { vu, juste: vu >= 20 && vu <= 50 };
    });
    await essayer('témoin de la mémoire', async () => {
        const avant = await ramasser();
        await page.evaluate(() => {
            window.__garde = [
                Array.from({ length: 5000 }, () => document.createElement('i')),
                Array.from({ length: 1310720 }, (_, i) => i + 0.5),
            ];
        });
        const apres = await ramasser();
        await page.evaluate(() => delete window.__garde);
        r.temoinMemoire = {
            elements: apres.elements - avant.elements,
            tasMo: arrondi(apres.tasMo - avant.tasMo),
            juste:
                apres.elements - avant.elements >= 5000 &&
                apres.tasMo - avant.tasMo >= 8,
        };
    });
    // 6. Réduite, en dernier : Playwright débranché (il force « visible » chaque page qu'il touche), par des liaisons nues.
    const lire = async (chemin) =>
        (await fetch(`http://127.0.0.1:${port}/json/${chemin}`)).json();
    await nav.close();
    tout = await brancher((await lire('version')).webSocketDebuggerUrl);
    dedans = await brancher(
        (await lire('list')).find(
            (p) => p.type === 'page' && p.url.startsWith('file://')
        ).webSocketDebuggerUrl
    );
    await dedans.send('Performance.enable');
    dedans.quand('Network.requestWillBeSent', ({ request }) => {
        if (/^https?:/.test(request.url)) demandes++;
    });
    await dedans.send('Network.enable');
    const dansLaPage = async (code) =>
        (
            await dedans.send('Runtime.evaluate', {
                expression: code,
                awaitPromise: true,
                returnByValue: true,
            })
        ).result?.value;
    if (process.platform === 'win32')
        await essayer('réduite', async () => {
            const principal = Object.entries(await processus(tout)).find(
                ([, p]) => p.type === 'browser'
            )?.[0];
            const ps = (geste) =>
                execFileSync(
                    'powershell.exe',
                    [
                        '-NoProfile',
                        '-WindowStyle',
                        'Hidden',
                        '-ExecutionPolicy',
                        'Bypass',
                        '-File',
                        path.join(__dirname, 'reduire.ps1'),
                        '-Bureau',
                        process.env.BUREAU ||
                            `aurora-mesure-speed-${process.env.SPEED_WINDOW || 'f4'}`,
                        '-Id',
                        principal,
                        '-Geste',
                        geste,
                    ],
                    { encoding: 'utf8', windowsHide: true }
                ).trim();
            r.vueAvant = await dansLaPage('document.visibilityState');
            let vue = null;
            // Le premier geste se perd parfois (window-visibility.e2e.ts, 19 déc.) : rendue, puis réduite à nouveau, cinq fois au plus.
            for (let i = 0; i < 5 && vue !== 'hidden'; i++) {
                if (i) ps('rendre');
                r.reduire = ps('reduire');
                for (let k = 0; k < 20 && vue !== 'hidden'; k++) {
                    await pause(100);
                    vue = await dansLaPage('document.visibilityState');
                }
            }
            if (vue !== 'hidden')
                throw new Error(
                    `la page se dit encore « ${vue} » (${r.reduire})`
                );
            await pause(S(8));
            await repos('réduite', 60);
            ps('rendre');
            await pause(1000);
        });
    // L'essai à blanc sur GitHub ne rend que des images : ses chiffres s'écrivent dans la sienne.
    if (process.env.MONTRER)
        await dansLaPage(`{
      const place = document.createElement('pre')
      place.textContent = ${JSON.stringify(resume(r))}
      place.style.cssText = 'position:fixed;inset:0;z-index:99999;margin:0;padding:6px;background:#fff;color:#000;font:11px/1.25 monospace;white-space:pre-wrap;overflow:hidden'
      document.body.append(place)
    }`);
    const image = await dedans
        .send('Page.captureScreenshot', { format: 'png' })
        .catch(() => null);
    if (image)
        fs.writeFileSync(
            sortie.replace(/\.json$/, '.png'),
            Buffer.from(image.data, 'base64')
        );
    return finir(
        r.rates.length || !r.temoinProcesseur?.juste || !r.temoinMemoire?.juste
            ? 1
            : 0
    );
}

module.exports = { partDuProcesseur, memoire, lireTrace, quiReveille, mesurer };

if (require.main === module) {
    const [port, sortie, option] = process.argv.slice(2);
    if (!port || !sortie) {
        console.error(
            'usage : node sonde.cjs <port> <sortie.json> [--sans-animations]'
        );
        process.exit(2);
    }
    const racine =
        process.env.AURORA_MAIN || path.resolve(__dirname, '../../../..');
    const profil = path.join(
        racine,
        '.aurora',
        `profil-mesure-speed-${process.env.SPEED_WINDOW || 'f4'}`
    );
    if (
        !process.env.SANS_PROFIL &&
        (!fs.existsSync(profil) ||
            fs.existsSync(path.join(profil, 'firebase-backup.json')))
    ) {
        console.error(
            `REFUS : ${profil} absent, ou branché à la sauvegarde en ligne`
        );
        process.exit(4);
    }
    mesurer(port, sortie, option === '--sans-animations').catch(async (e) => {
        console.error('ERREUR', e.message);
        const nav = await require('@playwright/test')
            .chromium.connectOverCDP(`http://127.0.0.1:${port}`)
            .catch(() => null);
        if (nav)
            await (
                await nav.newBrowserCDPSession()
            )
                .send('Browser.close')
                .catch(() => undefined);
        process.exit(1);
    });
}
