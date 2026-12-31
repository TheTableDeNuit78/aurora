import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { pictureForCase } from './case-picture.helpers';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    donnerHeure,
    HEURE,
    photoHeure,
    servirPaysages,
} from './telephone-heure.fixture';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * La barre du haut au téléphone tenu debout (Hugo, 8 déc. 2026 à 01:33 :
 * « en arriere plan d'aurora la recherche favoris et reglages c'est un fond
 * noir et quand je descend ce fond noir se barre et c'est un truc transparent
 * ca serait pas mieux un fond transparent des le depart pour le truc en
 * haut ? » ; 01:38 : « 1a ») : transparente tant que la page est en haut, le
 * fond de l'app derrière ; son voile sombre et flou dès que la page défile ;
 * revenue en haut, transparente. Le PC garde sa barre.
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium --grep @telephone`.
 */

const COMPTE = { username: 'marketing', password: 'marketing' };
const TRANSPARENT = 'rgba(0, 0, 0, 0)';

/**
 * Le fond et le flou de la barre, si elle est « sur le contenu », et si elle
 * est sur une vitrine (l'image de l'Accueil ou de Films) avec son dégradé
 * (`::before`, comme au PC : barre.md § 1.5).
 */
async function barre(page: Page) {
    const rail = page.locator('aside.app-rail');
    await expect(rail).toBeVisible();
    return rail.evaluate((r) => ({
        voile: r.classList.contains('is-over-content'),
        fond: getComputedStyle(r).backgroundColor,
        flou: getComputedStyle(r).backdropFilter,
        vitrine: r.classList.contains('is-over-showcase'),
        degrade: getComputedStyle(r, '::before').opacity,
    }));
}

/** En haut de page : ni voile, ni fond à elle, ni flou. */
async function claire(page: Page): Promise<void> {
    await expect
        .poll(async () => {
            const { voile, fond, flou } = await barre(page);
            return { voile, fond, flou };
        })
        .toEqual({
            voile: false,
            fond: TRANSPARENT,
            flou: 'none',
        });
}

/**
 * La page défilée : le voile — son fond sombre et flou, ou, tant qu'une
 * vitrine est encore sous elle, le dégradé de la vitrine. L'échec dit ce
 * qu'elle a.
 */
async function voilee(page: Page): Promise<void> {
    await expect
        .poll(async () => {
            const b = await barre(page);
            if (!b.voile) return 'pas sur le contenu';
            if (b.fond !== TRANSPARENT && b.flou !== 'none') return 'voilée';
            if (b.vitrine && b.degrade === '1') return 'voilée';
            return `fond ${b.fond}, flou ${b.flou}, vitrine ${b.vitrine}, dégradé ${b.degrade}`;
        })
        .toBe('voilée');
}

/**
 * Le compte ajouté et quatre de ses films en favoris (le faux serveur n'a ni
 * historique ni favoris : sans eux, l'accueil est vide et ne défile pas),
 * comme `aurora-telephone-hero.e2e.ts`.
 */
async function preparer(page: Page, request: APIRequestContext) {
    await addXtreamPortal(page, COMPTE);
    const chemin = new URL(page.url()).pathname.replace(/\/vod.*$/, '');
    const id = decodeURIComponent(chemin.split('/').pop() ?? '');
    expect(id).not.toBe('');
    const acces = `username=${COMPTE.username}&password=${COMPTE.password}`;
    const films = (
        (await (
            await request.get(
                `${MOCK_SERVER}/player_api.php?${acces}&action=get_vod_streams`
            )
        ).json()) as Array<{ stream_id: number; name: string }>
    ).slice(0, 4);
    expect(films).toHaveLength(4);
    await page.evaluate(
        ({ id, films }) => {
            const cle = (f: { stream_id: number }) => `movie:${f.stream_id}`;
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
                    poster_url: `https://images.example.test/${f.stream_id}.jpg`,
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
            // 3R-E2E-VOILE-ACCUEIL-COURT-F5 : avec ses seuls favoris,
            // l'Accueil du téléphone ne défile que de 62 px (mesuré le
            // 10 déc. 2026) : le 1er film aussi en cours, sa rangée
            // « Reprendre » en plus.
            localStorage.setItem(
                'xtream-recent-items',
                JSON.stringify({
                    [id]: [{ id: cle(films[0]), viewedAt: '2026-12-08' }],
                })
            );
            localStorage.setItem(
                'xtream-playback-positions',
                JSON.stringify({
                    [id]: [
                        {
                            contentXtreamId: films[0].stream_id,
                            contentType: 'vod',
                            positionSeconds: 1800,
                            durationSeconds: 5400,
                            playlistId: id,
                        },
                    ],
                })
            );
        },
        { id, films }
    );
}

/**
 * La barre monte derrière l'heure, ses boutons dessous ; le premier contenu
 * de la page (`debut`) commence `sous` px sous l'heure, rien n'y est caché.
 */
