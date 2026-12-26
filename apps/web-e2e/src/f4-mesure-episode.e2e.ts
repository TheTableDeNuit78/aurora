import { writeFileSync } from 'node:fs';
import { brotliCompressSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import sharp = require('sharp');
import { expect, test } from './fixtures';
import { createPwaMockIdentity } from './pwa-mock-state';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
    routeEpisodeClip,
} from './xtream-series-playback.fixture';

// UNE MESURE JETABLE, jamais commitée (la 4, 26 déc. 2026) : lancer un épisode
// À FROID, une page neuve par lancement. Quand la vidéo est-elle demandée, et
// qu'est-ce qui la retient : le calcul d'avant load(), ou le dessin d'après ?
// La 3e façon pose en plus, dans le clic, une vidéo nue d'une autre adresse :
// le mieux qu'on puisse atteindre, sans toucher au lecteur.
const FACONS = ['demandée par le lecteur', 'demandée dans le clic'];
const CAS = [
    { nom: '60', saisons: 3, parSaison: 20, dev: true },
    { nom: '60-sans-dev', saisons: 3, parSaison: 20, dev: false },
    { nom: '900', saisons: 3, parSaison: 300, dev: true },
];
const CHACUN = 7;
// Chaque réponse du film attend, comme chez un fournisseur loin d'ici : à 15 ms
// (la mesure 1009), la page qui se dessine cachait ce que la demande gagne.
const LOIN = 150;
const REPRISES = 5;

interface Releve {
    marques: Record<string, number>;
    temps: Record<string, number>;
    longues: number[];
    lignes: number;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const milieu = (l: number[]) =>
    [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)];
const deux = (n: number) => String(n).padStart(2, '0');

/** La série du faux fournisseur, à la taille voulue, ses titres comme les vrais. */
async function routeSerie(
    page: Page,
    saisons: number,
    parSaison: number
): Promise<void> {
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const original = new URL(route.request().url());
        if (original.searchParams.get('action') !== 'get_series_info') {
            await route.fallback();
            return;
        }
        const mockUrl = new URL(`${MOCK_SERVER}/xtream`);
        original.searchParams.forEach((value, key) => {
            if (key !== 'targetId') mockUrl.searchParams.set(key, value);
        });
        const response = await route.fetch({ url: mockUrl.toString() });
        const body = await response.json();
        const nom = body.payload.info?.name ?? 'La série';
        const modele = (
            Object.values(body.payload.episodes)[0] as Record<string, unknown>[]
        )[0];
        let id = 900_000;
        const episodes: Record<string, unknown[]> = {};
        for (let s = 1; s <= saisons; s++)
            episodes[s] = Array.from({ length: parSaison }, (_, e) => ({
                ...modele,
                id: String(++id),
                season: s,
                episode_num: e + 1,
                container_extension: 'mp4',
                title: `FR - ${nom} - S${deux(s)}E${deux(e + 1)} - Le titre ${e + 1}`,
                info: {
                    ...(modele['info'] as Record<string, unknown>),
                    plot: `Ce que raconte l'épisode ${e + 1} de la saison ${s}, en une phrase ou deux, comme chez un vrai fournisseur.`,
                    duration: '00:45:00',
                },
            }));
        body.payload.episodes = episodes;
        await route.fulfill({ response, json: body });
    });
}

