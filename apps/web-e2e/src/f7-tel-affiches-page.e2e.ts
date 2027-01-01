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
// LA 7, 1er janv. 2027 (5-TEL-TAPER-RECHERCHE-ATTENTE-F5) : tout ce qui précède vient de aurora-telephone-gestes-vitesse.e2e.ts, tel quel
// (faire.cjs). Ici, un titre tapé lettre à lettre dans la Recherche, au vrai clavier, avec autant de titres que dans son compte (153 983) :
// de la dernière lettre à la bonne réponse, ce qu'attend chaque lettre, et le plus long moment où l'image ne bouge plus.
// ---------------------------------------------------------------------------
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

const CHAMP = '#workspace-shell-search-input';
/** Autant de titres que dans son compte (`../tel/9.17`, la même fabrique). */
const COMBIEN = { movie: 107_942, series: 28_000, live: 18_041 };
/** Combien de mots, et le temps entre deux lettres : une frappe ordinaire, puis rapide. Le premier mot est compté à part. */
const FRAPPES = [250, 250, 150, 250, 150, 250, 150, 250];

type Titre = Record<string, unknown> & { name: string };

function makeLists({
    sizes,
    site,
}: {
    sizes: typeof COMBIEN;
    site: string;
}): Record<'movie' | 'series' | 'live', Titre[]> {
    let seed = 20261231;
    const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    const syllables = 'ba ri to mé lan so cré du vi nor pa lis ca ro tem ju fé gar mi lou ten sa bru ni cha el ver o pi ran'.split(' ');
    const words = Array.from({ length: 6000 }, () =>
        Array.from({ length: 2 + Math.floor(next() * 3) }, () => syllables[Math.floor(next() * syllables.length)]).join('')
    );
    // A few words are in many titles, most in a few.
    const word = () => words[Math.floor(words.length * next() ** 2.5)];
    const some = (count: number) => Array.from({ length: count }, word).join(' ');
    const title = () => some(1 + Math.floor(next() * 4)).replace(/^./, (first) => first.toUpperCase());
    const languages = ['FR', 'FR', 'EN', 'DE', 'ES', 'AR', 'IT', 'TR'];
    const named = () => languages[Math.floor(next() * 8)].replace(/^AR$/, () => (next() < 0.5 ? 'AR - فيلم' : 'AR')) + ' - ' + title() + ' (' + (1960 + Math.floor(next() * 66)) + ')';
    const picture = (at: number) => site + '/poster/t/p/w600_h900_best/' + (String(at) + 'kXqZbVnMtRwLpSdFgHjYcAeUiOo').slice(0, 27) + '.jpg';
    const rows = (count: number, one: (at: number) => Titre) => Array.from({ length: count }, (_, at) => one(at));
    return {
        movie: rows(sizes.movie, (at) => ({
            num: at + 1, name: named(), stream_type: 'movie', stream_id: 1_000_001 + at, stream_icon: picture(at),
            rating: String(((at * 7919) % 4351) / 435).slice(0, 5), rating_5based: 3.8, tmdb: String(100_000 + at), trailer: 'dQw4w9WgXcQ', added: String(1_700_000_000 - Math.floor(at / 9) * 60), is_adult: 0,
            category_id: String(201 + (at % 8)), category_ids: [201 + (at % 8)], container_extension: 'mkv', custom_sid: '', direct_source: '',
        })),
        series: rows(sizes.series, (at) => ({
            num: at + 1, name: named(), series_id: 3_000_001 + at, cover: picture(at), plot: some(60), cast: some(12), director: some(2),
            genre: 'Drame, Policier', releaseDate: '2020-01-01', last_modified: '1700000000', rating: '8', rating_5based: 4,
            backdrop_path: [picture(at)], youtube_trailer: 'dQw4w9WgXcQ', episode_run_time: '45', category_id: '301', category_ids: [301],
        })),
        live: rows(sizes.live, (at) => ({
            num: at + 1, name: named(), stream_type: 'live', stream_id: 2_000_001 + at, stream_icon: site + '/poster/logo/' + at + '.png', epg_channel_id: 'channel.' + at,
            added: '1700000000', is_adult: '0', category_id: '101', category_ids: [101], custom_sid: '', tv_archive: 0, direct_source: '',
            tv_archive_duration: 0,
        })),
    };
}

