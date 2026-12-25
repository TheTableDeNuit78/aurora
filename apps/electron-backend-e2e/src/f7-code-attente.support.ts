import type { APIRequestContext, Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import {
    cpSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { createServer, request as forwardRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import sharp = require('sharp');
import {
    addXtreamPortal,
    closeElectronApp,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';

// UNE MESURE JETABLE, jamais commitée (la 7, 25 déc. 2026) : ce que coûte le code que V8 prépare au
// premier clic, et jette au bout de trois minutes. « exe » : l'app d'aujourd'hui ; « gardé » : V8 ne jette
// plus rien ; « nommé » : gardé, et les fonctions du premier film dites aux fichiers chargés au repos ;
// « partout » : dites à tous les fichiers, ceux du lancement compris.
export type Cote = 'jeté' | 'exe' | 'gardé' | 'nommé' | 'partout';

const id = (nom: string) => `[data-test-id="${nom}"], [data-testid="${nom}"]`;
const ACCUEIL = id('bar-brand');
const ONGLET = `${id('bar-tab-movies')}, ${id('rail-more-tab-movies')}`;
const CARTE = 'app-grid-list mat-card:not(.grid-card--tile)';
const LIRE = id('vod-primary-action');
const LECTEUR = 'app-web-player-view video';
const FERMER =
    '.player-shell__actions button:has(mat-icon[data-mat-icon-name="close"])';
const IMAGE = "L'IMAGE EST LÀ";

interface Releve {
    marques: Record<string, number>;
    images: number[];
    longues: string[];
    charges: string[];
    origine: number;
}
interface Trace {
    quoi: string;
    /** En ms de l'horloge murale, comme `performance.timeOrigin`. */
    a: number;
    ms?: number;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const maintenant = () => performance.timeOrigin + performance.now();

const LARGE = 137;
const HAUT = 136;
const COTE = 8;

/** Le film de la mesure de l'exe (mp4, H.264 1080p, deux sons AAC), en court. */
function fabriquer(secondes: number, taille: string): Buffer {
    const dossier = mkdtempSync(join(tmpdir(), 'aurora-premier-film-'));
    const fichier = join(dossier, 'film.mp4');
    const son = (hz: number) =>
        `sine=frequency=${hz}:sample_rate=48000:duration=${secondes}`;
    try {
        execFileSync(
            require('ffmpeg-static') as string,
            [
                ...['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i'],
                `testsrc2=size=${taille}:rate=25:duration=${secondes}`,
                ...['-f', 'lavfi', '-i', son(440), '-f', 'lavfi', '-i'],
                ...[son(880), '-map', '0:v', '-map', '1:a', '-map', '2:a'],
                ...['-c:v', 'libx264', '-preset', 'ultrafast'],
                ...['-pix_fmt', 'yuv420p', '-g', '50', '-sc_threshold', '0'],
                ...['-b:v', '4M', '-maxrate', '4M', '-bufsize', '8M'],
                ...['-c:a', 'aac', '-ac', '2', '-b:a', '128k'],
                ...['-movflags', '+faststart', fichier],
            ],
            { stdio: 'pipe', windowsHide: true }
        );
        return readFileSync(fichier);
    } finally {
        rmSync(dossier, { recursive: true, force: true });
    }
}

/** Le faux fournisseur, derrière le nôtre : ses listes, notre film, une fiche en mp4. */
async function fournisseur(film: Buffer, petit: Buffer) {
    const traces: Trace[] = [];
    const noter = (quoi: string) => traces.push({ quoi, a: maintenant() });
    const tete = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': '*',
        'Cache-Control': 'no-store',
    };
    const amont = new URL(xtreamMockServer);
    const serveur = createServer((demande, reponse) => {
        const adresse = new URL(demande.url ?? '/', 'http://127.0.0.1');
        const action = adresse.searchParams.get('action');
        if (/^\/(movie|petit)\//.test(adresse.pathname)) {
            const octets = adresse.pathname.startsWith('/petit') ? petit : film;
            const plage = /^bytes=(\d+)-(\d*)$/.exec(
                demande.headers.range ?? ''
            );
            const debut = Number(plage?.[1] ?? 0);
            const fin = plage?.[2] ? Number(plage[2]) : octets.length - 1;
            noter(`serveur : film demandé (${demande.method}, dès ${debut})`);
            reponse.writeHead(plage ? 206 : 200, {
                ...tete,
                'Content-Type': 'video/mp4',
                'Accept-Ranges': 'bytes',
                'Content-Length': fin - debut + 1,
                ...(plage && {
                    'Content-Range': `bytes ${debut}-${fin}/${octets.length}`,
                }),
            });
            reponse.end(
                demande.method === 'HEAD'
                    ? undefined
                    : octets.subarray(debut, fin + 1)
            );
            return;
        }
        if (action === 'get_vod_info') {
            const vod = adresse.searchParams.get('vod_id');
            const name = `Film de mesure ${vod}`;
            reponse
                .writeHead(200, { ...tete, 'Content-Type': 'application/json' })
                .end(
                    JSON.stringify({
                        info: {
                            name,
                            o_name: name,
                            plot: 'Un film fabriqué pour mesurer le lecteur.',
                            movie_image: '',
                            genre: '',
                            releasedate: '2026-12-22',
                            duration_secs: 40,
                            duration: '00:00:40',
                            video: { codec_name: 'h264', width: 1920 },
                            audio: { codec_name: 'aac', channels: 2 },
                            bitrate: 4000,
                        },
                        movie_data: {
                            stream_id: Number(vod),
                            name,
                            added: '1700000000',
                            category_id: '1',
                            container_extension: 'mp4',
                            custom_sid: '',
                            direct_source: '',
                        },
                    })
                );
            return;
        }
        const dit = `serveur : ${action ?? adresse.pathname}`;
        noter(dit);
        const suite = forwardRequest(
            {
                headers: { ...demande.headers, host: amont.host },
                hostname: amont.hostname,
                method: demande.method,
                path: demande.url,
                port: amont.port,
            },
            (r) => {
                reponse.writeHead(r.statusCode ?? 502, r.headers);
                r.pipe(reponse);
                r.on('end', () => noter(`${dit}, répondu`));
            }
        );
        suite.on('error', () => reponse.destroy());
        demande.pipe(suite);
    });
    await new Promise<void>((r) => serveur.listen(0, '127.0.0.1', r));
    return {
        traces,
        origine: `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`,
        fermer: () => {
            serveur.closeAllConnections();
            serveur.close();
        },
    };
}

/** Dans la page : chaque étape se note elle-même, une seule fois par clic. */
function guetter(): void {
    const g = {
        debut: 0,
        marques: {} as Record<string, number>,
        longues: [] as string[],
        noter: (quoi: string) => {
            if (g.debut && !(quoi in g.marques))
                g.marques[quoi] = performance.now() - g.debut;
        },
    };
    (window as unknown as { __guet: typeof g }).__guet = g;
    performance.setResourceTimingBufferSize(5000);
    const proto = HTMLMediaElement.prototype;
    for (const nom of ['load', 'play'] as const) {
        const vrai = proto[nom] as () => unknown;
        (proto as unknown as Record<string, unknown>)[nom] = function (
            this: HTMLMediaElement
        ) {
            g.noter(`page : ${nom}()`);
            return vrai.apply(this);
        };
    }
    for (const quoi of [
        'loadstart',
        'progress',
        'durationchange',
        'loadedmetadata',
        'loadeddata',
        'canplay',
        'play',
        'playing',
    ])
        document.addEventListener(quoi, () => g.noter(`vidéo : ${quoi}`), true);
    new MutationObserver((lots) => {
        for (const lot of lots) {
            if (lot.type === 'attributes') {
                const e = lot.target as Element;
                if (e.closest('video') && e.getAttribute('src'))
                    g.noter('page : adresse donnée');
                continue;
            }
            for (const n of Array.from(lot.addedNodes)) {
                if (!(n instanceof Element)) continue;
                const a = (s: string) => n.matches(s) || !!n.querySelector(s);
                for (const [s, dit] of [
                    ['app-portal-inline-player', 'page : cadre du lecteur'],
                    ['app-web-player-view', 'page : vue du lecteur'],
                    ['.web-player-defer-placeholder', 'page : place grise'],
                    ['app-html-video-player', 'page : lecteur créé'],
                    ['app-player-controls', 'page : commandes créées'],
                    ['video[src], video source[src]', 'page : adresse donnée'],
                ])
                    if (a(s)) g.noter(dit);
                const v = n.matches('video') ? n : n.querySelector('video');
                if (v) {
                    g.noter('page : <video> créée');
                    (v as HTMLVideoElement).requestVideoFrameCallback(() => {
                        g.noter('vidéo : 1re image peinte');
                        (v as HTMLElement).dataset['vue'] = '1';
                    });
                }
            }
        }
    }).observe(document, {
        attributeFilter: ['src'],
        attributes: true,
        childList: true,
        subtree: true,
    });
    new PerformanceObserver((liste) => {
        for (const e of liste.getEntries()) {
            if (!g.debut) continue;
            const l = e as PerformanceEntry & {
                renderStart: number;
                styleAndLayoutStart: number;
                scripts: {
                    invoker: string;
                    duration: number;
                    startTime: number;
                    forcedStyleAndLayoutDuration: number;
                    sourceFunctionName: string;
                }[];
            };
            const d = (t: number) => Math.round(t - g.debut);
            g.longues.push(
                `${d(l.startTime)}→${d(l.startTime + l.duration)} (rendu ${d(l.renderStart)}, style ${d(l.styleAndLayoutStart)}) ${l.scripts
                    .filter((s) => s.duration >= 4)
                    .map(
                        (s) =>
                            `${s.invoker.slice(-50)} ${s.sourceFunctionName} ${d(s.startTime)}+${Math.round(s.duration)} dont mise en page ${Math.round(s.forcedStyleAndLayoutDuration)}`
                    )
                    .join(' ; ')}`
            );
        }
    }).observe({ type: 'long-animation-frame' });
}

/** « Regarder » cliqué, puis chaque image de la page jusqu'à celle du film. */
function lancer([lire, lecteur, dit]: string[]): Promise<Releve> {
    type Guet = {
        debut: number;
        marques: Record<string, number>;
        longues: string[];
        noter: (quoi: string) => void;
    };
    const g = (window as unknown as { __guet: Guet }).__guet;
    const bouton = Array.from(
        document.querySelectorAll<HTMLButtonElement>(lire)
    ).find((e) => e.getBoundingClientRect().width > 0);
    if (!bouton || bouton.disabled) throw new Error('« Regarder » inerte');
    g.marques = {};
    g.longues = [];
    const images: number[] = [];
    return new Promise((fini, rate) => {
        let vue = 0;
        let derniere = 0;
        const image = () => {
            const t = performance.now() - g.debut;
            images.push(Math.round(t - derniere));
            derniere = t;
            const v = document.querySelector<HTMLVideoElement>(lecteur);
            if (!vue && v && !v.paused && v.dataset['vue']) {
                vue = t;
                g.noter(dit);
                performance.mark('sonde-image');
            }
            if (vue && t > vue + 900) {
                const origine = performance.timeOrigin + g.debut;
                const charges = performance
                    .getEntriesByType('resource')
                    .filter((e) => e.startTime >= g.debut)
                    .map(
                        (e) =>
                            `${Math.round(e.startTime - g.debut)}+${Math.round(e.duration)} ${e.name.split('?')[0].split('/').slice(-2).join('/').slice(-60)}`
                    );
                g.debut = 0;
                fini({
                    marques: g.marques,
                    images,
                    longues: g.longues,
                    charges,
                    origine,
                });
            } else if (t > 25_000) {
                rate(new Error(`pas d'image : ${JSON.stringify(g.marques)}`));
            } else requestAnimationFrame(image);
        };
        requestAnimationFrame(() => {
            g.debut = performance.now();
            performance.mark('sonde-clic');
            bouton.click();
            g.noter('page : le clic est traité');
            requestAnimationFrame(image);
        });
    });
}

/** Un silence chargé, jamais joué : ce que fait la correction (warmPlayerSound). */
function chargerSon(): Promise<number> {
    const debut = performance.now();
    const son = document.createElement('audio');
    son.preload = 'auto';
    return new Promise((fini, rate) => {
        setTimeout(
            () => rate(new Error('le silence ne se charge pas')),
            15_000
        );
        son.addEventListener(
            'canplaythrough',
            () => {
                const ms = performance.now() - debut;
                son.removeAttribute('src');
                son.load();
                fini(ms);
            },
            { once: true }
        );
        son.src = `data:audio/wav;base64,UklGRrQBAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YZABAACA${'gICA'.repeat(133)}`;
    });
}

/** Le n-ième élément visible, touché hors du temps mesuré ; puis son repère. */
async function toucher(page: Page, sur: string, repere: string, n = 0) {
    await page.waitForFunction(
        ([s, i]) => {
            const e = Array.from(
                document.querySelectorAll<HTMLButtonElement>(s)
            ).filter((x) => x.getBoundingClientRect().width > 0)[i];
            if (!e || e.disabled) return false;
            e.click();
            return true;
        },
        [sur, n] as const,
        { timeout: 40_000 }
    );
    await page
        .locator(repere)
        .first()
        .waitFor({ state: 'visible', timeout: 40_000 });
    await pause(1000);
}

async function ecrire(chemin: string, lignes: string[]): Promise<void> {
    const place = Math.floor((LARGE * HAUT) / 4);
    let n = lignes.length;
    let serre = brotliCompressSync(Buffer.from(lignes.join('\n')));
    while (serre.length + 2 > place) {
        n = Math.floor(n * 0.95);
        serre = brotliCompressSync(
            Buffer.from(
                [...lignes.slice(0, n), `… ${lignes.length - n} de plus`].join(
                    '\n'
                )
            )
        );
    }
    const octets = Buffer.alloc(place);
    octets.writeUInt16BE(serre.length);
    serre.copy(octets, 2);
    const large = LARGE * COTE;
    const points = Buffer.alloc(large * HAUT * COTE);
    for (let i = 0; i < LARGE * HAUT; i++) {
        const gris = ((octets[i >> 2] >> (6 - 2 * (i & 3))) & 3) * 85;
        const gauche = (i % LARGE) * COTE;
        const haut = Math.floor(i / LARGE) * COTE;
        for (let y = haut; y < haut + COTE; y++)
            points.fill(gris, y * large + gauche, y * large + gauche + COTE);
    }
    await sharp(points, {
        raw: { width: large, height: HAUT * COTE, channels: 1 },
    })
        .png()
        .toFile(chemin);
}

/** Les outils du paquet (5-LANCEMENT-CODE-GARDE-F4) : les mêmes que ceux de l'exe. */
interface Fonction {
    start: number;
    end: number;
    position: number;
    fingerprint: string;
}
const { hintLine, listFunctions, removeHints } =
    require('../../../tools/packaging/startup-code-hints.cjs') as {
        hintLine(positions: number[]): string;
        listFunctions(code: string): Fonction[];
        removeHints(code: string): string;
    };
const { readStartupFunctions } =
    require('../../../tools/packaging/electron-before-pack.cjs') as {
        readStartupFunctions(): Set<string>;
    };
const WEB = join(__dirname, '../../../dist/apps/web');
const ECRANS = /^(main|chunk|polyfills)-[\w-]+\.js$/;

/** Le code de la page tel que nx l'a bâti, et la place de chaque fonction : lu une fois. */
function lireLesEcrans() {
    const ecrans = new Map<string, { code: string; fonctions: Fonction[] }>();
    for (const nom of readdirSync(WEB).filter((n) => ECRANS.test(n))) {
        const code = removeHints(readFileSync(join(WEB, nom), 'utf8'));
        ecrans.set(nom, { code, fonctions: listFunctions(code) });
    }
    return ecrans;
}
type Ecrans = ReturnType<typeof lireLesEcrans>;

/** Chaque fichier dit d'abord ses fonctions de la liste, comme dans le paquet. */
function nommer(ecrans: Ecrans, liste: Set<string>): number {
    let nommees = 0;
    for (const [nom, { code, fonctions }] of ecrans) {
        const places = fonctions
            .filter((f) => liste.has(f.fingerprint))
            .map((f) => f.position);
        nommees += places.length;
        writeFileSync(
            join(WEB, nom),
            places.length ? hintLine(places) + code : code
        );
    }
    return nommees;
}

/** Un clic, puis chaque image de la page jusqu'à ce que le repère se voie. */
function ouvrir([sur, repere, rang]: [
    string,
    string,
    number,
]): Promise<number> {
    const vu = (s: string) =>
        Array.from(document.querySelectorAll<HTMLElement>(s)).filter(
            (e) => e.getBoundingClientRect().width > 0
        );
    return new Promise((fini, rate) => {
        if (vu(repere).length) return rate(new Error(`${repere} déjà là`));
        const bouton = vu(sur)[rang];
        if (!bouton) return rate(new Error(`${sur} absent`));
        requestAnimationFrame(() => {
            const debut = performance.now();
            bouton.click();
            const image = () => {
                const ms = performance.now() - debut;
                if (vu(repere).length) fini(ms);
                else if (ms > 25_000) rate(new Error(`${repere} ne vient pas`));
                else requestAnimationFrame(image);
            };
            requestAnimationFrame(image);
        });
    });
}

/** Les deux premières dates du lancement, dites par Chromium. */
function premieresImages(): Promise<number[]> {
    return new Promise((fini) => {
        let grande = 0;
        new PerformanceObserver((l) => {
            for (const e of l.getEntries()) grande = e.startTime;
        }).observe({ type: 'largest-contentful-paint', buffered: true });
        setTimeout(
            () =>
                fini([
                    performance.getEntriesByName('first-contentful-paint')[0]
                        ?.startTime ?? 0,
                    grande,
                ]),
            300
        );
    });
}

/** Un ramassage entier de la mémoire (`--expose-gc`), puis ce qui reste, en Mo. */
async function ramasser(): Promise<number> {
    const w = window as unknown as {
        gc(o: { type: string; execution: string }): Promise<void>;
    };
    await w.gc({ type: 'major', execution: 'async' });
    return (
        (performance as unknown as { memory: { usedJSHeapSize: number } })
            .memory.usedJSHeapSize / 1048576
    );
}

/** La mémoire de la page chaque seconde, et chacun de ses ramassages (une chute de 2 Mo). */
function guetterLaMemoire(secondes: number): Promise<string> {
    const lire = () =>
        (performance as unknown as { memory: { usedJSHeapSize: number } })
            .memory.usedJSHeapSize / 1048576;
    return new Promise((fini) => {
        const chutes: string[] = [];
        let avant = lire();
        let n = 0;
        const horloge = setInterval(() => {
            const mo = lire();
            if (avant - mo > 2)
                chutes.push(`${n} s : ${avant.toFixed(0)}→${mo.toFixed(0)}`);
            avant = mo;
            if (++n < secondes) return;
            clearInterval(horloge);
            fini(`${mo.toFixed(1)} Mo ; ramassages : ${chutes.join(', ')}`);
        }, 1000);
    });
}

type App = Awaited<ReturnType<typeof launchElectronApp>>;

/** De l'Accueil à l'image du film : l'onglet Films, une fiche, « Regarder ». */
async function untour(page: Page, carte: number, rester = 0) {
    const pret = (sur: string, n: number) =>
        page.waitForFunction(
            ([s, i]) =>
                Array.from(document.querySelectorAll<HTMLElement>(s)).filter(
                    (e) => e.getBoundingClientRect().width > 0
                ).length > i,
            [sur, n] as const,
            { timeout: 40_000 }
        );
    const ms: Record<string, number> = {};
    await pret(ONGLET, 0);
    ms['onglet Films'] = await page.evaluate(ouvrir, [ONGLET, CARTE, 0]);
    await pret(CARTE, carte);
    await pause(1500);
    ms['fiche'] = await page.evaluate(ouvrir, [CARTE, LIRE, carte]);
    await pause(2500);
    const { marques } = await page.evaluate(lancer, [LIRE, LECTEUR, IMAGE]);
    ms['film : lecteur créé'] = marques['page : lecteur créé'];
    ms['film : image'] = marques[IMAGE];
    let vie = '';
    if (rester) {
        await page.evaluate((s) => {
            const v = document.querySelector<HTMLVideoElement>(s);
            if (v) v.loop = true;
        }, LECTEUR);
        vie = await page.evaluate(guetterLaMemoire, rester);
    }
    await page.evaluate(
        (s) => document.querySelector<HTMLElement>(s)?.click(),
        FERMER
    );
    await page.waitForFunction((s) => !document.querySelector(s), LECTEUR, {
        timeout: 20_000,
    });
    await pause(700);
    await toucher(page, ACCUEIL, '.rails-page');
    return { ms, vie };
}

/** Prêt à mesurer : la page au repos, et le son déjà là (la correction d'à côté). */
async function preparer(app: App) {
    const page = app.mainWindow;
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page
        .locator(ONGLET)
        .first()
        .waitFor({ state: 'visible', timeout: 60_000 });
    await pause(5000);
    await page.evaluate(guetter);
    await page.evaluate(chargerSon);
    return page;
}

/** Les fonctions que le premier tour appelle, et que la page n'avait jamais appelées. */
async function releverLeTour(
    profil: string,
    ecrans: Ecrans,
    parcours: (page: Page) => Promise<unknown> = (page) => untour(page, 0)
) {
    const app = await launchElectronApp(profil, {
        args: ['--js-flags=--no-flush-bytecode'],
    });
    try {
        const cdp = await app.electronApp
            .context()
            .newCDPSession(app.mainWindow);
        const fichier = (url: string) =>
            /\/web\/([^/?#]+\.js)$/.exec(url)?.[1] ?? '';
        // Ce que le lancement a chargé : le reste vient au repos.
        const lancement = new Set<string>();
        cdp.on('Debugger.scriptParsed', ({ url }) =>
            lancement.add(fichier(url))
        );
        await cdp.send('Debugger.enable');
        await cdp.send('Debugger.disable');
        await cdp.send('Profiler.enable');
        await cdp.send('Profiler.startPreciseCoverage', {
            callCount: true,
            detailed: false,
        });
        const page = await preparer(app);
        const prendre = async () => {
            const { result } = await cdp.send('Profiler.takePreciseCoverage');
            const vues = new Set<string>();
            for (const { url, functions } of result)
                for (const { ranges } of functions)
                    if (fichier(url) && ranges[0].count)
                        vues.add(
                            `${fichier(url)}|${ranges[0].startOffset}|${ranges[0].endOffset}`
                        );
            return vues;
        };
        const avant = await prendre();
        await parcours(page);
        const pendant = [...(await prendre())].filter((f) => !avant.has(f));

        const demarrage = readStartupFunctions();
        const fois = new Map<string, number>();
        for (const { fonctions } of ecrans.values())
            for (const { fingerprint } of fonctions)
                fois.set(fingerprint, (fois.get(fingerprint) ?? 0) + 1);
        const garder = (cles: string[]) => {
            const appelees = new Map<string, number>();
            for (const cle of cles) {
                const [nom, debut, fin] = cle.split('|');
                const f = ecrans
                    .get(nom)
                    ?.fonctions.find(
                        (x) =>
                            x.end === Number(fin) &&
                            Number(debut) >= x.start &&
                            Number(debut) <= x.position
                    );
                if (f && !demarrage.has(f.fingerprint))
                    appelees.set(
                        f.fingerprint,
                        (appelees.get(f.fingerprint) ?? 0) + 1
                    );
            }
            return new Set(
                [...appelees]
                    .filter(([e, n]) => n * 2 >= (fois.get(e) ?? 0))
                    .map(([e]) => e)
            );
        };
        const auRepos = pendant.filter((c) => !lancement.has(c.split('|')[0]));
        const parFichier = new Map<string, number[]>();
        for (const cle of pendant) {
            const [nom, debut, fin] = cle.split('|');
            const [n, o] = parFichier.get(nom) ?? [0, 0];
            parFichier.set(nom, [n + 1, o + Number(fin) - Number(debut)]);
        }
        const partout = garder(pendant);
        const nomme = garder(auRepos);
        const dit = [
            `appelées au 1er tour, jamais avant : ${pendant.length}, dont ${auRepos.length} dans un fichier chargé au repos ; ${lancement.size} fichiers au lancement`,
            `à nommer : ${nomme.size} (au repos), ${partout.size} (partout) ; le démarrage en nomme déjà ${demarrage.size}`,
            ...[...parFichier]
                .sort((a, b) => b[1][0] - a[1][0])
                .slice(0, 25)
                .map(
                    ([nom, [n, o]]) =>
                        `  ${nom} ${lancement.has(nom) ? 'LANCEMENT' : 'repos'} : ${n} fonctions, ${Math.round(o / 1024)} ko (les imbriquées comptées deux fois)`
                ),
        ];
        return { nomme, partout, dit };
    } finally {
        await closeElectronApp(app);
    }
}

/** Une part de la mesure : ces côtés-là, l'un après l'autre, sur la même machine. */
export async function mesurer(
    cotes: Cote[],
    vraieDuree: boolean,
    { dataDir, request }: { dataDir: string; request: APIRequestContext }
): Promise<void> {
    test.setTimeout(1_500_000);
    await resetMockServers(request, ['xtream']);
    const serveur = await fournisseur(
        fabriquer(40, '1920x1080'),
        fabriquer(1, '160x90')
    );
    const copies = mkdtempSync(join(tmpdir(), 'aurora-code-garde-profils-'));
    const mesures: string[] = [];
    const details: string[] = [];
    const temps = new Map<string, number[]>();
    const noter = (cle: string, ms: number) =>
        temps.set(cle, [...(temps.get(cle) ?? []), ms]);
    let ecrans: Ecrans | undefined;
    try {
        ecrans = lireLesEcrans();
        const depart = await launchElectronApp(dataDir);
        await addXtreamPortal(depart.mainWindow, {
            username: 'user1',
            password: 'pass1',
            serverUrl: serveur.origine,
        });
        await waitForXtreamWorkspaceReady(depart.mainWindow);
        await pause(3000);
        await closeElectronApp(depart);
        const profil = (nom: string) => {
            cpSync(dataDir, join(copies, nom), { recursive: true });
            return join(copies, nom);
        };

        const demarrage = readStartupFunctions();
        const listes: Partial<Record<Cote, Set<string>>> = {};
        if (cotes.includes('nommé') || cotes.includes('partout')) {
            nommer(ecrans, new Set());
            const releve = await releverLeTour(profil('releve'), ecrans);
            details.push(...releve.dit);
            listes['nommé'] = new Set([...demarrage, ...releve.nomme]);
            listes['partout'] = new Set([...demarrage, ...releve.partout]);
        }
        for (const [rang, cote] of cotes.entries()) {
            const nommees = nommer(ecrans, listes[cote] ?? demarrage);
            const jeter = vraieDuree ? '' : '--bytecode-old-time=40';
            const reglages = [
                vraieDuree ? '' : '--expose-gc',
                cote === 'jeté' ? '--flush-bytecode' : '',
                cote === 'exe' || cote === 'jeté'
                    ? jeter
                    : '--no-flush-bytecode',
            ]
                .filter(Boolean)
                .join(' ');
            const app = await launchElectronApp(profil(String(rang)), {
                args: [
                    '--enable-precise-memory-info',
                    ...(reglages ? [`--js-flags=${reglages}`] : []),
                ],
            });
            try {
                const page = await preparer(app);
                const [une, grande] = await page.evaluate(premieresImages);
                noter(`${cote}|lancement : 1re peinture|1`, une);
                noter(`${cote}|lancement : la plus grande|1`, grande);
                const tour = async (n: number, carte: number, rester = 0) => {
                    const { ms, vie } = await untour(page, carte, rester);
                    for (const [quoi, x] of Object.entries(ms))
                        noter(`${cote}|${quoi}|${n}`, x);
                    if (vie) details.push(`${cote}, ${rester} s : ${vie}`);
                };
                await tour(1, 0);
                await tour(2, 1, vraieDuree ? 300 : 0);
                if (!vraieDuree) {
                    const mo = [await page.evaluate(ramasser)];
                    await pause(45_000);
                    mo.push(await page.evaluate(ramasser));
                    await pause(1200);
                    mo.push(await page.evaluate(ramasser));
                    details.push(
                        `${cote}, ${nommees} fonctions nommées ; mémoire après chaque ramassage : ${mo.map((x) => x.toFixed(1)).join(' ')} Mo`
                    );
                }
                await tour(3, 0);
            } finally {
                await closeElectronApp(app);
            }
        }
    } catch (erreur) {
        mesures.unshift(`ERREUR : ${String(erreur).slice(0, 900)}`);
        throw erreur;
    } finally {
        if (ecrans) nommer(ecrans, new Set());
        const quois = [
            ...new Set(
                [...temps.keys()].map((c) => c.split('|').slice(1).join('|'))
            ),
        ];
        mesures.push(
            `${vraieDuree ? 'VRAIE DURÉE (300 s de film)' : 'SEUIL À 40 s'} — ${cotes.join(' ; ')} ; tour 1 : la 1re fois, 2 : aussitôt, 3 : après l'attente`
        );
        for (const quoi of quois.sort())
            mesures.push(
                `${quoi} : ${cotes
                    .map((c) =>
                        (temps.get(`${c}|${quoi}`) ?? [])
                            .map((x) => x.toFixed(0))
                            .join(' ')
                    )
                    .join(' ; ')}`
            );
        const ranger = (nom: string) => test.info().outputPath(nom);
        await ecrire(ranger('sonde-mesures.png'), mesures);
        await ecrire(ranger('sonde-details.png'), details);
        serveur.fermer();
        rmSync(copies, { recursive: true, force: true });
    }
}

const onglet = (cle: string) =>
    `${id(`bar-tab-${cle}`)}, ${id(`rail-more-tab-${cle}`)}`;
/** Son nom, ce qui se clique, ce qui doit se voir ; `dedans` : depuis l'écran d'avant. */
const A_OUVRIR: { nom: string; sur: string; repere: string; dedans?: true }[] =
    [
        { nom: 'films', sur: onglet('movies'), repere: CARTE },
        { nom: 'fiche film', sur: CARTE, repere: LIRE, dedans: true },
        { nom: 'séries', sur: onglet('series'), repere: CARTE },
        {
            nom: 'fiche série',
            sur: CARTE,
            repere: 'app-content-hero .details__title',
            dedans: true,
        },
        { nom: 'direct', sur: onglet('live'), repere: '.channel-tile-name' },
        {
            nom: 'favoris',
            sur: onglet('favorites'),
            repere: '.fav-family__title, .fav-empty__title',
        },
        {
            nom: 'historique',
            sur: onglet('history'),
            repere: '.hist-day .hist-row, .hist-empty__title',
        },
        {
            nom: 'téléchargements',
            sur: onglet('downloads'),
            repere: id('downloads-tabs'),
        },
        {
            nom: 'comptes',
            sur: onglet('accounts'),
            repere: `${id('account-poster')} .poster__name, app-source-row`,
        },
        {
            nom: 'réglages',
            sur: id('bar-settings'),
            repere: id('settings-page-header'),
        },
    ];

/** Chaque écran une fois, depuis l'Accueil ; un écran raté se dit et ne coûte pas les autres. */
async function parcourir(
    page: Page,
    noter: (nom: string, ms: number) => void,
    rater: (quoi: string) => void
) {
    for (const { nom, sur, repere, dedans } of A_OUVRIR) {
        try {
            if (!dedans) await toucher(page, ACCUEIL, '.rails-page');
            await page.waitForFunction(
                (s) =>
                    Array.from(document.querySelectorAll<HTMLElement>(s)).some(
                        (e) => e.getBoundingClientRect().width > 0
                    ),
                sur,
                { timeout: 10_000 }
            );
            await pause(400);
            noter(nom, await page.evaluate(ouvrir, [sur, repere, 0]));
            await pause(1300);
            if (nom !== 'fiche film') continue;
            const { marques } = await page.evaluate(lancer, [
                LIRE,
                LECTEUR,
                IMAGE,
            ]);
            noter('lecteur film : créé', marques['page : lecteur créé']);
            noter('lecteur film : image', marques[IMAGE]);
            await page.evaluate(
                (s) => document.querySelector<HTMLElement>(s)?.click(),
                FERMER
            );
            await page.waitForFunction(
                (s) => !document.querySelector(s),
                LECTEUR,
                { timeout: 20_000 }
            );
        } catch (erreur) {
            rater(`${nom} : ${String(erreur).slice(0, 160)}`);
        }
    }
    await toucher(page, ACCUEIL, '.rails-page');
}

const PAR_IMAGE = 550;
/** Une image pleine prend 5 des 36 morceaux d'une machine : 5 listes et les 2 relevés, pas une de plus. */
const IMAGES_DE_LISTE = 5;
/** La liste se partage entre ces machines (la dernière lettre de l'empreinte) ; les suivantes ne font que lancer l'app. */
const PARTS = 4;
/** Le premier lancement de chaque côté chauffe le disque : il ne compte pas. */
const LANCEMENTS = 13;
/** GitHub coupe un essai à 20 min : passé ce temps, un côté ne part plus, et c'est dit. */
const DERNIER_DEPART = 15.5 * 60_000;
/** Moins, et la page n'est pas celle de l'exe (39 sur 4 209 sur celle des essais, vu à 01:12 le 25 déc.). */
const DU_DEMARRAGE = 3_300;

/** La page de l'exe : les essais se jouent d'ordinaire sur une page non réduite (« electron-e2e »). Le modèle : ab-gestes.ts, de la 3. */
function batirCommeLExe(): void {
    execFileSync(
        'pnpm nx run web:build:production --excludeTaskDependencies --output-style=static',
        [],
        { cwd: join(__dirname, '../../..'), shell: true, stdio: 'inherit' }
    );
}

const milieu = (valeurs: number[]) =>
    [...valeurs].sort((a, b) => a - b)[valeurs.length >> 1];

/** Le code nommé d'avance, puis si V8 le garde : deux apps d'une même page s'ouvrent ensemble. */
type Paire = { liste: 'exe' | 'partout'; gardes: [boolean, boolean] };
/** Plus que les 180 s de V8 (`bytecode_old_time`), entre deux ramassages entiers. */
const ATTENTE = 195_000;
const REGARDER = 12 * 60;
/** Sans lui, la fenêtre du dessous ne dessine plus. */
const VISIBLES = '--disable-backgrounding-occluded-windows';
const PREMIERE_FOIS = join(
    __dirname,
    '../../../tools/packaging/first-use-functions.txt'
);

type Temoins = { entiers: number[]; tenus: (object | null)[] };

/**
 * L'heure de chaque ramassage ENTIER de la page. Un seul témoin est lâché à la fois, déjà vieux : un
 * petit ramassage ne le voit pas. Aucun `gc()` : forcé, il ne fait pas vieillir le code (V8, heap.h,
 * `ShouldCurrentGCKeepAgesUnchanged`), et l'attente ne prouverait rien.
 */
function poserLesTemoins(): Promise<void> {
    const tenus: (object | null)[] = Array.from({ length: 200 }, (_, i) => ({
        i,
    }));
    const entiers: number[] = [];
    let lache = 0;
    const registre = new FinalizationRegistry(() => {
        entiers.push(Math.round(performance.now() / 1000));
        tenus[++lache] = null;
    });
    for (const temoin of tenus) registre.register(temoin as object, 0);
    (window as unknown as { temoins: unknown }).temoins = {
        entiers,
        tenus,
        registre,
    };
    return new Promise((fini) => {
        let tour = 0;
        const vieillir = () => {
            let petits: object[] = [];
            for (let i = 0; i < 400_000; i++) {
                if (i % 2000 === 0) petits = [];
                petits.push({ i, a: i, b: i });
            }
            if (++tour < 8) {
                setTimeout(vieillir, 10);
                return;
            }
            tenus[0] = null;
            fini();
        };
        vieillir();
    });
}

/** La mémoire remplie puis lâchée, jusqu'à ce que V8 décide seul d'un ramassage entier. */
function ramasserSeul(): Promise<void> {
    const { entiers } = (window as unknown as { temoins: Temoins }).temoins;
    const avant = entiers.length;
    const debut = performance.now();
    let tas: number[][] = [];
    return new Promise((fini, rate) => {
        const remplir = () => {
            if (entiers.length > avant) {
                tas = [];
                setTimeout(fini, 1500);
                return;
            }
            if (performance.now() - debut > 60_000) {
                rate(new Error('aucun ramassage entier en 60 s'));
                return;
            }
            if (tas.length > 150) tas = [];
            for (let i = 0; i < 6; i++)
                tas.push(Array.from({ length: 125_000 }, (_, k) => k + i));
            setTimeout(remplir, 4);
        };
        remplir();
    });
}
const lesEntiers = () =>
    (window as unknown as { temoins: Temoins }).temoins.entiers.join(' ');

/** Ce que la page garde, en Mo. Forcé, ce ramassage-là ne vieillit rien : il ne fait que compter. */
async function peser(app: App): Promise<number> {
    const cdp = await app.electronApp.context().newCDPSession(app.mainWindow);
    try {
        await cdp.send('HeapProfiler.collectGarbage');
        const { usedSize } = await cdp.send('Runtime.getHeapUsage');
        return usedSize / 1048576;
    } finally {
        await cdp.detach();
    }
}

/** Le compte, son catalogue et la page de l'exe, une fois par machine. */
async function appreter(
    { dataDir, request }: { dataDir: string; request: APIRequestContext },
    copies: string,
    details: string[]
) {
    const parti = Date.now();
    batirCommeLExe();
    details.push(
        `la page bâtie en ${Math.round((Date.now() - parti) / 1000)} s`
    );
    await resetMockServers(request, ['xtream']);
    const serveur = await fournisseur(
        fabriquer(40, '1920x1080'),
        fabriquer(1, '160x90')
    );
    const ecrans = lireLesEcrans();
    const connues = new Set<string>();
    for (const { fonctions } of ecrans.values())
        for (const { fingerprint } of fonctions) connues.add(fingerprint);
    const lire = readStartupFunctions as (file?: string) => Set<string>;
    const demarrage = lire();
    const premieres = lire(PREMIERE_FOIS);
    const la = (liste: Set<string>) =>
        [...liste].filter((e) => connues.has(e)).length;
    details.push(
        `la page porte ${la(demarrage)} des ${demarrage.size} fonctions du démarrage, ${la(premieres)} des ${premieres.size} de la première fois`
    );
    if (la(demarrage) < DU_DEMARRAGE)
        throw new Error(
            `pas la page de l'exe : ${la(demarrage)} fonctions du démarrage sur ${demarrage.size}`
        );
    nommer(ecrans, demarrage);
    const depart = await launchElectronApp(dataDir);
    await addXtreamPortal(depart.mainWindow, {
        username: 'user1',
        password: 'pass1',
        serverUrl: serveur.origine,
    });
    await waitForXtreamWorkspaceReady(depart.mainWindow);
    await pause(3000);
    await closeElectronApp(depart);
    return {
        serveur,
        ecrans,
        listes: {
            exe: demarrage,
            partout: new Set([...demarrage, ...premieres]),
        },
        profil(nom: string) {
            cpSync(dataDir, join(copies, nom), { recursive: true });
            return join(copies, nom);
        },
    };
}

/** Chaque écran ouvert pour la première fois plus de trois minutes après le lancement. */
export async function mesurerApresLAttente(
    paires: Paire[],
    outils: { dataDir: string; request: APIRequestContext }
): Promise<void> {
    test.setTimeout(1_190_000);
    const parti = Date.now();
    const copies = mkdtempSync(join(tmpdir(), 'aurora-code-attente-'));
    const mesures: string[] = [];
    const details: string[] = [];
    const temps = new Map<string, number[]>();
    const ouvertes: { cote: string; app: App; avant: number }[] = [];
    let pret: Awaited<ReturnType<typeof appreter>> | undefined;
    try {
        pret = await appreter(outils, copies, details);
        for (const [rang, { liste, gardes }] of paires.entries()) {
            // 5 min 30 la paire : elle finit avant la coupure de GitHub.
            if (Date.now() - parti > 13.5 * 60_000) {
                details.push(`PAS JOUÉE : la paire ${rang + 1}, ${liste}`);
                continue;
            }
            const nommees = nommer(pret.ecrans, pret.listes[liste]);
            details.push(`${liste} : ${nommees} fonctions nommées`);
            for (const garde of gardes) {
                const app = await launchElectronApp(
                    pret.profil(`${rang}-${garde}`),
                    {
                        args: [
                            VISIBLES,
                            ...(garde
                                ? ['--js-flags=--no-flush-bytecode']
                                : []),
                        ],
                    }
                );
                const une = {
                    cote: `${liste}${garde ? ' + gardé' : ''}`,
                    app,
                    avant: 0,
                };
                ouvertes.push(une);
                const page = await preparer(app);
                await page.evaluate(poserLesTemoins);
                await page.evaluate(ramasserSeul);
                une.avant = await peser(app);
            }
            await pause(ATTENTE);
            while (ouvertes.length) {
                const { cote, app, avant } = ouvertes[0];
                await app.electronApp.evaluate(({ BrowserWindow }) => {
                    const [fenetre] = BrowserWindow.getAllWindows();
                    fenetre.moveTop();
                    fenetre.focus();
                });
                const page = app.mainWindow;
                // Deux : le premier a pu commencer avant les 180 s.
                await page.evaluate(ramasserSeul);
                await page.evaluate(ramasserSeul);
                const apres = await peser(app);
                const entiers = await page.evaluate(lesEntiers);
                await pause(1500);
                await parcourir(
                    page,
                    (nom, ms) => {
                        if (!Number.isFinite(ms)) return;
                        const cle = `${cote}|${nom}`;
                        temps.set(cle, [...(temps.get(cle) ?? []), ms]);
                    },
                    (quoi) => details.push(`${cote}, RATÉ ${quoi}`)
                );
                details.push(
                    `${cote} : ${avant.toFixed(1)} Mo au départ, ${apres.toFixed(1)} après l'attente ; ramassages entiers à ${entiers} s`
                );
                await closeElectronApp(app);
                ouvertes.shift();
            }
        }
    } catch (erreur) {
        mesures.unshift(`ERREUR : ${String(erreur).slice(0, 900)}`);
        throw erreur;
    } finally {
        for (const { app } of ouvertes)
            await closeElectronApp(app).catch(() => undefined);
        if (pret) nommer(pret.ecrans, new Set());
        const cles = [...temps.keys()].map((c) => c.split('|'));
        const colonnes = ['exe', 'exe + gardé', 'partout', 'partout + gardé'];
        mesures.push(`${colonnes.join(' ; ')} — la 1re ouverture, après 195 s`);
        for (const nom of new Set(cles.map((c) => c[1])))
            mesures.push(
                `${nom} : ${colonnes
                    .map(
                        (c) =>
                            (temps.get(`${c}|${nom}`) ?? [])
                                .map((x) => x.toFixed(0))
                                .join(' ') || '-'
                    )
                    .join(' ; ')}`
            );
        const ranger = (nom: string) => test.info().outputPath(nom);
        await ecrire(ranger('sonde-mesures.png'), mesures);
        await ecrire(ranger('sonde-details.png'), details);
        pret?.serveur.fermer();
        rmSync(copies, { recursive: true, force: true });
    }
}

/** L'app d'aujourd'hui sans que rien n'y touche : l'Accueil, puis un film ; quand ramasse-t-elle d'elle-même ? */
export async function regarderLesRamassages(outils: {
    dataDir: string;
    request: APIRequestContext;
}): Promise<void> {
    test.setTimeout(1_190_000);
    const copies = mkdtempSync(join(tmpdir(), 'aurora-code-repos-'));
    const mesures: string[] = [];
    const details: string[] = [];
    const ouvertes: { quoi: string; app: App }[] = [];
    let pret: Awaited<ReturnType<typeof appreter>> | undefined;
    try {
        pret = await appreter(outils, copies, details);
        for (const quoi of ["l'Accueil", 'un film']) {
            const app = await launchElectronApp(pret.profil(quoi), {
                args: [VISIBLES, '--enable-precise-memory-info'],
            });
            ouvertes.push({ quoi, app });
            const page = await preparer(app);
            await page.evaluate(poserLesTemoins);
            if (quoi === 'un film') {
                await toucher(page, ONGLET, CARTE);
                await toucher(page, CARTE, LIRE);
                await pause(1500);
                await page.evaluate(lancer, [LIRE, LECTEUR, IMAGE]);
                await page.evaluate((s) => {
                    const v = document.querySelector<HTMLVideoElement>(s);
                    if (v) v.loop = true;
                }, LECTEUR);
            }
        }
        const vies = await Promise.all(
            ouvertes.map(({ app }) =>
                app.mainWindow.evaluate(guetterLaMemoire, REGARDER)
            )
        );
        for (const [i, { quoi, app }] of ouvertes.entries())
            mesures.push(
                `${quoi}, ${REGARDER} s sans y toucher : ramassages entiers à ${await app.mainWindow.evaluate(lesEntiers)} s ; ${vies[i]}`
            );
    } catch (erreur) {
        mesures.unshift(`ERREUR : ${String(erreur).slice(0, 900)}`);
        throw erreur;
    } finally {
        for (const { app } of ouvertes)
            await closeElectronApp(app).catch(() => undefined);
        if (pret) nommer(pret.ecrans, new Set());
        const ranger = (nom: string) => test.info().outputPath(nom);
        await ecrire(ranger('sonde-mesures.png'), mesures);
        await ecrire(ranger('sonde-details.png'), details);
        pret?.serveur.fermer();
        rmSync(copies, { recursive: true, force: true });
    }
}