/** Dans la page : le clic, puis chaque étape de la vidéo, en ms après lui. */
function lancer({
    rang,
    facon,
    nue,
}: {
    rang: number;
    facon: number;
    nue: string;
}): Promise<Releve> {
    const g = globalThis as {
        __f4e?: number;
        __f4t?: Record<string, number>;
    };
    g.__f4e = facon ? 1 : 0;
    g.__f4t = {};
    const cibles = document.querySelectorAll<HTMLElement>(
        '[data-testid="episode-play-target"]'
    );
    return new Promise((fin, rate) => {
        const marques: Record<string, number> = {};
        const longues: number[] = [];
        let t0 = 0;
        const dire = (quoi: string) => {
            if (!(quoi in marques)) marques[quoi] = performance.now() - t0;
        };
        const guet = new PerformanceObserver((l) =>
            l.getEntries().forEach((e) => {
                if (e.startTime + e.duration > t0)
                    longues.push(Math.round(e.duration));
            })
        );
        guet.observe({ entryTypes: ['longtask'] });
        // L'heure où le lecteur donne sa source au navigateur, puis la fin de
        // la tâche en cours et l'image d'après : ce qui passe avant la demande.
        const charger = HTMLMediaElement.prototype.load;
        HTMLMediaElement.prototype.load = function (this: HTMLMediaElement) {
            if (
                this.src ||
                this.querySelector('source')
            )
                if (!('load() appelé' in marques)) {
                    dire('load() appelé');
                    setTimeout(() => dire('sa tâche finie'));
                    requestAnimationFrame(() => dire("l'image d'après"));
                }
            return charger.call(this);
        };
        const NOMS = ['loadstart', 'loadedmetadata', 'loadeddata'];
        const finir = () => {
            clearTimeout(trop);
            guet.disconnect();
            HTMLMediaElement.prototype.load = charger;
            for (const n of NOMS) document.removeEventListener(n, noter, true);
        };
        const trop = setTimeout(() => {
            finir();
            rate(
                new Error(`pas d'image ; vu : ${Object.keys(marques).join()}`)
            );
        }, 15_000);
        const noter = (e: Event) => {
            if ((e.target as HTMLElement | null)?.tagName !== 'VIDEO') return;
            if (e.type in marques) return;
            dire(e.type);
            if (e.type === 'loadstart') performance.mark('f4-demande');
            if (e.type === 'loadeddata')
                setTimeout(() => {
                    // L'heure où chaque demande est vraiment partie.
                    for (const r of performance.getEntriesByType('resource')) {
                        if (r.startTime < t0) continue;
                        const quoi = r.name.includes('/series/f4/')
                            ? 'nue : la demande partie'
                            : r.name.includes('/series/')
                              ? 'la demande partie'
                              : null;
                        if (quoi && !(quoi in marques))
                            marques[quoi] = r.startTime - t0;
                    }
                    finir();
                    fin({
                        marques,
                        temps: { ...g.__f4t },
                        longues,
                        lignes: cibles.length,
                    });
                }, 500);
        };
        for (const n of NOMS) document.addEventListener(n, noter, true);
        // Pleine (250) des fichiers du serveur, elle ne dirait plus rien.
        performance.clearResourceTimings();
        performance.setResourceTimingBufferSize(2000);
        const temoin = document.createElement('video');
        for (const n of NOMS)
            temoin.addEventListener(n, () => dire(`nue : ${n}`));
        performance.mark('f4-clic');
        t0 = performance.now();
        if (facon === 2) {
            temoin.muted = true;
            temoin.preload = 'auto';
            temoin.src = nue;
            temoin.load();
        }
        cibles[rang].click();
        dire('clic rendu');
    });
}

interface Reprise {
    /** L'image à sa seconde, puis les images du début vues avant elle. */
    image: number;
    debut: number;
    la: number;
    /** Chaque demande du film, l'heure où elle part. */
    demandes: number[];
}

/** Dans la page : un épisode déjà commencé, recliqué ; en ms après le clic. */
function repartir({
    rang,
    facon,
}: {
    rang: number;
    facon: number;
}): Promise<Reprise> {
    (globalThis as { __f4e?: number }).__f4e = facon;
    const cibles = document.querySelectorAll<HTMLElement>(
        '[data-testid="episode-play-target"]'
    );
    performance.clearResourceTimings();
    performance.setResourceTimingBufferSize(2000);
    return new Promise((fin, rate) => {
        let debut = 0;
        const t0 = performance.now();
        const voir = () => {
            const image = performance.now() - t0;
            const v = document.querySelector<HTMLVideoElement>(
                'app-portal-inline-player app-web-player-view video'
            );
            if (v && v.readyState >= 2 && !v.seeking) {
                const la = v.currentTime;
                if (la >= 10) {
                    setTimeout(
                        () =>
                            fin({
                                image,
                                debut,
                                la,
                                demandes: performance
                                    .getEntriesByType('resource')
                                    .filter(
                                        (r) =>
                                            r.startTime >= t0 &&
                                            r.name.includes('/series/')
                                    )
                                    .map((r) => r.startTime - t0),
                            }),
                        700
                    );
                    return;
                }
                debut++;
            }
            if (image > 15_000) {
                rate(
                    new Error(
                        v
                            ? `pas à sa seconde : ${v.readyState}, ${v.currentTime} s`
                            : 'aucune vidéo'
                    )
                );
                return;
            }
            requestAnimationFrame(voir);
        };
        cibles[rang].click();
        requestAnimationFrame(voir);
    });
}

