import type { CDPSession, Page } from '@playwright/test';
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

// UNE MESURE JETABLE, jamais commitée (la 4, 28 déc. 2026) : où passe le temps,
// du clic à l'image, d'un film lancé de la vitrine et d'un épisode choisi dans la
// liste du plein écran (5-ACCUEIL-LIRE-UN-FILM-DE-LA-VITRINE-129MS-F4,
// 5-EPISODE-LANCE-PAGE-CALCULEE-AVANT-LA-VIDEO-F4).

/** Chaque réponse du film attend, en ms : 0, le banc de l'exe ; 150, un fournisseur. */
let loin = 0;
const SECONDES = 90;
/** Où chaque épisode est laissé, et la seconde d'une image de la reprise. */
const LAISSE = 45;
const REPRISE = 20;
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
    longues: string[];
    titre: string;
    source: string;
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
    const autres: { quoi: string; a: number }[] = [];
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
        if (/^\/(series|movie)\//.test(adresse.pathname)) {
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
            }, loin);
            return;
        }
        if (action) autres.push({ quoi: action, a: maintenant() });
        if (action === 'get_vod_info') {
            const vod = Number(adresse.searchParams.get('vod_id'));
            const name = `Film de mesure ${vod}`;
            dire({
                info: {
                    name,
                    o_name: name,
                    plot: 'Un film fabriqué pour mesurer le lecteur.',
                    movie_image: '',
                    genre: '',
                    releasedate: '2026-12-22',
                    duration_secs: SECONDES,
                    duration: '00:01:30',
                    video: { codec_name: 'h264', width: 1920 },
                    audio: { codec_name: 'aac', channels: 2 },
                    bitrate: 4000,
                },
                movie_data: {
                    stream_id: vod,
                    name,
                    added: '1700000000',
                    category_id: '1',
                    container_extension: 'mp4',
                    custom_sid: '',
                    direct_source: '',
                },
            });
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
        autres,
        origine: `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`,
        fermer: () => {
            serveur.closeAllConnections();
            serveur.close();
        },
    };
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

/** Les demandes de la page au programme : leur nom, leur départ, leur durée. */
async function suivreLeProgramme(
    app: Awaited<ReturnType<typeof launchElectronApp>>
) {
    await app.electronApp.evaluate(({ ipcMain }) => {
        type Suite = (...a: unknown[]) => unknown;
        const vus: { quoi: string; a: number; ms: number }[] = [];
        (globalThis as unknown as { __demandes: typeof vus }).__demandes = vus;
        const { _invokeHandlers: tous } = ipcMain as unknown as {
            _invokeHandlers: Map<string, Suite>;
        };
        const heure = () => performance.timeOrigin + performance.now();
        for (const [nom, vraie] of Array.from(tous))
            tous.set(nom, async (...a: unknown[]) => {
                const debut = heure();
                try {
                    return await vraie(...a);
                } finally {
                    vus.push({ quoi: nom, a: debut, ms: heure() - debut });
                }
            });
    });
    return () =>
        app.electronApp.evaluate(() =>
            (
                globalThis as unknown as {
                    __demandes: { quoi: string; a: number; ms: number }[];
                }
            ).__demandes.splice(0)
        );
}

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

const deLaBarre = (nom: string) =>
    `.player-controls__bar button:has(${icone(nom)})`;
const BOUTON_VITRINE = '[data-test-id="dashboard-hero-primary-action"]';
const VITRINE = `${BOUTON_VITRINE}:has(${icone('play_arrow')})`;
const PASTILLE = '[data-test-id="dashboard-hero-dot"]';
const PANNEAU = '.fullscreen-channel-panel--open';
const LIGNE = `${PANNEAU} [data-test-id="fullscreen-episode-panel-episode"]`;
const AUTRE_SAISON = `${PANNEAU} [role="tab"][aria-selected="false"]`;

interface Guet {
    debut: number;
    marques: Record<string, number>;
    longues: string[];
    /** Les vidéos d'avant le clic, tant qu'elles n'ont pas changé de film. */
    anciennes: WeakSet<HTMLVideoElement>;
    source: string;
    noter: (quoi: string) => void;
    suivre: (v: HTMLVideoElement) => void;
}

