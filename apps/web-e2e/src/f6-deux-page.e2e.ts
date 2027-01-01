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

// ---------------------------------------------------------------------------
// LA 5, 1er janv. 2027 : tout ce qui précède vient de aurora-telephone-gestes-vitesse.e2e.ts, tel quel (faire.cjs). Ici, les gestes de tous
// les jours, que ce banc joue sans les chronométrer : toucher un onglet du bas, ouvrir une fiche et en revenir, ouvrir la Recherche et y
// taper, ouvrir une chaîne. Un vrai doigt (CDP), posé 80 ms puis levé : ce que l'app prépare dès qu'il se pose compte.
// ---------------------------------------------------------------------------
import { writeFileSync } from 'node:fs';
import { profiler, tracer } from './f6-deux-trace';

const MODE = process.env['SONDE_MODE'] ?? 'normal';
const TOURS = Number(process.env['SONDE_TOURS'] ?? 3);
/** Un profil au lieu des temps : films, direct, film, serie, recherche ou chaine. */
const QUOI = process.env['SONDE_QUOI'] ?? '';
const OUTIL = process.env['SONDE_OUTIL'] ?? '';
const BATI = process.env['SONDE_BATI'] ?? '';
const POSE_MS = 80;

/** Un geste : ce qu'on touche, ce qui doit se voir d'abord, puis ce qui dit que tout y est. */
interface Quotidien {
    nom: string;
    sur: string;
    vu: string;
    plein?: string;
    /** Rien à toucher : un mot est tapé dans `sur` (un autre à chaque tour). */
    tape?: true;
    /** La combien de celles qui se voient (0 : la première). */
    rang?: number;
    /** Pour s'y remettre après un raté, depuis l'Accueil : ce qu'on touche, dans l'ordre. */
    depuis?: string[];
}
const TUILES = 'app-grid-list#live-channel-tiles mat-card';
const TITRE =
    'app-content-hero .hero__content:not(.hero__content--skeleton) .details__title';
const RETOUR = T('workspace-header-back');
const CHAMP = '#workspace-shell-search-input';

const FILMS = T('bottom-tab-movies');
const SERIES = T('bottom-tab-series');
const ACCUEIL = T('bottom-tab-home');
const LOUPE = T('workspace-search-loupe');

const TOUR: Quotidien[] = [
    { nom: 'onglet-films', sur: FILMS, vu: GRILLE },
    {
        nom: 'fiche-film',
        sur: GRILLE,
        vu: 'app-content-hero',
        plein: TITRE,
        depuis: [FILMS],
    },
    {
        nom: 'fiche-film-retour',
        sur: RETOUR,
        vu: GRILLE,
        depuis: [FILMS, GRILLE],
    },
    { nom: 'onglet-direct', sur: T('bottom-tab-live'), vu: TUILES },
    { nom: 'onglet-series', sur: SERIES, vu: GRILLE },
    {
        nom: 'fiche-serie',
        sur: GRILLE,
        vu: 'app-content-hero',
        plein: TITRE,
        depuis: [SERIES],
    },
    {
        nom: 'fiche-serie-retour',
        sur: RETOUR,
        vu: GRILLE,
        depuis: [SERIES, GRILLE],
    },
    {
        nom: 'onglet-accueil',
        sur: ACCUEIL,
        vu: '.rails-page',
        depuis: [SERIES],
    },
    {
        nom: 'recherche-ouvrir',
        sur: LOUPE,
        vu: CHAMP,
        plein: 'app-search-results h2',
    },
    {
        nom: 'recherche-taper',
        sur: CHAMP,
        tape: true,
        vu: T('search-phone-count'),
        plein: 'app-search-results .results-grid app-content-card',
        depuis: [LOUPE],
    },
    {
        nom: 'recherche-vers-accueil',
        sur: ACCUEIL,
        vu: '.rails-page',
        depuis: [LOUPE],
    },
];
/** Une seule fois par page : le petit lecteur reste ensuite sur les pages. */
const CHAINE: Quotidien = {
    nom: 'chaine-ouvrir',
    sur: TUILES,
    vu: 'app-live-stream-layout .video-player',
    depuis: [T('bottom-tab-live')],
};

