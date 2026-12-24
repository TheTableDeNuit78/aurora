import type { APIRequestContext, CDPSession, Page } from '@playwright/test';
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

// UNE MESURE JETABLE, jamais commitée (la 7, 24 déc. 2026) : pourquoi le premier
// film lancé de la séance montre son image en 214 à 239 ms dans l'exe, et les
// suivants en 89 à 93 (5-FILM-1ER-LANCE-PLUS-LENT-F7). Dans chaque lancement de
// l'app : un film, un autre, puis le premier de nouveau. « chauffé » : une petite
// vidéo a joué hors de la vue avant le premier film (la part de Chromium).
export type Cote = 'tel quel' | 'chauffé' | 'son chargé' | 'trace' | 'profil';
const FILMS = [0, 1, 0];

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
const milieu = (l: number[]) =>
    [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)];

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

/** Une petite vidéo jouée hors de la vue, puis ôtée. */
function chauffer(adresse: string): Promise<number> {
    const debut = performance.now();
    const v = document.createElement('video');
    v.style.cssText =
        'position:fixed;left:-99px;top:0;width:16px;height:16px;opacity:0';
    v.volume = 0;
    v.src = adresse;
    document.body.append(v);
    return new Promise((fini, rate) => {
        setTimeout(
            () => rate(new Error('la petite vidéo ne joue pas')),
            15_000
        );
        v.requestVideoFrameCallback(() => {
            const ms = performance.now() - debut;
            v.pause();
            v.removeAttribute('src');
            v.load();
            v.remove();
            fini(ms);
        });
        v.play().catch(rate);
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

interface Evenement {
    ph: string;
    name: string;
    pid: number;
    tid: number;
    ts: number;
    dur?: number;
    args?: Record<string, Record<string, unknown> | string | number>;
}
const FAMILLES = [
    ...['toplevel', 'blink', 'blink.user_timing', 'devtools.timeline', 'v8'],
    ...['disabled-by-default-v8.compile', 'media', 'audio', 'gpu', 'loading'],
    ...['cc', 'viz', 'ipc', 'mojom', 'browser', 'navigation', 'net', 'ui'],
];

/** Du clic à l'image : le temps de chaque chose, par processus et par fil. */
function lireTrace(fichier: string) {
    const { traceEvents: tous } = JSON.parse(readFileSync(fichier, 'utf8')) as {
        traceEvents: Evenement[];
    };
    const noms = new Map<string, string>();
    for (const e of tous)
        if (e.ph === 'M' && /^(process|thread)_name$/.test(e.name))
            noms.set(
                e.name === 'process_name' ? `${e.pid}` : `${e.pid}/${e.tid}`,
                String(e.args?.['name'])
            );
    const quand = (nom: string) => tous.find((e) => e.name === nom)?.ts ?? 0;
    const clic = quand('sonde-clic');
    const image = quand('sonde-image');
    const somme = new Map<string, { ms: number; n: number }>();
    const gros: { t: number; dit: string }[] = [];
    for (const e of tous) {
        if (e.ph !== 'X' || e.ts < clic || e.ts > image) continue;
        const ms = (e.dur ?? 0) / 1000;
        const fil = `${noms.get(`${e.pid}`) ?? e.pid}/${noms.get(`${e.pid}/${e.tid}`) ?? e.tid}`;
        const cle = `${fil.replace(/CrRendererMain/, 'page').slice(0, 44)} ${e.name}`;
        const vu = somme.get(cle) ?? { ms: 0, n: 0 };
        somme.set(cle, { ms: vu.ms + ms, n: vu.n + 1 });
        if (ms < 4) continue;
        const d = (e.args?.['data'] ?? e.args?.['beginData'] ?? {}) as Record<
            string,
            unknown
        >;
        const plus = [d['functionName'], d['url'], d['type'], d['elementCount']]
            .filter(Boolean)
            .map((x) => String(x).split('/').pop()?.slice(0, 40))
            .join(' ');
        const t = (e.ts - clic) / 1000;
        gros.push({
            t,
            dit: `${t.toFixed(0)}+${ms.toFixed(0)} ${cle} ${plus}`,
        });
    }
    return {
        duree: (image - clic) / 1000,
        somme,
        gros: gros.sort((a, b) => a.t - b.t).map(({ dit }) => dit),
    };
}

/** Le temps de chaque fonction de la page, en propre et avec ce qu'elle appelle. */
async function profiler(
    cdp: CDPSession,
    geste: () => Promise<Releve>
): Promise<{
    r: Releve;
    propre: Map<string, number>;
    tout: Map<string, number>;
}> {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
    await cdp.send('Profiler.start');
    const r = await geste();
    const { profile } = await cdp.send('Profiler.stop');
    const par = new Map(profile.nodes.map((n) => [n.id, n]));
    const pere = new Map<number, number>();
    for (const n of profile.nodes)
        for (const c of n.children ?? []) pere.set(c, n.id);
    const nom = (i: number) => {
        const f = par.get(i)?.callFrame;
        return f
            ? `${f.functionName || '(sans nom)'} ${f.url.split('/').pop()?.split('?')[0] ?? ''}:${f.lineNumber + 1}:${f.columnNumber}`
            : '?';
    };
    const propre = new Map<string, number>();
    const tout = new Map<string, number>();
    let t = 0;
    (profile.samples ?? []).forEach((i, k) => {
        const pas = (profile.timeDeltas?.[k] ?? 0) / 1000;
        t += pas;
        if (t > r.marques[IMAGE] + 30) return;
        propre.set(nom(i), (propre.get(nom(i)) ?? 0) + pas);
        const vus = new Set<string>();
        for (let j: number | undefined = i; j !== undefined; j = pere.get(j))
            vus.add(nom(j));
        for (const n of vus) tout.set(n, (tout.get(n) ?? 0) + pas);
    });
    return { r, propre, tout };
}

// Un relevé en carrés gris de 8 points, quatre gris : GitHub rend une image en
// JPEG de 1 100 points au plus, où un texte aussi long ne se lit plus. Décodé
// par lire-carres.cjs.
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

/** Ce que le premier film a de plus que le deuxième, du plus gros au plus petit. */
function ecarts(
    un: Map<string, number>,
    deux: Map<string, number>,
    seuil: number
): string[] {
    return [...new Set([...un.keys(), ...deux.keys()])]
        .map((nom) => ({ nom, a: un.get(nom) ?? 0, b: deux.get(nom) ?? 0 }))
        .filter(
            ({ nom, a, b }) => a - b >= seuil && !/^\((idle|root)/.test(nom)
        )
        .sort((x, y) => y.a - y.b - (x.a - x.b))
        .map(({ nom, a, b }) => `${a.toFixed(1)} | ${b.toFixed(1)} | ${nom}`);
}

/** Une part de la mesure : ces lancements-là, l'un après l'autre. */
export async function mesurer(
    lancements: Cote[],
    { dataDir, request }: { dataDir: string; request: APIRequestContext }
): Promise<void> {
    test.setTimeout(1_500_000);
    await resetMockServers(request, ['xtream']);
    const serveur = await fournisseur(
        fabriquer(40, '1920x1080'),
        fabriquer(1, '160x90')
    );
    const copies = mkdtempSync(join(tmpdir(), 'aurora-premier-film-profils-'));
    const mesures: string[] = [];
    const traces: string[] = [];
    const profils: string[] = [];
    const details: string[] = [];
    const temps = new Map<string, number[]>();
    try {
        const depart = await launchElectronApp(dataDir);
        await addXtreamPortal(depart.mainWindow, {
            username: 'user1',
            password: 'pass1',
            serverUrl: serveur.origine,
        });
        await waitForXtreamWorkspaceReady(depart.mainWindow);
        await pause(3000);
        await closeElectronApp(depart);

        for (const [rang, cote] of lancements.entries()) {
            const profil = join(copies, String(rang));
            cpSync(dataDir, profil, { recursive: true });
            const app = await launchElectronApp(profil);
            const page = app.mainWindow;
            try {
                await page.setViewportSize({ width: 1600, height: 900 });
                await page.emulateMedia({ reducedMotion: 'reduce' });
                await page
                    .locator(ONGLET)
                    .first()
                    .waitFor({ state: 'visible', timeout: 60_000 });
                await pause(5000);
                const demandes = await suivreLeProgramme(app);
                await page.evaluate(guetter);
                if (cote === 'chauffé') {
                    const ms = await page.evaluate(
                        chauffer,
                        `${serveur.origine}/petit/film.mp4`
                    );
                    details.push(`${rang} petite vidéo : ${ms.toFixed(0)} ms`);
                }
                if (cote === 'son chargé') {
                    const ms = await page.evaluate(chargerSon);
                    details.push(
                        `${rang} silence chargé : ${ms.toFixed(0)} ms`
                    );
                }
                const processus = await app.electronApp.evaluate(
                    ({ app: principal }) =>
                        principal
                            .getAppMetrics()
                            .map(({ type, serviceName }) => serviceName ?? type)
                );
                details.push(
                    `${rang} ${cote}, avant le 1er film : ${processus.join(', ')}`
                );
                const cdp = await app.electronApp.context().newCDPSession(page);
                const lues: ReturnType<typeof lireTrace>[] = [];
                const pris: Awaited<ReturnType<typeof profiler>>[] = [];
                for (const [tour, carte] of FILMS.entries()) {
                    await toucher(page, ACCUEIL, '.rails-page');
                    await toucher(page, ONGLET, CARTE);
                    await toucher(page, CARTE, LIRE, carte);
                    await pause(1500);
                    serveur.traces.length = 0;
                    await demandes();
                    const geste = () =>
                        page.evaluate(lancer, [LIRE, LECTEUR, IMAGE]);
                    let r: Releve;
                    if (cote === 'trace') {
                        await app.electronApp.evaluate(
                            ({ contentTracing }, familles) =>
                                contentTracing.startRecording({
                                    included_categories: familles,
                                }),
                            FAMILLES
                        );
                        r = await geste();
                        const fichier = await app.electronApp.evaluate(
                            ({ contentTracing }) =>
                                contentTracing.stopRecording()
                        );
                        lues.push(lireTrace(fichier));
                        rmSync(fichier, { force: true });
                    } else if (cote === 'profil') {
                        const p = await profiler(cdp, geste);
                        pris.push(p);
                        r = p.r;
                    } else r = await geste();
                    const { origine } = r;
                    const dites = [
                        ...serveur.traces,
                        ...(await demandes()),
                    ].filter(({ a }) => a >= origine);
                    for (const { quoi, a } of serveur.traces)
                        if (a >= origine && !(quoi in r.marques))
                            r.marques[quoi] = a - origine;
                    const cle = `${cote}, film ${tour + 1}`;
                    for (const [nom, ms] of Object.entries(r.marques)) {
                        const l = temps.get(`${cle}|${nom}`) ?? [];
                        temps.set(`${cle}|${nom}`, [...l, ms]);
                    }
                    const image = r.marques[IMAGE];
                    details.push(
                        `=== ${rang} ${cle} : ${image.toFixed(0)}`,
                        `images : ${r.images
                            .slice(0, 40)
                            .filter((x) => x > 25)
                            .join(' ')}`,
                        ...r.longues.map((l) => `longue ${l}`),
                        `chargés : ${r.charges
                            .filter((c) => parseInt(c, 10) <= image)
                            .join(' | ')}`,
                        `demandés : ${dites
                            .filter(({ a }) => a - origine <= image)
                            .sort((x, y) => x.a - y.a)
                            .map(
                                ({ quoi, a, ms }: Trace) =>
                                    `${(a - origine).toFixed(0)}${ms === undefined ? '' : `+${ms.toFixed(0)}`} ${quoi}`
                            )
                            .join(' | ')}`
                    );
                    await page.evaluate(
                        (s) => document.querySelector<HTMLElement>(s)?.click(),
                        FERMER
                    );
                    await page.waitForFunction(
                        (s) => !document.querySelector(s),
                        LECTEUR,
                        { timeout: 20_000 }
                    );
                    await pause(700);
                }
                if (lues.length > 1) {
                    const ms = (l: (typeof lues)[number]) =>
                        new Map([...l.somme].map(([nom, v]) => [nom, v.ms]));
                    traces.push(
                        `=== ${rang} TRACE, film 1 ${lues[0].duree.toFixed(0)} ms, film 2 ${lues[1].duree.toFixed(0)} : en plus au premier (ms du 1er | du 2e | quoi)`,
                        ...ecarts(ms(lues[0]), ms(lues[1]), 1.5).slice(0, 90),
                        `=== ${rang} TRACE, film 1, de 4 ms et plus`,
                        ...lues[0].gros.slice(0, 110),
                        `=== ${rang} TRACE, film 2, de 4 ms et plus`,
                        ...lues[1].gros.slice(0, 50)
                    );
                }
                if (pris.length > 1)
                    profils.push(
                        `=== ${rang} PROFIL, en propre (film 1 | film 2)`,
                        ...ecarts(pris[0].propre, pris[1].propre, 0.8).slice(
                            0,
                            60
                        ),
                        `=== ${rang} PROFIL, avec ce qu'elles appellent`,
                        ...ecarts(pris[0].tout, pris[1].tout, 3).slice(0, 110)
                    );
            } finally {
                await closeElectronApp(app);
            }
        }
    } catch (erreur) {
        mesures.unshift(`ERREUR : ${String(erreur).slice(0, 900)}`);
        throw erreur;
    } finally {
        const noms = [
            ...new Set([...temps.keys()].map((cle) => cle.split('|')[1])),
        ];
        const cles = [
            ...new Set([...temps.keys()].map((cle) => cle.split('|')[0])),
        ];
        mesures.push(`étape : ${cles.join(' ; ')} (le milieu, puis tous)`);
        for (const nom of noms.sort(
            (a, b) =>
                milieu(temps.get(`${cles[0]}|${a}`) ?? [9e4]) -
                milieu(temps.get(`${cles[0]}|${b}`) ?? [9e4])
        ))
            mesures.push(
                `${nom} : ${cles
                    .map((cle) => {
                        const l = temps.get(`${cle}|${nom}`);
                        return l
                            ? `${milieu(l).toFixed(0)} (${l.map((x) => x.toFixed(0)).join(' ')})`
                            : '—';
                    })
                    .join(' ; ')}`
            );
        const ranger = (nom: string) => test.info().outputPath(nom);
        await ecrire(ranger('sonde-mesures.png'), mesures);
        await ecrire(ranger('sonde-traces.png'), traces);
        await ecrire(ranger('sonde-profils.png'), profils);
        await ecrire(ranger('sonde-details.png'), details);
        serveur.fermer();
        rmSync(copies, { recursive: true, force: true });
    }
}
