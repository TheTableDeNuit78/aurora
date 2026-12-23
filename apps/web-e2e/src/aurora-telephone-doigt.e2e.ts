import type { APIRequestContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { chainesQuiJouent } from './live-channels-playing.fixture';
import { configureMockProviderBackend } from './provider-target-route';
import { tropPetits } from './touch-target.fixture';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
    routeMovieClip,
} from './xtream-series-playback.fixture';

/**
 * Chaque bouton se touche sur 48 points (l'app mobile, 3.31) : la mesure de
 * Google, environ 9 mm, plus petite que le bout d'un doigt. Un bouton dessiné
 * plus petit garde son dessin : une zone que rien ne montre l'entoure. La
 * mesure est celle du doigt : depuis le centre du bouton, point par point,
 * jusqu'à ce que l'appui aille ailleurs. Un côté plus court ne se pardonne
 * que devant un autre bouton, ou au bord de l'écran. L'étoile d'une tuile n'est
 * pas un bouton pour la page (la carte l'est) : elle se mesure aussi. Un essai
 * dit d'un coup tous ses écrans, et celui qui ne s'est pas ouvert.
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium aurora-telephone-doigt`.
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'marketing', password: 'marketing' };
const DEBOUT = { width: 390, height: 844 };
const CHARGE = { timeout: 20_000 };

/**
 * La vidéo en pause : en lecture, ses commandes se cachent 2,5 s après le
 * dernier geste, et la mesure les sauterait. Elle reprend à la fin, si les
 * commandes sont encore là : le mini-lecteur part d'un film qui joue.
 */
const enPause = (page: Page) => ({
    avant: () =>
        page.evaluate(() =>
            document.querySelectorAll('video').forEach((v) => v.pause())
        ),
    apres: async () => {
        await expect(
            page.locator('.player-controls__bar--visible'),
            'les commandes mesurées'
        ).toBeVisible({ timeout: 1_000 });
        await page.evaluate(() =>
            document.querySelectorAll('video').forEach((v) => void v.play())
        );
    },
});

/** Son nom, et comment il s'ouvre depuis l'écran d'avant. */
type Ecran = [
    nom: string,
    ouvre: () => Promise<unknown>,
    tenu?: ReturnType<typeof enPause>,
];

/** Chaque écran ouvert puis mesuré ; le premier qui manque n'arrête rien. */
async function juger(page: Page, ecrans: Ecran[]): Promise<void> {
    const dits: string[] = [];
    for (const [nom, ouvre, tenu] of ecrans) {
        try {
            await ouvre();
            await tenu?.avant();
            // Rien qui glisse encore.
            await page.waitForTimeout(1_000);
            for (const petit of await tropPetits(page))
                dits.push(`${nom} — ${petit}`);
            await tenu?.apres();
        } catch (erreur) {
            const [ligne] = String(erreur).split('\n');
            dits.push(`${nom} — PAS MESURÉ : ${ligne} (${page.url()})`);
        }
    }
    expect(dits, 'trop petits sous le doigt').toEqual([]);
}

