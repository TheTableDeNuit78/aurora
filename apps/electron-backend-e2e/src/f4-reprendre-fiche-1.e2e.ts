import type { Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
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

// UNE MESURE JETABLE, jamais commitée (la 4, 28 déc. 2026) : reprendre un
// épisode, du clic à l'image à sa seconde. Au menu d'une carte de l'Accueil,
// sans animations : la saison qui se bâtit encore ralentit-elle la vidéo ?
// Depuis sa fiche, avec les animations : le repli de l'en-tête la ralentit-il ?
// (5-ACCUEIL-REPRENDRE-UN-EPISODE-AU-MENU-233MS-F4,
// 5-FICHE-REPRENDRE-UNE-SERIE-283MS-ANIMATIONS-F6)

/** Chaque réponse du film attend, en ms : 0, le banc de l'exe ; 150, un fournisseur. */
const LOIN = 150;
const SECONDES = 90;
/** Où chaque épisode est laissé, et la seconde d'une image de la reprise. */
const LAISSE = 45;
const REPRISE = 20;
const TOURS = 10;
const SAISONS = 3;

interface Serie {
    id: number;
    nom: string;
    /** Par saison ; l'épisode laissé en route. */
    episodes: number;
    laisse: number;
}
const LONGUE: Serie = { id: 921, nom: 'Série longue', episodes: 300, laisse: 1 };
const COURTE: Serie = { id: 922, nom: 'Série courte', episodes: 20, laisse: 1 };
const LOINTAINE: Serie = {
    id: 923,
    nom: 'Série lointaine',
    episodes: 300,
    laisse: 150,
};
const SERIES = [LONGUE, COURTE, LOINTAINE];

interface Cote {
    dit: string;
    serie: Serie;
    /** Les lots d'épisodes suspendus jusqu'à l'image. */
    lots?: boolean;
    style?: string;
}
const AU_MENU: Cote[] = [
    { dit: 'menu, 20 épisodes', serie: COURTE },
    { dit: 'menu, 300 épisodes', serie: LONGUE },
    { dit: 'menu, 300, lots suspendus', serie: LONGUE, lots: true },
    { dit: 'menu, 300, laissé au 150e', serie: LOINTAINE },
    { dit: 'menu, 300, au 150e, suspendus', serie: LOINTAINE, lots: true },
];
const FONDU = 'opacity 250ms cubic-bezier(0.2, 0.7, 0.3, 1) -16ms';
const SANS_REPLI = `
.shell__hero { transition: ${FONDU} !important; }
.shell__hero.shell__hero--collapsed {
    transition: ${FONDU}, visibility 0s linear 300ms !important;
}`;
const ANCREE = `
.shell__episodes, .shell__extras { transform: translate(0); }`;
const AU_PIXEL = `${ANCREE}
@property --f4-repli { syntax: '<number>'; inherits: false; initial-value: 1; }
.shell__hero {
    height: calc-size(auto, round(down, size * var(--f4-repli), 1px)) !important;
    overflow: clip !important;
    grid-template-rows: 1fr !important;
    transition: --f4-repli 300ms ease, ${FONDU} !important;
}
.shell__hero.shell__hero--collapsed {
    --f4-repli: 0;
    transition: --f4-repli 300ms ease, ${FONDU}, visibility 0s linear 300ms !important;
}`;
const quatre = (serie: Serie): Cote[] => [
    { dit: `${serie.episodes}, tel quel`, serie },
    { dit: `${serie.episodes}, sans repli`, serie, style: SANS_REPLI },
    { dit: `${serie.episodes}, ancrée`, serie, style: ANCREE },
    { dit: `${serie.episodes}, au pixel`, serie, style: AU_PIXEL },
];
const LONGUE_FICHE = quatre(LONGUE);
const COURTE_FICHE = quatre(COURTE);

const id = (nom: string) => `[data-test-id="${nom}"], [data-testid="${nom}"]`;
const icone = (nom: string) => `mat-icon[data-mat-icon-name="${nom}"]`;
const ACCUEIL = id('bar-brand');
const ONGLET = `${id('bar-tab-series')}, ${id('rail-more-tab-series')}`;
const CARTE = 'app-grid-list mat-card:not(.grid-card--tile)';
const EPISODE = id('episode-play-target');
const REPRENDRE = id('series-quick-start');
const POINTS = id('dashboard-continue-watching-rail-card-actions');
const AU_MENU_REPRENDRE = `.mat-mdc-menu-panel [mat-menu-item]:has(${icone('play_arrow')})`;
const LECTEUR = 'app-web-player-view video';
const FERMER = `.player-shell__actions button:has(${icone('close')})`;
const IMAGE = "L'IMAGE EST LÀ";

interface Releve {
    marques: Record<string, number>;
    /** La durée de chaque image de la page, du clic à celle du film. */
    images: number[];
    /** Les lignes d'épisodes bâties quand l'image du film arrive, puis après. */
    lignes: [number, number];
    longues: string[];
    origine: number;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const maintenant = () => performance.timeOrigin + performance.now();
const milieu = (l: number[]) =>
    [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)];
const rang = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/** Le film de la mesure de l'exe (mp4, H.264 1080p, deux sons AAC), en court. */
function fabriquer(): Buffer {
    const dossier = mkdtempSync(join(tmpdir(), 'aurora-reprendre-'));
    const fichier = join(dossier, 'film.mp4');
    const son = (hz: number) =>
        `sine=frequency=${hz}:sample_rate=48000:duration=${SECONDES}`;
    try {
        execFileSync(
            require('ffmpeg-static') as string,
            [
                ...['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i'],
                `testsrc2=size=1920x1080:rate=25:duration=${SECONDES}`,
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

/** Trois saisons de la même longueur, comme la sonde de l'exe. */
function fiche({ id: serie, nom, episodes }: Serie) {
    return {
        seasons: rang(SAISONS).map((s) => ({
            id: s,
            season_number: s,
            name: `Saison ${s}`,
            episode_count: episodes,
            air_date: '',
            overview: '',
            cover: '',
            cover_big: '',
        })),
        info: {
            name: nom,
            cover: '',
            plot: 'Une série fabriquée pour mesurer la reprise.',
            cast: '',
            director: '',
            genre: '',
            releaseDate: '2026-12-22',
            last_modified: '1700000000',
            rating: '',
            rating_5based: 0,
            backdrop_path: [],
            youtube_trailer: '',
            episode_run_time: '2',
            category_id: '1',
        },
        episodes: Object.fromEntries(
            rang(SAISONS).map((s) => [
                String(s),
                rang(episodes).map((n) => ({
                    id: String(serie * 10_000 + s * 1_000 + n),
                    episode_num: n,
                    title: `Épisode ${n} de la saison ${s}`,
                    container_extension: 'mp4',
                    info: {
                        duration_secs: SECONDES,
                        duration: '00:01:30',
                        plot: '',
                        movie_image: '',
                    },
                    custom_sid: '',
                    added: '1700000000',
                    season: s,
                    direct_source: '',
                })),
            ])
        ),
    };
}

/** Le faux fournisseur, derrière le nôtre : ses comptes, nos trois séries, notre film. */
async function fournisseur(film: Buffer) {
    /** L'heure de chaque demande du film, et son premier octet. */
    const demandes: { a: number; des: number }[] = [];
    let lectures = 0;
    const tete = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': '*',
        'Cache-Control': 'no-store',
    };
    const amont = new URL(xtreamMockServer);
    const serveur = createServer((demande, reponse) => {
        const adresse = new URL(demande.url ?? '/', 'http://127.0.0.1');
        const action = adresse.searchParams.get('action');
        const dire = (corps: unknown) =>
            reponse
                .writeHead(200, { ...tete, 'Content-Type': 'application/json' })
                .end(JSON.stringify(corps));
        if (adresse.pathname.startsWith('/series/')) {
            reponse
                .writeHead(302, {
                    ...tete,
                    Location: `/film/${++lectures}/episode.mp4`,
                })
                .end();
            return;
        }
        if (adresse.pathname.startsWith('/film/')) {
            const plage = /^bytes=(\d+)-(\d*)$/.exec(
                demande.headers.range ?? ''
            );
            const debut = Number(plage?.[1] ?? 0);
            const fin = plage?.[2] ? Number(plage[2]) : film.length - 1;
            demandes.push({ a: maintenant(), des: debut });
            setTimeout(() => {
                if (reponse.destroyed) return;
                reponse.writeHead(plage ? 206 : 200, {
                    ...tete,
                    'Content-Type': 'video/mp4',
                    'Accept-Ranges': 'bytes',
                    'Content-Length': fin - debut + 1,
                    ...(plage && {
                        'Content-Range': `bytes ${debut}-${fin}/${film.length}`,
                    }),
                });
                reponse.end(
                    demande.method === 'HEAD'
                        ? undefined
                        : film.subarray(debut, fin + 1)
                );
            }, LOIN);
            return;
        }
        if (action === 'get_series_categories') {
            dire([
                {
                    category_id: '1',
                    category_name: 'Séries de mesure',
                    parent_id: 0,
                },
            ]);
            return;
        }
        if (action === 'get_series') {
            dire(
                SERIES.map(({ id: series_id, nom }, i) => ({
                    num: i + 1,
                    series_id,
                    ...fiche({ id: series_id, nom, episodes: 0, laisse: 0 })
                        .info,
                }))
            );
            return;
        }
        if (action === 'get_series_info') {
            const voulue = Number(adresse.searchParams.get('series_id'));
            dire(fiche(SERIES.find((s) => s.id === voulue) ?? COURTE));
            return;
        }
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
            }
        );
        suite.on('error', () => reponse.destroy());
        demande.pipe(suite);
    });
    await new Promise<void>((r) => serveur.listen(0, '127.0.0.1', r));
    return {
        demandes,
        origine: `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`,
        fermer: () => {
            serveur.closeAllConnections();
            serveur.close();
        },
    };
}

interface Guet {
    debut: number;
    marques: Record<string, number>;
    longues: string[];
    noter: (quoi: string) => void;
    suivre: (v: HTMLVideoElement) => void;
    lacher: () => void;
}

/** Dans la page : chaque étape d'une vidéo se note elle-même, une fois par clic. */
function guetter([dit, seconde]: [string, number]): void {
    const vues = new WeakSet<HTMLVideoElement>();
    const g: Guet = {
        debut: 0,
        marques: {},
        longues: [],
        lacher: () => undefined,
        noter: (quoi) => {
            if (g.debut && !(quoi in g.marques))
                g.marques[quoi] = performance.now() - g.debut;
        },
        suivre: (v) => {
            if (vues.has(v)) return;
            vues.add(v);
            for (const nom of [
                'loadstart',
                'loadedmetadata',
                'loadeddata',
                'seeking',
                'seeked',
                'playing',
            ])
                v.addEventListener(nom, () => g.noter(`vidéo : ${nom}`));
            // Une reprise peut montrer le début avant de sauter : pas compté.
            const une: VideoFrameRequestCallback = (_, { mediaTime }) => {
                if (g.debut && mediaTime >= seconde && !(dit in g.marques)) {
                    g.noter(dit);
                    performance.mark('f4-image');
                    g.lacher();
                }
                v.requestVideoFrameCallback(une);
            };
            v.requestVideoFrameCallback(une);
        },
    };
    (window as unknown as { __guet: Guet }).__guet = g;
    const proto = HTMLMediaElement.prototype;
    const vrai = proto.load;
    // La vidéo peut être demandée avant d'être dans la page.
    proto.load = function (this: HTMLMediaElement) {
        if (this instanceof HTMLVideoElement) {
            g.noter('page : load()');
            g.suivre(this);
        }
        return vrai.call(this);
    };
    new PerformanceObserver((liste) => {
        for (const e of liste.getEntries()) {
            if (!g.debut) continue;
            const l = e as PerformanceEntry & {
                renderStart: number;
                styleAndLayoutStart: number;
            };
            const d = (t: number) => Math.round(t - g.debut);
            g.longues.push(
                `${d(l.startTime)}→${d(l.startTime + l.duration)} (rendu ${d(l.renderStart)}, style ${d(l.styleAndLayoutStart)})`
            );
        }
    }).observe({ type: 'long-animation-frame' });
}

/** Le bouton cliqué, puis chaque image de la page jusqu'à celle du film. */
function lancer([sur, lecteur, episode, dit, lots]: [
    string,
    string,
    string,
    string,
    boolean,
]): Promise<Releve> {
    const g = (window as unknown as { __guet: Guet }).__guet;
    const bouton = Array.from(
        document.querySelectorAll<HTMLButtonElement>(sur)
    ).find((e) => e.getBoundingClientRect().width > 0);
    if (!bouton || bouton.disabled) throw new Error(`inerte : ${sur}`);
    const page = globalThis as { __f4lots?: Promise<void> };
    delete page.__f4lots;
    if (lots)
        page.__f4lots = new Promise<void>((r) => {
            g.lacher = r;
        });
    g.marques = {};
    g.longues = [];
    const images: number[] = [];
    const lignes: [number, number] = [-1, -1];
    const compter = () => document.querySelectorAll(episode).length;
    return new Promise((fini, rate) => {
        let derniere = 0;
        const clore = () => {
            g.debut = 0;
            g.lacher();
            g.lacher = () => undefined;
            delete page.__f4lots;
        };
        const image = () => {
            const t = performance.now() - g.debut;
            const vue = g.marques[dit];
            if (vue === undefined) images.push(Math.round(t - derniere));
            else if (lignes[0] < 0) lignes[0] = compter();
            derniere = t;
            const v = document.querySelector<HTMLVideoElement>(lecteur);
            if (v) g.suivre(v);
            if (vue !== undefined && t > vue + 900) {
                lignes[1] = compter();
                const origine = performance.timeOrigin + g.debut;
                clore();
                fini({
                    marques: g.marques,
                    images,
                    lignes,
                    longues: g.longues,
                    origine,
                });
            } else if (t > 25_000) {
                clore();
                rate(
                    new Error(
                        `pas d'image : ${JSON.stringify(g.marques)}, à ${v?.currentTime} s`
                    )
                );
            } else requestAnimationFrame(image);
        };
        requestAnimationFrame(() => {
            g.debut = performance.now();
            performance.mark('f4-clic');
            bouton.click();
            g.noter('page : le clic est traité');
            requestAnimationFrame(image);
        });
    });
}

/** Le n-ième élément visible (ou celui qui porte ce nom), touché hors du temps mesuré. */
async function toucher(page: Page, sur: string, lequel: number | string = 0) {
    await page.waitForFunction(
        ([s, i]) => {
            const tous = Array.from(
                document.querySelectorAll<HTMLButtonElement>(s as string)
            ).filter((x) => x.getBoundingClientRect().width > 0);
            const e =
                typeof i === 'number'
                    ? tous[i]
                    : tous.find((x) => x.textContent?.includes(i));
            if (!e || e.disabled) return false;
            e.click();
            return true;
        },
        [sur, lequel] as const,
        { timeout: 40_000 }
    );
}
const voir = (page: Page, repere: string) =>
    page
        .locator(repere)
        .first()
        .waitFor({ state: 'visible', timeout: 40_000 });

/** La fiche d'une série, par son onglet : toute sa saison bâtie, la page au repos. */
async function ouvrirFiche(page: Page, { nom, episodes }: Serie) {
    await toucher(page, ACCUEIL);
    await voir(page, '.rails-page');
    await pause(700);
    await toucher(page, ONGLET);
    await voir(page, CARTE);
    await pause(700);
    await toucher(page, CARTE, nom);
    await page.waitForFunction(
        ([s, n]) => document.querySelectorAll(s).length >= n,
        [EPISODE, episodes] as const,
        { timeout: 60_000 }
    );
    await pause(1500);
}

/** Le menu ⋮ de la carte de cette série, dans la rangée « Reprendre » de l'Accueil. */
async function ouvrirMenu(page: Page, { nom }: Serie) {
    await toucher(page, ACCUEIL);
    await voir(page, '.rails-page');
    await page.locator(POINTS).first().waitFor({
        state: 'attached',
        timeout: 40_000,
    });
    await pause(1200);
    const dit = await page.evaluate(
        ([s, n]) => {
            const boutons = Array.from(
                document.querySelectorAll<HTMLElement>(s)
            );
            let le: HTMLElement | undefined;
            let fond = 30;
            // La carte est le plus petit parent qui porte ce nom.
            for (const b of boutons) {
                let e: HTMLElement | null = b;
                for (let k = 0; e && k < fond; k++, e = e.parentElement)
                    if (e.textContent?.includes(n)) {
                        le = b;
                        fond = k;
                        break;
                    }
            }
            le?.click();
            return le
                ? ''
                : `pas de carte « ${n} » : ${boutons.map((b) => b.parentElement?.parentElement?.textContent?.trim().slice(0, 60)).join(' | ')}`;
        },
        [POINTS, nom] as const
    );
    if (dit) throw new Error(dit);
    await voir(page, AU_MENU_REPRENDRE);
    await pause(700);
}

/** Remis à sa seconde, puis fermé : chaque tour reprend au même endroit. */
async function laisser(page: Page) {
    await page.waitForFunction(
        (s) => {
            const v = document.querySelector<HTMLVideoElement>(s);
            return !!v && v.readyState >= 2 && !v.seeking;
        },
        LECTEUR,
        { timeout: 25_000 }
    );
    await pause(1200);
    await page.evaluate(
        ([s, a]) => {
            const v = document.querySelector<HTMLVideoElement>(s as string);
            if (v) v.currentTime = a as number;
        },
        [LECTEUR, LAISSE] as const
    );
    await page.waitForFunction(
        ([s, a]) => {
            const v = document.querySelector<HTMLVideoElement>(s as string);
            return !!v && !v.seeking && v.currentTime > (a as number) + 0.4;
        },
        [LECTEUR, LAISSE] as const,
        { timeout: 25_000 }
    );
    await page.evaluate(
        (s) => document.querySelector<HTMLElement>(s)?.click(),
        FERMER
    );
    await page.waitForFunction((s) => !document.querySelector(s), LECTEUR, {
        timeout: 20_000,
    });
    await pause(1000);
}

const CATEGORIES = [
    'devtools.timeline',
    'disabled-by-default-devtools.timeline',
    'blink.user_timing',
];
interface Evenement {
    name: string;
    ph: string;
    ts: number;
    dur?: number;
    pid: number;
    tid: number;
}
/** Le temps propre (sans ce qu'il contient) de chaque travail, du clic à l'image. */
function resumer(brut: string, dit: string): string[] {
    const { traceEvents } = JSON.parse(brut) as { traceEvents: Evenement[] };
    const marque = (nom: string) => traceEvents.find((e) => e.name === nom);
    const clic = marque('f4-clic');
    const image = marque('f4-image');
    if (!clic || !image) return [`${dit} : pas de marque dans la trace`];
    const sommes = new Map<string, { ms: number; n: number }>();
    const ajouter = (nom: string, us: number, n: number) => {
        const s = sommes.get(nom) ?? { ms: 0, n: 0 };
        sommes.set(nom, { ms: s.ms + us / 1000, n: s.n + n });
    };
    const pile: { fin: number; nom: string }[] = [];
    for (const e of traceEvents
        .filter(
            (x) =>
                x.ph === 'X' &&
                x.pid === clic.pid &&
                x.tid === clic.tid &&
                x.ts >= clic.ts &&
                x.ts < image.ts
        )
        .sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0))) {
        const dur = e.dur ?? 0;
        while (pile.length && pile[pile.length - 1].fin <= e.ts) pile.pop();
        if (pile.length) ajouter(pile[pile.length - 1].nom, -dur, 0);
        ajouter(e.name, dur, 1);
        pile.push({ fin: e.ts + dur, nom: e.name });
    }
    return [
        `${dit} : ${((image.ts - clic.ts) / 1000).toFixed(0)} ms`,
        ...[...sommes]
            .sort((a, b) => b[1].ms - a[1].ms)
            .slice(0, 14)
            .map(([nom, s]) => `  ${nom} ${s.ms.toFixed(1)} (${s.n})`),
    ];
}

