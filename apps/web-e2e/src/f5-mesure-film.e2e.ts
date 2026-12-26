import { writeFileSync } from 'node:fs';
import { brotliCompressSync } from 'node:zlib';
import type { Locator, Page } from '@playwright/test';
import sharp = require('sharp');
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
    routeMovieClip,
} from './xtream-series-playback.fixture';

// UNE MESURE JETABLE, jamais commitée (la 5, 26 déc. 2026) : lancer un film à
// froid, une page neuve par lancement, depuis la vitrine de l'Accueil et depuis
// sa fiche. Quand la vidéo est-elle demandée, et quand son image vient-elle ?
const FACONS = ['la place demandée au clic', 'la place demandée au survol'];
// « la fiche » est ôtée : l'adresse où finit une fiche ouverte par la vitrine
// (/workspace/global-favorites) ne la rouvre pas, 60 s perdues à chaque tour.
const DEPUIS = ['la vitrine'] as const;
// À 11:19 les deux cas, sept tours chacun, ont été coupés à 15 min chacun : un
// seul cas, le plus proche de l'exe, et un temps compté.
const CAS = [{ nom: 'film-sans-dev', dev: false }];
const CHACUN = 9;
/** Plus aucun tour neuf (deux lancements) après ce temps ; quatre au moins. */
const ASSEZ = 510_000;
const AU_MOINS = 4;
// Chaque réponse du film attend, comme chez un fournisseur loin d'ici : à 15 ms,
// la page qui se dessine cache ce que la demande gagne (la 4, 10:46).
const LOIN = 150;
const COMPTE = { username: 'marketing', password: 'marketing' };
const VITRINE =
    'lib-dashboard-hero [data-test-id="dashboard-hero-primary-action"]';
const FICHE = '[data-testid="vod-primary-action"]';

interface Releve {
    marques: Record<string, number>;
    longues: number[];
    /** Chaque demande des places : partie et revenue, en ms après le clic. */
    places: string;
    /** La seconde où le film se montre : 0, son début. */
    la: number;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const milieu = (l: number[]) =>
    [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)];

/** Dans la page : prête à dater, en ms après le clic, chaque étape du film. */
function armer(facon: number): void {
    const g = globalThis as { __f5p?: number; __f5r?: Promise<Releve> };
    g.__f5p = facon;
    g.__f5r = new Promise<Releve>((fin, rate) => {
        const marques: Record<string, number> = {};
        const longues: number[] = [];
        let t0 = 0;
        const dire = (quoi: string) => {
            if (t0 && !(quoi in marques)) marques[quoi] = performance.now() - t0;
        };
        const guet = new PerformanceObserver((l) =>
            l.getEntries().forEach((e) => {
                if (t0 && e.startTime + e.duration > t0)
                    longues.push(Math.round(e.duration));
            })
        );
        guet.observe({ entryTypes: ['longtask'] });
        const charger = HTMLMediaElement.prototype.load;
        HTMLMediaElement.prototype.load = function (this: HTMLMediaElement) {
            if (
                t0 &&
                (this.src || this.querySelector('source')) &&
                !('load() appelé' in marques)
            ) {
                dire('load() appelé');
                setTimeout(() => dire('sa tâche finie'));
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
            const v = e.target as HTMLVideoElement | null;
            if (v?.tagName !== 'VIDEO' || e.type in marques) return;
            dire(e.type);
            if (e.type === 'loadstart') performance.mark('f5-demande');
            if (e.type !== 'loadeddata') return;
            const la = v.currentTime;
            setTimeout(() => {
                // L'heure où la demande est vraiment partie.
                for (const r of performance.getEntriesByType('resource')) {
                    if (r.startTime < t0 || !r.name.includes('/movie/'))
                        continue;
                    if (!('la demande partie' in marques))
                        marques['la demande partie'] = r.startTime - t0;
                }
                const places = performance
                    .getEntriesByType('resource')
                    .filter((r) => r.name.includes('get_account_info'))
                    .map((r) => {
                        const fini = r.startTime + r.duration;
                        return `${Math.round(r.startTime - t0)} à ${Math.round(fini - t0)}`;
                    })
                    .join(', ');
                finir();
                fin({ marques, longues, places, la });
            }, 500);
        };
        for (const n of NOMS) document.addEventListener(n, noter, true);
        // Ce qui se dessine, vu à chaque image : la fiche, puis son lecteur.
        const voir = () => {
            if ('loadeddata' in marques) return;
            if (document.querySelector('[data-testid="vod-primary-action"]'))
                dire('la fiche dessinée');
            if (document.querySelector('app-html-video-player'))
                dire('le lecteur dessiné');
            requestAnimationFrame(voir);
        };
        document.addEventListener(
            'click',
            () => {
                performance.mark('f5-clic');
                t0 = performance.now();
                requestAnimationFrame(voir);
            },
            { capture: true, once: true }
        );
    });
    g.__f5r.catch(() => undefined);
}

/** La souris se pose, puis appuie 80 ms : le geste d'une vraie main. */
async function lancer(
    page: Page,
    bouton: Locator,
    facon: number
): Promise<Releve> {
    await page.evaluate((f) => {
        (globalThis as { __f5p?: number }).__f5p = f;
    }, facon);
    await bouton.hover();
    await pause(700);
    await page.evaluate(armer, facon);
    await bouton.click({ delay: 80 });
    return page.evaluate(
        () => (globalThis as { __f5r?: Promise<Releve> }).__f5r as Promise<Releve>
    );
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
    bouton: Locator,
    facon: number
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
        await lancer(page, bouton, facon);
    } finally {
        brut = await navigateur.stopTracing();
    }
    const evs = (
        JSON.parse(brut.toString('utf8')) as { traceEvents: Evenement[] }
    ).traceEvents;
    const clic = evs.find((e) => e.name === 'f5-clic');
    const demande = evs.find((e) => e.name === 'f5-demande');
    if (!clic || !demande)
        return [`les bornes manquent : clic ${!!clic}, demande ${!!demande}`];
    const fin = demande.ts + 25_000;
    const du = evs
        .filter(
            (e) =>
                e.pid === clic.pid &&
                e.tid === clic.tid &&
                e.ph === 'X' &&
                (e.dur ?? 0) >= 700 &&
                e.ts + (e.dur ?? 0) >= clic.ts &&
                e.ts <= fin
        )
        .sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0));
    const pile: number[] = [];
    const lignes = [
        `loadstart à ${((demande.ts - clic.ts) / 1000).toFixed(1)} ms ; début, durée, quoi (0,7 ms et plus)`,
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

/** Le .mkv du faux serveur irait à hls.js : la fiche le reçoit en .mp4. */
async function ficheEnMp4(page: Page): Promise<void> {
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const original = new URL(route.request().url());
        if (original.searchParams.get('action') !== 'get_vod_info') {
            await route.fallback();
            return;
        }
        const url = new URL(`${MOCK_SERVER}/xtream`);
        original.searchParams.forEach((value, key) => {
            if (key !== 'targetId') url.searchParams.set(key, value);
        });
        const response = await route.fetch({ url: url.toString() });
        const body = await response.json();
        body.payload.movie_data.container_extension = 'mp4';
        await route.fulfill({ response, json: body });
    });
}

