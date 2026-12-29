// JETABLE, jamais sur master (la 3, 29 déc. 2026, 4.59) : défiler les Favoris au téléphone, avec et sans le flou de l'étoile de chaque affiche
// (beefd15d9c l'a ôté). La même page, le même doigt, à tour de rôle ; d'après la sonde de la 8 (fenetre-8-travail/flou-telephone). La règle : ETAT.md ;
// le juge : juger.cjs. Un flou ne se paie pas dans la page mais dans le processus qui dessine : on lit SON temps de processeur.
// CE N'EST PAS SON TÉLÉPHONE : sa puce paie un flou autrement. Le compte des flous et des couches redessinées à chaque image y tient quand même.
// Aucun compte réel, aucune donnée de Hugo.
import type { CDPSession, Page } from '@playwright/test';
import { basename } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import sharp from 'sharp';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { importFini } from './telephone-import.fixture';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

const [, MODE = 'voir', NUMERO = '1'] =
    /f3-etoile-(voir|juger)-(\d)\.e2e\./.exec(basename(__filename)) ?? [];
const MACHINE = Number(NUMERO);
const TOURS = MODE === 'voir' ? 1 : 2;

type Cote = 'A' | 'C' | 'D' | 'L';
/** A : l'étoile d'avant beefd15d9c, mot pour mot ; C et D : l'app d'aujourd'hui, deux fois ; L : un flou de plus sur chaque affiche entière. */
const FEUILLES: Record<Cote, string> = {
    A: '.content-card__fav { background: rgba(12, 12, 18, 0.55) !important; backdrop-filter: blur(8px) !important }',
    C: '',
    D: '',
    L: ".content-card__fav-zone::before { content: ''; position: absolute; inset: 0; backdrop-filter: blur(8px) }",
};
/** Chaque côté une fois à chaque place ; dans un tour, l'ordre se joue à l'endroit, puis à l'envers. */
const ORDRES = ['ACDL', 'CLAD', 'DALC', 'LDCA'];
const ETOILE = 'content-card__fav';
const RALENTI = 'content-card__fav-zone::before';

const COMPTE = { username: 'marketing', password: 'marketing' };
const ECRAN = { width: 390, height: 844 };
const FILMS = 60;
/** Un aller et un retour du doigt, autant de fois par passage. */
const ALLERS = 4;
/** Le doigt : un point toutes les 16 ms, de 20 px en 20 px. */
const PAS = 20;
const PREMIER = 990001;
/** Plus aucun passage ne commence après. */
const DERNIER_DEPART = 14 * 60_000;

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const phrase = (e: unknown) =>
    String((e as Error).message ?? e)
        .split('\n')[0]
        .slice(0, 200);
