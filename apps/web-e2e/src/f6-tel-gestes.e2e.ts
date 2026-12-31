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
import { importFini } from './telephone-import.fixture';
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

/** Le faux fournisseur rendu comme le sien : autant de catégories, les titres répartis dedans, un résumé long. Après interceptXtreamRequests. */
async function commeSonCompte(page: Page): Promise<void> {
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
            corps.payload = (corps.payload as Array<Record<string, unknown>>)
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

/** Le processeur ralenti à partir d'ici : l'import et l'arrivée, avant, vont à pleine vitesse. Rend la vitesse d'avant, pour freinTient. */
async function ralentir(page: Page, fois = FREIN): Promise<number> {
    const avant = await vitesse(page);
    await (
        await liaison(page)
    ).send('Emulation.setCPUThrottlingRate', { rate: fois });
    await pause(1500);
    return avant;
}

/** En fin d'essai : le processeur est-il encore ralenti ? Sinon, des gestes ont été mesurés à pleine vitesse : le passage est à jeter. */
async function freinTient(
    page: Page,
    avant: number,
    c: ReturnType<typeof carnet>,
    essai: string
): Promise<void> {
    const boucle = await vitesse(page);
    const rapport = Math.round((boucle / avant) * 10) / 10;
    // La boucle ralentie, en ms : aucun code de l'app dedans, le témoin du juge (telephone-passages.cjs).
    const r: Resultat = { rapport, boucle: Math.round(boucle) };
    if (rapport < FREIN * 0.6)
        r.erreur = `le processeur n’est plus ralenti (${rapport} fois au lieu de ${FREIN})`;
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
// LA 6, 31 déc. 2026 : tout ce qui précède vient de aurora-telephone-gestes-vitesse.e2e.ts, tel quel (faire.cjs). Ici, les trois gestes
// lents seuls. SONDE_QUOI : pastille, categories ou defiler ; SONDE_FAIRE : « profil » (les temps, la trace, le profil) ou « temps »
// (la 1re fois, puis les autres, avec puis sans animations) ; SONDE_FEUILLE : des styles ajoutés à l'app, pour essayer une piste.
// ---------------------------------------------------------------------------
import { writeFileSync } from 'node:fs';
import { CLIC, GESTE, IMAGE, profiler, tracer } from './f6-tel-trace';

const QUOI = process.env['SONDE_QUOI'] ?? '';
const FAIRE = process.env['SONDE_FAIRE'] ?? '';
const MODE = process.env['SONDE_MODE'] ?? 'normal';
const FEUILLE = process.env['SONDE_FEUILLE'] ?? '';
const BATI = process.env['SONDE_BATI'] ?? '';
const TOURS = Number(process.env['SONDE_TOURS'] ?? 3);

/** Les règles ôtées, par leur sélecteur. */
const OTER: Record<string, string> = {
    "rien": "",
    "racine": "^(?:html|body|app-root|app-workspace-shell)\\b.*:has\\(",
    "cartes": "(?:mat-card|content-card)[^,]*:has\\(",
    "vitrine": "(?:category-content-layout|catalog-)[^,]*:has\\(",
    "calques": "^\\.(?:cdk-|mat-mdc-dialog).*:has\\(",
    "autres": "^(?!(?:html|body|app-root|app-workspace-shell)\\b.*:has\\(|.*(?:mat-card|content-card)[^,]*:has\\(|.*(?:category-content-layout|catalog-)[^,]*:has\\(|\\.(?:cdk-|mat-mdc-dialog).*:has\\().*:has\\(",
    "tous-has": ":has\\("
};

const DEBUTS: Record<string, string> = {
    pastille: 'films-pastille-',
    categories: 'direct-categories-',
    defiler: 'films-',
};
const nomDe = (e: Etape) =>
    'geste' in e ? e.geste : 'defile' in e ? e.defile : '';
const SUITE = XTREAM.filter(
    (e) =>
        nomDe(e).startsWith(DEBUTS[QUOI] ?? '?') &&
        'defile' in e === (QUOI === 'defiler')
);

interface Images {
    depart: () => void;
    fin: () => number[];
}
const imagesDe = (page: Page) => ({
    depart: () =>
        page.evaluate(() =>
            (window as unknown as { __f6: Images }).__f6.depart()
        ),
    fin: () =>
        page.evaluate(() => (window as unknown as { __f6: Images }).__f6.fin()),
});

const jouerUn = (page: Page, e: Etape): Promise<Resultat> =>
    'defile' in e ? unDefilement(page, e.vers) : unGeste(page, e as Geste);

/** Un geste et ses images : ce que la sonde dit, le plus long trou, et le temps perdu en images de plus de 20 ms. */
async function chrono(page: Page, e: Etape): Promise<Resultat> {
    const images = imagesDe(page);
    await images.depart();
    const r = await jouerUn(page, e).catch((x) => ({ erreur: phrase(x) }));
    const trous = await images.fin();
    await pause(500);
    return {
        ...r,
        trou: Math.round(Math.max(0, ...trous)),
        perdu: Math.round(
            trous
                .filter((x) => x > 20)
                .reduce((somme, x) => somme + x - 16.7, 0)
        ),
    };
}

const DIRE = [
    'contenu',
    'apresImage',
    'pose',
    'complet',
    'pireImage',
    'tacheLongue',
    'trou',
    'perdu',
];
const enMots = (r: Resultat) =>
    r.erreur
        ? `RATÉ : ${r.erreur}`
        : DIRE.filter((d) => r[d] !== undefined && r[d] !== null)
              .map((d) => `${d} ${r[d]}`)
              .join(', ');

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
    const vrai = HTMLElement.prototype.click;
    HTMLElement.prototype.click = function ${CLIC}() {
        performance.mark('${GESTE}');
        return vrai.call(this);
    };
    addEventListener('touchstart', () => performance.mark('${GESTE}'), { capture: true, passive: true });
    let vivant = false, avant = 0, trous = [];
    const tour = (t) => {
        performance.mark('${IMAGE}');
        if (avant) trous.push(t - avant);
        avant = t;
        if (vivant) requestAnimationFrame(tour);
    };
    window.__f6 = {
        depart() { vivant = true; avant = 0; trous = []; requestAnimationFrame(tour); },
        fin() { vivant = false; performance.clearMarks(); return trous; },
    };
    let otees = [];
    window.__f6.oter = (source) => {
        const ou = new RegExp(source);
        const lister = (parent) => {
            const regles = parent.cssRules;
            for (let i = regles.length - 1; i >= 0; i--) {
                const r = regles[i];
                if (r.selectorText && ou.test(r.selectorText)) {
                    otees.push({ parent, i, texte: r.cssText, dit: r.selectorText });
                    parent.deleteRule(i);
                } else if (r.cssRules && r.cssRules.length) lister(r);
            }
        };
        for (const f of [...document.styleSheets, ...document.adoptedStyleSheets]) {
            try { lister(f); } catch { /* une feuille d'ailleurs */ }
        }
        return otees.map(({ dit }) => dit);
    };
    window.__f6.remettre = () => {
        for (const { parent, i, texte } of otees.reverse()) parent.insertRule(texte, i);
        otees = [];
    };
    const feuille = ${JSON.stringify(FEUILLE)};
    if (feuille) {
        const f = new CSSStyleSheet();
        f.replaceSync(':root { --f6-feuille: posee; } ' + feuille);
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, f];
    }
}`,
    });
    await page.route(/^https:\/\//, (route) =>
        /picsum\.photos/.test(route.request().url())
            ? route.fulfill({ contentType: 'image/svg+xml', body: IMAGE_AFFICHE })
            : route.abort()
    );
    await configureMockProviderBackend(page);
});

if (!SONDE || !SORTIE || !SUITE.length)
    test.skip('une mesure : f6-tel-profil.e2e.ts la lance', () => undefined);
else
    test(`${QUOI} : ${FAIRE}`, async ({ page, request }) => {
        test.setTimeout(1_500_000);
        const mouvement = (m: string) =>
            page.emulateMedia({
                reducedMotion: m === 'reduit' ? 'reduce' : 'no-preference',
            });
        await mouvement(MODE);
        await request.post(
            `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
        );
        await page.goto('/');
        await interceptXtreamRequests(page);
        await commeSonCompte(page);
        await addXtreamPortal(page, COMPTE);
        await importFini(page);
        await enFrancais(page);
        await page.reload();
        await expect(page.locator(TOUTES)).toBeVisible({ timeout: 60_000 });
        await expect(page.locator(TOUTES)).toContainText(
            `(${CATEGORIES.vod})`
        );
        await importFini(page);
        const avant = await ralentir(page);
        if (QUOI === 'categories') {
            await page.locator(T('bottom-tab-live')).first().tap();
            await page
                .locator(CHAINES)
                .first()
                .waitFor({ state: 'visible', timeout: 20_000 });
            await pause(1500);
        }
        const posee = await page.evaluate(() =>
            getComputedStyle(document.documentElement)
                .getPropertyValue('--f6-feuille')
                .trim()
        );
        expect(posee).toBe(FEUILLE ? 'posee' : '');
        const rates: string[] = [];
        const temps: Record<string, unknown>[] = [];
        const noter = (mode: string, tour: number, e: Etape, r: Resultat) => {
            temps.push({ ...r, mode, tour, geste: nomDe(e) });
            if (r.erreur) rates.push(`${nomDe(e)}, tour ${tour} : ${r.erreur}`);
        };

        if (FAIRE === 'styles') {
            const cdp = await liaison(page);
            const dits: string[] = [];
            type Vu = { v: string; g: string; r: Resultat; s: { ms: number; n: number }[] };
            const vus: Vu[] = [];
            const f6 = <T>(nom: string, source: string) =>
                page.evaluate(
                    ([n, s]) =>
                        (
                            window as unknown as {
                                __f6: Record<string, (x: string) => unknown>;
                            }
                        ).__f6[n](s) as never,
                    [nom, source] as const
                ) as Promise<T>;
            const variantes = Object.entries(OTER);
            for (let tour = 0; tour < TOURS; tour++)
                for (let k = 0; k < variantes.length; k++) {
                    const [v, source] = variantes[(k + tour) % variantes.length];
                    const otees = source ? await f6<string[]>('oter', source) : [];
                    if (!tour)
                        dits.push(`${v} : ${otees.length} règle(s) ôtée(s)${v === 'tous-has' ? '' : ` — ${otees.join(' | ').slice(0, 1500)}`}`);
                    await pause(600);
                    for (const e of SUITE) {
                        let r: Resultat = {} as Resultat;
                        const t = await tracer(cdp, 2300, 6, async () => {
                            r = await chrono(page, e);
                        });
                        noter(MODE, tour + 1, e, r);
                        vus.push({ v, g: nomDe(e), r, s: t.recalculs });
                    }
                    if (source) await f6('remettre', '');
                    await pause(400);
                }
            const mi = (l: number[]) =>
                l.length
                    ? [...l].sort((a, b) => a - b)[(l.length - 1) >> 1].toFixed(1)
                    : '—';
            const lignes = [...dits];
            for (const e of SUITE)
                for (const [v] of variantes) {
                    const la = vus.filter((x) => x.v === v && x.g === nomDe(e));
                    const tous = la.flatMap(({ s }) => s);
                    const de = (cle: string) =>
                        mi(la.map(({ r }) => Number(r[cle])).filter(Number.isFinite));
                    lignes.push(
                        `${nomDe(e)}, ${v} : styles ${mi(la.map(({ s }) => s.reduce((x, y) => x + y.ms, 0)))} ms par geste (${la.map(({ s }) => s.reduce((x, y) => x + y.ms, 0).toFixed(0)).join(', ')}) ; un recalcul de 12 éléments au plus, d'au moins 2 : ${mi(tous.filter(({ n }) => n >= 2 && n <= 12).map(({ ms }) => ms))} ms ; de 60 et plus : ${mi(tous.filter(({ n }) => n >= 60).map(({ ms }) => ms))} ms ; pire image ${de('pireImage')}, perdu ${de('perdu')}, tâche longue ${de('tacheLongue')}`
                    );
                }
            writeFileSync(join(SORTIE, 'lignes.txt'), `${lignes.join('\n')}\n`);
        } else if (FAIRE === 'temps') {
            for (const mode of ['normal', 'reduit']) {
                await mouvement(mode);
                await pause(600);
                for (let tour = 1; tour <= TOURS; tour++)
                    for (const e of SUITE)
                        noter(mode, tour, e, await chrono(page, e));
            }
        } else {
            const lignes: string[] = [];
            for (let tour = 1; tour <= TOURS; tour++)
                for (const e of SUITE) {
                    const r = await chrono(page, e);
                    noter(MODE, tour, e, r);
                    lignes.push(`${nomDe(e)}, tour ${tour} : ${enMots(r)}`);
                }
            await page.screenshot({ path: join(SORTIE, `${QUOI}.png`) });
            const cdp = await liaison(page);
            const images = imagesDe(page);
            const defile = QUOI === 'defiler';
            const duree = defile ? 2300 : 450;
            const jouer = async (e: Etape) => {
                await images.depart();
                const r = await jouerUn(page, e);
                await images.fin();
                if (r.erreur) rates.push(`${nomDe(e)} : ${r.erreur}`);
                await pause(500);
            };
            for (let tour = 1; tour <= 2; tour++)
                for (const e of SUITE) {
                    const t = await tracer(cdp, duree, defile ? 6 : 1, () =>
                        jouer(e)
                    );
                    lignes.push(
                        `=== TRACE ${tour} de ${nomDe(e)} : ${t.compte}`
                    );
                    if (tour === 2)
                        lignes.push(
                            ...t.sommes,
                            ...(defile ? t.trous : t.lignes.slice(0, 110))
                        );
                }
            for (const [rang, e] of SUITE.entries()) {
                // « Tout » après une catégorie, « remonter » après « défiler ».
                if (rang) await jouer(SUITE[rang - 1]);
                lignes.push(
                    ...(await profiler(
                        cdp,
                        nomDe(e),
                        duree,
                        3,
                        BATI,
                        () => jouer(e),
                        async () => {
                            // Le geste contraire : le suivant repart du même point.
                            for (let k = 1; k < SUITE.length; k++)
                                await jouer(SUITE[(rang + k) % SUITE.length]);
                        }
                    ))
                );
            }
            writeFileSync(join(SORTIE, 'lignes.txt'), `${lignes.join('\n')}\n`);
        }
        const boucle = await vitesse(page);
        writeFileSync(
            join(SORTIE, 'temps.json'),
            JSON.stringify({
                temps,
                frein: Math.round((boucle / avant) * 10) / 10,
            })
        );
        expect(rates).toEqual([]);
    });
