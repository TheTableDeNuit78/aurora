// The phone’s gestures, timed (window 8, 23 Dec 2026 ; 5-GESTES-F1, 5-AUTRES-ECRANS-F1, 5-FICHES-F4): the exe has none of them. A MEASURE,
// played by tools/aurora-speed/telephone-gestes.sh only; alone, it says so and plays nothing. No real account, nothing leaves the PC.
// NOT HUGO’S PHONE: these times are compared with each other (before, after, a ceiling), never with what he feels on his.
import type { APIRequestContext, CDPSession, Page } from '@playwright/test';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addStalkerPortal,
    interceptStalkerRequests,
} from './stalker-portal.fixture';
import { filmsGardes, importFini } from './telephone-import.fixture';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

type Resultat = Record<string, unknown> & {
    erreur?: string;
    contenu?: number | null;
};
/** Ce que gesteDansLaPage de la 1 attend : sur quoi, et l'effet attendu (vu, parti, bascule, change). */
interface Geste {
    geste: string;
    ligne: number;
    sur: string;
    defiler?: boolean;
    vu?: string;
    parti?: string;
    bascule?: string;
    change?: string;
    /** Le panneau qui glisse : quandPose dit quand il est posé, ou sorti de l'écran (« parti »). */
    panneau?: string;
    /** L'effet attendu est ailleurs (« change »), et le panneau s'en va avec. */
    panneauPart?: boolean;
}
type Etape =
    | Geste
    | { va: string; jusqua: string }
    | { pret: string }
    | { defile: string; ligne: number; vers: 'bas' | 'haut' };

const SONDE = process.env['SONDE_DOSSIER'] ?? '';
const SORTIE = process.env['SONDE_SORTIE'] ?? '';
const PASSAGES =
    SONDE && SORTIE ? Number(process.env['SONDE_PASSAGES'] ?? 1) : 0;
/** Le processeur ralenti autant de fois ; 1 : tel quel. */
const FREIN = Number(process.env['SONDE_FREIN'] ?? 4);
// eslint-disable-next-line @typescript-eslint/no-require-imports
const DANS_LA_PAGE = SONDE
    ? require(join(SONDE, 'telephone-dans-la-page.cjs'))
    : {};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { gesteDansLaPage } = SONDE
    ? require(join(SONDE, 'measure-m3u.cjs'))
    : { gesteDansLaPage: null };

const T = (id: string) => `[data-test-id="${id}"]`;
const LANGUE = 'iptvnator:preferred-language';
const DEBOUT = { width: 390, height: 844 };
const COMPTE = { username: 'large', password: 'large' };
/** Autant de catégories que dans sa base (compter.cjs, 22 déc. 2026, 19:42), sur les 4 000 titres de chaque sorte du faux compte « large ». */
const CATEGORIES = { vod: 142, live: 369, series: 97 } as const;
const RESUME_LONG =
    'Une phrase assez longue pour dépasser les trois lignes que la fiche montre au téléphone. '
        .repeat(8)
        .trim();
const IMAGE_AFFICHE =
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450"><rect width="300" height="450" fill="#2b3a5c"/></svg>';

const COLONNE = 'app-workspace-shell-context-sidebar';
const OUVERTE = `${COLONNE}.drawer-open`;
const CATEGORIES_LUES = `${OUVERTE} .category-item`;
/** Éteinte tant que les titres ne sont pas comptés. */
const TOUTES = `${T('catalog-category-pills-all-list')}:enabled`;
const BOITE = 'app-category-management-dialog';
/** Ligne 32 (la 3) : la grille, ou ce qui la remplace ; les pastilles sous la barre, « Tout » d'abord. */
const LISTE = `app-grid-list, ${T('catalog-empty')}`;
const PASTILLE = T('catalog-category-pill');
const RESUME = '.details__description-toggle';
const CHAINES = 'app-grid-list#live-channel-tiles mat-card';