interface Guet {
    armer: (x: { vu: string; plein?: string }) => string | null;
    ou: (x: { sur: string; rang: number }) => { x: number; y: number } | null;
    taper: (x: { sur: string; texte: string }) => void;
    fin: () => Promise<Resultat>;
}
const guetDe = (page: Page) => ({
    armer: (x: { vu: string; plein?: string }) =>
        page.evaluate(
            (x) => (window as unknown as { __f5: Guet }).__f5.armer(x),
            x
        ),
    ou: (sur: string, rang = 0) =>
        page.evaluate(
            (x) => (window as unknown as { __f5: Guet }).__f5.ou(x),
            { sur, rang }
        ),
    taper: (x: { sur: string; texte: string }) =>
        page.evaluate(
            (x) => (window as unknown as { __f5: Guet }).__f5.taper(x),
            x
        ),
    fin: () =>
        page.evaluate(() => (window as unknown as { __f5: Guet }).__f5.fin()),
});

/** Dans la page : un guet à chaque image, du doigt qui se lève à ce qui se voit ; et ce que Chromium dit de la réponse (« event »). */
function guetDansLaPage(trace: boolean): void {
    // Le nom et les marques que f5-tel-trace.ts cherche ; trois millisecondes, pour que le profil voie passer le doigt.
    function f6Clic(): void {
        if (!trace) return;
        performance.mark('f6-geste');
        const t = performance.now();
        while (performance.now() - t < 3);
    }
    const vis = (e: Element) => {
        const r = e.getBoundingClientRect();
        if (
            !r.width ||
            !r.height ||
            r.bottom <= 0 ||
            r.top >= innerHeight ||
            r.right <= 0 ||
            r.left >= innerWidth
        )
            return false;
        for (
            let n: Element | null = e;
            n && n !== document.body;
            n = n.parentElement
        ) {
            const s = getComputedStyle(n);
            if (
                s.visibility === 'hidden' ||
                s.display === 'none' ||
                Number(s.opacity) < 0.05
            )
                return false;
        }
        return true;
    };
    const voir = (sel: string) =>
        [...document.querySelectorAll(sel)].slice(0, 40).some(vis);
    let pose = 0;
    let leve = 0;
    addEventListener('touchstart', (e) => (pose = e.timeStamp), {
        capture: true,
        passive: true,
    });
    addEventListener(
        'touchend',
        (e) => {
            leve = e.timeStamp;
            f6Clic();
        },
        { capture: true, passive: true }
    );
    const reponses: { nom: string; debut: number; duree: number }[] = [];
    new PerformanceObserver((liste) => {
        for (const e of liste.getEntries())
            reponses.push({
                nom: e.name,
                debut: e.startTime,
                duree: e.duration,
            });
    }).observe({
        type: 'event',
        durationThreshold: 16,
        buffered: false,
    } as PerformanceObserverInit);
    let attendu: Promise<Record<string, unknown>> | null = null;
    (window as unknown as { __f5: unknown }).__f5 = {
        ou({ sur, rang }: { sur: string; rang: number }) {
            let reste = rang;
            for (const e of document.querySelectorAll(sur)) {
                if (!vis(e)) continue;
                const r = e.getBoundingClientRect();
                const x = r.left + r.width / 2;
                const y = r.top + r.height / 2;
                const dessus = document.elementFromPoint(x, y);
                // Sous une barre, ou à moitié dehors : la suivante.
                if (!dessus || !(e.contains(dessus) || dessus.contains(e)))
                    continue;
                if (reste-- <= 0) return { x, y };
            }
            return null;
        },
        taper({ sur, texte }: { sur: string; texte: string }) {
            const champ = document.querySelector<HTMLInputElement>(sur);
            if (!champ) return;
            pose = leve = performance.now();
            f6Clic();
            champ.value = texte;
            champ.dispatchEvent(new Event('input', { bubbles: true }));
        },
        armer({ vu, plein }: { vu: string; plein?: string }) {
            if (voir(vu)) return 'l’effet attendu est déjà là avant le geste';
            pose = leve = 0;
            reponses.length = 0;
            attendu = new Promise((fin) => {
                const r: Record<string, unknown> = {
                    contenu: null,
                    complet: null,
                    trou: 0,
                };
                const armeA = performance.now();
                let avant = 0;
                const tour = (t: number) => {
                    const la = performance.now();
                    if (trace) performance.mark('f6-image');
                    if (leve && avant)
                        r['trou'] = Math.max(
                            Number(r['trou']),
                            Math.round(t - avant)
                        );
                    avant = t;
                    if (leve && r['contenu'] === null && voir(vu)) {
                        r['contenu'] = Math.round(la - leve);
                        r['doigt'] = Math.round(leve - pose);
                    }
                    if (
                        r['contenu'] !== null &&
                        r['complet'] === null &&
                        (!plein || voir(plein))
                    )
                        r['complet'] = Math.round(la - leve);
                    const fini =
                        r['complet'] !== null &&
                        la - leve > Number(r['complet']) + 400;
                    if (!fini && la - armeA < 12_000)
                        return void requestAnimationFrame(tour);
                    if (r['contenu'] === null)
                        r['erreur'] = leve
                            ? 'rien de ce qui était attendu en 12 s'
                            : 'le doigt n’est pas arrivé';
                    else if (r['complet'] === null)
                        r['erreur'] = 'jamais tout affiché en 12 s';
                    const miennes = reponses.filter((x) => x.debut >= pose - 1);
                    r['reponse'] = Math.round(
                        Math.max(0, ...miennes.map((x) => x.duree))
                    );
                    fin(r);
                };
                requestAnimationFrame(tour);
            });
            return null;
        },
        fin: () =>
            attendu ?? Promise.resolve({ erreur: 'le guet n’est pas armé' }),
    };
}