interface Evenement {
    name: string;
    ph: string;
    ts: number;
    dur?: number;
    pid: number;
    tid: number;
    args?: Record<string, Record<string, unknown> & unknown>;
}

/** Le fil de la page, du clic à 25 ms après la demande : quand, combien, quoi. */
async function trace(
    page: Page,
    arg: { rang: number; facon: number; nue: string }
): Promise<string[]> {
    const navigateur = page.context().browser();
    if (!navigateur) return ['pas de navigateur à tracer'];
    await navigateur.startTracing(page, {
        screenshots: false,
        categories: [
            'devtools.timeline',
            'disabled-by-default-devtools.timeline',
            'blink.user_timing',
            'v8.execute',
        ],
    });
    let brut: Buffer;
    try {
        await page.evaluate(lancer, arg);
    } finally {
        brut = await navigateur.stopTracing();
    }
    const evs = (
        JSON.parse(brut.toString('utf8')) as { traceEvents: Evenement[] }
    ).traceEvents;
    const clic = evs.find((e) => e.name === 'f4-clic');
    const demande = evs.find((e) => e.name === 'f4-demande');
    if (!clic || !demande)
        return [`les bornes manquent : clic ${!!clic}, demande ${!!demande}`];
    const fin = demande.ts + 25_000;
    const du = evs
        .filter(
            (e) =>
                e.pid === clic.pid &&
                e.tid === clic.tid &&
                e.ph === 'X' &&
                (e.dur ?? 0) >= 400 &&
                e.ts + (e.dur ?? 0) >= clic.ts &&
                e.ts <= fin
        )
        .sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0));
    const pile: number[] = [];
    const lignes = [
        `la demande à ${((demande.ts - clic.ts) / 1000).toFixed(1)} ms ; début, durée, quoi (0,4 ms et plus)`,
    ];
    for (const e of du) {
        const bout = e.ts + (e.dur ?? 0);
        while (pile.length && pile[pile.length - 1] <= e.ts) pile.pop();
        const d = (e.args?.['data'] ?? {}) as Record<string, unknown>;
        const b = (e.args?.['beginData'] ?? {}) as Record<string, unknown>;
        const plus = [
            e.args?.['elementCount'] !== undefined
                ? `${String(e.args['elementCount'])} éléments`
                : '',
            b['dirtyObjects'] !== undefined
                ? `${String(b['dirtyObjects'])} sur ${String(b['totalObjects'])}`
                : '',
            d['functionName'] ? String(d['functionName']) : '',
            d['type'] ? String(d['type']) : '',
            d['url'] ? String(d['url']).split('/').pop()?.split('?')[0] : '',
            d['lineNumber'] !== undefined ? String(d['lineNumber']) : '',
        ].filter(Boolean);
        lignes.push(
            `${((e.ts - clic.ts) / 1000).toFixed(1).padStart(7)} ${((e.dur ?? 0) / 1000).toFixed(1).padStart(6)} ${'· '.repeat(pile.length)}${e.name} ${plus.join(' ')}`
        );
        pile.push(bout);
    }
    return lignes;
}