/** Un tour. Films (142 catégories) ouvre sa boîte à cocher, le Direct (369) sa page des catégories ; la fiche, son résumé ; puis l'Accueil. */
const XTREAM: Etape[] = [
    { va: T('bottom-tab-movies'), jusqua: TOUTES },
    {
        geste: 'films-boite-ouvrir',
        ligne: 12,
        sur: TOUTES,
        vu: `${BOITE} .category-item`,
    },
    {
        geste: 'films-boite-fermer',
        ligne: 12,
        sur: `${BOITE} button[mat-button]`,
        parti: BOITE,
    },
    {
        geste: 'films-pastille-choisir',
        ligne: 32,
        sur: `${PASTILLE}:not([data-category-id=""])`,
        defiler: true,
        change: LISTE,
    },
    {
        geste: 'films-pastille-tout',
        ligne: 32,
        sur: `${PASTILLE}[data-category-id=""]`,
        defiler: true,
        change: LISTE,
    },
    { defile: 'films-defiler', ligne: 13, vers: 'bas' },
    { defile: 'films-remonter', ligne: 13, vers: 'haut' },
    { va: 'app-grid-list mat-card', jusqua: RESUME },
    {
        geste: 'fiche-resume-deplier',
        ligne: 54,
        sur: RESUME,
        defiler: true,
        bascule: 'aria-expanded',
    },
    {
        geste: 'fiche-resume-replier',
        ligne: 54,
        sur: RESUME,
        defiler: true,
        bascule: 'aria-expanded',
    },
    { va: T('bottom-tab-live'), jusqua: CHAINES },
    {
        geste: 'direct-categories-ouvrir',
        ligne: 12,
        sur: T('context-drawer-toggle'),
        vu: CATEGORIES_LUES,
        panneau: COLONNE,
    },
    {
        geste: 'direct-categories-fermer',
        ligne: 12,
        sur: T('context-category-page-back'),
        parti: OUVERTE,
        panneau: COLONNE,
    },
    { defile: 'direct-defiler', ligne: 13, vers: 'bas' },
    { defile: 'direct-remonter', ligne: 13, vers: 'haut' },
    { va: T('bottom-tab-home'), jusqua: '.rails-page' },
    { defile: 'accueil-defiler', ligne: 13, vers: 'bas' },
    { defile: 'accueil-remonter', ligne: 13, vers: 'haut' },
];

/**
 * Le Direct d'un portail Stalker : au téléphone, ses catégories sont une page, comme celles d'un compte Xtream (05f8819613, 19 déc. 2026) ;
 * plus de tiroir, donc ni ✕ ni voile à toucher : le ‹ la ferme.
 */
const TIROIR: Etape[] = [
    {
        geste: 'tiroir-ouvrir',
        ligne: 12,
        sur: T('context-drawer-toggle'),
        vu: CATEGORIES_LUES,
        panneau: COLONNE,
    },
    {
        geste: 'tiroir-fermer',
        ligne: 12,
        sur: T('context-category-page-back'),
        parti: OUVERTE,
        panneau: COLONNE,
    },
];

/**
 * Copier entre appareils, une fois relié au PC par son code : l'app a déjà allumé les trois copies (C278 a, `enableSyncAfterQr`), l'une
 * après l'autre ; on attend les trois. Puis voir ce qui partirait, éteindre, rallumer : chaque tour finit comme il a commencé. Jamais
 * « importer ». « Annuler » ferme l'aperçu hors du temps : celui de l'activité restait là une fois éteint, et le 2e tour l'aurait
 * trouvé déjà ouvert.
 */
const COPIES: Etape[] = [
    { pret: T('activity-import-preview') },
    { pret: T('favorites-import-preview') },
    { pret: T('history-import-preview') },
    {
        geste: 'copie-activite-voir',
        ligne: 151,
        sur: T('activity-import-preview'),
        defiler: true,
        vu: T('activity-import-confirm'),
    },
    {
        va: `${T('activity-sync-settings')} .sync-block__line--choice button:first-child`,
        jusqua: T('activity-import-preview'),
    },
    { pret: `${T('activity-sync-enabled')} [role="switch"]` },
    {
        geste: 'copie-activite-eteindre',
        ligne: 151,
        sur: `${T('activity-sync-enabled')} [role="switch"]`,
        defiler: true,
        bascule: 'aria-checked',
    },
    { pret: `${T('activity-sync-enabled')} [role="switch"]` },
    {
        geste: 'copie-activite-allumer',
        ligne: 151,
        sur: `${T('activity-sync-enabled')} [role="switch"]`,
        defiler: true,
        bascule: 'aria-checked',
    },
    { pret: T('favorites-import-preview') },
    {
        geste: 'copie-favoris-voir',
        ligne: 151,
        sur: T('favorites-import-preview'),
        defiler: true,
        vu: T('favorites-import-confirm'),
    },
    {
        va: `${T('favorites-sync-settings')} .sync-block__line--choice button:first-child`,
        jusqua: T('favorites-import-preview'),
    },
    { pret: `${T('favorites-sync-enabled')} [role="switch"]` },
    {
        geste: 'copie-favoris-eteindre',
        ligne: 151,
        sur: `${T('favorites-sync-enabled')} [role="switch"]`,
        defiler: true,
        bascule: 'aria-checked',
    },
    { pret: `${T('favorites-sync-enabled')} [role="switch"]` },
    {
        geste: 'copie-favoris-allumer',
        ligne: 151,
        sur: `${T('favorites-sync-enabled')} [role="switch"]`,
        defiler: true,
        bascule: 'aria-checked',
    },
    { pret: T('history-import-preview') },
    {
        geste: 'copie-historique-voir',
        ligne: 151,
        sur: T('history-import-preview'),
        defiler: true,
        vu: T('history-import-confirm'),
    },
    {
        va: `${T('history-sync-settings')} .sync-block__line--choice button:first-child`,
        jusqua: T('history-import-preview'),
    },
    { pret: `${T('history-sync-enable')} [role="switch"]` },
    {
        geste: 'copie-historique-eteindre',
        ligne: 151,
        sur: `${T('history-sync-enable')} [role="switch"]`,
        defiler: true,
        bascule: 'aria-checked',
    },
    { pret: `${T('history-sync-enable')} [role="switch"]` },
    {
        geste: 'copie-historique-allumer',
        ligne: 151,
        sur: `${T('history-sync-enable')} [role="switch"]`,
        defiler: true,
        bascule: 'aria-checked',
    },
];

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const phrase = (e: unknown) =>
    String((e as Error).message ?? e)
        .split('\n')[0]
        .slice(0, 200);