/** Une affiche avec du détail : un flou sur un aplat ne montrerait rien. */
const affiche = (n: number) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450"><rect width="300" height="450" fill="hsl(${(n * 47) % 360} 45% 35%)"/>${Array.from(
        { length: 24 },
        (_, i) =>
            `<circle cx="${(i * 97 + n * 31) % 300}" cy="${(i * 61 + n * 17) % 450}" r="${14 + ((i * 7) % 30)}" fill="hsl(${(n * 47 + i * 29) % 360} 70% 60%)"/>`
    ).join('')}</svg>`;

/** Dans la page : quelle zone défile, combien d'images et de pixels pendant un geste, quels flous sont à l'écran. */
function outils() {
    let zone: Element | null = null;
    let images = 0;
    let parcouru = 0;
    let place = 0;
    let debut = 0;
    let vivant = false;
    addEventListener(
        'scroll',
        (e) => {
            const z =
                e.target === document
                    ? document.scrollingElement
                    : (e.target as Element);
            if (!z || z.scrollHeight <= z.clientHeight + 1) return;
            if (z !== zone) place = z.scrollTop;
            zone = z;
            parcouru += Math.abs(z.scrollTop - place);
            place = z.scrollTop;
        },
        { capture: true, passive: true }
    );
    const tour = () => {
        if (!vivant) return;
        images++;
        requestAnimationFrame(tour);
    };
    (window as unknown as Record<string, unknown>)['__etoile'] = {
        /** Où commencer et de combien glisser : jamais jusqu'en haut (la barre y perd son voile), jamais contre le bas. */
        course() {
            if (!zone) return { erreur: 'rien ne défile' };
            const fin = zone.scrollHeight - zone.clientHeight;
            return fin < 1000
                ? { erreur: `page trop courte (${fin} px à défiler)` }
                : { depart: 300, glisse: 500, fin };
        },
        placer(haut: number) {
            if (zone) zone.scrollTop = haut;
        },
        partir() {
            images = 0;
            parcouru = 0;
            debut = performance.now();
            vivant = true;
            requestAnimationFrame(tour);
        },
        finir() {
            vivant = false;
            return {
                images,
                parcouru: Math.round(parcouru),
                duree: Math.round(performance.now() - debut),
            };
        },
        flous() {
            const vus: Record<string, number> = {};
            for (const e of document.querySelectorAll('*'))
                for (const p of [null, '::before', '::after']) {
                    const s = getComputedStyle(e, p);
                    if (!s.backdropFilter || s.backdropFilter === 'none')
                        continue;
                    if (p && (s.content === 'none' || s.content === 'normal'))
                        continue;
                    const b = e.getBoundingClientRect();
                    const dehors =
                        b.bottom <= 0 ||
                        b.top >= innerHeight ||
                        b.right <= 0 ||
                        b.left >= innerWidth;
                    if (
                        !b.width ||
                        !b.height ||
                        dehors ||
                        s.visibility === 'hidden' ||
                        Number(s.opacity) === 0
                    )
                        continue;
                    const classes = [...e.classList];
                    const nom = `${classes.find((c) => c.startsWith('content-card__fav')) ?? classes[0] ?? e.localName}${p ?? ''}`;
                    vus[nom] = (vus[nom] ?? 0) + 1;
                }
            return vus;
        },
    };
}
interface Outils {
    course(): { erreur?: string; depart?: number; glisse?: number; fin?: number };
    placer(haut: number): void;
    partir(): void;
    finir(): { images: number; parcouru: number; duree: number };
    flous(): Record<string, number>;
}
const dans = <Q extends keyof Outils>(
    page: Page,
    quoi: Q,
    avec?: number
): Promise<ReturnType<Outils[Q]>> =>
    page.evaluate(
        ([q, a]) =>
            (
                window as unknown as {
                    __etoile: Record<string, (x: unknown) => unknown>;
                }
            ).__etoile[q as string](a),
        [quoi, avec] as const
    ) as Promise<ReturnType<Outils[Q]>>;

/** Le temps de processeur (s, cumulé) du processus qui dessine et de ceux des pages. */
async function processeur(
    nav: CDPSession
): Promise<{ dessin: number; page: number }> {
    const { processInfo } = await nav.send('SystemInfo.getProcessInfo');
    const de = (motif: RegExp) =>
        processInfo
            .filter((p) => motif.test(p.type))
            .reduce((s, p) => s + p.cpuTime, 0);
    if (!processInfo.some((p) => /gpu/i.test(p.type)))
        throw new Error(
            `aucun processus de dessin (${processInfo.map((p) => p.type).join(', ')})`
        );
    return { dessin: de(/gpu/i), page: de(/renderer/i) };
}

/** Le compte ajouté et soixante films en favoris, l'app en français (aurora-telephone-collections.e2e.ts). */
async function semer(page: Page): Promise<void> {
    await addXtreamPortal(page, COMPTE);
    const chemin = new URL(page.url()).pathname.replace(/\/vod.*$/, '');
    const id = decodeURIComponent(chemin.split('/').pop() ?? '');
    expect(id).not.toBe('');
    await importFini(page);
    await page.evaluate(
        ({ id, combien, premier }) => {
            const films = Array.from({ length: combien }, (_, n) => premier + n);
            const poser = (nom: string, valeur: unknown) =>
                localStorage.setItem(nom, JSON.stringify({ [id]: valeur }));
            poser(
                'xtream-favorites',
                films.map((n) => `movie:${n}`)
            );
            poser(
                'xtream-collection-items',
                Object.fromEntries(
                    films.map((n, rang) => [
                        `movie:${n}`,
                        {
                            id: n,
                            xtream_id: n,
                            type: 'movie',
                            title: `Film favori ${rang + 1}`,
                            poster_url: `https://picsum.photos/${rang + 1}`,
                            added_at: '2026-12-01',
                            position: rang,
                            catalog_status: 'present',
                        },
                    ])
                )
            );
            localStorage.setItem('iptvnator:preferred-language', 'fr');
        },
        { id, combien: FILMS, premier: PREMIER }
    );
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    await importFini(page);
}