/** Où en est la page quand un geste rate : son adresse, et les repères qu'on y voit. */
async function ouEnEst(page: Page): Promise<string> {
    return page
        .evaluate(() => {
            const vus = new Set<string>();
            for (const e of document.querySelectorAll('[data-test-id]')) {
                const r = e.getBoundingClientRect();
                if (r.width && r.height && r.bottom > 0 && r.top < innerHeight)
                    vus.add(String(e.getAttribute('data-test-id')));
            }
            const combien = (sel: string) =>
                document.querySelectorAll(sel).length;
            return `${location.pathname}${location.search} ; grilles ${combien('app-grid-list')}, cartes ${combien('app-grid-list mat-card')} ; ${[...vus].slice(0, 25).join(' ')}`;
        })
        .catch((x) => phrase(x));
}

/** Après un raté : l'Accueil, puis ce qui mène au geste suivant ; hors du temps. */
async function remettre(page: Page, e: Quotidien): Promise<void> {
    const accueil = page.locator(ACCUEIL);
    if (!(await accueil.isVisible())) await page.goto('/');
    await accueil.tap({ timeout: 20_000 });
    await expect(page.locator('.rails-page')).toBeVisible({ timeout: 20_000 });
    await pause(1500);
    for (const sur of e.depuis ?? []) {
        await page.locator(sur).first().tap({ timeout: 20_000 });
        await pause(2500);
    }
}

async function unQuotidien(
    page: Page,
    e: Quotidien,
    mot: string
): Promise<Resultat> {
    const guet = guetDe(page);
    let ou = e.tape ? null : await guet.ou(e.sur, e.rang);
    if (!e.tape && !ou) {
        // Films et Séries s'ouvrent sur leur vitrine : on descend d'abord jusqu'aux affiches, hors du temps.
        await page
            .locator(e.sur)
            .first()
            .evaluate((x) => x.scrollIntoView({ block: 'center' }));
        await pause(1500);
        ou = await guet.ou(e.sur, e.rang);
    }
    if (!e.tape && !ou) return { erreur: `rien à toucher : ${e.sur}` };
    const refus = await guet.armer({ vu: e.vu, plein: e.plein });
    if (refus) return { erreur: refus };
    if (e.tape) await guet.taper({ sur: e.sur, texte: mot });
    else if (ou) {
        const cdp = await liaison(page);
        await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchStart',
            touchPoints: [ou],
        });
        await pause(POSE_MS);
        await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchEnd',
            touchPoints: [],
        });
    }
    return guet.fin();
}

const DIRECT = T('bottom-tab-live');
/** Combien de chaînes s'ouvrent dans la même page, chacune une autre tuile. */
const FOIS = 3;
/** « tour » : les onze gestes, trois fois, puis une chaîne ; « chaine » : les dessins d'avance finis, puis trois chaînes. */
const SUJET = process.env['SONDE_SUJET'] ?? 'tour';
/** Ce que la trace et le profil gardent après le doigt (ms). */
const DUREE = 650;

/** Les dessins d'avance que l'app a finis avant qu'on quitte l'Accueil ; sans celui du film, la « 1re » chaîne ne dit rien. */
let repetitions = '';