interface Hauts {
    lus: number[];
    image: number;
}
/** Dans la page : le haut des épisodes, à chaque image. Il force une mise en page : jamais dans un tour compté. */
const suivreHauts = (page: Page) =>
    page.evaluate(() => {
        const h: Hauts = { lus: [], image: 0 };
        const lire = () => {
            const e = document.querySelector('.shell__episodes');
            if (e) h.lus.push(e.getBoundingClientRect().top);
            h.image = requestAnimationFrame(lire);
        };
        h.image = requestAnimationFrame(lire);
        (window as unknown as { __hauts: Hauts }).__hauts = h;
    });
const lireHauts = (page: Page) =>
    page.evaluate(() => {
        const h = (window as unknown as { __hauts: Hauts }).__hauts;
        cancelAnimationFrame(h.image);
        return h.lus
            .filter((x, i, l) => i > 0 && x !== l[i - 1])
            .slice(0, 30)
            .map((x) => x.toFixed(2))
            .join(' ');
    });

const poserStyle = (page: Page, texte: string) =>
    page.evaluate((t) => {
        let e = document.getElementById('f4-style');
        if (!e) {
            e = document.createElement('style');
            e.id = 'f4-style';
            document.head.append(e);
        }
        if (e.textContent !== t) e.textContent = t;
    }, texte);

