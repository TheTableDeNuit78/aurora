import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, request as forwardRequest } from 'node:http';
import type { ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import type { APIRequestContext, CDPSession, Page } from '@playwright/test';
import sharp from 'sharp';
import {
    addXtreamPortal,
    channelItemByTitle,
    clickCategoryByNameExact,
    expect,
    launchElectronApp,
    resetMockServers,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import { fetchXtreamEpgFixture } from './portal-mock-fixtures';
import { expectLiveFormatPlaying } from './xtream-live-format.fixture';

// UNE MESURE JETABLE, jamais commitée (la 5, 24 déc. 2026) : où passent les
// millisecondes d'un changement de chaîne (243 à 327 ms dans l'exe), étape par
// étape, du clic à l'image. Le faux fournisseur rend la liste aussitôt et ses
// morceaux au rythme du vrai (1er octet à 55 ms, 128 Ko à 115, 512 Ko à 162),
// ou d'un coup (« rien ») : l'écart des deux est la part du fournisseur.
export const TOURS = 9;
const MORCEAU = 4;
const FENETRE = 6;
export const SIDE = 'app-live-stream-layout .sidebar app-portal-channels-list';
export const ROW = '[data-test-id="channel-item"]';
export const IDLE = `${SIDE} ${ROW}:not(.active)`;

type Rythme = 'vrai' | 'rien';
interface Trace {
    quoi: string;
    /** En ms de l'horloge murale, comme `performance.timeOrigin`. */
    a: number;
}
export interface Releve {
    marques: Record<string, number>;
    images: number[];
    longues: string[];
}

export const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const maintenant = () => performance.timeOrigin + performance.now();
export const milieu = (l: number[]) =>
    [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)];

export function fabriquer(dossier: string): Buffer[] {
    mkdirSync(dossier, { recursive: true });
    execFileSync(
        require('ffmpeg-static') as string,
        [
            ...['-hide_banner', '-loglevel', 'error'],
            ...['-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=25'],
            ...['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000'],
            ...['-t', '40', '-c:v', 'libx264', '-preset', 'veryfast'],
            ...['-pix_fmt', 'yuv420p', '-g', '50', '-keyint_min', '50'],
            ...['-sc_threshold', '0', '-b:v', '4300k', '-minrate', '4300k'],
            ...['-maxrate', '4300k', '-bufsize', '4300k'],
            ...['-x264-params', 'nal-hrd=cbr', '-c:a', 'aac', '-b:a', '128k'],
            ...['-f', 'hls', '-hls_time', String(MORCEAU)],
            ...['-hls_list_size', '0', '-hls_segment_filename'],
            join(dossier, 'm%02d.ts'),
            join(dossier, 'liste.m3u8'),
        ],
        { stdio: 'pipe', windowsHide: true }
    );
    return readdirSync(dossier)
        .filter((f) => f.endsWith('.ts'))
        .sort()
        .map((f) => readFileSync(join(dossier, f)));
}

const PALIERS = [
    [55, 0],
    [115, 128 * 1024],
    [162, 512 * 1024],
];
function octetsVenus(ms: number): number {
    const i = PALIERS.findIndex(([t]) => ms < t);
    if (i === 0) return 0;
    const [t0, o0] = PALIERS[(i < 0 ? PALIERS.length : i) - 1];
    if (i < 0) return Math.floor(o0 + ((ms - t0) / 1000) * 17e6);
    const [t1, o1] = PALIERS[i];
    return Math.floor(o0 + ((o1 - o0) * (ms - t0)) / (t1 - t0));
}

export async function fournisseur(morceaux: Buffer[]) {
    const etat = {
        rythme: 'vrai' as Rythme,
        liste: 218,
        /** Le retard du .ts sur un morceau : son 1er octet à 130 ms. */
        ts: 75,
        traces: [] as Trace[],
    };
    const noter = (quoi: string) => etat.traces.push({ quoi, a: maintenant() });
    const tete = {
        'Access-Control-Allow-Origin': '*',
        'Timing-Allow-Origin': '*',
        'Cache-Control': 'no-store',
    };
    const liste = () => {
        const dernier = Math.floor(Date.now() / 1000 / MORCEAU);
        const premier = dernier - FENETRE + 1;
        const n = morceaux.length;
        const lignes = [
            '#EXTM3U',
            '#EXT-X-VERSION:3',
            `#EXT-X-TARGETDURATION:${MORCEAU}`,
            `#EXT-X-MEDIA-SEQUENCE:${premier}`,
            `#EXT-X-DISCONTINUITY-SEQUENCE:${Math.ceil(premier / n)}`,
        ];
        for (let i = premier; i <= dernier; i++) {
            if (i % n === 0 && i !== premier)
                lignes.push('#EXT-X-DISCONTINUITY');
            lignes.push(`#EXTINF:${MORCEAU}.000,`, `piece-${i}.ts`);
        }
        return `${lignes.join('\n')}\n`;
    };
    const verser = (octets: Buffer, reponse: ServerResponse) => {
        reponse.writeHead(200, {
            ...tete,
            'Content-Type': 'video/mp2t',
            'Content-Length': octets.length,
        });
        if (etat.rythme === 'rien') {
            noter('serveur : 1er octet');
            reponse.end(octets);
            return;
        }
        const debut = performance.now();
        let place = 0;
        const horloge = setInterval(() => {
            const permis = Math.min(
                octets.length,
                octetsVenus(performance.now() - debut)
            );
            if (permis > place) {
                if (!place) noter('serveur : 1er octet');
                if (place < 131072 && permis >= 131072)
                    noter('serveur : 128 Ko partis');
                if (place < 524288 && permis >= 524288)
                    noter('serveur : 512 Ko partis');
                reponse.write(octets.subarray(place, permis));
                place = permis;
            }
            if (place < octets.length) return;
            clearInterval(horloge);
            reponse.end();
        }, 5);
        reponse.on('close', () => clearInterval(horloge));
    };
    // Une chaîne en .ts : un seul flux, jamais fini ; 24 s d'un coup, puis au
    // débit (chez le vrai : 19 à 30 s, 26 déc. 2026).
    const entier = Buffer.concat(morceaux);
    const debit = entier.length / (morceaux.length * MORCEAU);
    const verserFlux = (reponse: ServerResponse) => {
        reponse.writeHead(200, { ...tete, 'Content-Type': 'video/mp2t' });
        const debut = performance.now() + etat.ts;
        let place = 0;
        const horloge = setInterval(() => {
            const ms = performance.now() - debut;
            if (ms < 0) return;
            const permis = Math.min(
                entier.length,
                octetsVenus(ms),
                Math.floor((24 + ms / 1000) * debit)
            );
            if (permis <= place) return;
            if (!place) noter('serveur : 1er octet');
            if (place < 131072 && permis >= 131072)
                noter('serveur : 128 Ko partis');
            if (place < 524288 && permis >= 524288)
                noter('serveur : 512 Ko partis');
            reponse.write(entier.subarray(place, permis));
            place = permis;
        }, 5);
        reponse.on('close', () => clearInterval(horloge));
    };
    const amont = new URL(xtreamMockServer);
    const serveur = createServer((demande, reponse) => {
        const chemin = (demande.url ?? '/').split('?')[0];
        // Une émission passée : son .ts entier, au rythme du vrai.
        if (chemin.startsWith('/timeshift/')) {
            if (demande.method === 'OPTIONS') {
                reponse
                    .writeHead(204, {
                        ...tete,
                        'Access-Control-Allow-Headers': '*',
                        'Access-Control-Allow-Methods': '*',
                    })
                    .end();
                return;
            }
            noter('serveur : émission demandée');
            verser(entier, reponse);
            return;
        }
        if (chemin.startsWith('/live/')) {
            const m = /piece-(\d+)\.ts$/.exec(chemin);
            if (m) {
                noter('serveur : morceau demandé');
                verser(morceaux[Number(m[1]) % morceaux.length], reponse);
                return;
            }
            if (chemin.endsWith('.ts')) {
                noter('serveur : morceau demandé');
                verserFlux(reponse);
                return;
            }
            noter('serveur : liste demandée');
            // La liste du vrai : 141 à 166 ms (sonde du 23 déc. 2026).
            setTimeout(() => {
                noter('serveur : liste rendue');
                reponse
                    .writeHead(200, {
                        ...tete,
                        'Content-Type': 'application/vnd.apple.mpegurl',
                    })
                    .end(liste());
            }, etat.liste);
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
        etat,
        origine: `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`,
        fermer: () => {
            serveur.closeAllConnections();
            serveur.close();
        },
    };
}

/** Dans la page : chaque étape se note elle-même, une seule fois par clic. */
function guetter(): void {
    interface Guet {
        debut: number;
        marques: Record<string, number>;
        images: number[];
        longues: string[];
        noter: (quoi: string) => void;
        ancienne?: HTMLVideoElement;
    }
    const g: Guet = {
        debut: 0,
        marques: {},
        images: [],
        longues: [],
        noter: (quoi) => {
            if (g.debut && !(quoi in g.marques))
                g.marques[quoi] = performance.now() - g.debut;
        },
    };
    (window as unknown as { __guet: Guet }).__guet = g;
    const proto = <T extends object>(objet: T, nom: string, avant: string) => {
        const o = objet as Record<string, (...a: unknown[]) => unknown>;
        const vrai = o[nom];
        o[nom] = function (this: unknown, ...a: unknown[]) {
            g.noter(avant);
            return vrai.apply(this, a);
        };
    };
    // La liste (xhr), le morceau (fetch, au fil de l'eau).
    const ouvrir = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (
        this: XMLHttpRequest,
        ...a: unknown[]
    ) {
        if (String(a[1]).includes('.m3u8')) {
            g.noter('page : liste demandée');
            this.addEventListener('load', () => g.noter('page : liste reçue'));
        }
        return (ouvrir as (...x: unknown[]) => void).apply(this, a);
    } as typeof ouvrir;
    const chercher = window.fetch;
    window.fetch = async (...a: Parameters<typeof fetch>) => {
        const adresse = a[0] instanceof Request ? a[0].url : String(a[0]);
        if (adresse.includes('.m3u8')) {
            g.noter('page : liste demandée');
            const liste = await chercher(...a);
            g.noter('page : liste reçue');
            return liste;
        }
        if (adresse.includes('/timeshift/')) {
            g.noter('page : émission demandée');
            const emission = await chercher(...a);
            g.noter('page : émission, en-têtes reçus');
            return emission;
        }
        if (!/\/live\/.+\.ts/.test(adresse)) return chercher(...a);
        g.noter('page : morceau demandé');
        const reponse = await chercher(...a);
        g.noter('page : morceau, en-têtes reçus');
        return reponse;
    };
    const creer = URL.createObjectURL;
    URL.createObjectURL = (objet: Blob | MediaSource) => {
        if (objet instanceof MediaSource) {
            g.noter('page : vidéo attachée');
            objet.addEventListener('sourceopen', () =>
                g.noter('page : vidéo ouverte')
            );
        }
        return creer(objet);
    };
    proto(MediaSource.prototype, 'addSourceBuffer', 'page : tampons créés');
    const ajouter = SourceBuffer.prototype.appendBuffer;
    let ajouts = 0;
    SourceBuffer.prototype.appendBuffer = function (
        this: SourceBuffer,
        donnees: BufferSource
    ) {
        if (g.debut && !('page : 1er ajout' in g.marques)) ajouts = 0;
        ajouts++;
        g.noter('page : 1er ajout');
        g.noter(`page : ajout ${ajouts} (${donnees.byteLength >> 10} Ko)`);
        this.addEventListener('updateend', () => g.noter('page : ajout fini'), {
            once: true,
        });
        ajouter.call(this, donnees as ArrayBuffer);
    };
    const envoyer = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, ...a: unknown[]) {
        const m = a[0] as { cmd?: string } | undefined;
        if (m?.cmd === 'demux') g.noter('page : au découpeur');
        return (envoyer as (...x: unknown[]) => void).apply(this, a);
    } as typeof envoyer;
    for (const quoi of [
        'loadedmetadata',
        'loadeddata',
        'seeking',
        'seeked',
        'canplay',
        'playing',
    ])
        document.addEventListener(
            quoi,
            (e) => {
                if (e.target !== g.ancienne) g.noter(`vidéo : ${quoi}`);
            },
            true
        );
    new MutationObserver((lots) => {
        for (const lot of lots) {
            for (const n of Array.from(lot.removedNodes))
                if (
                    n instanceof Element &&
                    g.ancienne &&
                    n.contains(g.ancienne)
                )
                    g.noter('page : ancien lecteur parti');
            for (const n of Array.from(lot.addedNodes)) {
                if (!(n instanceof Element)) continue;
                const a = (s: string) => n.matches(s) || !!n.querySelector(s);
                if (a('.web-player-defer-placeholder'))
                    g.noter('page : place du lecteur');
                if (a('app-html-video-player')) g.noter('page : lecteur créé');
                const v = n.matches('video')
                    ? (n as HTMLVideoElement)
                    : n.querySelector('video');
                if (v && v !== g.ancienne) {
                    g.noter('page : <video> créée');
                    v.requestVideoFrameCallback(() =>
                        g.noter('vidéo : 1re image peinte')
                    );
                }
            }
        }
    }).observe(document, { childList: true, subtree: true });
    new PerformanceObserver((liste) => {
        for (const e of liste.getEntries()) {
            if (!g.debut) continue;
            const l = e as PerformanceEntry & {
                blockingDuration: number;
                renderStart: number;
                styleAndLayoutStart: number;
                scripts: {
                    invoker: string;
                    duration: number;
                    startTime: number;
                    forcedStyleAndLayoutDuration: number;
                    sourceFunctionName: string;
                    sourceURL: string;
                    sourceCharPosition: number;
                }[];
            };
            const d = (t: number) => Math.round(t - g.debut);
            g.longues.push(
                `${d(l.startTime)}→${d(l.startTime + l.duration)} (rendu ${d(l.renderStart)}, style ${d(l.styleAndLayoutStart)}) : ${l.scripts
                    .filter((s) => s.duration >= 4)
                    .map(
                        (s) =>
                            `${s.invoker.slice(0, 40)} ${d(s.startTime)}+${Math.round(s.duration)}${s.forcedStyleAndLayoutDuration > 1 ? ` (mise en page ${Math.round(s.forcedStyleAndLayoutDuration)})` : ''}`
                    )
                    .join(' ; ')}`
            );
        }
    }).observe({ type: 'long-animation-frame' });
}

/** Un changement : le clic, puis chaque image de la page jusqu'à l'image. */
export function changer({
    cible,
    rang,
    appui,
}: {
    cible: string;
    rang: number;
    /** Combien de ms la souris appuie avant de relâcher ; 0 : le clavier. */
    appui: number;
}): Promise<Releve & { origine: number }> {
    type Guet = Releve & {
        debut: number;
        noter: (quoi: string) => void;
        ancienne?: HTMLVideoElement;
    };
    const g = (window as unknown as { __guet: Guet }).__guet;
    const video = () =>
        document.querySelector<HTMLVideoElement>('app-web-player-view video');
    const ligne = document.querySelectorAll<HTMLElement>(cible)[rang];
    if (!ligne) throw new Error(`pas de cible : ${cible} (${rang})`);
    g.ancienne = video() ?? undefined;
    const source = g.ancienne?.currentSrc;
    g.marques = {};
    g.images = [];
    g.longues = [];
    return new Promise((fini, rate) => {
        let vue = 0;
        let derniere = 0;
        const image = () => {
            const t = performance.now() - g.debut;
            g.images.push(t - derniere);
            derniere = t;
            const v = video();
            if (
                !vue &&
                v &&
                (v !== g.ancienne || v.currentSrc !== source) &&
                v.readyState >= 2 &&
                !v.paused &&
                v.videoWidth > 0 &&
                v.currentTime > 0
            ) {
                vue = t;
                g.noter("L'IMAGE EST LÀ (la mesure de l'exe)");
            }
            if (vue && t > vue + 700) {
                const r = {
                    marques: g.marques,
                    images: g.images,
                    longues: g.longues,
                    origine: performance.timeOrigin + g.debut,
                };
                g.debut = 0;
                fini(r);
            } else if (t > 20_000) {
                rate(
                    new Error(`jamais d'image : ${JSON.stringify(g.marques)}`)
                );
            } else requestAnimationFrame(image);
        };
        const cliquer = () => {
            g.debut = performance.now();
            performance.mark('f5-clic');
            ligne.click();
            g.noter('page : le clic est traité');
            requestAnimationFrame(image);
        };
        requestAnimationFrame(() => {
            if (!appui) return cliquer();
            ligne.dispatchEvent(
                new PointerEvent('pointerdown', {
                    bubbles: true,
                    button: 0,
                    pointerType: 'mouse',
                })
            );
            setTimeout(cliquer, appui);
        });
    });
}

export interface Geste {
    sur: string;
    /** Lequel, comme `Array.at` ; le premier sinon. */
    rang?: number;
    /** Écrit dans le champ ; un clic sinon. */
    texte?: string;
    /** Combien de temps on regarde, en ms. */
    duree?: number;
}
export interface Regard extends Releve {
    /** « ms : lignes / émissions [à l'écran : lignes / émissions / 1re ligne] » */
    remplissage: string[];
}
/** Un geste du Guide TV, puis chaque image de la page pendant `duree`. */
export function gesteDuGuide({
    sur,
    rang = 0,
    texte,
    duree = 1100,
}: Geste): Promise<Regard> {
    type Guet = Releve & { debut: number; noter: (quoi: string) => void };
    const g = (window as unknown as { __guet: Guet }).__guet;
    const cibles = document.querySelectorAll<HTMLElement>(sur);
    const cible = cibles[rang < 0 ? cibles.length + rang : rang];
    if (!cible) throw new Error(`pas de cible : ${sur} (${rang})`);
    g.marques = {};
    g.images = [];
    g.longues = [];
    const remplissage: string[] = [];
    let avant = '';
    const tous = (s: string) =>
        Array.from(document.querySelectorAll(`app-epg-guide ${s}`));
    const vus = (l: Element[]) =>
        l.filter((e) => {
            const b = e.getBoundingClientRect();
            return (
                b.bottom > 0 &&
                b.top < innerHeight &&
                b.right > 0 &&
                b.left < innerWidth
            );
        });
    const regarder = () => {
        const lignes = tous('app-epg-guide-row');
        const blocs = tous('.epg-guide-row__block');
        // Le cadre de la liste : une ligne gardée hors de lui ne se voit pas.
        const cadre = document
            .querySelector('app-epg-guide cdk-virtual-scroll-viewport')
            ?.getBoundingClientRect();
        const dedans = (e: Element) => {
            const b = e.getBoundingClientRect();
            return (
                !!cadre && b.bottom > cadre.top + 1 && b.top < cadre.bottom - 1
            );
        };
        const lignesVues = vus(lignes).filter(dedans);
        const blocsVus = vus(blocs).filter(dedans);
        const nom =
            lignesVues[0]
                ?.querySelector('.epg-guide-row__name')
                ?.textContent?.trim()
                .slice(0, 14) ?? '-';
        return {
            lignes,
            blocs,
            lignesVues,
            blocsVus,
            ecran: `${lignesVues.length} / ${blocsVus.length} / ${lignesVues[0]?.getAttribute('aria-rowindex') ?? '-'} ${nom}`,
        };
    };
    return new Promise((fini) => {
        let derniere = 0;
        let vu = regarder().ecran;
        const depart = vu;
        const image = () => {
            const t = performance.now() - g.debut;
            g.images.push(t - derniere);
            derniere = t;
            const { lignes, blocs, lignesVues, blocsVus, ecran } = regarder();
            if (document.querySelector('app-epg-guide'))
                g.noter('guide : créé');
            if (lignesVues.length) g.noter("guide : 1res lignes À L'ÉCRAN");
            if (blocsVus.length) g.noter("guide : 1res émissions À L'ÉCRAN");
            if (
                document.querySelector(
                    '.now-playing__close-sheet, mat-dialog-container'
                )
            )
                g.noter("la fiche de l'émission est là");
            if (ecran !== depart) g.noter('guide : 1re image différente');
            if (ecran !== vu) {
                vu = ecran;
                g.marques["guide : TOUT AFFICHÉ (l'écran ne change plus)"] = t;
            }
            const dit = `${lignes.length} / ${blocs.length} [${ecran}]`;
            if (dit !== avant) {
                avant = dit;
                g.marques['guide : dernier changement, lignes cachées'] = t;
                remplissage.push(`${Math.round(t)} : ${dit}`);
            }
            if (t < duree) {
                requestAnimationFrame(image);
                return;
            }
            g.debut = 0;
            fini({
                marques: g.marques,
                images: g.images,
                longues: g.longues,
                remplissage,
            });
        };
        requestAnimationFrame(() => {
            g.debut = performance.now();
            performance.mark('f5-clic');
            if (texte === undefined) cible.click();
            else {
                (cible as HTMLInputElement).value = texte;
                cible.dispatchEvent(new Event('input', { bubbles: true }));
            }
            g.noter('page : le clic est traité');
            requestAnimationFrame(image);
        });
    });
}

const NOMS = ['le code final'];
/** Les trois réglages d'un même geste, côte à côte. */
export function comparer(
    quoi: string,
    par: Regard[][],
    mesures: string[],
    details: string[]
): void {
    mesures.push(
        `=== ${quoi} (milieu de ${par[0].length}, en ms ; ${NOMS.join(' | ')})`
    );
    const noms = [
        ...new Set(par.flat().flatMap(({ marques }) => Object.keys(marques))),
    ];
    for (const nom of noms)
        mesures.push(
            `${par
                .map((l) => {
                    const ms = l.map((o) => o.marques[nom] ?? -1);
                    return `${milieu(ms).toFixed(0).padStart(5)} (${Math.min(...ms).toFixed(0)} à ${Math.max(...ms).toFixed(0)})`.padEnd(
                        20
                    );
                })
                .join(' ')} ${nom}`
        );
    par.forEach((l, v) => {
        const o = l[2];
        details.push(
            `=== ${quoi}, ${NOMS[v]} — lignes / émissions [à l'écran : lignes / émissions / 1re ligne] — ${o.remplissage.join(' | ')}`,
            `  images au-dessus de 25 ms : ${o.images
                .filter((x) => x > 25)
                .map((x) => x.toFixed(0))
                .join(', ')}`,
            ...o.longues.map((x) => `  longue : ${x.slice(0, 300)}`)
        );
    });
}

/** Le faux compte qui garde une archive, et sa chaîne au programme connu. */
const COMPTE = { username: 'debut', password: 'debut' };
const CHAINE = 'Timezone News';
const bouton = (nom: string) => `[data-test-id="player-controls-${nom}"]`;
export const DEBUT = bouton('start-over');
const RETOUR = '.epg-timeline__livebtn';

/** Sa chaîne joue, en direct, par sa liste ; une émission passée se quitte. */
export async function enDirect(page: Page): Promise<void> {
    if (await page.locator(RETOUR).count()) {
        await page.evaluate(
            (s) => document.querySelector<HTMLElement>(s)?.click(),
            RETOUR
        );
        await expect(page.locator(RETOUR)).toHaveCount(0, { timeout: 30_000 });
        await pause(700);
    }
    await expect(page.locator(DEBUT)).toHaveCount(1, { timeout: 30_000 });
    await expectLiveFormatPlaying(page, 'html5');
}

/** L'app ouverte sur une chaîne qui joue, le guet posé. */
export async function preparer(
    dataDir: string,
    request: APIRequestContext
): Promise<{
    app: Awaited<ReturnType<typeof launchElectronApp>>;
    page: Page;
    serveur: Awaited<ReturnType<typeof fournisseur>>;
}> {
    await resetMockServers(request, ['xtream']);
    const { categoryName } = await fetchXtreamEpgFixture(request, COMPTE);
    const serveur = await fournisseur(fabriquer(join(dataDir, 'morceaux')));
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await addXtreamPortal(page, {
        ...COMPTE,
        serverUrl: serveur.origine,
    });
    await waitForXtreamWorkspaceReady(page);
    await page.getByTestId('bar-tab-live').click();
    await clickCategoryByNameExact(page, categoryName);
    await channelItemByTitle(page, CHAINE).first().click();
    await expectLiveFormatPlaying(page, 'html5');
    await expect(page.locator(IDLE).nth(1)).toBeVisible();
    await page.evaluate(guetter);
    await pause(2500);
    return { app, page, serveur };
}

export const GUIDE = '[data-test-id="xtream-epg-guide"]';
export async function fermerLeGuide(page: Page): Promise<void> {
    await expect(async () => {
        await page.keyboard.press('Escape');
        await expect(page.locator('app-epg-guide')).toHaveCount(0, {
            timeout: 400,
        });
    }).toPass({ timeout: 10_000 });
    await pause(1000);
}
export const regler = (page: Page, v: number) =>
    page.evaluate((n) => {
        (globalThis as { __f5?: number }).__f5 = n;
    }, v);

// Un relevé en carrés gris de 8 points, quatre gris (la 7) : GitHub rend une
// image en JPEG de 1 100 points au plus, où un long texte ne se lit plus.
// Décodé par notes/fenetre-7-travail/serie-5/premier-film/lire-carres.cjs.
const LARGE = 137;
const HAUT = 136;
const COTE = 8;
export async function ecrire(chemin: string, lignes: string[]): Promise<void> {
    writeFileSync(chemin.replace(/png$/, 'txt'), lignes.join('\n'));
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

/** Ce qui occupe la page après un geste : les fonctions les plus chères. */
export async function profil(
    cdp: CDPSession,
    nomGeste: string,
    duree: number,
    geste: () => Promise<unknown>,
    apres: () => Promise<unknown>
): Promise<string[]> {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
    const propre = new Map<string, number>();
    const total = new Map<string, number>();
    const tours = 4;
    for (let i = 0; i < tours; i++) {
        await cdp.send('Profiler.start');
        await geste();
        const { profile } = await cdp.send('Profiler.stop');
        const par = new Map(profile.nodes.map((n) => [n.id, n]));
        const pere = new Map<number, number>();
        for (const n of profile.nodes)
            for (const c of n.children ?? []) pere.set(c, n.id);
        const nom = (id: number) => {
            const f = par.get(id)?.callFrame;
            return f
                ? `${f.functionName || '(sans nom)'} ${f.url.split('/').pop()?.split('?')[0] ?? ''}:${f.lineNumber + 1}:${f.columnNumber}`
                : '?';
        };
        let t = 0;
        (profile.samples ?? []).forEach((id, k) => {
            const pas = (profile.timeDeltas?.[k] ?? 0) / 1000;
            t += pas;
            if (t > duree) return;
            propre.set(nom(id), (propre.get(nom(id)) ?? 0) + pas / tours);
            const vus = new Set<string>();
            for (
                let j: number | undefined = id;
                j !== undefined;
                j = pere.get(j)
            )
                vus.add(nom(j));
            for (const n of vus)
                total.set(n, (total.get(n) ?? 0) + pas / tours);
        });
        await apres();
    }
    const tete = (m: Map<string, number>, n: number) =>
        [...m]
            .filter(([k]) => !/^\((idle|root)/.test(k))
            .sort((a, b) => b[1] - a[1])
            .slice(0, n)
            .map(([k, v]) => `${v.toFixed(1)} ${k}`);
    return [
        `PROFIL de « ${nomGeste} », ${duree} ms après le clic, en ms par geste (${tours}) — en propre :`,
        `  ${tete(propre, 16).join(' | ')}`,
        'avec ce qu’elles appellent :',
        `  ${tete(total, 40).join(' | ')}`,
    ];
}