/** Compte les boîtes des dessins d'avance (`data-rehearsal`) posées sur la page. */
function compterLesRepetitions(): void {
    const w = window as unknown as {
        __dessins: string[];
        __boite: number;
    };
    w.__dessins = [];
    w.__boite = 0;
    const dessin = (n: Node) =>
        n instanceof HTMLElement && 'rehearsal' in n.dataset;
    addEventListener('DOMContentLoaded', () => {
        const vu = new MutationObserver((liste) => {
            for (const { addedNodes, removedNodes, target } of liste) {
                // La chaîne se pose à côté de `body` ; le film a sa taille à lui ; une page sinon.
                for (const n of addedNodes)
                    if (n instanceof HTMLElement && dessin(n))
                        w.__dessins.push(
                            target === document.documentElement
                                ? 'chaîne'
                                : n.style.width === '960px'
                                  ? 'film'
                                  : 'page'
                        );
                for (const n of [...addedNodes, ...removedNodes])
                    if (dessin(n)) w.__boite = performance.now();
            }
        });
        // Une boîte se pose dans `body`, ou à côté de lui.
        for (const ou of [document.body, document.documentElement])
            vu.observe(ou, { childList: true });
    });
}

async function auDirect(page: Page): Promise<void> {
    const finies = () =>
        page.evaluate(() => {
            const w = window as unknown as {
                __dessins: string[];
                __boite: number;
            };
            // Finis : le lecteur d'un film dessiné, et plus de boîte depuis huit secondes (l'app attend un moment calme cinq secondes au plus).
            return document.querySelector('[data-rehearsal]') ||
                !w.__dessins.includes('film') ||
                performance.now() - w.__boite < 8000
                ? ''
                : w.__dessins.join('+');
        });
    for (let i = 0; i < 40 && !(await finies()); i++) await pause(1000);
    repetitions = (await finies()) || 'pas finis';
    await page.locator(DIRECT).tap({ timeout: 20_000 });
    await pause(3000);
}

/** Arrêter la chaîne, hors du temps : ‹ (le petit lecteur), le toucher (ses boutons), ✕ ; puis un repos. */
async function fermer(page: Page): Promise<void> {
    await page
        .locator('[data-testid="live-player-phone-back"]')
        .evaluate((e) => (e as HTMLElement).click());
    const mini = page.locator('[data-testid="mini-player"]');
    await expect(mini).toBeVisible({ timeout: 20_000 });
    const croix = page.locator('[data-testid="mini-close"]');
    await expect(async () => {
        // ✕ touché, le petit lecteur peut partir avant que le clic le dise.
        if (!(await mini.count())) return;
        if (!(await croix.isVisible())) await mini.click({ timeout: 3000 });
        await croix.click({ timeout: 3000 });
    }).toPass({ timeout: 25_000 });
    await expect(page.locator('.video-player')).toHaveCount(0, {
        timeout: 20_000,
    });
    await pause(1500);
}

/** Où passe le temps de la 1re chaîne, puis de la 2e, sous le même outil et dans la même page. */
async function uneEtDeux(page: Page): Promise<void> {
    const lignes: Record<string, string[]> = {};
    const rates: string[] = [];
    const jouer = async (rang: number): Promise<Resultat> => {
        const r: Resultat = await unQuotidien(
            page,
            { ...CHAINE, rang },
            ''
        ).catch((x) => ({ erreur: phrase(x) }));
        if (r.erreur)
            rates.push(
                `chaîne ${rang + 1} : ${r.erreur} ; ${await ouEnEst(page)}`
            );
        await pause(900);
        return r;
    };
    try {
        await auDirect(page);
        const cdp = await liaison(page);
        for (const rang of [0, 1]) {
            const nom = `chaine-${rang + 1}`;
            let r: Resultat = {};
            const geste = async () => {
                r = await jouer(rang);
            };
            if (OUTIL === 'trace') {
                const t = await tracer(cdp, DUREE, 1, geste);
                lignes[nom] = [
                    `=== TRACE : ${t.compte}`,
                    ...t.sommes,
                    ...t.trous.slice(0, 18),
                    '--- au fil du temps',
                    ...t.lignes.slice(0, 45),
                ];
            } else
                lignes[nom] = await profiler(
                    cdp,
                    nom,
                    DUREE,
                    1,
                    BATI,
                    geste,
                    async () => undefined
                );
            lignes[nom].unshift(
                `${OUTIL} : ${repetitions} dessins d'avance finis ; contenu ${r['contenu']}, trou ${r['trou']}, reponse ${r['reponse']}`
            );
            if (rates.length) break;
            await fermer(page);
        }
    } finally {
        writeFileSync(join(SORTIE, 'lignes.json'), JSON.stringify(lignes));
    }
    expect(rates).toEqual([]);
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
    await page.addInitScript(guetDansLaPage, QUOI !== '');
    await page.addInitScript(compterLesRepetitions);
    await page.route(/^https:\/\//, (route) =>
        /picsum\.photos/.test(route.request().url())
            ? route.fulfill({ contentType: 'image/svg+xml', body: IMAGE })
            : route.abort()
    );
    await configureMockProviderBackend(page);
});