/**
 * Le faux fournisseur rendu comme le sien : autant de catégories, les titres répartis dedans, un résumé long. Après interceptXtreamRequests.
 * `fois` : chaque titre autant de fois, sous un autre numéro et un autre nom.
 */
async function commeSonCompte(page: Page, fois = 1): Promise<void> {
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const demande = new URL(route.request().url());
        const action = demande.searchParams.get('action') ?? '';
        const lu = /^get_(vod|live|series)(_categories|_streams|_info)?$/.exec(
            action
        );
        if (!lu || action === 'get_series_info') return route.fallback();
        const sorte = lu[1] as keyof typeof CATEGORIES;
        const combien = CATEGORIES[sorte];
        const premier = { vod: 100_000, live: 200_000, series: 300_000 }[sorte];
        const vers = new URL(`${MOCK_SERVER}/xtream`);
        demande.searchParams.forEach((valeur, cle) => {
            if (cle !== 'targetId' && cle !== 'category_id')
                vers.searchParams.set(cle, valeur);
        });
        const response = await route.fetch({ url: vers.toString() });
        const corps = await response.json();
        if (action === 'get_vod_info') {
            corps.payload.info = {
                ...corps.payload.info,
                plot: RESUME_LONG,
                description: RESUME_LONG,
            };
        } else if (lu[2] === '_categories') {
            const modele = corps.payload as Array<Record<string, unknown>>;
            corps.payload = Array.from({ length: combien }, (_, i) => ({
                ...modele[i % modele.length],
                category_id: String(premier + i),
                category_name: `${modele[i % modele.length]['category_name']} ${i + 1}`,
            }));
        } else {
            const voulue = demande.searchParams.get('category_id');
            const titres = corps.payload as Array<Record<string, unknown>>;
            const numero = sorte === 'series' ? 'series_id' : 'stream_id';
            const tous = Array.from({ length: fois }, (_, tour) =>
                tour
                    ? titres.map((titre) => ({
                          ...titre,
                          [numero]: Number(titre[numero]) + tour * 10_000_000,
                          name: `${titre['name']} ${tour + 1}`,
                      }))
                    : titres
            );
            corps.payload = ([] as typeof titres)
                .concat(...tous)
                .map((titre, i) => ({
                    ...titre,
                    category_id: String(premier + (i % combien)),
                }))
                .filter((titre) => !voulue || titre.category_id === voulue);
        }
        return route.fulfill({ response, json: corps });
    });
}

/** Des favoris et un film commencé : sans eux, l'Accueil du faux compte ne défile pas (aurora-telephone-voile.e2e.ts:72-144). */
async function semerAccueil(
    page: Page,
    request: APIRequestContext
): Promise<void> {
    const id = decodeURIComponent(
        new URL(page.url()).pathname
            .replace(/\/vod.*$/, '')
            .split('/')
            .pop() ?? ''
    );
    const acces = `username=${COMPTE.username}&password=${COMPTE.password}`;
    const liste = await (
        await request.get(
            `${MOCK_SERVER}/player_api.php?${acces}&action=get_vod_streams`
        )
    ).json();
    await page.evaluate(
        ({ id, films }) => {
            const cle = (f: { stream_id: number }) => `movie:${f.stream_id}`;
            const poser = (nom: string, valeur: unknown) =>
                localStorage.setItem(nom, JSON.stringify({ [id]: valeur }));
            poser('xtream-favorites', films.map(cle));
            poser(
                'xtream-collection-items',
                Object.fromEntries(
                    films.map((f, rang) => [
                        cle(f),
                        {
                            id: f.stream_id,
                            xtream_id: f.stream_id,
                            type: 'movie',
                            title: f.name,
                            poster_url: '/assets/icons/icon-192x192.png',
                            release_year: '2024',
                            added_at: '2026-12-01',
                            position: rang,
                            catalog_status: 'present',
                        },
                    ])
                )
            );
            poser('xtream-recent-items', [
                { id: cle(films[0]), viewedAt: '2026-12-08' },
            ]);
            poser('xtream-playback-positions', [
                {
                    contentXtreamId: films[0].stream_id,
                    contentType: 'vod',
                    positionSeconds: 1800,
                    durationSeconds: 5400,
                    playlistId: id,
                },
            ]);
        },
        {
            id,
            films: (liste as Array<{ stream_id: number; name: string }>).slice(
                0,
                24
            ),
        }
    );
}