/** La trace du processus qui dessine : combien de fois chaque travail a été fait, ceux des couches et des images d'abord. */
function lireTrace(brut: Buffer): Record<string, [number, number]> {
    const { traceEvents } = JSON.parse(brut.toString('utf8')) as {
        traceEvents: {
            args?: { name?: string };
            dur?: number;
            name: string;
            ph: string;
            pid: number;
        }[];
    };
    const dessin = new Set(
        traceEvents
            .filter(
                (e) =>
                    e.ph === 'M' &&
                    e.name === 'process_name' &&
                    /gpu/i.test(e.args?.name ?? '')
            )
            .map((e) => e.pid)
    );
    const noms = new Map<string, [number, number]>();
    for (const e of traceEvents) {
        if (e.ph !== 'X' || !dessin.has(e.pid)) continue;
        const [n, ms] = noms.get(e.name) ?? [0, 0];
        noms.set(e.name, [n + 1, ms + (e.dur ?? 0) / 1000]);
    }
    const tous = [...noms].sort((a, b) => b[1][1] - a[1][1]);
    const gardes = [
        ...tous
            .filter(([nom]) => /RenderPass|DrawFrame|Swap|Backdrop|Filter/i.test(nom))
            .slice(0, 20),
        ...tous.slice(0, 10),
    ];
    return Object.fromEntries(
        gardes.map(([nom, [n, ms]]) => [nom, [n, Math.round(ms)]])
    );
}

// Les chiffres en carrés gris : GitHub rend une image en JPEG, où un long texte ne se lit plus (relus par lire-carres.cjs).
const LARGE = 137;
const HAUT = 136;
const CARRE = 8;
async function dessiner(chemin: string, lignes: string[]): Promise<void> {
    const place = Math.floor((LARGE * HAUT) / 4);
    const serre = brotliCompressSync(Buffer.from(lignes.join('\n')));
    if (serre.length + 2 > place)
        throw new Error(`${serre.length} octets pour une image de ${place}`);
    const octets = Buffer.alloc(place);
    octets.writeUInt16BE(serre.length);
    serre.copy(octets, 2);
    const largeur = LARGE * CARRE;
    const points = Buffer.alloc(largeur * HAUT * CARRE);
    for (let i = 0; i < LARGE * HAUT; i++) {
        const gris = ((octets[i >> 2] >> (6 - 2 * (i & 3))) & 3) * 85;
        const gauche = (i % LARGE) * CARRE;
        const haut = Math.floor(i / LARGE) * CARRE;
        for (let y = haut; y < haut + CARRE; y++)
            points.fill(gris, y * largeur + gauche, y * largeur + gauche + CARRE);
    }
    await sharp(points, {
        raw: { channels: 1, height: HAUT * CARRE, width: largeur },
    })
        .png()
        .toFile(chemin);
}
/** Les pages vues, côte à côte : A, C et L. */
async function planche(chemin: string, vues: Buffer[]): Promise<void> {
    const [largeur, hauteur] = [ECRAN.width, ECRAN.height];
    await sharp({
        create: {
            background: '#333',
            channels: 3,
            height: hauteur,
            width: largeur * Math.max(1, vues.length),
        },
    })
        .composite(
            await Promise.all(
                vues.map(async (vue, rang) => ({
                    input: await sharp(vue)
                        .resize(largeur, hauteur, { fit: 'fill' })
                        .png()
                        .toBuffer(),
                    left: rang * largeur,
                    top: 0,
                }))
            )
        )
        .png()
        .toFile(chemin);
}

test.use({
    serviceWorkers: 'block',
    testIdAttribute: 'data-test-id',
    viewport: ECRAN,
    deviceScaleFactor: 2.8125,
    hasTouch: true,
    isMobile: true,
    // Le dessin par le processeur, exprès : le temps d'une carte graphique ne se lit pas.
    launchOptions: {
        args: [
            '--use-angle=swiftshader',
            '--enable-unsafe-swiftshader',
            '--ignore-gpu-blocklist',
        ],
    },
});

