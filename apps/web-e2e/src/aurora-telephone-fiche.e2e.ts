import type { Locator, Page } from '@playwright/test';
import { pictureForCase } from './case-picture.helpers';
import { expect, test } from './fixtures';
import { setSwitch } from './e2e-helpers';
import { configureMockProviderBackend } from './provider-target-route';
import { waitForSheetHeadSettled } from './sheet-head.helpers';
import {
    donnerHeure,
    HEURE,
    paysage,
    photoHeure,
    servirPaysages,
} from './telephone-heure.fixture';
import { filmsGardes, importFini } from './telephone-import.fixture';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * Les maquettes du téléphone, la fiche d'un film (T-FICHE, 3R-TEL-FICHE-FILM) :
 * sur un téléphone tenu debout, l'affiche revient à 100 px, à gauche du titre,
 * puis les boutons en grille, « Lire » sur toute la largeur ; sur le PC, la
 * tête de la fiche ne change pas (Hugo, 7 déc. 2026 à 19:53, #2170 : « fait
 * les autres ecrans de telephone »).
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium --grep @telephone`.
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'marketing', password: 'marketing' };
const TELEPHONE = { width: 390, height: 844 };

async function boite(locator: Locator) {
    const b = await locator.boundingBox();
    if (!b) throw new Error('élément sans boîte');
    return b;
}

/** Le compte ajouté ; rend son adresse, sans la page. */
async function ajouterCompte(page: Page, name?: string): Promise<string> {
    await addXtreamPortal(page, { ...COMPTE, name });
    return page.url().replace(/\/vod.*$/, '');
}

/** L'app en français, puis la fiche du 1er film (ou de la 1re série). */
async function ouvrirFiche(
    page: Page,
    base: string,
    liste: 'vod' | 'series' = 'vod'
): Promise<Locator> {
    await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
    await page.goto(`${base}/${liste}`);
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    const carte = page.locator('app-grid-list mat-card').first();
    await expect(carte).toBeVisible({ timeout: 20_000 });
    await carte.click();
    await page.waitForURL(new RegExp(`/${liste}/[^/]+/[^/]+`), {
        timeout: 15_000,
    });
    const tete = page.locator(
        'app-content-hero .hero__content:not(.hero__content--skeleton):not(.hero__error)'
    );
    await expect(tete.locator('.details__title')).toBeVisible({
        timeout: 20_000,
    });
    return tete;
}

/**
 * Tout ce qui glisse ou apparaît dans la page a fini (les boucles, comme une
 * roue d'attente, laissées de côté), deux images plus tard.
 */
async function toutPose(page: Page): Promise<void> {
    await page.evaluate(async () => {
        await Promise.all(
            document
                .getAnimations()
                .filter(
                    (animation) =>
                        animation.effect?.getTiming().iterations !== Infinity
                )
                .map((animation) => animation.finished.catch(() => undefined))
        );
        await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve))
        );
    });
}

/**
 * La barre du haut et ses ronds visibles (3R-TEL-ENTETE-2-F5) : sa hauteur,
 * son fond et son flou, son dégradé (`::before`) ; chaque rond, son fond, son
 * trait et son flou.
 */
async function barre(page: Page) {
    const rail = page.locator('aside.app-rail');
    await expect(rail).toBeVisible();
    return rail.evaluate((r) => {
        const s = getComputedStyle(r);
        const a = getComputedStyle(r, '::before');
        return {
            haut: Math.round(r.getBoundingClientRect().height),
            vitrine: r.classList.contains('is-over-showcase'),
            voile: r.classList.contains('is-over-content'),
            fond: s.backgroundColor,
            flou: s.backdropFilter,
            degrade: {
                opacite: a.opacity,
                bas: a.bottom,
                image: a.backgroundImage,
            },
            ronds: Array.from(
                r.querySelectorAll<HTMLElement>('.bar-round, .header-back')
            )
                .filter((rond) => rond.offsetParent !== null)
                .map((rond) => {
                    const c = getComputedStyle(rond);
                    return {
                        nom: rond.getAttribute('aria-label'),
                        fond: c.backgroundColor,
                        trait: c.borderTopColor,
                        flou: c.backdropFilter,
                    };
                }),
        };
    });
}

/** Le gris le plus foncé des maquettes (`--texte-3`, #6f6f7d). */
const GRIS_FONCE = 'rgb(111, 111, 125)';
/** Des films du même compte, que TMDB recommande pour le 1er (Black Harbor). */
const SIMILAIRES = [
    'Crimson Skylark',
    'The Voltage Guard',
    'Midnight Mantle',
    'Quantum Comet',
];
const DISTRIBUTION = [
    'Mara Venn',
    'Elias Shore',
    'Tomas Bell',
    'Ines Calder',
    'Rafe Ondine',
];
const IMAGE = paysage(500, 750, 220);

/**
 * Un faux TMDB : la fiche du 1er film (Black Harbor, 2026), sa distribution
 * (la 1re personne avec sa photo) et ses recommandations, des films du compte.
 */
async function servirTmdb(page: Page): Promise<void> {
    await page.route('https://image.tmdb.org/**', (route) =>
        route.fulfill({ contentType: 'image/svg+xml', body: IMAGE })
    );
    await page.route('https://api.themoviedb.org/**', (route) => {
        const chemin = new URL(route.request().url()).pathname;
        if (chemin.includes('/search/'))
            return route.fulfill({ json: { results: [] } });
        if (chemin.includes('/person/'))
            return route.fulfill({ json: { id: 1, name: 'Person' } });
        return route.fulfill({
            json: {
                id: Number(chemin.split('/').pop()) || 1,
                title: 'Black Harbor',
                original_title: 'Black Harbor',
                release_date: '2026-04-18',
                credits: {
                    cast: DISTRIBUTION.map((name, order) => ({
                        id: 7000 + order,
                        name,
                        character: `Rôle ${order + 1}`,
                        order,
                        profile_path: order === 0 ? '/photo.jpg' : null,
                    })),
                    crew: [{ id: 6999, name: 'Nadia Rook', job: 'Director' }],
                },
                recommendations: {
                    results: SIMILAIRES.map((title, index) => ({
                        id: 8000 + index,
                        title,
                        original_title: title,
                        poster_path: '/affiche.jpg',
                    })),
                },
            },
        });
    });
}

/**
 * TMDB allumé dans les Réglages (sur la largeur du PC), puis l'app en
 * français par les Réglages — enregistrés, ils gardent leur langue et
 * l'emportent sur celle du démarrage —, puis le téléphone. L'app repasse
 * d'abord en anglais : une fiche ouverte avant l'a mise en français, et ce
 * bouton se cherche par son nom.
 */
async function activerTmdb(page: Page): Promise<void> {
    await page.evaluate((cle) => localStorage.setItem(cle, 'en'), LANGUE);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/workspace/settings/tmdb');
    await setSwitch(
        page.locator('[data-test-id="tmdb-enabled"] [role="switch"]'),
        true
    );
    await page.locator('[data-test-id="tmdb-api-key"]').fill('fixture-key');
    const enregistrer = page.getByRole('button', { name: 'Save changes' });
    await enregistrer.click();
    await expect(enregistrer).toBeHidden();
    await page.goto('/workspace/settings/general');
    await page.locator('[data-test-id="select-language"]').click();
    await page.locator('mat-option[data-test-id="fr"]').click();
    await enregistrer.click();
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    await page.setViewportSize(TELEPHONE);
}

/** Ce que l'essai change d'une réponse de `get_series_info`. */
interface Serie {
    episodes?: Record<string, Record<string, unknown>[]>;
    seasons?: Array<{ season_number?: number | string }>;
}

/**
 * La réponse du fournisseur à une demande, changée par l'essai (comme
 * `rewriteSeriesEpisodesToMp4`, posée après `interceptXtreamRequests`, elle
 * passe avant lui ; posée deux fois, la dernière seule répond).
 */
async function changerLaReponse<T>(
    page: Page,
    action: string,
    changer: (reponse: T) => void
): Promise<void> {
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const original = new URL(route.request().url());
        if (original.searchParams.get('action') !== action) {
            await route.fallback();
            return;
        }
        const mockUrl = new URL(`${MOCK_SERVER}/xtream`);
        original.searchParams.forEach((value, key) => {
            if (key !== 'targetId') mockUrl.searchParams.set(key, value);
        });
        const response = await route.fetch({ url: mockUrl.toString() });
        const body = (await response.json()) as { payload: T };
        changer(body.payload);
        await route.fulfill({ response, json: body });
    });
}

async function changerLaSerie(
    page: Page,
    changer: (serie: Serie) => void
): Promise<void> {
    await changerLaReponse(page, 'get_series_info', changer);
}

/** Loin des numéros du faux fournisseur : celui d'une copie en 4K. */
const COPIE_4K = 9_000_000;

/** Chaque film listé une seconde fois, en 4K ; sa fiche est celle du film. */
async function ajouterLes4K(page: Page): Promise<void> {
    await changerLaReponse<
        Array<{ stream_id: number; name: string; added?: string }>
    >(page, 'get_vod_streams', (films) => {
        films.push(
            ...films.map((film) => ({
                ...film,
                stream_id: film.stream_id + COPIE_4K,
                name: `${film.name} 4K`,
                // La plus ancienne : la 1re carte reste celle du film.
                added: '1',
            }))
        );
    });
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const demande = new URL(route.request().url());
        const film = Number(demande.searchParams.get('vod_id'));
        if (film < COPIE_4K) {
            await route.fallback();
            return;
        }
        demande.searchParams.set('vod_id', String(film - COPIE_4K));
        await route.fallback({ url: demande.toString() });
    });
}

/** Réduite à sa 1re saison : une série d'une seule saison. */
async function uneSeuleSaison(page: Page): Promise<void> {
    await changerLaSerie(page, (serie) => {
        const episodes = serie.episodes ?? {};
        const premiere = Object.keys(episodes)[0];
        serie.episodes = { [premiere]: episodes[premiere] };
        if (Array.isArray(serie.seasons)) {
            serie.seasons = serie.seasons.filter(
                (saison) => String(saison.season_number) === premiere
            );
        }
    });
}

/** Sa 1re saison portée à `nombre` épisodes, ses autres saisons gardées. */
async function uneLongueSaison(page: Page, nombre: number): Promise<void> {
    await changerLaSerie(page, (serie) => {
        const episodes = serie.episodes ?? {};
        const premiere = Object.keys(episodes)[0];
        const modeles = episodes[premiere];
        serie.episodes = {
            ...episodes,
            [premiere]: Array.from({ length: nombre }, (_, rang) => ({
                ...modeles[rang % modeles.length],
                id: String(9_100_001 + rang),
                episode_num: rang + 1,
                title: `Épisode ${rang + 1}`,
            })),
        };
    });
}

/**
 * 3R-TEL-ENTETE-2-F5 : l'en-tête posé sur l'image (fiche-film.html et
 * fiche-serie.html, `.entete.sur-image` : appareils.css:146-152 et 170) —
 * l'image de la fiche dès le haut de l'écran, 280 px ; la barre transparente,
 * le dégradé de la maquette sur sa hauteur, ses ronds en verre ; la tête à sa
 * place d'avant (l'affiche à 168 px). Défilée : sur l'image, la barre reste
 * transparente ; l'affiche arrivée sous elle, la barre prend son voile et ses
 * ronds leur fond (C468) ; revenue en haut, transparente.
 */
async function barreSurLImage(page: Page, tete: Locator): Promise<void> {
    await waitForSheetHeadSettled(page);
    await toutPose(page);
    await expect(page.locator('.workspace-shell')).toHaveClass(
        /sheet-under-bar/
    );
    const image = await boite(page.locator('app-content-hero .hero__backdrop'));
    expect([Math.round(image.y), Math.round(image.height)]).toEqual([0, 280]);
    expect(Math.round((await boite(tete.locator('.poster'))).y)).toBe(168);

    const VERRE = {
        fond: 'rgba(12, 12, 18, 0.55)',
        trait: 'rgba(255, 255, 255, 0.2)',
        flou: 'blur(8px)',
    };
    const PLEIN = {
        fond: 'rgb(22, 22, 31)',
        trait: 'rgb(42, 42, 54)',
        flou: 'none',
    };
    const surImage = {
        haut: 56,
        vitrine: true,
        fond: 'rgba(0, 0, 0, 0)',
        flou: 'none',
        degrade: {
            opacite: '1',
            bas: '0px',
            image: 'linear-gradient(rgba(0, 0, 0, 0.55), rgba(0, 0, 0, 0))',
        },
    };
    const ronds = (etat: typeof VERRE) =>
        ['Retour', 'Rechercher', 'Ouvrir les réglages'].map((n) => ({
            nom: n,
            ...etat,
        }));

    // En haut : sur l'image, sans voile.
    await expect
        .poll(() => barre(page))
        .toEqual({ ...surImage, voile: false, ronds: ronds(VERRE) });

    // Un peu défilée : l'image seule passe sous la barre.
    const coquille = page.locator('app-portal-detail-shell');
    await coquille.evaluate((c) => c.scrollTo({ top: 60 }));
    await expect
        .poll(() => barre(page))
        .toEqual({ ...surImage, voile: true, ronds: ronds(VERRE) });

    // L'affiche passée sous la barre : son voile, ses ronds pleins.
    await coquille.evaluate((c) => c.scrollTo({ top: 140 }));
    await expect
        .poll(async () => {
            const b = await barre(page);
            return {
                vitrine: b.vitrine,
                voile: b.voile,
                fond: b.fond !== 'rgba(0, 0, 0, 0)',
                flou: b.flou,
                ronds: b.ronds,
            };
        })
        .toEqual({
            vitrine: false,
            voile: true,
            fond: true,
            flou: 'blur(18px)',
            ronds: ronds(PLEIN),
        });

    // Revenue en haut : sur l'image, transparente.
    await coquille.evaluate((c) => c.scrollTo({ top: 0 }));
    await expect
        .poll(() => barre(page))
        .toEqual({ ...surImage, voile: false, ronds: ronds(VERRE) });

    // L'heure du téléphone au-dessus (l'app mobile, 6.7) : l'image monte
    // derrière elle, la barre et l'affiche descendent d'autant ; le voile
    // vient toujours quand l'affiche arrive sous la barre.
    await donnerHeure(page);
    const imageEtAffiche = async () => {
        const i = await boite(page.locator('app-content-hero .hero__backdrop'));
        const a = await boite(tete.locator('.poster'));
        return [i.y, i.height, a.y].map(Math.round);
    };
    await expect.poll(imageEtAffiche).toEqual([0, 280 + HEURE, 168 + HEURE]);
    await expect.poll(async () => (await barre(page)).haut).toBe(56 + HEURE);
    await photoHeure(page, page.url().includes('/series') ? 'serie' : 'film');
    for (const [top, vitrine] of [
        [100, true],
        [140, false],
        [0, true],
    ] as const) {
        await coquille.evaluate((c, haut) => c.scrollTo({ top: haut }), top);
        await expect
            .poll(async () => (await barre(page)).vitrine)
            .toBe(vitrine);
    }
    await donnerHeure(page, 0);
    await expect.poll(imageEtAffiche).toEqual([0, 280, 168]);
}

/** La file du téléphone (`phone.js`, 6.3) : un film à la fois, qui vient à 40 %. */
function fileDuTelephone(): void {
    const cle = 'essai-file-du-telephone';
    const suivent = new Set<() => void>();
    const lue = (): object[] => JSON.parse(sessionStorage.getItem(cle) ?? '[]');
    const dire = (file: object[]) => {
        sessionStorage.setItem(cle, JSON.stringify(file));
        suivent.forEach((suit) => suit());
    };
    Object.assign(window, {
        AuroraPhone: {
            tell: () => undefined,
            network: {
                state: 'internet',
                counted: false,
                abroad: false,
                saving: false,
                waits: false,
            },
            downloads: {
                downloadsGetList: async () => lue(),
                downloadsGetDefaultFolder: async () => 'phone',
                downloadsDiskSpace: async () => ({
                    freeBytes: 6 * 1024 ** 3,
                    ready: [],
                }),
                downloadsWatches: async () => undefined,
                downloadsStart: async (film: object) => {
                    dire([
                        {
                            id: 1,
                            ...film,
                            status: 'downloading',
                            bytesDownloaded: 400_000_000,
                            totalBytes: 1_000_000_000,
                            fileAvailability: 'available',
                            filePath: '1/film.mkv',
                        },
                    ]);
                    return { id: 1, success: true };
                },
                onDownloadsUpdate: (suit: () => void) => {
                    suivent.add(suit);
                    return () => suivent.delete(suit);
                },
            },
        },
        filmArrive: () =>
            dire(
                lue().map((film) => ({
                    ...film,
                    status: 'completed',
                    bytesDownloaded: 1_000_000_000,
                }))
            ),
    });
}

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

test.beforeEach(async ({ page, request }) => {
    await request.post(
        `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
    );
    await page.route(/^https:\/\//, (route) => route.abort());
    await configureMockProviderBackend(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

test.describe('@telephone la fiche au téléphone tenu debout', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: TELEPHONE, hasTouch: true, isMobile: true });

    test('un film : la tête, la barre posée sur l’image, puis, TMDB allumé, « Titres similaires » et la distribution', async ({
        page,
    }, testInfo) => {
        test.setTimeout(120_000);
        await servirPaysages(page);
        const base = await ajouterCompte(page);
        const fiche = await ouvrirFiche(page, base);

        await test.step('l’affiche à gauche du titre, « Lire » sur toute la largeur, les autres boutons en dessous', async () => {
            const tete = fiche;

            // L'affiche revenue, 100 px, à gauche du titre.
            const affiche = await boite(tete.locator('.poster'));
            const titre = await boite(tete.locator('.details__title'));
            expect(Math.round(affiche.width)).toBe(100);
            expect(affiche.x + affiche.width).toBeLessThanOrEqual(titre.x);

            // Les boutons en grille ; le 1er (« Lire ») sur toute la largeur, les
            // suivants sous lui.
            const boutons = tete.locator('.action-buttons');
            await expect(boutons).toHaveCSS('display', 'grid');
            const rangee = await boite(boutons);
            const premier = await boite(boutons.locator('> *').first());
            expect(Math.abs(premier.width - rangee.width)).toBeLessThan(2);
            const second = boutons.locator('> *').nth(1);
            if ((await second.count()) > 0) {
                const deux = await boite(second);
                expect(deux.y).toBeGreaterThanOrEqual(
                    premier.y + premier.height
                );
            }

            // Rien ne dépasse de l'écran sur le côté.
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth)
            ).toBeLessThanOrEqual(TELEPHONE.width);

            // App mobile, 3.57 (Hugo, 23 déc. 2026 à 13:46 : « si on peut
            // avoir un bouton bande annonce oui ») : sur chaque fiche, même
            // quand le film n'en a pas (YouTube la cherche) ; un rond de plus,
            // sur la ligne de « Favoris ».
            await waitForSheetHeadSettled(page);
            await pictureForCase(page, 'mobile-357-film');
            const annonce = boutons.locator('[data-testid="vod-trailer"]');
            await expect(annonce).toBeVisible();
            await expect(annonce).toHaveText(/^\s*Bande-annonce\s*$/);
            const favori = boutons.locator(
                '[data-testid="vod-favorite-toggle"]'
            );
            expect(Math.round((await boite(annonce)).y)).toBe(
                Math.round((await boite(favori)).y)
            );
        });

        // App mobile, 3.41 (Hugo, 23 déc. 2026 à 02:54 : « Quand je clique sur
        // les acteurs, ça fait rien ») : sans TMDB, le fournisseur ne donne que
        // des noms, qui ne mènent nulle part. Des mots, plus de rond à toucher.
        await test.step('sans TMDB, la distribution n’est que des noms, sans rond à toucher', async () => {
            await waitForSheetHeadSettled(page);
            const coquille = page.locator('app-portal-detail-shell');
            await coquille.evaluate((el) => (el.scrollTop = el.scrollHeight));
            const noms = page
                .getByTestId('detail-cast-crew')
                .locator('.person');
            await expect(noms.first()).toBeInViewport();
            await pictureForCase(page, 'mobile-341-noms-seuls');
            await expect(
                noms.locator('.person__avatar').filter({ visible: true })
            ).toHaveCount(0);
            await coquille.evaluate((el) => (el.scrollTop = 0));
        });

        await test.step('la barre posée sur l’image, transparente, ses ronds en verre, voilée quand l’affiche passe dessous', async () => {
            await barreSurLImage(page, fiche);
        });

        // App mobile, 3.37 (Hugo, 23 déc. 2026, son téléphone : « En haut, ça
        // se chevauche ») : ouverte depuis Favoris, la fiche gardait au-dessus
        // d'elle « Favoris | Historique », sous Retour, la loupe et les
        // réglages, et son image commençait plus bas.
        await test.step('la même fiche ouverte depuis Favoris : la barre sur son image, sans « Favoris | Historique » ; Retour les ramène', async () => {
            const etoile = fiche.locator('[data-testid="vod-favorite-toggle"]');
            await etoile.tap();
            await expect(etoile).toHaveAttribute('aria-pressed', 'true');
            await page.goto('/workspace/global-favorites');
            const bascule = page.locator('nav.collection-switch');
            const carte = page
                .locator('.fav-family__covers app-content-card')
                .first();
            await expect(carte).toBeVisible({ timeout: 20_000 });
            await expect(bascule).toBeVisible();

            await carte.tap();
            const ouverte = page.locator(
                'app-content-hero .hero__content:not(.hero__content--skeleton):not(.hero__error)'
            );
            await expect(ouverte.locator('.details__title')).toBeVisible({
                timeout: 20_000,
            });
            await waitForSheetHeadSettled(page);
            await pictureForCase(page, 'mobile-337-fiche-depuis-favoris');
            await expect(bascule).toHaveCount(0);
            await barreSurLImage(page, ouverte);

            await page.getByTestId('workspace-header-back').tap();
            await expect(carte).toBeVisible();
            await expect(bascule).toBeVisible();
        });

        // 3R-TEL-FICHE-FILM-F5 : sous la tête, comme la maquette (fiche-film.html,
        // `.rangee`, `.rang`, `.personne`, `.credits`) — la page sur la marge de
        // 16 px, « Titres similaires » et « Distribution et équipe » 24 px sous
        // les boutons et 24 px l'une sous l'autre, leur titre 18 px gras et leur
        // compte 15 px gris foncé, sans flèches, les cartes 12 px l'une de l'autre
        // jusqu'aux bords de l'écran, les affiches 112 px, les personnes 88 px et
        // leur photo ronde 76 px ; l'année en gris foncé demi-gras ; les crédits à
        // 4 px, « Réalisation : » et « Avec : » en gris foncé.
        await test.step('sous la tête : « Titres similaires » et la distribution comme la maquette, l’année et les crédits en gris foncé', async () => {
            await servirTmdb(page);
            await activerTmdb(page);
            const tete = await ouvrirFiche(page, base);
            const similaires = page.getByTestId('tmdb-similar');
            const distribution = page.getByTestId('detail-cast-crew');
            await expect(similaires.locator('.similar-card')).toHaveCount(
                SIMILAIRES.length,
                { timeout: 20_000 }
            );
            await expect(distribution.locator('.person')).toHaveCount(
                DISTRIBUTION.length + 1
            );
            // Les boîtes se lisent une fois la tête posée et tout ce qui glisse
            // arrêté (une boîte lue en chemin est fausse de quelques pixels).
            await waitForSheetHeadSettled(page);
            await toutPose(page);

            // L'année : le gris foncé de la maquette, demi-gras.
            const annee = tete.getByTestId('detail-year');
            await expect(annee).toHaveCSS('color', GRIS_FONCE);
            await expect(annee).toHaveCSS('font-weight', '600');

            // Les crédits : 4 px entre les deux lignes, leurs mots en gris foncé.
            const realisation = await boite(
                tete.getByTestId('detail-credits-director')
            );
            const avec = await boite(tete.getByTestId('detail-credits-cast'));
            expect(
                Math.round(avec.y - (realisation.y + realisation.height))
            ).toBe(4);
            await expect(tete.locator('.credits__label').first()).toHaveCSS(
                'color',
                GRIS_FONCE
            );

            // Les deux rangées, 24 px sous la tête (ses boutons, ou la note
            // Kinopoisk qui les suit quand le fournisseur la donne), puis 24 px
            // (et les 2 px sous les cartes) l'une sous l'autre ; leur titre au
            // bord de la tête.
            const meta = tete.locator('.details__meta');
            const fin = await boite(
                (await meta.isVisible())
                    ? meta
                    : tete.locator('.action-buttons')
            );
            const affiche = await boite(tete.locator('.poster'));
            const rangee1 = await boite(similaires);
            const rangee2 = await boite(distribution);
            expect(Math.round(rangee1.y - (fin.y + fin.height))).toBe(24);
            expect(Math.round(rangee2.y - (rangee1.y + rangee1.height))).toBe(
                24
            );
            for (const rangee of [similaires, distribution]) {
                const titre = rangee.locator('.section-header__title');
                await expect(titre).toHaveCSS('font-size', '18px');
                await expect(titre).toHaveCSS('font-weight', '700');
                expect(Math.round((await boite(titre)).x)).toBe(
                    Math.round(affiche.x)
                );
                // Aucune flèche à toucher (la rangée déborde : au PC, elle les
                // aurait).
                await expect(rangee.locator('.rail__arrows')).toBeHidden();
                // Les cartes jusqu'aux bords de l'écran, la 1re sur la marge,
                // 12 px entre elles.
                const defile = await boite(rangee.locator('.rail__scroller'));
                expect(Math.round(defile.x)).toBe(0);
                expect(Math.round(defile.width)).toBe(TELEPHONE.width);
                const cartes = rangee.locator('.rail__scroller > *');
                const une = await boite(cartes.nth(0));
                const deux = await boite(cartes.nth(1));
                expect(Math.round(une.x)).toBe(Math.round(affiche.x));
                expect(Math.round(deux.x - (une.x + une.width))).toBe(12);
            }
            const compte = distribution.locator('.section-header__count');
            await expect(compte).toHaveCSS('font-size', '15px');
            await expect(compte).toHaveCSS('color', GRIS_FONCE);
            const titre2 = await boite(
                distribution.locator('.section-header__title')
            );
            expect(
                Math.round((await boite(compte)).x - (titre2.x + titre2.width))
            ).toBe(6);

            // « Titres similaires » : des affiches de 112 px, la langue en bas à
            // droite (C265 a, 4-C265A).
            const carte = similaires.locator('.similar-card').first();
            expect(
                Math.round(
                    (await boite(carte.locator('.similar-card__poster'))).width
                )
            ).toBe(112);

            // La distribution : 88 px par personne, la photo ronde 76 px, 6 px
            // au-dessus du nom (13 px demi-gras), le rôle 12 px gris foncé.
            const personne = distribution.locator('.person').first();
            expect(Math.round((await boite(personne)).width)).toBe(88);
            const photo = await boite(personne.locator('.person__avatar'));
            expect(Math.round(photo.width)).toBe(76);
            expect(Math.round(photo.height)).toBe(76);
            const nom = personne.locator('.person__name');
            await expect(nom).toHaveCSS('font-size', '13px');
            await expect(nom).toHaveCSS('font-weight', '600');
            expect(
                Math.round((await boite(nom)).y - (photo.y + photo.height))
            ).toBe(6);
            const role = personne.locator('.person__role');
            await expect(role).toHaveCSS('font-size', '12px');
            await expect(role).toHaveCSS('color', GRIS_FONCE);

            // App mobile, 3.31 et 3.41 (Hugo, 23 déc. 2026 à 02:54 : « Quand je
            // clique sur les acteurs, ça fait rien ») : toucher un nom, sur la
            // tête, descend à la distribution.
            const coquille = page.locator('app-portal-detail-shell');
            await coquille.evaluate((el) => (el.scrollTop = 0));
            const depart = (await boite(distribution)).y;
            await tete
                .getByTestId('detail-credits-cast')
                .tap({ position: { x: 70, y: 8 } });
            await expect
                .poll(async () => (await boite(distribution)).y)
                .toBeLessThan(depart - 40);
            await expect(distribution).toBeInViewport();

            // Rien ne dépasse de l'écran sur le côté.
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth)
            ).toBeLessThanOrEqual(TELEPHONE.width);

            // La capture du bas de la fiche, à comparer à la maquette.
            await page
                .locator('app-portal-detail-shell')
                .evaluate((el) => (el.scrollTop = el.scrollHeight));
            await page.screenshot({
                path: testInfo.outputPath('fiche-film-telephone-bas.png'),
            });
        });
    });

    // 4.34 (Hugo, 23 déc. 2026 à 03:22 : « Je ne veux plus du tout que
    // l'application mobile passe par le PC. Tout doit se gérer directement
    // dans l'application ») : les autres copies d'un film, que le PC cherche
    // dans sa base, l'app les trouve dans les listes qu'elle garde.
    test('dans l’app, « Autres sources » : la copie 4K du compte et le film de l’autre compte, vérifié sans le PC ; l’épingle y reste', async ({
        page,
    }) => {
        test.setTimeout(120_000);
        const verifies: Array<{ url: string; method: string }> = [];
        await page.route(
            '**/localhost:3000/v1/aurora/stream-probe',
            async (route) => {
                const demande = route.request();
                if (demande.method() === 'POST')
                    verifies.push(demande.postDataJSON());
                await route.fulfill({
                    headers: {
                        'access-control-allow-headers': 'content-type',
                        'access-control-allow-origin': '*',
                    },
                    json: { status: 200, latencyMs: 120 },
                });
            }
        );
        await ajouterLes4K(page);
        // L'app, que son petit serveur dit par `AuroraPhone`, garde les listes
        // de chaque compte ouvert.
        await page.addInitScript(() => {
            Object.assign(window, { AuroraPhone: { tell: () => undefined } });
        });
        let base = '';
        for (const [rang, compte] of [
            'Compte du salon',
            'Mon compte',
        ].entries()) {
            base = await ajouterCompte(page, compte);
            await importFini(page);
            await expect
                .poll(() => filmsGardes(page), { timeout: 20_000 })
                .toBe(rang + 1);
        }
        await ouvrirFiche(page, base);

        const menu = page.getByTestId('vod-more-menu');
        const ligne = page.getByTestId('vod-menu-sources');
        const sources = menu.locator('app-vod-source-row');
        const autre = sources.filter({ hasText: 'Compte du salon' });
        const ouvrirLeMenu = async () => {
            await waitForSheetHeadSettled(page);
            await page.locator('[data-testid="vod-more-menu"]').tap();
            await expect(menu).toBeVisible();
        };

        await ouvrirLeMenu();
        await expect
            .soft(ligne)
            .toContainText('Autres sources', { timeout: 10_000 });
        await pictureForCase(page, 'tel-sources-menu');
        await expect(ligne).toBeVisible();
        await ligne.tap();

        await test.step('un compte par ligne, ses copies dessous, dans l’écran ; rien n’est encore demandé', async () => {
            await expect(sources).toHaveCount(2);
            await expect(
                sources.filter({ hasText: 'Mon compte' })
            ).toContainText('Actuelle');
            await expect(
                menu.locator('.sources-menu__variants-toggle')
            ).toHaveText([/2 copies/, /2 copies/]);
            await toutPose(page);
            await pictureForCase(page, 'tel-sources');
            const cadre = await boite(menu);
            // Aux marges de la fiche, des deux côtés, le nom du film entier.
            expect(cadre.x).toBeCloseTo(16, 0);
            expect(cadre.x + cadre.width).toBeCloseTo(TELEPHONE.width - 16, 0);
            const nom = menu.locator('.sources-menu__title');
            await expect
                .poll(() =>
                    nom.evaluate((el) => el.scrollWidth - el.clientWidth)
                )
                .toBeLessThanOrEqual(0);
            expect(cadre.y + cadre.height).toBeLessThanOrEqual(
                TELEPHONE.height
            );
            expect(verifies).toEqual([]);
        });

        await test.step('« Vérifier » : l’app le demande au fournisseur elle-même, une fois', async () => {
            await autre.locator('.source-tag--action').tap();
            await expect(autre).toContainText('disponible');
            expect(verifies).toEqual([
                expect.objectContaining({
                    method: 'HEAD',
                    url: expect.stringContaining(
                        `/movie/${COMPTE.username}/${COMPTE.password}/`
                    ),
                }),
            ]);
        });

        await test.step('« Épingler » : l’app rouverte, la copie est encore épinglée', async () => {
            const epingle = autre.locator('.source-row__action--quiet');
            await expect(epingle).toHaveText('Épingler');
            await epingle.tap();
            // Le menu se referme, comme au PC : l'épingle se lit en le rouvrant.
            await expect(menu).toBeHidden();
            await ouvrirLeMenu();
            await ligne.tap();
            await expect(epingle).toHaveText('Épinglée');
            await page.reload();
            await ouvrirLeMenu();
            await ligne.tap();
            await expect(epingle).toHaveText('Épinglée');
        });

        // 4.45 : comme au PC (l'idée 118), un film donné en deux qualités ne
        // prend qu'une place dans la Recherche, et rien ne se perd.
        await test.step('la Recherche : le film une seule fois, ses deux copies sur sa fiche', async () => {
            await page.goto(`${base}/search?q=orbit%20of%20atlas`);
            const films = page
                .getByTestId('search-phone-group-movie')
                .locator('app-content-card');
            await expect(films.first()).toBeVisible({ timeout: 30_000 });
            await expect.soft(films).toHaveCount(1);
            await toutPose(page);
            await pictureForCase(page, 'tel-recherche-une-fois');
            await films.first().tap();
            await ouvrirLeMenu();
            await ligne.tap();
            await expect(
                menu.locator('.sources-menu__variants-toggle').first()
            ).toHaveText(/2 copies/);
        });

        // 6.3 : l'app télécharge elle-même, dans le téléphone.
        await test.step('« Télécharger » : le film va au téléphone, sa fiche dit où il en est, puis mène à ceux qu’il garde', async () => {
            const rond = (etat: 'start' | 'progress' | 'done') =>
                page.locator(`[data-testid="vod-download-${etat}"]`);
            await page.reload();
            await waitForSheetHeadSettled(page);
            await expect(rond('start')).toHaveCount(0);
            await toutPose(page);
            await pictureForCase(page, 'tel-fiche-sans-telecharger');

            await page.addInitScript(fileDuTelephone);
            await page.reload();
            await waitForSheetHeadSettled(page);
            await expect(rond('start')).toContainText('Télécharger');
            await toutPose(page);
            await pictureForCase(page, 'tel-fiche-telecharger');
            const place = await boite(rond('start'));
            expect(place.x).toBeGreaterThanOrEqual(0);
            expect(place.x + place.width).toBeLessThanOrEqual(TELEPHONE.width);
            await expect
                .poll(() =>
                    page.evaluate(() => document.documentElement.scrollWidth)
                )
                .toBeLessThanOrEqual(TELEPHONE.width);

            // Comme ses voisins de la rangée : un rond de 46 px, à leur
            // hauteur, et son mot dessous, en entier.
            const commeSesVoisins = async (bouton: Locator, mot: string) => {
                const dessous = bouton.locator('.icon-btn__word');
                await expect(dessous).toHaveText(mot);
                await expect(dessous).toBeVisible();
                // Un bouton qui change fait glisser ses voisins (0,2 s) : deux
                // places lues l'une après l'autre ne se comparent qu'après.
                await waitForSheetHeadSettled(page);
                const voisin = await boite(
                    page.locator('[data-testid="vod-trailer"] .play-btn__icon')
                );
                const lui = await boite(bouton.locator('.icon-btn__round'));
                expect(lui.width).toBeCloseTo(voisin.width, 0);
                expect(lui.height).toBeCloseTo(voisin.height, 0);
                expect(lui.y).toBeCloseTo(voisin.y, 0);
                const nom = await boite(dessous);
                expect(nom.y).toBeGreaterThanOrEqual(lui.y + lui.height);
                expect(nom.x + nom.width / 2).toBeCloseTo(
                    lui.x + lui.width / 2,
                    0
                );
                await expect
                    .poll(() =>
                        dessous.evaluate(
                            (el) => el.scrollWidth - el.clientWidth
                        )
                    )
                    .toBeLessThanOrEqual(0);
            };
            await rond('start').tap();
            await expect(rond('progress')).toHaveAccessibleName(/40/);
            await commeSesVoisins(rond('progress'), '40%');
            await toutPose(page);
            await pictureForCase(page, 'tel-fiche-en-cours');

            await page.evaluate(() =>
                (window as unknown as { filmArrive(): void }).filmArrive()
            );
            await expect(rond('done')).toHaveAccessibleName(
                'Téléchargé — voir dans Téléchargements'
            );
            await commeSesVoisins(rond('done'), 'Téléchargé');
            await commeSesVoisins(
                page.locator('[data-testid="vod-play-provider"]'),
                'Lire depuis cette source'
            );
            // « Ajouté à la file » parti, l'image montre les ronds et leurs mots.
            await expect(page.locator('mat-snack-bar-container')).toHaveCount(
                0,
                { timeout: 15_000 }
            );
            await toutPose(page);
            await pictureForCase(page, 'tel-fiche-telecharge');
            await rond('done').tap();
            await page.waitForURL(/\/workspace\/downloads\?view=disk/);
            await expect(
                page.getByTestId('downloads-library-section').locator('article')
            ).toHaveCount(1);
        });
    });

    test('une série : la barre posée sur l’image, ses boutons, ses saisons, ses épisodes et « ⋯ », puis une seule saison, puis une saison de 60 épisodes', async ({
        page,
    }, testInfo) => {
        test.setTimeout(120_000);
        await servirPaysages(page);
        const base = await ajouterCompte(page);
        const fiche = await ouvrirFiche(page, base, 'series');
        const ligne = page
            .locator('app-episode-item.episode-list-item')
            .first();
        const plus = ligne.locator('[data-testid="episode-more-button"]');

        await test.step('la barre posée sur l’image, transparente, ses ronds en verre, voilée quand l’affiche passe dessous', async () => {
            await barreSurLImage(page, fiche);
        });

        await test.step('ses boutons au-dessus de « Chercher un épisode », « Lire » sur toute la largeur', async () => {
            const boutons = page.getByTestId('season-actions');
            const champ = page.locator('label.episode-search');
            await expect(boutons).toBeVisible({ timeout: 20_000 });
            await expect(champ).toBeVisible();
            const rangee = await boite(boutons);
            expect(rangee.y + rangee.height).toBeLessThanOrEqual(
                (await boite(champ)).y
            );
            const premier = await boite(boutons.locator('> *').first());
            expect(Math.abs(premier.width - rangee.width)).toBeLessThan(2);
            // Le champ sur toute la largeur de la fiche, comme la rangée.
            expect(
                Math.abs((await boite(champ)).width - rangee.width)
            ).toBeLessThan(2);
            // 3.57 : « Bande-annonce » ici aussi, comme sur la fiche d'un film.
            await waitForSheetHeadSettled(page);
            await pictureForCase(page, 'mobile-357-serie');
            await expect(
                boutons.locator('[data-testid="series-trailer"]')
            ).toHaveText(/^\s*Bande-annonce\s*$/);
        });

        await test.step('ses épisodes en liste, chacun comme la maquette', async () => {
            await expect(ligne).toBeVisible({ timeout: 20_000 });
            // Ni bouton grille / liste, ni ✓ sur la ligne (C394 b, C393 b).
            await expect(page.locator('.view-toggle')).toHaveCount(0);
            await expect(
                page.locator('[data-testid="episode-watched-toggle"]')
            ).toHaveCount(0);

            // La vignette 128 × 72, « E01 » dessus, le titre à sa droite, le
            // résumé dessous, « ⋯ » en rond de 40 px à droite.
            const vignette = await boite(ligne.locator('.episode-item__thumb'));
            expect(Math.round(vignette.width)).toBe(128);
            expect(Math.round(vignette.height)).toBe(72);
            const numero = await boite(ligne.locator('.episode-item__number'));
            expect(numero.x).toBeGreaterThanOrEqual(vignette.x - 1);
            expect(numero.y + numero.height).toBeLessThanOrEqual(
                vignette.y + vignette.height + 1
            );
            const titre = await boite(ligne.locator('.episode-item__title'));
            expect(titre.x).toBeGreaterThanOrEqual(vignette.x + vignette.width);
            const resume = await boite(
                ligne.locator('.episode-item__description')
            );
            expect(resume.y).toBeGreaterThanOrEqual(
                vignette.y + vignette.height
            );
            const rond = await boite(plus);
            expect(Math.round(rond.width)).toBe(40);
            expect(Math.round(rond.height)).toBe(40);
        });

        // 3R-TEL-FICHE-SERIE-F5 : sous les boutons, comme fiche-serie.html — le
        // champ de la maquette 32 px plus bas, les saisons en pastilles qui
        // défilent de côté jusqu'aux bords, les épisodes à 24 px l'un de l'autre,
        // la distribution 36 px sous le dernier.
        await test.step('le champ, les saisons en pastilles et les épisodes comme la maquette', async () => {
            await waitForSheetHeadSettled(page);
            const boutons = page.getByTestId('season-actions');
            const champ = page.locator('label.episode-search');
            const saisir = champ.locator('input');
            await expect(saisir).toBeVisible({ timeout: 20_000 });
            await toutPose(page);

            // Le champ : 46 px, rayon 14, sur la surface, texte 15 px.
            const rangee = await boite(boutons);
            const cadre = await boite(champ);
            expect(Math.round(cadre.y - (rangee.y + rangee.height))).toBe(32);
            expect(Math.round(cadre.height)).toBe(46);
            await expect(saisir).toHaveCSS('border-radius', '14px');
            await expect(saisir).toHaveCSS(
                'background-color',
                'rgb(22, 22, 31)'
            );
            await expect(saisir).toHaveCSS('font-size', '15px');

            // Les saisons : des pastilles de 34 px, la 1re sur la marge, une
            // rangée qui va d'un bord à l'autre ; l'élue violette, sans trait.
            const pastilles = page.locator('app-season-tabs [role="tab"]');
            await expect(pastilles).toHaveCount(3);
            const piste = await boite(
                page.locator('app-season-tabs [role="tablist"]')
            );
            expect(Math.round(piste.x)).toBe(0);
            expect(Math.round(piste.width)).toBe(TELEPHONE.width);
            const premiere = await boite(pastilles.first());
            expect(Math.round(premiere.x)).toBe(16);
            expect(Math.round(premiere.height)).toBe(34);
            expect(Math.round(premiere.y - (cadre.y + cadre.height))).toBe(16);
            await expect(pastilles.first()).toHaveCSS(
                'background-color',
                'rgba(124, 92, 255, 0.2)'
            );
            await expect(pastilles.first()).toHaveCSS('font-weight', '650');
            await expect(pastilles.nth(1)).toHaveCSS(
                'background-color',
                'rgb(22, 22, 31)'
            );
            await expect(
                page.locator('[data-testid="season-tabs-line"]')
            ).toHaveCount(0);

            // Les épisodes : 24 px l'un de l'autre, le titre 650, « ⋯ » sans fond.
            const lignes = page.locator('app-episode-item.episode-list-item');
            const une = await boite(lignes.nth(0));
            const deux = await boite(lignes.nth(1));
            expect(Math.round(deux.y - (une.y + une.height))).toBe(24);
            await expect(
                lignes.first().locator('.episode-item__title')
            ).toHaveCSS('font-weight', '650');
            await expect(
                lignes.first().locator('[data-testid="episode-more-button"]')
            ).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

            // La distribution 36 px sous le dernier épisode.
            const liste = await boite(page.locator('.episodes-list'));
            const distribution = await boite(
                page.getByTestId('detail-cast-crew')
            );
            expect(Math.round(distribution.y - (liste.y + liste.height))).toBe(
                36
            );

            // Une autre saison touchée : elle devient l'élue, toujours en vue.
            await pastilles.nth(2).click();
            await expect(pastilles.nth(2)).toHaveAttribute(
                'aria-selected',
                'true'
            );
            await expect(pastilles.nth(2)).toHaveCSS('font-weight', '650');
            await expect(pastilles.nth(2)).toBeInViewport();

            expect(
                await page.evaluate(() => document.documentElement.scrollWidth)
            ).toBeLessThanOrEqual(TELEPHONE.width);
        });

        await test.step('« Marquer comme vu » dans « ⋯ »', async () => {
            // « ⋯ » ouvre « Marquer comme vu ».
            await plus.click();
            await expect(
                page.locator('[data-testid="episode-menu-watched"]')
            ).toBeVisible();

            // Rien ne dépasse de l'écran sur le côté.
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth)
            ).toBeLessThanOrEqual(TELEPHONE.width);
        });

        // 3R-TEL-FICHE-SERIE-F5 : une seule saison, la maquette n'en fait pas un
        // choix mais un titre (`.saison-titre`), souligné de violet.
        await test.step('une seule saison : « Saison 1 » en titre souligné de violet', async () => {
            await uneSeuleSaison(page);
            await ouvrirFiche(page, base, 'series');
            const titre = page.locator('app-season-tabs [role="tab"]');
            await expect(titre).toHaveCount(1, { timeout: 20_000 });
            await waitForSheetHeadSettled(page);
            await toutPose(page);
            await expect(titre).toHaveCSS('font-size', '18px');
            await expect(titre).toHaveCSS('font-weight', '700');
            await expect(titre).toHaveCSS(
                'background-color',
                'rgba(0, 0, 0, 0)'
            );
            await expect(
                titre.locator('[data-testid="season-tab-count"]')
            ).toHaveCSS('font-size', '15px');
            // Le trait de 2 px sous tout le titre, compte compris.
            const trait = await titre.evaluate((el) => {
                const style = getComputedStyle(el, '::after');
                return {
                    hauteur: style.height,
                    couleur: style.backgroundColor,
                    largeur: parseFloat(style.width),
                };
            });
            expect(trait.hauteur).toBe('2px');
            expect(trait.couleur).toBe('rgb(124, 92, 255)');
            expect(
                Math.abs(trait.largeur - (await boite(titre)).width)
            ).toBeLessThan(1);
            // La rangée posée sur la marge, sans défilement (la règle `:has()`
            // passée par l'encapsulation d'Angular).
            const piste = await boite(
                page.locator('app-season-tabs [role="tablist"]')
            );
            expect(Math.round(piste.x)).toBe(16);
            await expect(
                page.locator('[data-testid="season-tabs-line"]')
            ).toHaveCount(0);
        });

        // APK-MOBILE.md, 3.35 : une longue série s'ouvre sur son 1er épisode ;
        // celui où elle reprend est à un toucher, pas à cinquante écrans.
        await test.step('une saison de 60 épisodes : « Aller à l’épisode 21 » y mène d’un toucher', async () => {
            await uneLongueSaison(page, 60);
            await ouvrirFiche(page, base, 'series');
            const lignes = page.locator('app-episode-item.episode-list-item');
            await expect(lignes).toHaveCount(60, { timeout: 20_000 });
            const aller = page.locator('[data-testid="go-to-episode"]');
            // Rien de vu : elle commence au 1er, sous les yeux.
            await expect(aller).toHaveCount(0);

            // Le 20e vu : elle reprend au 21e.
            await lignes
                .nth(19)
                .locator('[data-testid="episode-more-button"]')
                .click();
            await page.locator('[data-testid="episode-menu-watched"]').click();
            await expect(aller).toContainText("Aller à l'épisode 21");

            // Son dessin : 34 px comme les saisons, sur la marge, sous elles.
            await waitForSheetHeadSettled(page);
            await toutPose(page);
            await aller.scrollIntoViewIfNeeded();
            const bouton = await boite(aller);
            const saison = await boite(
                page.locator('app-season-tabs [role="tab"]').first()
            );
            expect(Math.round(bouton.height)).toBe(34);
            expect(Math.round(bouton.x)).toBe(16);
            expect(bouton.y).toBeGreaterThanOrEqual(saison.y + saison.height);
            await expect
                .poll(() =>
                    page.evaluate(() => document.documentElement.scrollWidth)
                )
                .toBeLessThanOrEqual(TELEPHONE.width);
            await expect(lignes.nth(20)).not.toBeInViewport();
            await page.screenshot({
                path: testInfo.outputPath('fiche-serie-longue-telephone.png'),
            });

            await aller.tap();
            await expect(lignes.nth(20)).toBeInViewport({ ratio: 1 });
            await page.screenshot({
                path: testInfo.outputPath(
                    'fiche-serie-longue-telephone-episode-21.png'
                ),
            });
        });
    });
});