async function enFrancais(page: Page): Promise<void> {
    await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
}

/** Une seule liaison par page, jamais fermée : en fermer une peut remettre le processeur à pleine vitesse pour toute la page, sans rien dire. */
const LIAISONS = new WeakMap<Page, Promise<CDPSession>>();
function liaison(page: Page): Promise<CDPSession> {
    const deja = LIAISONS.get(page);
    if (deja) return deja;
    const neuve = page.context().newCDPSession(page);
    LIAISONS.set(page, neuve);
    return neuve;
}

/** Une boucle toujours la même, dans la page (ms, la plus courte de cinq) : ce que le processeur donne vraiment. */
async function vitesse(page: Page): Promise<number> {
    return page.evaluate(() => {
        const temps: number[] = [];
        for (let tour = 0; tour < 5; tour++) {
            const t = performance.now();
            let x = 1;
            for (let i = 0; i < 5_000_000; i++) x = (x * 31 + i) % 1_000_003;
            temps.push(performance.now() - t + (x < 0 ? 1 : 0));
        }
        return Math.min(...temps);
    });
}

/** Le processeur ralenti à partir d'ici : l'import et l'arrivée, avant, vont à pleine vitesse. */
async function ralentir(page: Page, fois = FREIN): Promise<void> {
    await (
        await liaison(page)
    ).send('Emulation.setCPUThrottlingRate', { rate: fois });
    await pause(1500);
}

/**
 * En fin d'essai : le processeur est-il encore ralenti ? Sinon, des gestes ont été mesurés à pleine vitesse : le passage est à jeter.
 * La boucle sans le frein se prend ici, juste après l'autre, dans le même état de la machine ; prise à l'arrivée de la page, elle
 * comparait deux moments éloignés de plusieurs minutes (5-MESURE-TEL-FREIN-PERDU-F6).
 */
async function freinTient(
    page: Page,
    c: ReturnType<typeof carnet>,
    essai: string
): Promise<void> {
    const boucle = await vitesse(page);
    await ralentir(page, 1);
    const libre = await vitesse(page);
    const rapport = Math.round((boucle / libre) * 10) / 10;
    // La boucle ralentie, en ms : aucun code de l'app dedans, le témoin du juge (telephone-passages.cjs).
    const r: Resultat = { rapport, boucle: Math.round(boucle) };
    if (rapport < FREIN * 0.6)
        r.erreur = `le processeur n’est plus ralenti (${rapport} fois au lieu de ${FREIN} : ${Math.round(boucle)} ms freiné, ${Math.round(libre)} ms libre)`;
    await c.noter(page, `frein-${essai}`, null, 1, r);
}

/** Le geste de la 1, et le panneau qu'il fait glisser, partis ensemble. */
async function unGeste(page: Page, e: Geste): Promise<Resultat> {
    if (e.defiler) {
        await page.evaluate(
            (s) =>
                document.querySelector(s)?.scrollIntoView({ block: 'center' }),
            e.sur
        );
        await pause(700);
    }
    return page.evaluate(async (e) => {
        const sonde = (
            window as unknown as {
                __sonde: Record<string, (x: unknown) => Promise<unknown>>;
            }
        ).__sonde;
        const glisse = e.panneau
            ? sonde['quandPose']({
                  panneau: e.panneau,
                  parti: !!e.parti || !!e.panneauPart,
              })
            : null;
        const r = (await sonde['geste'](e)) as Record<string, unknown>;
        if (glisse) {
            r['pose'] = r['erreur'] ? null : await glisse;
            if (r['pose'] === null && !r['erreur'])
                r['erreur'] = 'le panneau n’a pas glissé jusqu’au bout';
        }
        return r;
    }, e) as Promise<Resultat>;
}

/** La loupe touchée, un titre collé dès que son champ est là : jusqu'au premier groupe de résultats, compté. */
async function collerAussitot(page: Page, titre: string): Promise<Resultat> {
    return page.evaluate(async (titre) => {
        const debut = performance.now();
        document.querySelector<HTMLElement>('.app-rail .search-loupe')?.click();
        let colle = false;
        while (performance.now() - debut < 60_000) {
            const champ = document.querySelector<HTMLInputElement>(
                '#workspace-shell-search-input'
            );
            if (!colle && champ?.getClientRects().length) {
                champ.value = titre;
                champ.dispatchEvent(new Event('input', { bubbles: true }));
                colle = true;
            }
            if (document.querySelector('[data-test-id="search-phone-count"]'))
                return { contenu: Math.round(performance.now() - debut) };
            await new Promise((dessinee) => requestAnimationFrame(dessinee));
        }
        return { erreur: colle ? 'rien de trouvé' : 'le champ n’est pas venu' };
    }, titre);
}