async function sousHeure(
    page: Page,
    debut: Locator,
    sous: number
): Promise<void> {
    await expect(debut).toBeVisible();
    await expect
        .poll(async () => {
            const [barre, bouton, premier] = [
                await page.locator('aside.app-rail').boundingBox(),
                await page.getByTestId('bar-favorites').boundingBox(),
                await debut.boundingBox(),
            ];
            return {
                barre: [barre?.y, barre?.height],
                bouton: (bouton?.y ?? 0) >= HEURE,
                debut: Math.round((premier?.y ?? 0) - HEURE),
            };
        })
        .toEqual({ barre: [0, 56 + HEURE], bouton: true, debut: sous });
}

/** L'image du titre montré, floue, du haut de l'écran, d'un bord à l'autre. */
async function imageDerriere(page: Page): Promise<void> {
    const image = page.getByTestId('dashboard-hero-wash');
    await expect(image.locator('img.is-shown')).toHaveCSS('opacity', '1');
    const b = await image.boundingBox();
    expect([b?.x, b?.y, b?.width].map((n) => Math.round(n ?? -1))).toEqual([
        0,
        0,
        page.viewportSize()?.width,
    ]);
    expect(b?.height).toBeGreaterThan(56 + HEURE);
}

/**
 * Aucune ligne au pied de la barre : au bord de l'écran, où rien n'est écrit,
 * la même couleur 4 px au-dessus et 4 px au-dessous (Hugo, 30 déc. 2026,
 * #3316 : « en haut le fond semi-noir que je t'ai dit dans direct »).
 */
async function sansLigne(page: Page): Promise<void> {
    await expect
        .poll(async () => {
            const image = await page.screenshot({
                clip: { x: 0, y: 56 + HEURE - 4, width: 4, height: 8 },
                scale: 'css',
            });
            return page.evaluate(
                async (octets) => {
                    const lue = await createImageBitmap(
                        new Blob([Uint8Array.from(octets)], {
                            type: 'image/png',
                        })
                    );
                    const toile = new OffscreenCanvas(lue.width, lue.height);
                    const encre = toile.getContext('2d');
                    encre?.drawImage(lue, 0, 0);
                    const [haut, bas] = [0, 7].map(
                        (y) => encre?.getImageData(1, y, 1, 1).data ?? []
                    );
                    const ecart = [0, 1, 2].map((i) =>
                        Math.abs(haut[i] - bas[i])
                    );
                    return Math.max(...ecart) <= 3
                        ? 'aucune ligne'
                        : `${haut.slice(0, 3)} puis ${bas.slice(0, 3)}`;
                },
                [...image]
            );
        })
        .toBe('aucune ligne');
}

/** Fait défiler `zone` de `haut` pixels (au moins 100 à défiler). */
async function defiler(zone: Locator, haut: number): Promise<void> {
    expect(
        await zone.evaluate((z) => z.scrollHeight - z.clientHeight)
    ).toBeGreaterThanOrEqual(100);
    await zone.evaluate((z, top) => z.scrollTo({ top }), haut);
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

test.describe('@telephone la barre du haut, téléphone tenu debout', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
    });

    test('transparente en haut de page, voilée quand on défile : l’Accueil, puis Films ; le Direct et Favoris partent transparents', async ({
        page,
        request,
    }) => {
        test.setTimeout(60_000);
        await servirPaysages(page);
        await preparer(page, request);
        await donnerHeure(page);
        await page.goto('/workspace/dashboard');
        const cartes = page.locator('.hero-phone__card').first();

        // L'Accueil défile dans la boîte du shell ; rien n'est sous la barre
        // en haut de page.
        const accueil = page.locator('main.workspace-content');
        await expect
            .poll(() =>
                accueil.evaluate((z) => z.scrollHeight - z.clientHeight)
            )
            .toBeGreaterThanOrEqual(100);
        await claire(page);
        await sousHeure(page, cartes, 106);
        await imageDerriere(page);
        await photoHeure(page, 'accueil', 'allow');
        await defiler(accueil, 100);
        await voilee(page);
        await defiler(accueil, 0);
        await claire(page);

        // Films : la grille défile dans sa boîte.
        await page.getByTestId('bottom-tab-movies').tap();
        await expect(page).toHaveURL(/\/vod/);
        const grille = page.locator('app-grid-list').first();
        await expect(grille.locator('mat-card').first()).toBeVisible();
        await claire(page);
        // Sous la barre comme l'Accueil : 146 px de vide avant ses cartes,
        // avant la 6.7 (56 de barre et 90 de bande).
        await sousHeure(page, cartes, 90);
        await imageDerriere(page);
        await photoHeure(page, 'films', 'allow');
        await defiler(grille, 100);
        await voilee(page);
        await defiler(grille, 0);
        await claire(page);

        // Défilée puis quittée : la page suivante part transparente.
        await defiler(grille, 100);
        await voilee(page);
        await page.getByTestId('bottom-tab-live').tap();
        await expect(page).toHaveURL(/\/live/);
        await claire(page);

        // Le Direct, ses chaînes là, puis Favoris : transparents.
        await expect(
            page.locator('app-grid-list#live-channel-tiles mat-card').first()
        ).toBeVisible();
        await claire(page);
        await photoHeure(page, 'direct');
        await pictureForCase(page, 'direct-haut');
        await sansLigne(page);
        await page.getByTestId('bar-favorites').tap();
        await expect(page).toHaveURL(/\/workspace\/global-favorites/);
        await claire(page);
    });
});