/** Dans la page : chaque étape d'une vidéo se note elle-même, une fois par clic. */
function guetter(dit: string): void {
    const vues = new WeakSet<HTMLVideoElement>();
    const g: Guet = {
        debut: 0,
        marques: {},
        longues: [],
        anciennes: new WeakSet(),
        source: '',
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
                'playing',
            ])
                v.addEventListener(nom, () => {
                    if (nom === 'loadstart') g.anciennes.delete(v);
                    if (!g.anciennes.has(v)) g.noter(`vidéo : ${nom}`);
                });
            // L'ancien épisode peut encore montrer une image après le clic.
            const une: VideoFrameRequestCallback = (_, { mediaTime }) => {
                if (g.debut && !g.anciennes.has(v) && mediaTime < 2) {
                    if (!(dit in g.marques)) g.source = v.currentSrc;
                    g.noter(dit);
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
                scripts?: {
                    invoker: string;
                    sourceFunctionName: string;
                    duration: number;
                    forcedStyleAndLayoutDuration: number;
                }[];
            };
            const d = (t: number) => Math.round(t - g.debut);
            const scripts = (l.scripts ?? [])
                .filter(({ duration }) => duration >= 4)
                .map(
                    (s) =>
                        `${Math.round(s.duration)} ${s.invoker.slice(0, 50)} ${s.sourceFunctionName}, mise en page forcée ${Math.round(s.forcedStyleAndLayoutDuration)}`
                );
            g.longues.push(
                `${d(l.startTime)}→${d(l.startTime + l.duration)} (rendu ${d(l.renderStart)}, style ${d(l.styleAndLayoutStart)}) ${scripts.join(' ; ')}`
            );
        }
    }).observe({ type: 'long-animation-frame' });
}

/** Le bouton cliqué, puis chaque image de la page jusqu'à celle du film. */
function lancer([sur, lequel, lecteur, dit, reperes]: [
    string,
    number,
    string,
    string,
    string[],
]): Promise<Releve> {
    const g = (window as unknown as { __guet: Guet }).__guet;
    const bouton = Array.from(
        document.querySelectorAll<HTMLElement>(sur)
    ).filter((e) => e.getBoundingClientRect().width > 0)[lequel];
    if (!bouton) throw new Error(`absent : ${sur}, rang ${lequel}`);
    const titre = (bouton.textContent ?? '').trim().replace(/\s+/g, ' ');
    if (bouton.getAttribute('aria-current') === 'true')
        throw new Error(`il joue déjà : ${titre.slice(0, 60)}`);
    g.marques = {};
    g.longues = [];
    g.source = '';
    const dejaLa = Array.from(document.querySelectorAll('video'));
    g.anciennes = new WeakSet(dejaLa);
    dejaLa.forEach((v) => g.suivre(v));
    const absents = reperes.filter((s) => !document.querySelector(s));
    const oeil = new MutationObserver(() => {
        for (const s of absents)
            if (!(`page : ${s}` in g.marques) && document.querySelector(s))
                g.noter(`page : ${s}`);
    });
    if (absents.length)
        oeil.observe(document.body, { childList: true, subtree: true });
    const images: number[] = [];
    // Son nom sert de repère dans le profil : le clic, à 0,2 ms près.
    function __f4clic() {
        bouton.click();
    }
    return new Promise((fini, rate) => {
        let derniere = 0;
        const clore = () => {
            g.debut = 0;
            oeil.disconnect();
        };
        const image = () => {
            const t = performance.now() - g.debut;
            const vue = g.marques[dit];
            if (vue === undefined) images.push(Math.round(t - derniere));
            derniere = t;
            const v = document.querySelector<HTMLVideoElement>(lecteur);
            if (v) g.suivre(v);
            if (vue !== undefined && t > vue + 900) {
                const origine = performance.timeOrigin + g.debut;
                clore();
                fini({
                    marques: g.marques,
                    images,
                    longues: g.longues,
                    titre: titre.slice(0, 60),
                    source: g.source,
                    origine,
                });
            } else if (t > 25_000) {
                clore();
                rate(
                    new Error(
                        `pas d'image pour « ${titre.slice(0, 60)} » : ${JSON.stringify(g.marques)}, à ${v?.currentTime} s`
                    )
                );
            } else requestAnimationFrame(image);
        };
        requestAnimationFrame(() => {
            g.debut = performance.now();
            __f4clic();
            g.noter('page : le clic est traité');
            requestAnimationFrame(image);
        });
    });
}