/**
 * Un vrai doigt (CDP) : quatre glissés de 600 px en 250 ms, au milieu de la page, entre la barre du haut et celle du bas ; huit pour
 * remonter. Point par point : `Input.synthesizeScrollGesture` ne fait rien descendre sur GitHub. Le doigt s'arrête avant de se lever : la
 * page ne court pas sur sa lancée.
 */
async function unDefilement(
    page: Page,
    vers: 'bas' | 'haut'
): Promise<Resultat> {
    const haut = vers === 'haut';
    const refus = await page.evaluate(
        (versLeHaut) =>
            (
                window as unknown as {
                    __sonde: { armer: (x: unknown) => string | null };
                }
            ).__sonde.armer({ versLeHaut }),
        haut
    );
    if (refus) return { erreur: refus };
    const cdp = await liaison(page);
    const doigt = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
        cdp.send('Input.dispatchTouchEvent', {
            type,
            touchPoints: y === undefined ? [] : [{ x: DEBOUT.width / 2, y }],
        });
    const [debut, pas] = haut ? [140, 40] : [740, -40];
    for (let glisse = 0; glisse < (haut ? 8 : 4); glisse++) {
        await doigt('touchStart', debut);
        for (let n = 1; n <= 15; n++) {
            await pause(16);
            await doigt('touchMove', debut + n * pas);
        }
        await pause(80);
        await doigt('touchEnd');
        await pause(60);
    }
    await pause(500);
    return page.evaluate(() =>
        (
            window as unknown as { __finirDefilement: () => Resultat }
        ).__finirDefilement()
    );
}

/** Les tests d'un même passage : chacun écrit ses lignes, et tombe à la fin s'il lui en manque une. */
function carnet(n: number, mode: string) {
    const rates: string[] = [];
    return {
        rates,
        async noter(
            page: Page,
            geste: string,
            ligne: number | null,
            tour: number,
            r: Resultat
        ): Promise<void> {
            const { ecran: _nom, ...reste } = r;
            appendFileSync(
                join(SORTIE, 'brut.ndjson'),
                JSON.stringify({
                    passage: n,
                    mode,
                    frein: FREIN,
                    geste,
                    ligne,
                    tour,
                    ...reste,
                }) + '\n'
            );
            if (r.erreur) rates.push(`${geste}, tour ${tour} : ${r.erreur}`);
            if (n === 1 && tour === 1 && mode === 'normal') {
                await page
                    .screenshot({
                        path: join(SORTIE, 'images', `${geste}.png`),
                    })
                    .catch(() => undefined);
            }
            await pause(700);
        },
    };
}

async function jouer(
    page: Page,
    etapes: Etape[],
    c: ReturnType<typeof carnet>
): Promise<void> {
    for (const tour of [1, 2]) {
        for (const e of etapes) {
            if ('va' in e) {
                const rate = await (async () => {
                    await page.locator(e.va).first().tap({ timeout: 20_000 });
                    await page
                        .locator(e.jusqua)
                        .first()
                        .waitFor({ state: 'visible', timeout: 20_000 });
                    return null;
                })().catch(phrase);
                if (rate)
                    await c.noter(page, `aller ${e.va}`, null, tour, {
                        erreur: rate,
                    });
                await pause(1200);
            } else if ('pret' in e) {
                // Hors du temps : un bouton encore gris ne se mesure pas.
                const rate = await expect(page.locator(e.pret))
                    .toBeEnabled({ timeout: 20_000 })
                    .then(() => null, phrase);
                if (rate)
                    await c.noter(page, `aller ${e.pret}`, null, tour, {
                        erreur: rate,
                    });
            } else if ('defile' in e) {
                await c.noter(
                    page,
                    e.defile,
                    e.ligne,
                    tour,
                    await unDefilement(page, e.vers).catch((x) => ({
                        erreur: phrase(x),
                    }))
                );
            } else {
                await c.noter(
                    page,
                    e.geste,
                    e.ligne,
                    tour,
                    await unGeste(page, e).catch((x) => ({ erreur: phrase(x) }))
                );
            }
        }
    }
}

// ---------------------------------------------------------------------------
// LA 6, 1er janv. 2027 : tout ce qui précède vient de aurora-telephone-gestes-vitesse.e2e.ts, tel quel (faire.cjs). Ici, CE QUE LA BOÎTE DES
// CATÉGORIES LAISSE DERRIÈRE ELLE : le même parcours avec elle (le doigt d'avant compris) ou sans, un seul tour. SONDE_BOITE : avec ou sans ;
// SONDE_MODE : normal ou reduit ; SONDE_TRACE : 1, le défilement du Direct en trace (ses temps ne comptent pas).
// ---------------------------------------------------------------------------
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { GESTE, IMAGE, tracer } from './f6-tel-trace';