test(`@telephone défiler les Favoris, l'étoile avec et sans son flou, machine ${MACHINE} (la 3, une mesure)`, async ({
    page,
    request,
    browser,
}) => {
    test.setTimeout(20 * 60_000);
    const depuis = Date.now();
    const lignes: string[] = [];
    const rates: string[] = [];
    const vues: Buffer[] = [];
    try {
        await page.addInitScript(outils);
        // Une expression, jamais « https://** » : Playwright 1.66 en fait « https://**/ », qui laisse passer toute adresse sans « / » au bout (glob-https.cjs).
        await page.route(/^https:\/\//, (route) => {
            const n = /picsum\.photos\/(\d+)/.exec(route.request().url())?.[1];
            return n
                ? route.fulfill({
                      contentType: 'image/svg+xml',
                      body: affiche(Number(n)),
                  })
                : route.abort();
        });
        await configureMockProviderBackend(page);
        await request.post(
            `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
        );
        await page.goto('/');
        await interceptXtreamRequests(page);
        // Le doigt posé sur une affiche demande sa fiche d'avance : sans elle, un message d'erreur couvre le bas de la page, sous le doigt (vu à 14:31).
        await page.route('**/localhost:3000/xtream**', (route) => {
            const demande = new URL(route.request().url()).searchParams;
            const film = Number(demande.get('vod_id'));
            if (demande.get('action') !== 'get_vod_info' || film < PREMIER)
                return route.fallback();
            const name = `Film favori ${film - PREMIER + 1}`;
            return route.fulfill({
                contentType: 'application/json',
                headers: { 'access-control-allow-origin': new URL(page.url()).origin },
                body: JSON.stringify({
                    action: 'get_vod_info',
                    payload: {
                        info: { name },
                        movie_data: { stream_id: film, name, container_extension: 'mp4' },
                    },
                }),
            });
        });
        await semer(page);

        const nav = await browser.newBrowserCDPSession();
        const cdp = await page.context().newCDPSession(page);
        const { gpu } = await nav.send('SystemInfo.getInfo');
        const etat =
            (gpu as unknown as { featureStatus?: Record<string, string> })
                .featureStatus ?? {};
        lignes.push(
            `ETOILE ${JSON.stringify({ machine: MACHINE, mode: MODE, tours: TOURS, navigateur: browser.version(), dessin: etat['gpu_compositing'] ?? 'inconnu', trame: etat['rasterization'] ?? 'inconnu' })}`
        );

        const doigt = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
            cdp.send('Input.dispatchTouchEvent', {
                type,
                touchPoints: y === undefined ? [] : [{ x: ECRAN.width / 2, y }],
            });
        /**
         * Le doigt, au milieu de la page, entre la barre du haut et celle du bas. Point par point : `Input.synthesizeScrollGesture` ne fait rien
         * descendre sur GitHub (aurora-telephone-gestes-vitesse.e2e.ts). Il s'arrête avant de se lever : la page ne court pas sur sa lancée.
         */
        const glisser = async (px: number) => {
            // Pour remonter, il part DANS la liste : elle commence à 250 px, sous les boutons fixes ; à 180 il ne faisait rien remonter (1435, 1 940 px sur 4 000).
            const debut = px < 0 ? 700 : 280;
            await doigt('touchStart', debut);
            for (let fait = PAS; fait <= Math.abs(px); fait += PAS) {
                await pause(16);
                await doigt('touchMove', debut + Math.sign(px) * fait);
            }
            await pause(80);
            await doigt('touchEnd');
            await pause(60);
        };
        await page.goto('/workspace/global-favorites');
        await expect(
            page.locator('.fav-family__covers .content-card__fav').first()
        ).toBeVisible({ timeout: 60_000 });
        await pause(1500);
        // À blanc : les affiches se chargent en descendant, et la page dit ce qui défile.
        for (const px of [-500, -500, 500]) await glisser(px);
        await pause(1000);
        const { erreur, depart = 0, glisse = 0, fin } = await dans(page, 'course');
        if (erreur) throw new Error(erreur);
        lignes.push(`COURSE ${JSON.stringify({ depart, glisse, fin })}`);

        const poser = async (cote: Cote) => {
            await page.evaluate((texte) => {
                document.querySelector('#etoile-cote')?.remove();
                const style = document.head.appendChild(
                    document.createElement('style')
                );
                style.id = 'etoile-cote';
                style.textContent = texte;
            }, FEUILLES[cote]);
            await dans(page, 'placer', depart);
            // La barre fond d'un état à l'autre en 220 ms.
            await pause(700);
        };
        /** Ce que chaque côté doit montrer : sans cela, la mesure comparerait deux fois la même chose. */
        const juste = (cote: Cote, vus: Record<string, number>): string => {
            const [etoiles, ralenti] = [vus[ETOILE] ?? 0, vus[RALENTI] ?? 0];
            if (cote === 'A') return etoiles && !ralenti ? '' : 'A sans son flou';
            if (cote === 'L') return ralenti && !etoiles ? '' : 'L sans son flou';
            return etoiles || ralenti ? `${cote} a encore un flou` : '';
        };
        const allerRetour = async () => {
            for (let i = 0; i < ALLERS; i++)
                for (const px of [-glisse, glisse]) await glisser(px);
        };
        // La même course, une fois à blanc : chaque affiche que le doigt touche a déjà demandé sa fiche avant le premier temps.
        await dans(page, 'placer', depart);
        await allerRetour();

        for (let tour = 1; tour <= TOURS; tour++) {
            const ordre = ORDRES[(MACHINE + tour - 2) % ORDRES.length].split('') as Cote[];
            for (const [sens, cotes] of [ordre, [...ordre].reverse()].entries())
                for (const cote of cotes) {
                    const nom = `${cote}${tour}${sens ? ' retour' : ' aller'}`;
                    if (Date.now() - depuis > DERNIER_DEPART) {
                        rates.push(`${nom} : plus le temps`);
                        continue;
                    }
                    try {
                        await poser(cote);
                        const flous = await dans(page, 'flous');
                        await dans(page, 'partir');
                        const avant = await processeur(nav);
                        await allerRetour();
                        const apres = await processeur(nav);
                        const compte = await dans(page, 'finir');
                        const message = await page.locator('mat-snack-bar-container').count();
                        const faute =
                            juste(cote, flous) ||
                            (message ? 'un message couvre la page' : '') ||
                            (compte.parcouru < ALLERS * 2 * glisse * 0.8
                                ? `le doigt n'a défilé que de ${compte.parcouru} px`
                                : '');
                        if (faute) rates.push(`${nom} : ${faute}`);
                        lignes.push(
                            `PASSE ${JSON.stringify({ cote, tour, sens, ...compte, dessin: Math.round((apres.dessin - avant.dessin) * 1000), page: Math.round((apres.page - avant.page) * 1000), flous })}`
                        );
                    } catch (e) {
                        rates.push(`${nom} : ${phrase(e)}`);
                    }
                }
        }
        // À part, jamais dans les temps : le compte des couches redessinées, et l'image de chaque côté.
        for (const cote of ['A', 'C', 'L'] as Cote[])
            try {
                await poser(cote);
                vues.push(await page.screenshot());
                await pause(500);
                await browser.startTracing(page, { categories: ['viz'] });
                await dans(page, 'partir');
                for (const px of [-glisse, glisse]) await glisser(px);
                const { images } = await dans(page, 'finir');
                lignes.push(
                    `TRACE ${JSON.stringify({ cote, images, travaux: lireTrace(await browser.stopTracing()) })}`
                );
            } catch (e) {
                rates.push(`trace ${cote} : ${phrase(e)}`);
            }
    } catch (e) {
        lignes.push(`ERREUR ${phrase(e)}`);
        vues.push(await page.screenshot().catch(() => Buffer.alloc(0)));
        throw e;
    } finally {
        lignes.push(
            `RATÉS ${JSON.stringify(rates)}`,
            `FIN ${Math.round((Date.now() - depuis) / 1000)}`
        );
        await dessiner(test.info().outputPath('sonde-mesures.png'), lignes);
        await planche(
            test.info().outputPath('etoile-planche.png'),
            vues.filter((v) => v.length)
        );
    }
    expect(rates).toEqual([]);
});
