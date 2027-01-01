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
    dessinsFinis,
    guetterLesDessins,
    lecteurAndroid,
} from './telephone-vitesse.fixture';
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
const IMAGE =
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
const GRILLE = 'app-grid-list:not(#live-channel-tiles) mat-card';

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

/** Un film ouvert, mis en petit, et sa fiche quittée : le petit lecteur reste seul au-dessus de la liste des films. */
async function filmEnPetit(page: Page): Promise<void> {
    const vu = (etat: string) =>
        expect(page.locator(`html[data-phone-film="${etat}"]`)).toHaveCount(1, {
            timeout: 20_000,
        });
    await page.locator('app-grid-list mat-card').first().tap();
    await page
        .locator('[data-testid="vod-primary-action"]')
        .tap({ timeout: 20_000 });
    await vu('big');
    // La barre du haut se cache 2,5 s après le dernier geste : un toucher sur l'image, loin du milieu, la ramène.
    await expect(async () => {
        if (await page.locator('.player-shell__phone-top--hidden').count()) {
            const b = await page.locator('video').boundingBox();
            if (b)
                await page.touchscreen.tap(
                    b.x + b.width / 2,
                    b.y + b.height * 0.15
                );
        }
        await page
            .locator('[data-testid="inline-player-phone-back"]')
            .tap({ timeout: 1_500 });
    }).toPass({ timeout: 15_000 });
    await vu('mini');
    await page.goBack();
    await expect(page.locator(TOUTES)).toBeVisible({ timeout: 20_000 });
    await vu('mini');
}

/** Un vrai doigt (CDP) promène le petit lecteur, 90 places en 1,5 s, et le repose où il l'a pris. */
async function unePromenade(page: Page): Promise<Resultat> {
    const b = await page.locator('[data-testid="mini-player"]').boundingBox();
    if (!b) return { erreur: 'pas de petit lecteur' };
    await page.evaluate(() => {
        const petit = document.querySelector(
            '[data-testid="mini-player"]'
        ) as HTMLElement;
        const de = petit.getBoundingClientRect();
        const images: { t: number; ms: number }[] = [];
        let premier = 0;
        let dernier = 0;
        let suivi = 0;
        let pris = false;
        let vivant = true;
        let avant: number | null = null;
        const bouge = () => {
            dernier = performance.now();
            premier ||= dernier;
        };
        const perdu = () => (pris = true);
        const options = { capture: true, passive: true };
        addEventListener('pointermove', bouge, options);
        addEventListener('pointercancel', perdu, options);
        const tour = (t: number) => {
            if (avant !== null) images.push({ t, ms: t - avant });
            avant = t;
            if (premier && !suivi) {
                const a = petit.getBoundingClientRect();
                if (a.left !== de.left || a.top !== de.top)
                    suivi = performance.now() - premier;
            }
            if (vivant) requestAnimationFrame(tour);
        };
        requestAnimationFrame(tour);
        Object.assign(window, {
            __finirPromenade: () => {
                vivant = false;
                removeEventListener('pointermove', bouge, options);
                removeEventListener('pointercancel', perdu, options);
                const vues = images
                    .filter(({ t }) => t >= premier && t <= dernier + 100)
                    .map(({ ms }) => ms);
                const racine = document.querySelector('app-root');
                const r: Record<string, unknown> = {
                    contenu: suivi ? Math.round(suivi) : null,
                    pireImage: Math.round(Math.max(0, ...vues)),
                    images: vues.length,
                    manquees: vues.filter((ms) => ms > 25).length,
                    duree: Math.round(dernier - premier),
                };
                if (pris) r['erreur'] = 'le navigateur a pris le doigt';
                else if (!suivi)
                    r['erreur'] = 'le petit lecteur n’a pas suivi le doigt';
                else if (
                    !racine ||
                    getComputedStyle(racine).clipPath === 'none'
                )
                    r['erreur'] = 'la page n’a pas de trou pour le film';
                return r;
            },
        });
    });
    const cdp = await liaison(page);
    const doigt = (type: 'touchStart' | 'touchMove' | 'touchEnd', n?: number) =>
        cdp.send('Input.dispatchTouchEvent', {
            type,
            touchPoints:
                n === undefined
                    ? []
                    : [
                          {
                              // Son bord gauche, à mi-hauteur : aucun bouton là.
                              x: b.x + 16 - 150 * zigzag(n, 30),
                              y: b.y + b.height / 2 - 400 * zigzag(n, 90),
                          },
                      ],
        });
    await doigt('touchStart', 0);
    for (let n = 1; n <= 90; n++) {
        await pause(16);
        await doigt('touchMove', n);
    }
    await pause(80);
    await doigt('touchEnd');
    await pause(500);
    return page.evaluate(() =>
        (
            window as unknown as { __finirPromenade: () => Resultat }
        ).__finirPromenade()
    );
}
/** De 0 à 1, puis de 1 à 0, tous les `tour` pas. */
const zigzag = (n: number, tour: number) =>
    1 - Math.abs((2 * (n % tour)) / tour - 1);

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