const jouer = (page: Page) =>
    page.waitForFunction(
        (s) => {
            const v = document.querySelector<HTMLVideoElement>(s);
            return !!v && v.readyState >= 2 && !v.seeking && v.currentTime > 0;
        },
        LECTEUR,
        { timeout: 25_000 }
    );

async function fermer(page: Page) {
    await page.evaluate(async () => {
        if (document.fullscreenElement) await document.exitFullscreen();
    });
    await pause(600);
    await page.evaluate(
        (s) => document.querySelector<HTMLElement>(s)?.click(),
        FERMER
    );
    await page.waitForFunction((s) => !document.querySelector(s), LECTEUR, {
        timeout: 20_000,
    });
    await pause(1000);
}

/** La vitrine sur un film que ce lancement n'a pas encore joué (la sonde de l'exe, `montrerUnFilmNeuf`). */
async function montrerUnFilmNeuf(page: Page, lus: Set<string>) {
    await toucher(page, ACCUEIL);
    await page
        .locator(PASTILLE)
        .first()
        .waitFor({ state: 'attached', timeout: 40_000 });
    await pause(1000);
    await page
        .waitForFunction(
            (s) => !document.querySelector(s),
            '.hero__dot--waiting',
            { timeout: 10_000 }
        )
        .catch(() => undefined);
    const pastilles = page.locator(PASTILLE);
    const combien = await pastilles.count();
    const montree = await page.evaluate(
        (s) =>
            Array.from(document.querySelectorAll(s)).findIndex(
                (e) => e.getAttribute('aria-current') === 'true'
            ),
        PASTILLE
    );
    const vus: string[] = [];
    for (let i = 1; i <= combien; i++) {
        const n = (montree + i) % combien;
        await pastilles.nth(n).evaluate((e) => (e as HTMLElement).click());
        await page
            .waitForFunction(
                ([s, k]) =>
                    document
                        .querySelectorAll(s as string)
                        [k as number]?.getAttribute('aria-current') === 'true',
                [PASTILLE, n] as const,
                { timeout: 5000 }
            )
            .catch(() => undefined);
        await pause(700);
        const lien = await page.evaluate(
            (s) => document.querySelector(s)?.getAttribute('href') ?? '',
            BOUTON_VITRINE
        );
        vus.push(lien);
        if (!/\/vod\/[^/?#]+\/\d+(?:[?#]|$)/.test(lien) || lus.has(lien))
            continue;
        lus.add(lien);
        return;
    }
    throw new Error(
        `la vitrine ne montre aucun film neuf : ${combien} pastilles, ${vus.join(' | ')}`
    );
}

/** Les trois façons, dans la même app : `__f4facon`, lu par le patch de la mesure seul. */
const FACONS = ['avant', 'loadstart', 'tour'] as const;
type Facon = (typeof FACONS)[number];

interface Lancement {
    /** Ce que le fournisseur attend avant de répondre, en ms. */
    attente: number;
    ordre: Facon[];
}
/** Six gestes par façon et par attente, chaque façon deux fois à chaque rang. */
const LANCEMENTS: Lancement[] = rang(12).map((n) => {
    const tour = (n - 1) >> 1;
    const ordre = FACONS.map((_, i) => FACONS[(i + tour) % FACONS.length]);
    return {
        attente: n % 2 ? 0 : 150,
        ordre: tour >= FACONS.length ? ordre.reverse() : ordre,
    };
});

test('@electron @aurora la vidéo demandée, puis le lecteur dessiné : trois façons (la 4, une mesure)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(1_700_000);
    await resetMockServers(request, ['xtream']);
    const serveur = await fournisseur(fabriquer());
    const copies = mkdtempSync(join(tmpdir(), 'aurora-cause-3-'));
    const mesures: string[] = [];
    const details: string[] = [];
    const rates: string[] = [];
    const temps = new Map<string, number[]>();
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
        await closeElectronApp(depart);

        for (const [n, l] of LANCEMENTS.entries()) {
            const profil = join(copies, String(n));
            cpSync(dataDir, profil, { recursive: true });
            loin = l.attente;
            const app = await launchElectronApp(profil);
            const page = app.mainWindow;
            try {
                await page.setViewportSize({ width: 1600, height: 900 });
                await page
                    .locator(ONGLET)
                    .first()
                    .waitFor({ state: 'visible', timeout: 60_000 });
                await pause(8000);
                await page.evaluate(guetter, IMAGE);

                const mesurer = async (
                    geste: string,
                    facon: Facon,
                    sur: string,
                    lequel: number
                ) => {
                    await page.evaluate((f) => {
                        (globalThis as { __f4facon?: string }).__f4facon = f;
                    }, facon);
                    serveur.demandes.length = 0;
                    const r = await page.evaluate(lancer, [
                        sur,
                        lequel,
                        LECTEUR,
                        IMAGE,
                        ['app-web-player-view'],
                    ] as [string, number, string, string, string[]]);
                    const { origine, marques } = r;
                    const siennes = serveur.demandes.filter(
                        ({ a }) => a >= origine
                    );
                    siennes.forEach(({ a }, k) => {
                        marques[`serveur : film demandé, ${k + 1}`] =
                            a - origine;
                    });
                    const cle = `${geste}, ${l.attente} ms, ${facon}`;
                    details.push(
                        `=== ${n} ${cle} : ${marques[IMAGE].toFixed(0)} ; « ${r.titre} » ; ${r.source.split('/').slice(-1)} ; ${siennes.length} demande(s)`,
                        `étapes : ${Object.entries(marques)
                            .sort(([, x], [, y]) => x - y)
                            .map(([nom, ms]) => `${ms.toFixed(0)} ${nom}`)
                            .join(' | ')}`,
                        `images de la page : ${r.images.join(' ')}`
                    );
                    for (const [nom, ms] of [
                        ...Object.entries(marques),
                        ['COMBIEN DE DEMANDES', siennes.length] as [
                            string,
                            number,
                        ],
                    ])
                        temps.set(`${cle}|${nom}`, [
                            ...(temps.get(`${cle}|${nom}`) ?? []),
                            ms,
                        ]);
                };

                // Le premier film d'une séance coûte plus : joué, pas compté.
                await ouvrirFiche(page, COURTE);
                await toucher(page, EPISODE, COURTE.episodes - 1);
                await jouer(page);
                await pause(1500);
                await fermer(page);

                const lus = new Set<string>();
                for (const facon of l.ordre) {
                    await page.mouse.move(2, 2);
                    await montrerUnFilmNeuf(page, lus);
                    const b = await page
                        .locator(VITRINE)
                        .first()
                        .boundingBox();
                    if (!b) throw new Error('« Lire » n’est pas là');
                    await page.mouse.move(
                        b.x + b.width / 2,
                        b.y + b.height / 2,
                        { steps: 5 }
                    );
                    await pause(600);
                    await mesurer('vitrine', facon, VITRINE, 0);
                    await fermer(page);
                }

                await page.mouse.move(2, 2);
                await ouvrirFiche(page, COURTE);
                for (const [j, facon] of l.ordre.entries()) {
                    // Jamais un épisode déjà commencé dans ce lancement.
                    await mesurer('épisode', facon, EPISODE, 2 + j);
                    await fermer(page);
                    await pause(500);
                }
            } catch (erreur) {
                rates.push(
                    `RATÉ, lancement ${n} (${JSON.stringify(l)}) : ${String(erreur).slice(0, 700)}`
                );
            } finally {
                await closeElectronApp(app);
            }
        }
        if (rates.length) throw new Error(rates.join('\n'));
    } catch (erreur) {
        mesures.push(`ERREUR : ${String(erreur).slice(0, 2500)}`);
        throw erreur;
    } finally {
        const cles = [
            ...new Set([...temps.keys()].map((cle) => cle.split('|')[0])),
        ].sort();
        const noms = [
            ...new Set([...temps.keys()].map((cle) => cle.split('|')[1])),
        ];
        mesures.push("par façon : le milieu, puis tous dans l'ordre des tours");
        for (const nom of [IMAGE, ...noms.filter((x) => x !== IMAGE)]) {
            mesures.push(`--- ${nom}`);
            for (const cle of cles) {
                const v = temps.get(`${cle}|${nom}`);
                if (v)
                    mesures.push(
                        `${cle.padEnd(30)} ${milieu(v).toFixed(0).padStart(4)} (${v.map((x) => x.toFixed(0)).join(' ')})`
                    );
            }
        }
        const ranger = (nom: string) => test.info().outputPath(nom);
        await ecrire(ranger('sonde-mesures.png'), mesures);
        await ecrire(ranger('sonde-details.png'), details);
        serveur.fermer();
        rmSync(copies, { recursive: true, force: true });
    }
});