/** Ce que Hugo taperait : le début d'un vrai titre, coupé à une lettre qui change la réponse. */
function motsATaper(films: readonly Titre[]): string[] {
    const plier = (t: string) =>
        t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const plies = films.map((f) => plier(f.name));
    const combien = (mot: string) => {
        const cherche = plier(mot);
        return plies.reduce((n, t) => n + (t.includes(cherche) ? 1 : 0), 0);
    };
    const mots: string[] = [];
    for (let i = 500; mots.length < FRAPPES.length && i < films.length; i += 997) {
        const lu = /^(?:FR|EN|DE|ES|IT|TR) - (.+) \(\d+\)$/.exec(films[i].name);
        if (!lu || lu[1].length < 7) continue;
        for (let n = Math.min(10, lu[1].length); n >= 5; n--) {
            const mot = lu[1].slice(0, n);
            if (/\s.?$/.test(mot)) continue;
            const ici = combien(mot);
            if (ici > 0 && ici < combien(mot.slice(0, -1))) {
                mots.push(mot);
                break;
            }
        }
    }
    return mots;
}

interface Guet {
    armer: () => void;
    fin: (combien: number) => Promise<Resultat>;
}

/** Dans la page : chaque image regardée, de la première lettre à une seconde et demie sans rien de neuf ; et ce que Chromium dit de chaque touche. */
function guetDansLaPage(): void {
    const touches: {
        nom: string;
        debut: number;
        duree: number;
        attend: number;
        travail: number;
    }[] = [];
    const noms = new Set([
        'keydown',
        'keypress',
        'beforeinput',
        'input',
        'keyup',
    ]);
    new PerformanceObserver((liste) => {
        for (const e of liste.getEntries() as PerformanceEventTiming[])
            if (noms.has(e.name))
                touches.push({
                    nom: e.name,
                    debut: e.startTime,
                    duree: e.duration,
                    attend: e.processingStart - e.startTime,
                    travail: e.processingEnd - e.processingStart,
                });
    }).observe({
        type: 'event',
        durationThreshold: 16,
        buffered: false,
    } as PerformanceObserverInit);
    let lettres: number[] = [];
    addEventListener('input', (e) => lettres.push(e.timeStamp), {
        capture: true,
        passive: true,
    });
    const comptes = () =>
        [
            ...document.querySelectorAll('[data-test-id="search-phone-count"]'),
        ]
            .map((e) => e.textContent?.trim())
            .join(' ');
    const cartes = () =>
        document.querySelectorAll('app-search-results app-content-card').length;
    const attente = () =>
        !!document.querySelector('app-search-results .loading-state');
    /** Les nombres que l'écran montre : ceux des groupes commencés dans ses douze premières cartes (le reste vient sous l'écran). */
    const comptesVus = () => {
        let dessus = 0;
        const vus: string[] = [];
        for (const groupe of document.querySelectorAll('.search-phone-group')) {
            if (dessus >= 12) break;
            vus.push(
                groupe
                    .querySelector('[data-test-id="search-phone-count"]')
                    ?.textContent?.trim() ?? ''
            );
            dessus += groupe.querySelectorAll(
                'app-content-card, .search-phone-channel'
            ).length;
        }
        return vus.join(' ');
    };
    const reponse = () =>
        `${attente() ? 'ATTEND ' : ''}${comptesVus()} | ${[
            ...document.querySelectorAll(
                'app-search-results .results-grid app-content-card'
            ),
        ]
            .slice(0, 3)
            .map((e) => e.textContent?.trim().slice(0, 60))
            .join(' ; ')}`;
    // Les douze premières affiches, celles que l'écran montre : une carte sans image, ou pas encore là.
    const manque = () =>
        [
            ...document.querySelectorAll(
                'app-search-results .results-grid app-content-card'
            ),
        ]
            .slice(0, 12)
            .some((carte) => {
                const image =
                    carte.querySelector<HTMLImageElement>('img.poster');
                return !image?.complete || !image.naturalWidth;
            });
    let attendu: Promise<Record<string, unknown>> | null = null;
    let voulues = Infinity;
    (window as unknown as { __f7: unknown }).__f7 = {
        armer() {
            lettres = [];
            touches.length = 0;
            voulues = Infinity;
            const armeA = performance.now();
            attendu = new Promise((fin) => {
                let avant = 0;
                let vue = reponse();
                let change = 0;
                let sansAffiche = 0;
                let trou = 0;
                let images = 0;
                let suivies = 0;
                let plusDeCartes = 0;
                let dessinees = cartes();
                let suite = 0;
                const tour = (t: number) => {
                    const la = performance.now();
                    const derniere = lettres[lettres.length - 1] ?? 0;
                    if (lettres.length && avant)
                        trou = Math.max(trou, t - avant);
                    avant = t;
                    if (lettres.length && attente()) images++;
                    const neuve = reponse();
                    if (neuve !== vue) {
                        vue = neuve;
                        change = la;
                        if (lettres.length < voulues) suivies++;
                    }
                    const combien = cartes();
                    if (combien !== dessinees) {
                        dessinees = combien;
                        suite = la;
                        plusDeCartes = Math.max(plusDeCartes, combien);
                    }
                    if (lettres.length && manque()) sansAffiche = la;
                    const calme =
                        lettres.length >= voulues &&
                        la - Math.max(change, derniere, sansAffiche) > 1500;
                    if (!calme && la - armeA < 45_000)
                        return void requestAnimationFrame(tour);
                    const parLettre = lettres.map((debut, i) => {
                        const suivante = lettres[i + 1] ?? Infinity;
                        return Math.round(
                            Math.max(
                                0,
                                ...touches
                                    .filter(
                                        (x) =>
                                            x.debut >= debut - 25 &&
                                            x.debut < suivante - 25
                                    )
                                    .map((x) => x.duree)
                            )
                        );
                    });
                    // La touche la plus lente du mot : à quelle lettre, son nom, et ce qu'elle a attendu avant d'être servie.
                    const [lente] = touches
                        .filter((x) => x.debut >= (lettres[0] ?? 0) - 25)
                        .sort(
                            (a, b) => b.duree - a.duree || b.attend - a.attend
                        );
                    fin({
                        touche: lente
                            ? `${lettres.filter((l) => l - 25 <= lente.debut).length} ${lente.nom} ${lente.duree} (attend ${Math.round(lente.attend)}, travail ${Math.round(lente.travail)})`
                            : 'aucune',
                        ...(calme
                            ? {}
                            : {
                                  erreur: `jamais calme : ${lettres.length} lettres sur ${voulues}`,
                              }),
                        contenu: Math.round(change - derniere),
                        affiches: Math.round(
                            Math.max(change, sansAffiche) - derniere
                        ),
                        suite: Math.round(Math.max(change, suite) - derniere),
                        reponse: Math.max(0, ...parLettre),
                        trou: Math.round(trou),
                        attente: images,
                        suivies,
                        cartes: plusDeCartes,
                        ecart: Math.round(
                            (derniere - (lettres[0] ?? 0)) /
                                Math.max(1, lettres.length - 1)
                        ),
                        parLettre,
                        comptes: comptes(),
                    });
                };
                requestAnimationFrame(tour);
            });
        },
        fin(combien: number) {
            voulues = combien;
            return (
                attendu ?? Promise.resolve({ erreur: 'le guet n’est pas armé' })
            );
        },
    };
}