test.use({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });

for (const { nom, dev } of CAS)
    test(`@aurora lancer un film à froid, ${nom} (la 5, une mesure)`, async ({
        page,
        request,
        browserName,
    }, testInfo) => {
        test.skip(browserName !== 'chromium', 'la trace est celle de Chromium');
        test.setTimeout(900_000);
        // Sans les contrôles de développement d'Angular : plus près de l'exe.
        if (!dev)
            await page.addInitScript(() => {
                (globalThis as { ngDevMode?: boolean }).ngDevMode = false;
            });
        await page.addInitScript(() => {
            performance.setResourceTimingBufferSize(5000);
            try {
                (globalThis as { __f5p?: number }).__f5p = Number(
                    localStorage.getItem('f5-facon') ?? 1
                );
            } catch {
                // about:blank n'a pas de localStorage.
            }
        });
        const acces = `username=${COMPTE.username}&password=${COMPTE.password}`;
        await request.post(`${MOCK_SERVER}/reset?${acces}`);
        await page.route('https://**', (route) => route.abort());
        await configureMockProviderBackend(page);
        await page.goto('/');
        await interceptXtreamRequests(page);
        await ficheEnMp4(page);
        await routeMovieClip(page);
        // Posée après l'autre, cette route passe avant elle.
        await page.route(
            (url) =>
                url.origin === MOCK_SERVER && url.pathname.startsWith('/movie/'),
            async (route) => {
                await pause(LOIN);
                await route.fallback();
            }
        );
        // Ses places, comme chez un fournisseur loin d'ici.
        await page.route('**/localhost:3000/xtream**', async (route) => {
            const action = new URL(route.request().url()).searchParams.get(
                'action'
            );
            if (action === 'get_account_info') await pause(LOIN);
            await route.fallback();
        });
        await addXtreamPortal(page, COMPTE);

        // Quatre films en favoris : sans eux, l'Accueil n'a pas de vitrine (la
        // préparation d'aurora-telephone-hero.e2e.ts).
        const chemin = new URL(page.url()).pathname.replace(/\/vod.*$/, '');
        const id = decodeURIComponent(chemin.split('/').pop() ?? '');
        const films = (
            (await (
                await request.get(
                    `${MOCK_SERVER}/player_api.php?${acces}&action=get_vod_streams`
                )
            ).json()) as { stream_id: number; name: string }[]
        ).slice(0, 4);
        expect(films).toHaveLength(4);
        await page.evaluate(
            ({ id, films }) => {
                const cle = (f: { stream_id: number }) =>
                    `movie:${f.stream_id}`;
                localStorage.setItem(
                    'xtream-favorites',
                    JSON.stringify({ [id]: films.map(cle) })
                );
                const fiches: Record<string, unknown> = {};
                films.forEach((f, rang) => {
                    fiches[cle(f)] = {
                        id: f.stream_id,
                        xtream_id: f.stream_id,
                        type: 'movie',
                        title: f.name,
                        poster_url: '/assets/icons/icon-192x192.png',
                        release_year: '2024',
                        added_at: '2026-12-01',
                        position: rang,
                        catalog_status: 'present',
                    };
                });
                localStorage.setItem(
                    'xtream-collection-items',
                    JSON.stringify({ [id]: fiches })
                );
            },
            { id, films }
        );

        // Un film s'ouvre à son premier octet : une fois par lancement.
        const ouvertures: string[] = [];
        page.on('request', (r) => {
            if (
                r.url().startsWith(`${MOCK_SERVER}/movie/`) &&
                r.headers()['range'] === 'bytes=0-'
            )
                ouvertures.push(r.url());
        });

        let fiche = '';
        const vitrine = page.locator(VITRINE);
        const lire = page.locator(FICHE);
        /** La page relue en entier, puis au repos : rien de chaud. */
        const neuve = async (d: number, v: number): Promise<Locator> => {
            await page.evaluate(
                (f) => localStorage.setItem('f5-facon', String(f)),
                v
            );
            await page.mouse.move(2, 2);
            await page.goto('about:blank');
            await page.goto(d ? fiche : '/workspace/dashboard');
            const bouton = d ? lire : vitrine;
            await expect(bouton).toBeVisible({ timeout: 60_000 });
            await expect(bouton).toBeEnabled();
            await pause(3000);
            ouvertures.length = 0;
            return bouton;
        };

        // relevés[d'où][façon]
        const releves: Releve[][][] = DEPUIS.map(() => FACONS.map(() => []));
        const rates: string[] = [];
        const lignes: string[] = [];
        const traces: string[] = [];
        try {
            // Le premier, pas compté : il donne l'adresse de la fiche.
            await lancer(page, await neuve(0, 1), 1);
            fiche = page.url();
            const debut = Date.now();
            let tours = 0;
            for (
                let i = 0;
                i < CHACUN && Date.now() - debut < ASSEZ;
                i++, tours++
            )
                for (let k = 0; k < DEPUIS.length * FACONS.length; k++) {
                    const d = k >> 1;
                    const v = (i + k) % FACONS.length;
                    try {
                        const vu = await lancer(page, await neuve(d, v), v);
                        if (ouvertures.length !== 1)
                            throw new Error(`${ouvertures.length} ouvertures`);
                        releves[d][v].push(vu);
                    } catch (e) {
                        rates.push(
                            `${DEPUIS[d]}, ${FACONS[v]}, tour ${i} : ${String(e).slice(0, 300)}`
                        );
                    }
                }
            const dire = (l: number[]) =>
                (l.length
                    ? `${milieu(l).toFixed(1).padStart(6)} (${Math.min(...l).toFixed(1)} à ${Math.max(...l).toFixed(1)})`
                    : '     -'
                ).padEnd(26);
            lignes.push(
                `=== UN FILM À FROID, ${nom}, une page neuve par lancement, le fournisseur à ${LOIN} ms ; ms après le clic : milieu, le plus court, le plus long ; ${FACONS.join(' | ')}`,
                `la fiche : ${new URL(fiche).pathname} ; ${tours} tours, ${((Date.now() - debut) / 1000 / FACONS.length / Math.max(1, tours)).toFixed(1)} s par lancement`
            );
            DEPUIS.forEach((d, rang) => {
                const par = releves[rang];
                lignes.push(
                    `--- depuis ${d}, ${par.map((x) => x.length).join(' et ')} lancements`
                );
                for (const quoi of [
                    'la fiche dessinée',
                    'load() appelé',
                    'sa tâche finie',
                    'le lecteur dessiné',
                    'la demande partie',
                    'loadstart',
                    'loadedmetadata',
                    'loadeddata',
                ])
                    lignes.push(
                        `${par.map((x) => dire(x.flatMap(({ marques }) => (quoi in marques ? [marques[quoi]] : [])))).join(' ')} ${quoi}`
                    );
                lignes.push(
                    `${par.map((x) => dire(x.map(({ longues }) => Math.max(0, ...longues)))).join(' ')} le plus long blocage`,
                    `${par.map((x) => dire(x.map(({ la }) => la))).join(' ')} la seconde où il se montre`
                );
            });
            for (const v of [1, 0])
                releves[0][v].forEach((x, tour) =>
                    lignes.push(`${FACONS[v]}, tour ${tour}, les places : ${x.places || 'aucune'}`)
                );
            for (const v of [1, 0])
                traces.push(
                    `=== depuis la vitrine, ${FACONS[v]}, ${nom}`,
                    ...(await trace(page, await neuve(0, v), v))
                );
            expect(rates).toEqual([]);
            expect(tours).toBeGreaterThanOrEqual(AU_MOINS);
            expect(releves.map((d) => d.map((x) => x.length))).toEqual(
                DEPUIS.map(() => FACONS.map(() => tours))
            );
        } finally {
            lignes.push(...rates.map((x) => `RATÉ : ${x}`));
            console.log([...lignes, ...traces].join('\n'));
            await ecrire(testInfo.outputPath(`mesures-${nom}.png`), lignes);
            await ecrire(testInfo.outputPath(`trace-${nom}.png`), traces);
        }
    });