const MODE = process.env['SONDE_MODE'] ?? 'normal';
const AVEC = process.env['SONDE_BOITE'] === 'avec';
const EN_TRACE = process.env['SONDE_TRACE'] === '1';
const BATI = process.env['SONDE_BATI'] ?? '';
/** Le temps des trois gestes de la boîte : « sans » l'attend à leur place, les gestes d'après partent au même âge de la page. */
const TEMPS_DE_LA_BOITE = 6000;

const nomDe = (e: Etape) =>
    'geste' in e ? e.geste : 'defile' in e ? e.defile : '';

interface Etat {
    feuilles: string[];
    morceaux: number;
    corps: string[];
    voiles: string[];
    animations: string[];
    actif: string;
    racine: string;
}
interface ImageLongue extends PerformanceEntry {
    blockingDuration: number;
    renderStart: number;
    styleAndLayoutStart: number;
    scripts: {
        duration: number;
        forcedStyleAndLayoutDuration: number;
        invoker: string;
        sourceCharPosition: number;
        sourceFunctionName: string;
        sourceURL: string;
    }[];
}
interface Fenetre {
    __longues: ImageLongue[];
    __f6: { depart: () => void; fin: () => void };
    __repos: Record<string, number> | null;
}

/** Ce qu'il y a dans la page, à cet instant. */
const etatDe = (page: Page): Promise<Etat> =>
    page.evaluate(() => {
        const dire = (e: Element | null) =>
            e
                ? `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}.${(e.getAttribute('class') ?? '').trim().replace(/\s+/g, '.')}`.slice(
                      0,
                      110
                  )
                : 'rien';
        const feuille = (f: CSSStyleSheet) => {
            try {
                const r = f.cssRules;
                return `${r.length} règles ${(r[0]?.cssText ?? '').replace(/\s+/g, ' ').slice(0, 80)}`;
            } catch {
                return 'illisible';
            }
        };
        return {
            feuilles: [
                ...Array.from(document.styleSheets),
                ...document.adoptedStyleSheets,
            ].map(feuille),
            morceaux: document.querySelectorAll('*').length,
            corps: Array.from(document.body.children).map(dire),
            voiles: Array.from(
                document.querySelectorAll('.cdk-overlay-container *')
            )
                .slice(0, 25)
                .map(dire),
            animations: document.getAnimations().map((a) => {
                const quoi = a as unknown as {
                    animationName?: string;
                    transitionProperty?: string;
                };
                const effet = a.effect as KeyframeEffect | null;
                return `${quoi.animationName ?? quoi.transitionProperty ?? a.id} sur ${dire(effet?.target ?? null)}${effet?.pseudoElement ?? ''} : ${a.playState}, ${String(effet?.getTiming().iterations)} fois`;
            }),
            actif: dire(document.activeElement),
            racine: `${document.documentElement.className} | ${document.body.className} | ${document.documentElement.style.cssText} | ${document.body.style.cssText}`,
        };
    });

const COMPTEURS = [
    'LayoutCount',
    'RecalcStyleCount',
    'LayoutDuration',
    'RecalcStyleDuration',
    'ScriptDuration',
    'TaskDuration',
] as const;
/** Ce que Chrome compte pour la page depuis son début : deux lectures, leur écart. */
async function compteurs(page: Page): Promise<Record<string, number>> {
    const { metrics } = await (
        await liaison(page)
    ).send('Performance.getMetrics');
    return Object.fromEntries(metrics.map((m) => [m.name, m.value]));
}
const ecart = (a: Record<string, number>, b: Record<string, number>) =>
    Object.fromEntries(
        COMPTEURS.map((c) => {
            const d = (b[c] ?? 0) - (a[c] ?? 0);
            return [c, c.endsWith('Duration') ? Math.round(d * 1000) : d];
        })
    );

/** Une place dans l'app bâtie, avec le texte qui s'y trouve : les noms n'y sont plus. */
function enClair(pile: string): string {
    const lu = /([\w.-]+\.js)(?:\?[^:]*)?:(\d+):(\d+)/.exec(pile);
    if (!lu) return pile.slice(0, 120);
    const f = join(BATI, lu[1]);
    const ligne = existsSync(f)
        ? (readFileSync(f, 'utf8').split('\n')[Number(lu[2]) - 1] ?? '')
        : '';
    const colonne = Number(lu[3]);
    return `${lu[1]} «${ligne.slice(Math.max(0, colonne - 60), colonne + 50).replace(/\s+/g, ' ')}»`;
}