test.describe('@telephone la fiche sur le PC', () => {
    test('le PC ne change pas : la tête et sa barre, une fenêtre étroite, puis une série', async ({
        page,
    }) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width: 1440, height: 900 });
        const base = await ajouterCompte(page);
        const fiche = await ouvrirFiche(page, base);

        await test.step('la tête de la fiche ne change pas : ses boutons en ligne', async () => {
            const tete = fiche;
            await expect(tete.locator('.poster')).toBeVisible();
            await expect(tete.locator('.action-buttons')).toHaveCSS(
                'display',
                'flex'
            );
            await expect(page.getByTestId('more-phone-name')).toBeHidden();

            // 3R-TEL-FICHE-FILM-F5 : sous la tête, le PC garde ses valeurs — le
            // titre de rangée 15 px, la photo 72 px, 12 px entre les crédits sans
            // gris foncé, l'année grasse. Lues une fois la tête posée.
            await waitForSheetHeadSettled(page);
            await toutPose(page);
            const distribution = page.getByTestId('detail-cast-crew');
            await expect(
                distribution.locator('.section-header__title')
            ).toHaveCSS('font-size', '15px');
            const photo = await boite(
                distribution.locator('.person__avatar').first()
            );
            expect(Math.round(photo.width)).toBe(72);
            const realisation = await boite(
                tete.getByTestId('detail-credits-director')
            );
            const avec = await boite(tete.getByTestId('detail-credits-cast'));
            expect(
                Math.round(avec.y - (realisation.y + realisation.height))
            ).toBe(12);
            await expect(tete.locator('.credits__label').first()).not.toHaveCSS(
                'color',
                GRIS_FONCE
            );
            await expect(tete.getByTestId('detail-year')).toHaveCSS(
                'font-weight',
                '700'
            );
        });

        // 3R-TEL-ENTETE-2-F5 : le PC garde sa barre sur l'image (son voile 60 px
        // plus bas, ses ronds sans verre) ; une fenêtre étroite à la souris, dont
        // la barre passe à la ligne, garde la fiche sous elle.
        await test.step('la barre sur l’image ; une fenêtre étroite à la souris garde la fiche sous sa barre', async () => {
            await waitForSheetHeadSettled(page);
            await expect(page.locator('.workspace-shell')).toHaveClass(
                /sheet-under-bar/
            );
            await expect
                .poll(async () => {
                    const b = await barre(page);
                    return {
                        vitrine: b.vitrine,
                        bas: b.degrade.bas,
                        verre: b.ronds.some((r) => r.flou !== 'none'),
                    };
                })
                .toEqual({ vitrine: true, bas: '-60px', verre: false });

            await page.setViewportSize({ width: 600, height: 800 });
            await expect(page.locator('.workspace-shell')).not.toHaveClass(
                /sheet-under-bar/
            );
            const rail = await boite(page.locator('aside.app-rail'));
            const image = await boite(
                page.locator('app-content-hero .hero__backdrop')
            );
            expect(image.y).toBeGreaterThanOrEqual(
                Math.floor(rail.y + rail.height)
            );
        });

        await test.step('une série garde ses boutons sous les saisons, en ligne', async () => {
            await page.setViewportSize({ width: 1440, height: 900 });
            await ouvrirFiche(page, base, 'series');
            const boutons = page.getByTestId('season-actions');
            await expect(boutons).toBeVisible({ timeout: 20_000 });
            await expect(boutons).toHaveCSS('display', 'flex');
            expect(
                (await boite(page.locator('label.episode-search'))).y
            ).toBeLessThan((await boite(boutons)).y);
            // Le PC garde son bouton grille / liste et le ✓ de chaque épisode.
            await expect(page.locator('.view-toggle')).toBeVisible();
            await expect(
                page.locator('[data-testid="episode-watched-toggle"]').first()
            ).toBeAttached();
            await expect(
                page.locator('[data-testid="episode-menu-watched"]')
            ).toHaveCount(0);
            // 3R-TEL-FICHE-SERIE-F5 : le PC garde son champ, ses saisons en
            // mots sur un trait qui glisse.
            await expect(page.locator('label.episode-search input')).toHaveCSS(
                'border-radius',
                '9px'
            );
            await expect(
                page.locator('[data-testid="season-tabs-line"]')
            ).toBeVisible();
            await expect(
                page.locator('app-season-tabs [role="tab"]').nth(1)
            ).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        });
    });
});