// Un relevé en carrés gris de 8 points, quatre gris (la 7) : GitHub rend une
// image en JPEG, où un long texte ne se lit plus. Décodé par lire-carres.cjs.
const LARGE = 137;
const HAUT = 136;
const COTE = 8;
async function ecrire(chemin: string, lignes: string[]): Promise<void> {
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

for (const { nom, saisons, parSaison, dev } of CAS)
    test(`@aurora lancer un épisode à froid, série ${nom} (la 4, une mesure)`, async ({
        page,
        browserName,
    }, testInfo) => {
        test.skip(browserName !== 'chromium', 'la trace est celle de Chromium');
        test.setTimeout(600_000);
        // Sans les contrôles de développement d'Angular : plus près de l'exe.
        if (!dev)
            await page.addInitScript(() => {
                (globalThis as { ngDevMode?: boolean }).ngDevMode = false;
            });
        const { username, password } = createPwaMockIdentity(
            testInfo.parallelIndex
        );
        await page.goto('/');
        await interceptXtreamRequests(page);
        await routeEpisodeClip(page);
        await page.route(
            (url) =>
                url.origin === MOCK_SERVER &&
                url.pathname.startsWith('/series/'),
            async (route) => {
                await pause(LOIN);
                await route.fallback();
            }
        );
        await routeSerie(page, saisons, parSaison);
        await page.goto('/');
        await addXtreamPortal(page, { username, password });
        await page.goto(page.url().replace(/\/vod.*$/, '/series'));
        const carte = page.locator('app-grid-list mat-card').first();
        await expect(carte).toBeVisible({ timeout: 30_000 });
        await carte.click();
        const cible = page.locator('[data-testid="episode-play-target"]');
        await expect(cible.first()).toBeVisible({ timeout: 30_000 });
        const fiche = page.url();
        const nue = (n: number) => `${MOCK_SERVER}/series/f4/f4/${n}.mp4`;
        /** La page relue en entier : rien de chaud, comme un premier épisode. */
        const neuve = async () => {
            await page.goto('about:blank');
            await page.goto(fiche);
            await expect(cible.first()).toBeVisible({ timeout: 60_000 });
            // Toute la saison bâtie (12 lignes par image), la page au repos.
            await pause(3500);
        };

        // Un épisode s'ouvre à son premier octet : une fois par lancement.
        const ouvertures: string[] = [];
        page.on('request', (r) => {
            if (
                r.url().startsWith(`${MOCK_SERVER}/series/`) &&
                r.headers()['range'] === 'bytes=0-'
            )
                ouvertures.push(r.url());
        });
        const video = page.locator(
            'app-portal-inline-player app-web-player-view video'
        );
        const lu = () =>
            video.evaluate((e) => {
                const v = e as HTMLVideoElement;
                return v.readyState >= 2 ? v.currentTime : -1;
            });
        /** Lu jusqu'à 12 s, fermé, la page relue, recliqué ; un épisode par tour. */
        const reprendre = async (
            facon: number,
            tour: number
        ): Promise<Reprise> => {
            await neuve();
            await page.evaluate((f) => {
                (globalThis as { __f4e?: number }).__f4e = f;
            }, facon);
            const rang = 9 + 2 * tour + facon;
            await cible.nth(rang).click();
            await expect.poll(lu, { timeout: 15_000 }).toBeGreaterThan(0);
            await video.evaluate((e) => {
                (e as HTMLVideoElement).currentTime = 12;
            });
            await expect.poll(lu, { timeout: 15_000 }).toBeGreaterThan(12.2);
            await page.locator('.player-shell__actions button').last().click();
            await expect(video).toHaveCount(0);
            await pause(1000);
            await neuve();
            ouvertures.length = 0;
            const vu = await page.evaluate(repartir, { rang, facon });
            if (vu.la > 20 || ouvertures.length !== 1)
                throw new Error(
                    `à ${vu.la.toFixed(1)} s, ${ouvertures.length} ouverture(s)`
                );
            return vu;
        };

        const par: Releve[][] = FACONS.map(() => []);
        const rates: string[] = [];
        const lignes: string[] = [];
        const traces: string[] = [];
        try {
            for (let i = 0; i < CHACUN; i++)
                for (let k = 0; k < FACONS.length; k++) {
                    const v = (i + k) % FACONS.length;
                    try {
                        await neuve();
                        ouvertures.length = 0;
                        par[v].push(
                            await page.evaluate(lancer, {
                                rang: (i * 3 + v) % 8,
                                facon: v,
                                nue: nue(i * 10 + v),
                            })
                        );
                        if (ouvertures.length !== 1)
                            throw new Error(`${ouvertures.length} ouvertures`);
                    } catch (e) {
                        rates.push(
                            `${FACONS[v]}, tour ${i} : ${String(e).slice(0, 300)}`
                        );
                    }
                }
            const dire = (l: number[]) =>
                (l.length
                    ? `${milieu(l).toFixed(1).padStart(6)} (${Math.min(...l).toFixed(1)} à ${Math.max(...l).toFixed(1)})`
                    : '     -'
                ).padEnd(26);
            const rang = (quoi: string, lire: (v: number) => number[]) =>
                lignes.push(
                    `${FACONS.map((_, v) => dire(lire(v))).join(' ')} ${quoi}`
                );
            lignes.push(
                `=== À FROID, SÉRIE ${nom} (${saisons} saisons de ${parSaison}), ${par.map((x) => x.length).join(', ')} lancements, une page neuve chacun, ms : milieu, le plus court, le plus long ; ${FACONS.join(' | ')}`,
                `${par[0][0]?.lignes ?? '?'} lignes sur la page`
            );
            for (const quoi of [
                'clic rendu',
                'load() appelé',
                'sa tâche finie',
                "l'image d'après",
                'loadstart',
                'la demande partie',
                'loadedmetadata',
                'loadeddata',
                'nue : loadstart',
                'nue : la demande partie',
                'nue : loadedmetadata',
                'nue : loadeddata',
            ])
                rang(quoi, (v) =>
                    par[v].flatMap(({ marques }) =>
                        quoi in marques ? [marques[quoi]] : []
                    )
                );
            for (const quoi of new Set(
                par.flat().flatMap(({ temps }) => Object.keys(temps))
            ))
                rang(`le calcul : ${quoi}`, (v) =>
                    par[v].map(({ temps }) => temps[quoi] ?? 0)
                );
            rang('le plus long blocage', (v) =>
                par[v].map(({ longues }) => Math.max(0, ...longues))
            );
            if (nom === '60') {
                const reprises: Reprise[][] = FACONS.map(() => []);
                for (let i = 0; i < REPRISES; i++)
                    for (let k = 0; k < FACONS.length; k++) {
                        const v = (i + k) % FACONS.length;
                        try {
                            reprises[v].push(await reprendre(v, i));
                        } catch (e) {
                            rates.push(
                                `la reprise, ${FACONS[v]}, tour ${i} : ${String(e).slice(0, 300)}`
                            );
                        }
                    }
                lignes.push(
                    `--- la reprise à 12 s, la page relue avant le clic, ${reprises.map((x) => x.length).join(', ')} tours`
                );
                rang("l'image à sa seconde", (v) =>
                    reprises[v].map(({ image }) => image)
                );
                rang('images du début vues avant', (v) =>
                    reprises[v].map(({ debut }) => debut)
                );
                rang('la seconde où il repart', (v) =>
                    reprises[v].map(({ la }) => la)
                );
                lignes.push(
                    ...FACONS.map(
                        (f, v) =>
                            `les demandes parties, ${f} : ${reprises[v].map(({ demandes }) => demandes.map((d) => d.toFixed(0)).join('+')).join(' | ')}`
                    )
                );
            }
            for (const v of [1, 0]) {
                await neuve();
                traces.push(
                    `=== ${FACONS[v]}, série ${nom}`,
                    ...(await trace(page, { rang: v, facon: v, nue: '' }))
                );
            }
            expect(rates).toEqual([]);
            expect(par.map((x) => x.length)).toEqual(FACONS.map(() => CHACUN));
        } finally {
            lignes.push(...rates.map((x) => `RATÉ : ${x}`));
            console.log([...lignes, ...traces].join('\n'));
            await ecrire(testInfo.outputPath(`mesures-${nom}.png`), lignes);
            await ecrire(testInfo.outputPath(`trace-${nom}.png`), traces);
        }
    });