/** Le compte, un film dans ses favoris et son historique, l'app en français. */
async function preparer(
    page: Page,
    request: APIRequestContext
): Promise<string> {
    await addXtreamPortal(page, COMPTE);
    const base = page.url().replace(/\/vod.*$/, '');
    const id = decodeURIComponent(base.split('/').pop() ?? '');
    const acces = `username=${COMPTE.username}&password=${COMPTE.password}`;
    const films = (
        (await (
            await request.get(
                `${MOCK_SERVER}/player_api.php?${acces}&action=get_vod_streams`
            )
        ).json()) as Array<{ stream_id: number; name: string }>
    ).slice(0, 4);
    await page.evaluate(
        ({ id, films, langue }) => {
            const cles = films.map((f) => `movie:${f.stream_id}`);
            const poser = (nom: string, valeur: unknown) =>
                localStorage.setItem(nom, JSON.stringify({ [id]: valeur }));
            poser('xtream-favorites', cles);
            poser(
                'xtream-recent-items',
                cles.map((cle) => ({ id: cle, viewedAt: '2026-12-07' }))
            );
            poser(
                'xtream-collection-items',
                Object.fromEntries(
                    films.map((f, rang) => [
                        cles[rang],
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
            localStorage.setItem(langue, 'fr');
        },
        { id, films, langue: LANGUE }
    );
    return base;
}

/** L'écran ouvert, et ce qu'il attend là. */
async function ouvrir(page: Page, ou: string, quoi: string): Promise<void> {
    await page.goto(ou);
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    await expect(
        page.locator(quoi).filter({ visible: true }).first()
    ).toBeVisible(CHARGE);
}

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

test.beforeEach(async ({ page, request }) => {
    await request.post(
        `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
    );
    await page.route('https://**', (route) => route.abort());
    await configureMockProviderBackend(page);
    await routeMovieClip(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

test.describe('@telephone chaque bouton se touche sur 48 points', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: DEBOUT, hasTouch: true, isMobile: true });

    test('l’Accueil, le catalogue et une fiche', async ({ page, request }) => {
        test.setTimeout(180_000);
        const base = await preparer(page, request);
        const catalogue = (nom: string, liste: string): Ecran[] => [
            [
                nom,
                () =>
                    ouvrir(page, `${base}/${liste}`, 'app-grid-list mat-card'),
            ],
            [
                `${nom}, une fiche`,
                async () => {
                    await page
                        .locator('app-grid-list mat-card')
                        .first()
                        .click();
                    await page.waitForURL(new RegExp(`/${liste}/[^/]+/[^/]+`));
                    await expect(
                        page.locator('.details__title').first()
                    ).toBeVisible(CHARGE);
                },
            ],
        ];
        await juger(page, [
            [
                'Accueil',
                () =>
                    ouvrir(
                        page,
                        '/workspace/dashboard',
                        'lib-dashboard-hero-phone'
                    ),
            ],
            [
                'Films, la feuille du tri',
                async () => {
                    await ouvrir(page, `${base}/vod`, 'app-grid-list mat-card');
                    await page.getByTestId('catalog-sort-pill').click();
                    await expect(
                        page.getByTestId('catalog-choice-sheet')
                    ).toBeVisible();
                },
            ],
            [
                "Films, le menu d'une carte",
                async () => {
                    await ouvrir(page, `${base}/vod`, 'app-grid-list mat-card');
                    await page
                        .locator('app-grid-list mat-card')
                        .first()
                        .click({ button: 'right' });
                    await expect(
                        page.getByTestId('catalog-card-hide')
                    ).toBeVisible();
                },
            ],
            ...catalogue('Films', 'vod'),
            ...catalogue('Séries', 'series'),
        ]);
    });

    test('le Direct, la Recherche et ce qui est à lui', async ({
        page,
        request,
    }) => {
        test.setTimeout(180_000);
        const base = await preparer(page, request);
        await juger(page, [
            [
                'Direct',
                () => ouvrir(page, `${base}/live`, 'mat-card.grid-card--tile'),
            ],
            ['Recherche, avant', () => ouvrir(page, `${base}/search`, 'input')],
            [
                'Recherche, ses résultats',
                async () => {
                    await page.locator('input:visible').first().fill('the');
                    await expect(
                        page
                            .locator('app-grid-list mat-card, app-content-card')
                            .first()
                    ).toBeVisible(CHARGE);
                },
            ],
            [
                'Favoris',
                () => ouvrir(page, '/workspace/global-favorites', '.fav-pills'),
            ],
            [
                'Historique',
                () => ouvrir(page, '/workspace/global-recent', 'li.hist-row'),
            ],
            [
                'Comptes',
                () =>
                    ouvrir(
                        page,
                        '/workspace/sources',
                        'app-account-poster, .poster'
                    ),
            ],
            [
                'Comptes, Modifier',
                async () => {
                    await page.getByTestId('account-edit').click();
                    await expect(
                        page.locator('app-playlist-info')
                    ).toBeVisible();
                },
            ],
        ]);
    });

    test('les Réglages', async ({ page, request }) => {
        test.setTimeout(180_000);
        await preparer(page, request);
        const sections = [
            'general',
            'appearance',
            'playback',
            'tmdb',
            'server',
        ].map((section): Ecran => [
            `Réglages, ${section}`,
            () =>
                ouvrir(
                    page,
                    `/workspace/settings/${section}`,
                    '[data-test-id="settings-phone-head"]'
                ),
        ]);
        await juger(page, [
            [
                'Réglages, le sommaire',
                () =>
                    ouvrir(
                        page,
                        '/workspace/settings/overview',
                        '[data-test-id="settings-section-general"]'
                    ),
            ],
            ...sections,
        ]);
    });

    test('l’app sans compte', async ({ page }) => {
        await page.evaluate(
            (langue) => localStorage.setItem(langue, 'fr'),
            LANGUE
        );
        await juger(page, [
            ['Ajoute ton abonnement', () => ouvrir(page, '/', '.welcome-kind')],
            [
                'Ajoute ton abonnement, M3U',
                () => page.locator('.welcome-kind').last().click(),
            ],
        ]);
    });

    test('le lecteur, puis en petit', async ({ page, request }) => {
        test.setTimeout(150_000);
        const base = await preparer(page, request);
        const retour = page.locator('[data-testid="inline-player-phone-back"]');
        const mini = page.locator('[data-testid="mini-player"]');
        await juger(page, [
            [
                'Le lecteur',
                async () => {
                    await ouvrir(page, `${base}/vod`, 'app-grid-list mat-card');
                    await page
                        .locator('app-grid-list mat-card')
                        .first()
                        .click();
                    await page
                        .locator('[data-testid="vod-primary-action"]')
                        .click(CHARGE);
                    await expect(retour).toBeVisible(CHARGE);
                },
                enPause(page),
            ],
            [
                'Le mini-lecteur',
                async () => {
                    await expect(async () => {
                        if (!(await retour.isVisible()))
                            await page.touchscreen.tap(195, 120);
                        await retour.click({ timeout: 1_500 });
                        await expect(mini).toBeVisible({ timeout: 1_500 });
                    }).toPass(CHARGE);
                    await mini.click();
                    await expect(
                        page.locator('[data-testid="mini-close"]')
                    ).toBeVisible();
                },
            ],
            [
                'Le lecteur du Direct',
                async () => {
                    await chainesQuiJouent(page);
                    await ouvrir(
                        page,
                        `${base}/live`,
                        'mat-card.grid-card--tile'
                    );
                    await page
                        .locator('mat-card.grid-card--tile')
                        .first()
                        .click();
                    await expect(
                        page.locator('.live-player-phone__title')
                    ).toBeVisible(CHARGE);
                },
                enPause(page),
            ],
        ]);
    });
});