// Un relevé en carrés gris de 8 points, quatre gris (la 7) : GitHub rend une
// image en JPEG, où un long texte ne se lit plus. Décodé par lire-carres.cjs.
const LARGE = 137;
const HAUT = 136;
const COTE = 8;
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

test('@electron @aurora reprendre un épisode, au menu et depuis sa fiche (la 4, une mesure)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(1_700_000);
    await resetMockServers(request, ['xtream']);
    const serveur = await fournisseur(fabriquer());
    const copies = mkdtempSync(join(tmpdir(), 'aurora-reprendre-profils-'));
    const mesures: string[] = [];
    const details: string[] = [];
    const traces: string[] = [];
    const rates: string[] = [];
    const temps = new Map<string, number[]>();
    const garder = (cle: string, ms: number) =>
        temps.set(cle, [...(temps.get(cle) ?? []), ms]);
    try {
        const depart = await launchElectronApp(dataDir);
        await depart.mainWindow.setViewportSize({ width: 1600, height: 900 });
        await addXtreamPortal(depart.mainWindow, {
            username: 'user1',
            password: 'pass1',
            serverUrl: serveur.origine,
        });
        await waitForXtreamWorkspaceReady(depart.mainWindow);
        await pause(3000);
        // Chaque série commencée, et laissée à sa seconde.
        for (const serie of SERIES) {
            await ouvrirFiche(depart.mainWindow, serie);
            await toucher(depart.mainWindow, EPISODE, serie.laisse - 1);
            await laisser(depart.mainWindow);
        }
        await closeElectronApp(depart);

        for (const [n, mode] of ['fiche', 'fiche'].entries()) {
            const profil = join(copies, String(n));
            cpSync(dataDir, profil, { recursive: true });
            const app = await launchElectronApp(profil);
            const page = app.mainWindow;
            const mesurer = async (cote: Cote, sur: string, compte = true) => {
                await poserStyle(page, cote.style ?? '');
                await pause(500);
                serveur.demandes.length = 0;
                const r = await page.evaluate(lancer, [
                    sur,
                    LECTEUR,
                    EPISODE,
                    IMAGE,
                    !!cote.lots,
                ] as [string, string, string, string, boolean]);
                serveur.demandes
                    .filter(({ a }) => a >= r.origine)
                    .forEach(({ a }, k) => {
                        r.marques[`serveur : demande ${k + 1}`] = a - r.origine;
                    });
                const image = r.marques[IMAGE];
                const [d1, d2] = serveur.demandes.map(({ des }) => des);
                const froid = d1 === 0 && d2 > 0 && d2 < 25_000_000;
                details.push(
                    `${n}${compte ? '' : ' (pas compté)'} ${cote.dit} : ${image.toFixed(0)} ; ${froid ? 'froid' : 'AUTRE'} ${serveur.demandes.map(({ des }) => (des / 1e6).toFixed(1)).join(' ')}`
                );
                if (compte) garder(`${cote.dit}|froid`, froid ? 1 : 0);
                if (compte) {
                    for (const [nom, ms] of Object.entries(r.marques))
                        garder(`${cote.dit}|${nom}`, ms);
                    garder(
                        `${cote.dit}|page : son image la plus longue, avant`,
                        Math.max(...r.images)
                    );
                    garder(`${cote.dit}|lignes bâties à l'image`, r.lignes[0]);
                }
                await laisser(page);
            };
            try {
                await page.setViewportSize({ width: 1600, height: 900 });
                await page.emulateMedia({
                    reducedMotion: mode === 'menu' ? 'reduce' : 'no-preference',
                });
                await page
                    .locator(ONGLET)
                    .first()
                    .waitFor({ state: 'visible', timeout: 60_000 });
                await pause(8000);
                await page.evaluate(guetter, [IMAGE, REPRISE] as [
                    string,
                    number,
                ]);
                // Le premier film d'une séance coûte plus : joué, pas compté.
                await ouvrirFiche(page, COURTE);
                await mesurer(COURTE_FICHE[0], REPRENDRE, false);
                const tourner = (cotes: Cote[], tour: number) => {
                    const suite = cotes.map(
                        (_, k) => cotes[(k + tour + n) % cotes.length]
                    );
                    return tour % 2 ? suite.reverse() : suite;
                };
                for (let tour = 0; tour < TOURS; tour++)
                    if (mode === 'menu')
                        for (const cote of tourner(AU_MENU, tour)) {
                            await ouvrirMenu(page, cote.serie);
                            await mesurer(cote, AU_MENU_REPRENDRE);
                        }
                    else
                        for (const cotes of [LONGUE_FICHE, COURTE_FICHE]) {
                            await poserStyle(page, '');
                            await ouvrirFiche(page, cotes[0].serie);
                            for (const cote of tourner(cotes, tour))
                                await mesurer(cote, REPRENDRE);
                        }
                // Un tour tracé, jamais compté ; une trace ratée ne perd pas la mesure.
                try {
                    for (const cotes of n ? [LONGUE_FICHE] : [LONGUE_FICHE, COURTE_FICHE]) {
                        await poserStyle(page, '');
                        await ouvrirFiche(page, cotes[0].serie);
                        for (const cote of cotes) {
                            await app.electronApp.evaluate(
                                ({ contentTracing }, categories) =>
                                    contentTracing.startRecording({
                                        included_categories: categories,
                                        excluded_categories: ['*'],
                                    }),
                                CATEGORIES
                            );
                            if (n) await suivreHauts(page);
                            await mesurer(cote, REPRENDRE, false);
                            const hauts = n ? await lireHauts(page) : '';
                            const trace = await app.electronApp.evaluate(
                                ({ contentTracing }) => contentTracing.stopRecording()
                            );
                            traces.push(...resumer(readFileSync(trace, 'utf8'), cote.dit));
                            if (hauts) traces.push(`  le haut des épisodes : ${hauts}`);
                            rmSync(trace, { force: true });
                        }
                    }
                } catch (erreur) {
                    traces.push(`PAS DE TRACE, lancement ${n} : ${String(erreur).slice(0, 400)}`);
                }
            } catch (erreur) {
                rates.push(
                    `RATÉ, lancement ${n} (${mode}) : ${String(erreur).slice(0, 700)}`
                );
            } finally {
                await closeElectronApp(app);
            }
        }
        if (rates.length) throw new Error(rates.join('\n'));
    } catch (erreur) {
        mesures.push(`ERREUR : ${String(erreur).slice(0, 900)}`);
        throw erreur;
    } finally {
        const cles = [
            ...new Set([...temps.keys()].map((cle) => cle.split('|')[0])),
        ];
        const noms = [
            ...new Set([...temps.keys()].map((cle) => cle.split('|')[1])),
        ];
        mesures.push(
            `REPRENDRE, le film à ${LOIN} ms ; par côté : le milieu, puis tous dans l'ordre des tours`
        );
        for (const nom of [
            IMAGE,
            'froid',
            'vidéo : loadstart',
            'vidéo : loadedmetadata',
            'vidéo : seeked',
            'page : son image la plus longue, avant',
        ].filter((x) => noms.includes(x))) {
            mesures.push(`--- ${nom}`);
            for (const cle of cles) {
                const l = temps.get(`${cle}|${nom}`);
                if (l)
                    mesures.push(
                        `${cle.padEnd(30)} ${milieu(l).toFixed(0).padStart(4)} (${l.map((x) => x.toFixed(0)).join(' ')})`
                    );
            }
        }
        const ranger = (nom: string) => test.info().outputPath(nom);
        await ecrire(ranger('sonde-mesures.png'), mesures);
        await ecrire(ranger('sonde-details.png'), details);
        await ecrire(ranger('sonde-traces.png'), traces);
        serveur.fermer();
        rmSync(copies, { recursive: true, force: true });
    }
});