/** La plus longue image depuis la dernière lecture, et ce qui l'a faite. */
async function plusLongue(page: Page): Promise<{ duree: number; dit: string } | null> {
    const vu = await page.evaluate(() => {
        const f = window as unknown as Fenetre;
        const [e] = f.__longues.sort((a, b) => b.duration - a.duration);
        const combien = f.__longues.length;
        f.__longues = [];
        if (!e) return null;
        const fin = e.startTime + e.duration;
        const ms = (x: number) => Math.round(x);
        return {
            combien,
            duree: ms(e.duration),
            avant: e.renderStart ? ms(e.renderStart - e.startTime) : ms(e.duration),
            images: e.renderStart && e.styleAndLayoutStart ? ms(e.styleAndLayoutStart - e.renderStart) : 0,
            dessin: e.styleAndLayoutStart ? ms(fin - e.styleAndLayoutStart) : 0,
            scripts: [...e.scripts]
                .sort((a, b) => b.duration - a.duration)
                .slice(0, 3)
                .map((s) => ({
                    duree: ms(s.duration),
                    force: ms(s.forcedStyleAndLayoutDuration),
                    qui: s.invoker.slice(0, 50),
                    nom: s.sourceFunctionName,
                    ou: s.sourceURL.split('/').pop() ?? '',
                    place: s.sourceCharPosition,
                })),
        };
    });
    if (!vu) return null;
    const code = (ou: string, place: number) => {
        const f = join(BATI, ou);
        if (!ou || place < 0 || !existsSync(f)) return ou;
        return `${ou} «${readFileSync(f, 'utf8').slice(Math.max(0, place - 30), place + 60).replace(/\s+/g, ' ')}»`;
    };
    return {
        duree: vu.duree,
        dit: `${vu.duree} ms (${vu.combien} longue(s)) : ${vu.avant} avant l'image, ${vu.images} de rappels d'image, ${vu.dessin} de styles, mise en page et dessin ; ${vu.scripts.map((s) => `${s.duree} ms ${s.qui} ${s.nom} ${code(s.ou, s.place)}${s.force ? ` (mise en page forcée ${s.force})` : ''}`).join(' ; ') || 'aucun script'}`,
    };
}

/** Une seconde sans rien toucher : qui demande encore une image ou une minuterie, et ce que Chrome refait. */
async function auRepos(page: Page): Promise<{
    demandes: string[];
    images: number;
    minuteries: number;
    refait: Record<string, number>;
}> {
    const avant = await compteurs(page);
    await page.evaluate(
        () => ((window as unknown as Fenetre).__repos = {})
    );
    await pause(1000);
    const vu = await page.evaluate(() => {
        const f = window as unknown as Fenetre;
        const r = f.__repos ?? {};
        f.__repos = null;
        return r;
    });
    const refait = ecart(avant, await compteurs(page));
    const de = (sorte: string) =>
        Object.entries(vu)
            .filter(([k]) => k.startsWith(sorte))
            .reduce((somme, [, n]) => somme + n, 0);
    return {
        demandes: Object.entries(vu)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 8)
            .map(
                ([k, n]) =>
                    `${n} × ${k.split(' ')[0]} ${enClair(k.slice(k.indexOf(' ') + 1))}`
            ),
        images: de('image '),
        minuteries: de('minuterie '),
        refait,
    };
}

test.use({
    serviceWorkers: 'block',
    testIdAttribute: 'data-test-id',
    viewport: DEBOUT,
    hasTouch: true,
    isMobile: true,
});

test.beforeEach(async ({ page }) => {
    mkdirSync(SORTIE, { recursive: true });
    await page.addInitScript({
        content: `window.__sonde = { geste: ${gesteDansLaPage}, quandPose: ${DANS_LA_PAGE.quandPose}, armer: ${DANS_LA_PAGE.armerDefilement} };
{
    // Chaque image de plus de 50 ms, racontée par Chrome.
    window.__longues = [];
    new PerformanceObserver((vu) => window.__longues.push(...vu.getEntries())).observe({ type: 'long-animation-frame' });
    // Qui demande une image ou une minuterie, compté seulement pendant la seconde de repos.
    window.__repos = null;
    const compter = (sorte) => {
        const r = window.__repos;
        if (!r) return;
        // zone.js est entre les deux : dix lignes ne vont pas jusqu'au code de l'app.
        const limite = Error.stackTraceLimit;
        Error.stackTraceLimit = 40;
        const pile = (new Error().stack || '').split('\\n').slice(3).filter((l) => !/polyfills/.test(l));
        Error.stackTraceLimit = limite;
        const cle = sorte + ' ' + (pile[0] || '?').trim().replace(/^at /, '');
        r[cle] = (r[cle] || 0) + 1;
    };
    const image = window.requestAnimationFrame;
    const minuterie = window.setTimeout;
    window.requestAnimationFrame = function (f) { compter('image'); return image.call(window, f); };
    window.setTimeout = function (...a) { compter('minuterie'); return minuterie.apply(window, a); };
    addEventListener('touchstart', () => performance.mark('${GESTE}'), { capture: true, passive: true });
    // La trace seule s'en sert : chaque image de la page, une marque.
    let vivant = false;
    const tour = () => {
        performance.mark('${IMAGE}');
        if (vivant) image.call(window, tour);
    };
    window.__f6 = {
        depart() { vivant = true; image.call(window, tour); },
        fin() { vivant = false; performance.clearMarks(); },
    };
}`,
    });
    await page.route(/^https:\/\//, (route) =>
        /picsum\.photos/.test(route.request().url())
            ? route.fulfill({ contentType: 'image/svg+xml', body: IMAGE_AFFICHE })
            : route.abort()
    );
    await configureMockProviderBackend(page);
});

