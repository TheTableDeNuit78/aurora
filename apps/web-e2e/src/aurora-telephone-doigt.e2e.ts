import type { APIRequestContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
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
const DOIGT = 48;
const CHARGE = { timeout: 20_000 };

/** Les boutons trop petits sous le doigt, dans toute la page ouverte. */
async function tropPetits(page: Page): Promise<string[]> {
    return page.evaluate(async (doigt) => {
        const BOUTON =
            'button, a[href], summary, select, [role="button"], [role="tab"], ' +
            '[role="radio"], [role="switch"], [role="checkbox"], [role="menuitem"], ' +
            '.grid-card-fav';
        const deuxImages = () =>
            new Promise((fini) =>
                requestAnimationFrame(() => requestAnimationFrame(fini))
            );
        const nom = (e: Element) => {
            const id = e.getAttribute('data-test-id') ?? e.id;
            const classes = [...e.classList]
                .filter((c) => !/^(ng|cdk|mat-(mdc|ripple|un))|--|^is-/.test(c))
                .slice(0, 2);
            const parent = e.parentElement?.classList[0];
            return (
                [e.tagName.toLowerCase(), ...classes].join('.') +
                (id ? `#${id}` : classes.length ? '' : ` dans .${parent}`)
            );
        };
        /** Où va l'appui : à lui, à un autre bouton, hors de l'écran, à rien. */
        const appui = (e: Element, x: number, y: number) => {
            const touche = document.elementFromPoint(x, y);
            if (!touche) return 'bord';
            if (e.contains(touche)) return 'lui';
            const autre = touche.closest(BOUTON);
            return autre && !autre.contains(e) ? 'voisin' : 'rien';
        };
        const vus = new Map<string, number>();
        const petits = new Set<string>();
        for (const e of document.querySelectorAll<HTMLElement>(BOUTON)) {
            const cle = nom(e);
            // Les trois premiers d'une rangée disent tout d'elle.
            if ((vus.get(cle) ?? 0) >= 3) continue;
            if (
                e.matches(':disabled, [inert] *') ||
                getComputedStyle(e).pointerEvents === 'none' ||
                !e.checkVisibility({
                    opacityProperty: true,
                    visibilityProperty: true,
                })
            )
                continue;
            e.scrollIntoView({
                block: 'center',
                inline: 'center',
                behavior: 'instant',
            });
            await deuxImages();
            const b = e.getBoundingClientRect();
            const [cx, cy] = [b.x + b.width / 2, b.y + b.height / 2];
            if (!b.width || !b.height || appui(e, cx, cy) !== 'lui') continue;
            vus.set(cle, (vus.get(cle) ?? 0) + 1);
            const cote = (dx: number, dy: number) => {
                for (let i = 1; i <= doigt; i++) {
                    const ou = appui(e, cx + dx * i, cy + dy * i);
                    if (ou !== 'lui') return { va: i - 0.5, ou };
                }
                return { va: doigt, ou: 'lui' };
            };
            const axes = [
                [cote(-1, 0), cote(1, 0)],
                [cote(0, -1), cote(0, 1)],
            ];
            const juste = axes.every(
                ([un, deux]) =>
                    un.va + deux.va >= doigt - 1 ||
                    [un, deux].every(
                        ({ va, ou }) =>
                            va >= doigt / 2 - 1 ||
                            ou === 'voisin' ||
                            ou === 'bord'
                    )
            );
            if (juste) continue;
            const [large, haut] = axes.map(([un, deux]) =>
                Math.round(un.va + deux.va)
            );
            petits.add(
                `${cle} : dessiné ${Math.round(b.width)} × ${Math.round(b.height)}, touché ${large} × ${haut}`
            );
        }
        return [...petits];
    }, DOIGT);
}

/** Son nom, et comment il s'ouvre depuis l'écran d'avant. */
type Ecran = [nom: string, ouvre: () => Promise<unknown>];

/** Chaque écran ouvert puis mesuré ; le premier qui manque n'arrête rien. */
async function juger(page: Page, ecrans: Ecran[]): Promise<void> {
    const dits: string[] = [];
    for (const [nom, ouvre] of ecrans) {
        try {
            await ouvre();
            // Rien qui glisse encore.
            await page.waitForTimeout(1_000);
            for (const petit of await tropPetits(page))
                dits.push(`${nom} — ${petit}`);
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
        ]);
    });
});