/** Hors du temps : un toucher, jusqu'à ce que l'écran voulu soit là. */
async function aller(page: Page, va: string, jusqua: string): Promise<void> {
    await page.locator(va).first().tap({ timeout: 20_000 });
    await page
        .locator(jusqua)
        .first()
        .waitFor({ state: 'visible', timeout: 20_000 });
    await pause(1200);
}

async function jouer(
    page: Page,
    etapes: Etape[],
    c: ReturnType<typeof carnet>
): Promise<void> {
    for (const tour of [1, 2]) {
        for (const e of etapes) {
            if ('va' in e) {
                const rate = await aller(page, e.va, e.jusqua).then(
                    () => null,
                    phrase
                );
                if (rate)
                    await c.noter(page, `aller ${e.va}`, null, tour, {
                        erreur: rate,
                    });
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

/** Un faux PC (aurora-telephone-reglages-section.e2e.ts:42-80) : il se nomme, puis répond au bon code ; `retard` : il réfléchit d'abord. */
const PC = 'http://127.0.0.1:49990';
const CODE = 'synthetic-setup-token';
async function fauxPc(
    page: Page,
    capabilities = ['sources-v1']
): Promise<{ retard: number }> {
    const reglage = { retard: 0 };
    await page.route(`${PC}/api/v1/**`, async (route) => {
        const demande = route.request();
        const headers = {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers':
                'Authorization, X-IPTVnator-Instance-Id',
        };
        if (demande.method() === 'OPTIONS')
            return route.fulfill({ status: 204, headers });
        if (reglage.retard) await pause(reglage.retard);
        if (demande.url().endsWith('/instance')) {
            const json = {
                service: 'iptvnator',
                apiVersion: 1,
                storage: 'server',
                instanceId: 'pc-du-salon',
                auth: 'token',
                capabilities,
            };
            return route.fulfill({ json, headers });
        }
        const bonCode = demande.headers()['authorization'] === `Bearer ${CODE}`;
        return route.fulfill({
            status: bonCode ? 200 : 401,
            json: { entries: [] },
            headers: { ...headers, ETag: '"relie"' },
        });
    });
    return reglage;
}

const DEPART = 'sonde-telephone-depart';

test.use({
    serviceWorkers: 'block',
    testIdAttribute: 'data-test-id',
    viewport: DEBOUT,
    hasTouch: true,
    isMobile: true,
});

test.beforeEach(async ({ page }) => {
    mkdirSync(join(SORTIE, 'images'), { recursive: true });
    await page.addInitScript({
        content: `window.__sonde = { geste: ${gesteDansLaPage}, quandPose: ${DANS_LA_PAGE.quandPose}, armer: ${DANS_LA_PAGE.armerDefilement} };
(${DANS_LA_PAGE.guetApresRechargement})(${JSON.stringify({ cle: DEPART, vu: T('server-phone') })});`,
    });
    await page.route(/^https:\/\//, (route) =>
        /picsum\.photos/.test(route.request().url())
            ? route.fulfill({ contentType: 'image/svg+xml', body: IMAGE })
            : route.abort()
    );
    await configureMockProviderBackend(page);
});

if (!PASSAGES)
    test.skip('a measure: tools/aurora-speed/telephone-gestes.sh', () =>
        undefined);
for (let n = 1; n <= PASSAGES; n++) {
    for (const mode of ['normal', 'reduit'] as const) {
        const media = async (page: Page) =>
            page.emulateMedia({
                reducedMotion: mode === 'reduit' ? 'reduce' : 'no-preference',
            });

        test(`${n} ${mode} : un compte comme le sien — les catégories, défiler, le résumé`, async ({
            page,
            request,
        }) => {
            test.setTimeout(420_000);
            const c = carnet(n, mode);
            await media(page);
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
            await ralentir(page);

            // Le doigt, une fois : ce que element.click() saute.
            await page.evaluate(`(${DANS_LA_PAGE.guetDuDoigt})()`);
            await page.locator(TOUTES).tap();
            const doigt = await page.evaluate(
                () =>
                    (window as unknown as { __doigt: Promise<number> }).__doigt
            );
            const lignes = page.locator(`${BOITE} .category-item`);
            await expect(lignes.first()).toBeVisible();
            await expect(lignes).toHaveCount(CATEGORIES.vod);
            await c.noter(page, 'doigt-jusquau-clic', null, 1, {
                contenu: doigt,
            });
            await page.locator(`${BOITE} button[mat-button]`).tap();
            await expect(page.locator(BOITE)).toHaveCount(0);
            await pause(700);

            await jouer(page, XTREAM, c);
            await freinTient(page, c, 'compte');
            expect(c.rates).toEqual([]);
        });

        // 5-TEL-PREMIERS-FILMS-2-A-7-S-F7 : l'app du téléphone, que son petit serveur dit par `AuroraPhone`, garde ses listes et les relit
        // à sa réouverture. Dix fois les titres du faux compte : ce temps est celui des listes relues, pas de la page.
        test(`${n} ${mode} : l’app du téléphone rouverte, Films la 1re fois`, async ({
            page,
            request,
        }) => {
            test.setTimeout(420_000);
            const c = carnet(n, mode);
            await media(page);
            await request.post(
                `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
            );
            await page.addInitScript(() => {
                Object.assign(window, {
                    AuroraPhone: { tell: () => undefined },
                });
            });
            await page.goto('/');
            await interceptXtreamRequests(page);
            await commeSonCompte(page, 10);
            await addXtreamPortal(page, COMPTE);
            await importFini(page);
            for (const liste of ['movie', 'series', 'live'] as const)
                await expect
                    .poll(() => filmsGardes(page, liste), { timeout: 60_000 })
                    .toBe(1);
            await semerAccueil(page, request);
            await enFrancais(page);
            await page.locator(T('bottom-tab-home')).tap();
            await expect(page.locator('.rails-page')).toBeVisible();
            const films = (await (
                await request.get(
                    `${MOCK_SERVER}/player_api.php?username=${COMPTE.username}&password=${COMPTE.password}&action=get_vod_streams`
                )
            ).json()) as Array<{ name: string }>;
            await ralentir(page);
            // L'app rouverte sur son Accueil, au repos : rien n'est encore relu.
            const rouvrir = async () => {
                await page.goto('/');
                await expect(page.locator('.rails-page')).toBeVisible({
                    timeout: 60_000,
                });
                await pause(5000);
            };
            for (const tour of [1, 2]) {
                await rouvrir();
                const geste: Geste = {
                    geste: 'films-ouvrir-app-rouverte',
                    ligne: 11,
                    sur: T('bottom-tab-movies'),
                    vu: 'app-grid-list mat-card',
                };
                await c.noter(
                    page,
                    geste.geste,
                    geste.ligne,
                    tour,
                    await unGeste(page, geste).catch((x) => ({
                        erreur: phrase(x),
                    }))
                );
                // 5-TEL-1RE-RECHERCHE-PLIE-TOUS-LES-NOMS-F7 : la Recherche d'abord, un titre entier collé.
                await rouvrir();
                const cherche = {
                    geste: 'recherche-coller-app-rouverte',
                    ligne: 11,
                };
                await c.noter(
                    page,
                    cherche.geste,
                    cherche.ligne,
                    tour,
                    await collerAussitot(
                        page,
                        films[films.length - 1].name
                    ).catch((x) => ({ erreur: phrase(x) }))
                );
            }
            await freinTient(page, c, 'app-rouverte');
            expect(c.rates).toEqual([]);
        });

        test(`${n} ${mode} : le petit lecteur promené sous le doigt`, async ({
            page,
            request,
        }) => {
            test.setTimeout(300_000);
            const c = carnet(n, mode);
            await media(page);
            await request.post(
                `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
            );
            await lecteurAndroid(page);
            await page.goto('/');
            await interceptXtreamRequests(page);
            await commeSonCompte(page);
            await addXtreamPortal(page, COMPTE);
            await importFini(page);
            await semerAccueil(page, request);
            await enFrancais(page);
            await page.reload();
            await expect(page.locator(TOUTES)).toBeVisible({ timeout: 60_000 });
            await importFini(page);
            await filmEnPetit(page);
            await ralentir(page);
            const promenades = [
                {
                    geste: 'films-mini-glisser',
                    ligne: 13,
                    onglet: T('bottom-tab-movies'),
                    vu: TOUTES,
                },
                {
                    geste: 'accueil-mini-glisser',
                    ligne: 13,
                    onglet: T('bottom-tab-home'),
                    vu: '.rails-page',
                },
            ];
            for (const tour of [1, 2]) {
                for (const { geste, ligne, onglet, vu } of promenades) {
                    await page.locator(onglet).tap();
                    await expect(page.locator(vu)).toBeVisible({
                        timeout: 20_000,
                    });
                    await pause(1500);
                    await c.noter(
                        page,
                        geste,
                        ligne,
                        tour,
                        await unePromenade(page).catch((x) => ({
                            erreur: phrase(x),
                        }))
                    );
                }
            }
            await freinTient(page, c, 'petit-lecteur');
            expect(c.rates).toEqual([]);
        });

        // 5-TEL-OUVRIR-CHAINE-LENT-F5, 5-TEL-OUVRIR-FICHE-LENT-F5. Une seule fois chacun, dans une page à eux : seule la 1re chaîne d'une
        // séance dit si son lecteur était prêt, et un lecteur ouvert changerait le temps des autres gestes. La fiche, deux fois : à froid,
        // puis rouverte, quand toute sa saison arrive dans l'image du toucher.
        test(`${n} ${mode} : une fiche de série, puis la 1re chaîne`, async ({
            page,
            request,
        }) => {
            test.setTimeout(300_000);
            const c = carnet(n, mode);
            await media(page);
            await request.post(
                `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
            );
            await page.addInitScript(guetterLesDessins);
            await page.goto('/');
            await interceptXtreamRequests(page);
            await commeSonCompte(page);
            await addXtreamPortal(page, COMPTE);
            await importFini(page);
            await semerAccueil(page, request);
            await enFrancais(page);
            await aller(page, T('bottom-tab-home'), '.rails-page');
            await page.goto('/');
            await expect(page.locator('.rails-page')).toBeVisible({
                timeout: 60_000,
            });
            // Sans le frein, et avant tout toucher : un toucher ôte le dessin en cours, et la « 1re » chaîne ne dirait plus rien.
            await expect
                .poll(() => dessinsFinis(page), {
                    message: 'les dessins d’avance de l’app, finis',
                    timeout: 60_000,
                })
                .toBe(true);
            await ralentir(page);

            await aller(page, T('bottom-tab-series'), GRILLE);
            const fiche = { ligne: 48, sur: GRILLE, defiler: true };
            const vu = 'app-content-hero';
            await c.noter(
                page,
                'fiche-serie-ouvrir',
                fiche.ligne,
                1,
                await unGeste(page, {
                    geste: 'fiche-serie-ouvrir',
                    ...fiche,
                    vu,
                })
            );
            await aller(page, T('workspace-header-back'), GRILLE);
            await c.noter(
                page,
                'fiche-serie-rouvrir',
                fiche.ligne,
                1,
                await unGeste(page, {
                    geste: 'fiche-serie-rouvrir',
                    ...fiche,
                    vu,
                })
            );
            await aller(page, T('workspace-header-back'), GRILLE);
            await aller(page, T('bottom-tab-live'), CHAINES);
            await c.noter(
                page,
                'chaine-ouvrir',
                72,
                1,
                await unGeste(page, {
                    geste: 'chaine-ouvrir',
                    ligne: 72,
                    sur: CHAINES,
                    vu: 'app-live-stream-layout .video-player',
                })
            );
            await freinTient(page, c, 'ouvrir');
            expect(c.rates).toEqual([]);
        });

        test(`${n} ${mode} : le tiroir d’un portail`, async ({ page }) => {
            test.setTimeout(180_000);
            const c = carnet(n, mode);
            await media(page);
            await interceptStalkerRequests(page);
            await page.goto('/');
            await addStalkerPortal(page, {
                name: 'Tiroir',
                mac: '00:1A:79:7D:08:01',
            });
            await enFrancais(page);
            await page.goto(page.url().replace(/\/vod.*$/, '/itv'));
            await expect(
                page.locator('app-stalker-itv-all-items mat-card').first()
            ).toBeVisible({ timeout: 30_000 });
            await expect(
                page.locator(T('context-drawer-toggle'))
            ).toBeVisible();
            await ralentir(page);
            await jouer(page, TIROIR, c);
            await freinTient(page, c, 'tiroir');
            expect(c.rates).toEqual([]);
        });

        test(`${n} ${mode} : se relier au PC`, async ({ page }) => {
            test.setTimeout(180_000);
            const c = carnet(n, mode);
            await media(page);
            const reglage = await fauxPc(page);
            await page.goto('/');
            await enFrancais(page);
            await page.goto('/workspace/settings/server');
            const adresse = page.locator(T('source-server-url'));
            const code = page.locator(T('source-server-token'));
            const bouton = page.locator(T('source-server-connect'));
            await expect(adresse).toBeVisible({ timeout: 30_000 });
            await ralentir(page);
            const sur = T('source-server-connect');

            // Un mauvais code : le PC répond aussitôt, l'app le dit.
            await adresse.fill(PC);
            await code.fill('mauvais-code');
            // La même ligne dit d'abord « Connexion au serveur… » : l'erreur se lit à sa classe.
            const refuse = `${T('source-server-message')}.server-message--error`;
            await c.noter(
                page,
                'pc-code-refuse',
                7,
                1,
                await unGeste(page, {
                    geste: 'pc-code-refuse',
                    ligne: 7,
                    sur,
                    vu: refuse,
                })
            );

            // Un PC lent (2,5 s par réponse) : « Connexion au serveur… » se dit au clic, sans l'attendre.
            reglage.retard = 2500;
            await code.fill('mauvais-code');
            await expect(bouton).toBeEnabled();
            await c.noter(
                page,
                'pc-connexion-dite',
                7,
                1,
                await unGeste(page, {
                    geste: 'pc-connexion-dite',
                    ligne: 7,
                    sur,
                    bascule: 'aria-busy',
                })
            );
            await expect(bouton).toHaveAttribute('aria-busy', 'false', {
                timeout: 30_000,
            });
            reglage.retard = 0;

            // Le bon code : l'app se recharge, reliée ; du clic à « Ton PC » à l'écran.
            await code.fill(CODE);
            await expect(bouton).toBeEnabled();
            await page.evaluate(
                ({ cle, sur }) => {
                    sessionStorage.setItem(cle, String(Date.now()));
                    document.querySelector<HTMLElement>(sur)?.click();
                },
                { cle: DEPART, sur }
            );
            const relie = await page
                .waitForFunction(
                    () =>
                        (
                            window as unknown as {
                                __apresRechargement?: Resultat;
                            }
                        ).__apresRechargement,
                    undefined,
                    { timeout: 60_000 }
                )
                .then((h) => h.jsonValue() as Promise<Resultat>)
                .catch((x) => ({ erreur: phrase(x) }) as Resultat);
            await c.noter(page, 'pc-relie', 7, 1, relie);
            await freinTient(page, c, 'pc');
            expect(c.rates).toEqual([]);
        });

        // Un PC sans aucune source : chaque source de plus ajouterait sa demande au réseau, pas mesurée ici.
        test(`${n} ${mode} : copier entre appareils`, async ({ page }) => {
            test.setTimeout(300_000);
            const c = carnet(n, mode);
            await media(page);
            await fauxPc(page, [
                'sources-v1',
                'activity-v1',
                'favorites-v1',
                'history-v1',
            ]);
            await page.goto('/');
            await enFrancais(page);
            await page.goto('/workspace/settings/server');
            await page.locator(T('source-server-url')).fill(PC);
            await page.locator(T('source-server-token')).fill(CODE);
            await expect(
                page.locator(T('source-server-connect'))
            ).toBeEnabled();
            await page.locator(T('source-server-connect')).tap();
            await expect(page.locator(T('server-phone'))).toBeVisible({
                timeout: 60_000,
            });
            await expect(page.locator(T('history-sync-settings'))).toBeVisible({
                timeout: 30_000,
            });
            await ralentir(page);
            await jouer(page, COPIES, c);
            await freinTient(page, c, 'copies');
            expect(c.rates).toEqual([]);
        });
    }
}