if (!SONDE || !SORTIE)
    test.skip('une mesure : f6-tel-restes-*.e2e.ts la lance', () => undefined);
else
    test('ce que la boîte laisse', async ({ page, request }) => {
        test.setTimeout(420_000);
        await page.emulateMedia({
            reducedMotion: MODE === 'reduit' ? 'reduce' : 'no-preference',
        });
        await request.post(
            `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
        );
        await page.goto('/');
        await interceptXtreamRequests(page);
        await commeSonCompte(page);
        await addXtreamPortal(page, COMPTE);
        await importFini(page);
        await semerAccueil(page, request);
        await enFrancais(page);
        await page.reload();
        await expect(page.locator(TOUTES)).toBeVisible({ timeout: 60_000 });
        await expect(page.locator(TOUTES)).toContainText(
            `(${CATEGORIES.vod})`
        );
        await importFini(page);
        const cdp = await liaison(page);
        await cdp.send('Performance.enable');
        await ralentir(page);

        const rates: string[] = [];
        const temps: Record<string, unknown>[] = [];
        const etats: Record<string, unknown> = {};
        const lignes: string[] = [];
        const noter = async (ou: string) => {
            etats[ou] = {
                ...(await etatDe(page)),
                repos: await auRepos(page),
            };
        };
        const jouerUn = async (e: Etape) => {
            await plusLongue(page);
            const de = await compteurs(page);
            const r = await (
                'defile' in e
                    ? unDefilement(page, e.vers)
                    : unGeste(page, e as Geste)
            ).catch((x) => ({ erreur: phrase(x) }) as Resultat);
            temps.push({
                geste: nomDe(e),
                ...r,
                ...ecart(de, await compteurs(page)),
            });
            if (r.erreur) rates.push(`${nomDe(e)} : ${r.erreur}`);
            await pause(700);
            // Chrome la dit après coup : lue une fois la page posée.
            if ('defile' in e) temps[temps.length - 1]['lente'] = await plusLongue(page);
        };

        await noter('1 avant la boîte');
        const boite = XTREAM.filter((e) => nomDe(e).startsWith('films-boite-'));
        if (boite.length !== 2) throw new Error('les gestes de la boîte ont changé');
        if (AVEC) {
            // Le doigt, une fois, comme la mesure ; puis son tour.
            await page.locator(TOUTES).tap();
            const lus = page.locator(`${BOITE} .category-item`);
            await expect(lus.first()).toBeVisible();
            await expect(lus).toHaveCount(CATEGORIES.vod);
            await page.locator(`${BOITE} button[mat-button]`).tap();
            await expect(page.locator(BOITE)).toHaveCount(0);
            await pause(700);
            for (const e of boite) await jouerUn(e);
        } else await pause(TEMPS_DE_LA_BOITE);
        await noter('2 après la boîte');

        for (const e of XTREAM) {
            const nom = nomDe(e);
            if (nom.startsWith('films-boite-')) continue;
            if ('va' in e) {
                await page.locator(e.va).first().tap({ timeout: 20_000 });
                await page
                    .locator(e.jusqua)
                    .first()
                    .waitFor({ state: 'visible', timeout: 20_000 });
                await pause(1200);
                continue;
            }
            if (nom === 'direct-defiler') await noter('3 avant de défiler le Direct');
            if (EN_TRACE && nom.startsWith('direct-') && 'defile' in e) {
                const t = await tracer(cdp, 2300, 6, async () => {
                    await page.evaluate(() =>
                        (window as unknown as Fenetre).__f6.depart()
                    );
                    await jouerUn(e);
                    await page.evaluate(() =>
                        (window as unknown as Fenetre).__f6.fin()
                    );
                });
                lignes.push(
                    `=== ${nom} : ${t.compte}`,
                    ...t.sommes,
                    ...t.trous.slice(0, 36)
                );
                continue;
            }
            await jouerUn(e);
        }
        await noter('4 à la fin, sur l’Accueil');

        const boucle = await vitesse(page);
        await ralentir(page, 1);
        const avant = await vitesse(page);
        const frein = Math.round((boucle / avant) * 10) / 10;
        if (frein < FREIN * 0.6)
            rates.push(`le processeur n’est plus ralenti (${frein} fois)`);
        writeFileSync(
            join(SORTIE, 'restes.json'),
            JSON.stringify({
                temps,
                etats,
                lignes,
                frein,
                boucles: [Math.round(avant * 10) / 10, Math.round(boucle * 10) / 10],
            })
        );
        expect(rates).toEqual([]);
    });