test.use({
    serviceWorkers: 'block',
    testIdAttribute: 'data-test-id',
    viewport: DEBOUT,
    hasTouch: true,
    isMobile: true,
});

if (!SONDE || !SORTIE)
    test.skip('une mesure : f7-tel-affiches.e2e.ts la lance', () => undefined);
else
    test('les affiches pendant la frappe', async ({ page, request }) => {
        test.setTimeout(440_000);
        mkdirSync(SORTIE, { recursive: true });
        const listes: Record<string, Buffer> = {};
        // Le poids d'une affiche de carte ; gardée par le navigateur, comme les vraies.
        const affiche = Buffer.from(
            IMAGE.replace('<rect', `<!--${'x'.repeat(25_000)}--><rect`)
        );
        const serveur = createServer((demande, reponse) => {
            const { pathname, searchParams } = new URL(
                demande.url ?? '/',
                'http://localhost'
            );
            reponse.setHeader('access-control-allow-origin', '*');
            const liste = listes[searchParams.get('action') ?? ''];
            if (pathname === '/liste' && liste) {
                reponse.setHeader('content-type', 'application/json');
                reponse.end(liste);
            } else {
                reponse.setHeader('content-type', 'image/svg+xml');
                reponse.setHeader('cache-control', 'max-age=3600');
                reponse.end(affiche);
            }
        });
        await new Promise<void>((pret) =>
            serveur.listen(0, 'localhost', () => pret())
        );
        const site = `http://localhost:${(serveur.address() as AddressInfo).port}`;
        const titres = makeLists({ sizes: COMBIEN, site });
        const categories = (premier: number, combien: number) =>
            Array.from({ length: combien }, (_, i) => ({
                category_id: String(premier + i),
                category_name: `Catégorie ${i + 1}`,
                parent_id: 0,
            }));
        const poser = (action: string, payload: unknown) =>
            (listes[action] = Buffer.from(JSON.stringify({ payload, action })));
        poser('get_vod_streams', titres.movie);
        poser('get_series', titres.series);
        poser('get_live_streams', titres.live);
        poser('get_vod_categories', categories(201, 8));
        poser('get_series_categories', categories(301, 1));
        poser('get_live_categories', categories(101, 1));
        const mots = motsATaper(titres.movie);
        expect(mots).toHaveLength(FRAPPES.length);

        await page.addInitScript(guetDansLaPage);
        await page.route(/^https:\/\//, (route) => route.abort());
        await configureMockProviderBackend(page);
        await request.post(
            `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
        );
        await page.goto('/');
        await interceptXtreamRequests(page);
        let demandees = 0;
        await page.route('**/localhost:3000/xtream**', (route) => {
            const demande = new URL(route.request().url()).searchParams;
            const action = demande.get('action') ?? '';
            if (!listes[action]) return route.fallback();
            if (demande.get('category_id')) return route.abort();
            demandees++;
            return route.continue({ url: `${site}/liste?action=${action}` });
        });
        await addXtreamPortal(page, COMPTE);
        await expect(page.locator(TOUTES)).toBeVisible({ timeout: 120_000 });
        await importFini(page);
        // Le temps que l'app finisse ses avances : les noms pliés d'abord.
        await pause(10_000);
        expect(demandees, 'les six listes de ce compte').toBeGreaterThan(5);

        await page.evaluate(() =>
            document
                .querySelector<HTMLElement>('.app-rail .search-loupe')
                ?.click()
        );
        const champ = page.locator(CHAMP);
        await expect(champ).toBeVisible({ timeout: 20_000 });
        await pause(3000);
        // Une route de Playwright éteint la mémoire du navigateur : plus aucune ; le monde d'une 4G, et rien d'autre que nos affiches.
        await page.unrouteAll({ behavior: 'ignoreErrors' });
        const lien = await liaison(page);
        await lien.send('Network.enable');
        await lien.send('Network.setBlockedURLs', {
            urls: ['https://*', '*://localhost:3000/*'],
        });
        await lien.send('Network.emulateNetworkConditions', {
            offline: false,
            latency: 60,
            downloadThroughput: 2_500_000,
            uploadThroughput: 1_250_000,
        });
        const images = new Set<string>();
        const lu = { demandees: 0, finies: 0, coupees: 0, gardees: 0, ko: 0 };
        lien.on('Network.requestWillBeSent', (e) => {
            if (e.type !== 'Image') return;
            images.add(e.requestId);
            lu.demandees++;
        });
        lien.on('Network.requestServedFromCache', (e) => {
            if (images.has(e.requestId)) lu.gardees++;
        });
        lien.on('Network.dataReceived', (e) => {
            if (images.has(e.requestId)) lu.ko += e.dataLength / 1000;
        });
        lien.on('Network.loadingFinished', (e) => {
            if (images.has(e.requestId)) lu.finies++;
        });
        lien.on('Network.loadingFailed', (e) => {
            if (images.has(e.requestId)) lu.coupees++;
        });
        await ralentir(page);

        const rates: string[] = [];
        const temps: Record<string, unknown>[] = [];
        for (const [rang, rythme] of FRAPPES.entries()) {
            const mot = mots[rang];
            Object.assign(lu, {
                demandees: 0,
                finies: 0,
                coupees: 0,
                gardees: 0,
                ko: 0,
            });
            const r: Resultat = await (async () => {
                await champ.focus();
                await page.evaluate(() =>
                    (window as unknown as { __f7: Guet }).__f7.armer()
                );
                await pause(200);
                // Jamais attendue : une page figée ne ralentit pas le doigt.
                const envois: Promise<void>[] = [];
                for (const lettre of mot) {
                    envois.push(page.keyboard.type(lettre));
                    await pause(rythme);
                }
                await Promise.all(envois);
                return page.evaluate(
                    (combien) =>
                        (window as unknown as { __f7: Guet }).__f7.fin(combien),
                    mot.length
                );
            })().catch((x) => ({ erreur: phrase(x) }));
            temps.push({
                ...r,
                ...lu,
                ko: Math.round(lu.ko),
                geste: 'affiches',
                mot,
                rythme,
                rang: rang + 1,
                ...(r.erreur ? { la: page.url() } : {}),
            });
            if (r.erreur) {
                rates.push(`${mot} : ${r.erreur}`);
                await page
                    .screenshot({ path: join(SORTIE, `${rang}.png`) })
                    .catch(() => undefined);
            }
            await champ.fill('');
            await pause(2000);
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
        serveur.closeAllConnections();
        serveur.close();
        expect(rates).toEqual([]);
    });