if (!SONDE || !SORTIE)
    test.skip('une mesure : f6-deux-<sorte>.e2e.ts la lance', () => undefined);
else
    test('les gestes de tous les jours', async ({ page, request }) => {
        test.setTimeout(600_000);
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
        await importFini(page);
        await page.locator(T('bottom-tab-home')).tap();
        await expect(page.locator('.rails-page')).toBeVisible();
        // Un mot d'un vrai titre du compte, un autre à chaque tour : ce que Hugo taperait.
        const films = (await (
            await request.get(
                `${MOCK_SERVER}/player_api.php?username=${COMPTE.username}&password=${COMPTE.password}&action=get_vod_streams`
            )
        ).json()) as Array<{ name: string }>;
        const mots = [
            ...new Set(
                films
                    .slice(-60)
                    .flatMap((f) => f.name.match(/[A-Za-z]{5,}/g) ?? [])
            ),
        ].slice(0, TOURS);
        expect(mots).toHaveLength(TOURS);
        // Le temps que l'app finisse ses avances.
        await pause(6000);
        await ralentir(page);

        if (QUOI) return uneEtDeux(page);
        const rates: string[] = [];
        const temps: Record<string, unknown>[] = [];
        let perdu = false;
        const debut = Date.now();
        const faire = async (e: Quotidien, tour: number) => {
            // Sept minutes de gestes au plus : le reste du passage tient dans sa limite.
            if (Date.now() - debut > 420_000) return;
            const r: Resultat = await (async () => {
                if (perdu) await remettre(page, e);
                return unQuotidien(page, e, mots[tour - 1] ?? '');
            })().catch((x) => ({ erreur: phrase(x) }));
            if (e.nom === 'recherche-ouvrir' && !r.erreur) {
                await pause(300);
                const ms = await page.evaluate(() =>
                    localStorage.getItem('phone-search:page-ms')
                );
                if (ms !== null) r['garde'] = Number(ms);
            }
            perdu = !!r.erreur;
            temps.push({
                ...r,
                geste: e.nom,
                tour,
                mode: MODE,
                repetitions,
                ...(r.erreur ? { la: await ouEnEst(page) } : {}),
            });
            if (r.erreur) {
                rates.push(`${e.nom}, tour ${tour} : ${r.erreur}`);
                await page
                    .screenshot({ path: join(SORTIE, `${e.nom}-${tour}.png`) })
                    .catch(() => undefined);
            }
            await pause(1200);
        };
        if (SUJET === 'chaine') {
            await auDirect(page);
            for (let tour = 1; tour <= FOIS; tour++) {
                await faire(
                    {
                        ...CHAINE,
                        nom: tour === 1 ? 'chaine-prete' : 'chaine-suivante',
                        rang: tour - 1,
                    },
                    tour
                );
                if (perdu) break;
                await fermer(page);
            }
        } else {
            // Un téléphone dont on se sert : la Recherche déjà ouverte deux fois, sous le frein, hors du temps. La 1re charge son code, la 2e se chronomètre (REGLE.md).
            for (let fois = 0; fois < 2; fois++) {
                await page.locator(LOUPE).first().tap({ timeout: 20_000 });
                await expect(
                    page.locator('app-search-results h2').first()
                ).toBeVisible({ timeout: 20_000 });
                await pause(1500);
                await page.locator(ACCUEIL).tap({ timeout: 20_000 });
                await expect(page.locator('.rails-page')).toBeVisible({
                    timeout: 20_000,
                });
                await pause(1500);
            }
            for (let tour = 1; tour <= TOURS; tour++)
                for (const e of TOUR) await faire(e, tour);
            // La chaîne part du Direct : on s'y met comme après un raté.
            perdu = true;
            await faire(CHAINE, 1);
        }
        const boucle = await vitesse(page);
        await ralentir(page, 1);
        const libre = await vitesse(page);
        writeFileSync(
            join(SORTIE, 'temps.json'),
            JSON.stringify({
                temps,
                frein: Math.round((boucle / libre) * 10) / 10,
                boucle: Math.round(boucle),
                libre: Math.round(libre),
            })
        );
        expect(rates).toEqual([]);
    });
