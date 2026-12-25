import {
    chromium,
    type APIRequestContext,
    type Browser,
    type Page,
} from '@playwright/test';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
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
    buildElectronLaunchArgs,
    buildElectronLaunchEnvironment,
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

const ELECTRON = join(
    __dirname,
    '../../../node_modules/electron/dist/electron.exe'
);
/** L'entrée de l'app, telle que les essais la lancent. */
const ENTREE = buildElectronLaunchArgs().slice(-1)[0];
/** GitHub coupe un essai à 20 min : passé ce temps, un lancement ne part plus, et c'est dit. */
const DERNIER_DEPART = 16 * 60_000;
const TOURS = 8;

export type Lancement = 'intro' | 'sautée';

/** L'app lancée comme pass.sh lance l'exe : la même ligne de commande, le drapeau en plus d'un côté. */
async function lancerCommeLExe(profil: string, port: number, cote: Lancement) {
    const parti = Date.now();
    const app = spawn(
        ELECTRON,
        [
            '-r',
            join(__dirname, 'f7-intro-loader.cjs'),
            `--remote-debugging-port=${port}`,
            '--mute-audio',
            ...(cote === 'sautée' ? ['--enable-automation'] : []),
            ENTREE,
        ],
        { env: buildElectronLaunchEnvironment(profil), stdio: 'ignore' }
    );
    const sortie = new Promise<void>((fini) => app.once('exit', () => fini()));
    let nav: Browser | null = null;
    const fermer = async () => {
        const cdp = await nav?.newBrowserCDPSession().catch(() => null);
        await cdp?.send('Browser.close').catch(() => undefined);
        await Promise.race([sortie, pause(15_000)]);
        if (app.exitCode === null && app.pid)
            spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)]);
    };
    try {
        for (let i = 0; i < 240 && !nav; i++)
            nav = await chromium
                .connectOverCDP(`http://127.0.0.1:${port}`)
                .catch(() => pause(100).then(() => null));
        if (!nav) throw new Error(`CDP ${port} jamais prêt`);
        let page: Page | undefined;
        for (let i = 0; i < 600 && !page; i++) {
            page = nav
                .contexts()[0]
                ?.pages()
                .find((p) => p.url().startsWith('file://'));
            if (!page) await pause(50);
        }
        if (!page) throw new Error('aucune page file:// de l’app');
        // L'attente des sondes (measure-gestes.cjs) : la barre là, l'intro partie ; et si l'intro a été vue.
        const vu = await page.evaluate(
            (marque) =>
                new Promise<{ intro: boolean; ms: number; robot: boolean }>(
                    (fini) => {
                        let intro = false;
                        const voir = () => {
                            const la =
                                !!document.querySelector('.aurora-intro');
                            intro ||= la;
                            if (la || !document.querySelector(marque))
                                return void requestAnimationFrame(voir);
                            fini({
                                intro,
                                ms: performance.now(),
                                robot: navigator.webdriver,
                            });
                        };
                        voir();
                    }
                ),
            ACCUEIL
        );
        return { fermer, page, prete: Date.now() - parti, vu };
    } catch (erreur) {
        await fermer();
        throw erreur;
    }
}

/** Les mêmes gestes, l'app ouverte avec son intro puis sans, en alternant. */
export async function comparerLIntro(
    premier: Lancement,
    { dataDir, request }: { dataDir: string; request: APIRequestContext }
): Promise<void> {
    test.setTimeout(1_190_000);
    const parti = Date.now();
    const copies = mkdtempSync(join(tmpdir(), 'aurora-intro-profils-'));
    const mesures: string[] = [];
    const details: string[] = [];
    const temps = new Map<string, number[]>();
    const garder = (cle: string, ms: number) => {
        if (Number.isFinite(ms))
            temps.set(cle, [...(temps.get(cle) ?? []), ms]);
    };
    let serveur: Awaited<ReturnType<typeof fournisseur>> | undefined;
    try {
        await resetMockServers(request, ['xtream']);
        serveur = await fournisseur(
            fabriquer(40, '1920x1080'),
            fabriquer(1, '160x90')
        );
        const depart = await launchElectronApp(dataDir);
        await addXtreamPortal(depart.mainWindow, {
            username: 'user1',
            password: 'pass1',
            serverUrl: serveur.origine,
        });
        await waitForXtreamWorkspaceReady(depart.mainWindow);
        await pause(3000);
        await closeElectronApp(depart);

        const autre: Lancement = premier === 'intro' ? 'sautée' : 'intro';
        for (let n = 0; n < TOURS; n++)
            for (const cote of n % 2 ? [autre, premier] : [premier, autre]) {
                if (Date.now() - parti > DERNIER_DEPART) {
                    details.push(`PAS LANCÉ : ${cote}, n° ${n + 1}`);
                    continue;
                }
                const profil = join(copies, `${n}-${cote}`);
                cpSync(dataDir, profil, { recursive: true });
                const app = await lancerCommeLExe(
                    profil,
                    9700 + n * 2 + (cote === 'intro' ? 0 : 1),
                    cote
                );
                try {
                    const { page, prete, vu } = app;
                    details.push(
                        `${cote}, n° ${n + 1} : intro vue ${vu.intro}, robot ${vu.robot}, prête à ${Math.round(vu.ms)} ms de la page, ${prete} ms du lancement`
                    );
                    if (vu.intro && cote === 'sautée')
                        throw new Error('le drapeau ne saute pas l’intro');
                    if (!vu.intro && cote === 'intro') {
                        details.push('  PAS COMPTÉ : intro pas vue');
                        continue;
                    }
                    // Le premier lancement de chaque côté chauffe le disque : il ne compte pas.
                    const noter = (nom: string, ms: number) =>
                        n && garder(`${cote}|${nom}`, ms);
                    noter('prête, du lancement', prete);
                    await pause(4000);
                    await page.evaluate(guetter);
                    await parcourir(page, noter, (quoi) =>
                        details.push(`${cote}, n° ${n + 1}, RATÉ ${quoi}`)
                    );
                } finally {
                    await app.fermer();
                    rmSync(profil, {
                        force: true,
                        maxRetries: 40,
                        recursive: true,
                        retryDelay: 250,
                    });
                }
            }
    } catch (erreur) {
        mesures.push(`ERREUR : ${String(erreur).slice(0, 900)}`);
        throw erreur;
    } finally {
        const milieu = (v: number[]) =>
            [...v].sort((a, b) => a - b)[v.length >> 1]?.toFixed(0) ?? '-';
        mesures.push('intro ; sautée — chaque valeur, puis le milieu');
        for (const nom of new Set(
            [...temps.keys()].map((c) => c.split('|')[1])
        ))
            mesures.push(
                `${nom} : ${(['intro', 'sautée'] as const)
                    .map((c) => temps.get(`${c}|${nom}`) ?? [])
                    .map(
                        (v) =>
                            `${v.map((x) => x.toFixed(0)).join(' ')} (${milieu(v)})`
                    )
                    .join(' ; ')}`
            );
        await ecrire(test.info().outputPath('sonde-mesures.png'), mesures);
        await ecrire(test.info().outputPath('sonde-details.png'), details);
        serveur?.fermer();
        rmSync(copies, {
            force: true,
            maxRetries: 40,
            recursive: true,
            retryDelay: 250,
        });
    }
}
