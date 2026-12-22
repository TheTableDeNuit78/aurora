import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * Historique et Favoris au téléphone tenu debout, comme leurs maquettes
 * (`notes/maquettes-appareils/maquettes/historique.html`, `favoris.html` ;
 * Hugo, 7 déc. 2026 à 19:53, #2170 : « fait les autres ecrans de telephone » ;
 * 21:10, #2184 : « termine aussi toute la maquette du téléphone ») : la frise
 * des jours et ses lignes simples ; les affiches, leur nom dessus et l'étoile
 * ronde ; la marge de 16 px de la maquette. Le PC ne change pas.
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

/** Un style calculé de l'élément, ou de son pseudo-élément. */
async function style(
    locator: Locator,
    nom: string,
    pseudo: string | null = null
): Promise<string> {
    return locator.evaluate(
        (e, { nom, pseudo }) =>
            getComputedStyle(e, pseudo).getPropertyValue(nom),
        { nom, pseudo }
    );
}

/**
 * Le compte ajouté, un film dans son historique et dans ses favoris (comme
 * `aurora-telephone-haut.e2e.ts`), l'app en français.
 */
async function preparer(page: Page): Promise<void> {
    await addXtreamPortal(page, COMPTE);
    const chemin = new URL(page.url()).pathname.replace(/\/vod.*$/, '');
    const id = decodeURIComponent(chemin.split('/').pop() ?? '');
    expect(id).not.toBe('');
    await page.evaluate(
        ({ id, langue }) => {
            const cle = 'movie:99999';
            // La liste des favoris ; leurs fiches sont les « collection
            // items » (comme `xtream-favorites-availability.e2e.ts`).
            localStorage.setItem(
                'xtream-favorites',
                JSON.stringify({ [id]: [cle] })
            );
            localStorage.setItem(
                'xtream-recent-items',
                JSON.stringify({ [id]: [{ id: cle, viewedAt: '2026-12-07' }] })
            );
            localStorage.setItem(
                'xtream-collection-items',
                JSON.stringify({
                    [id]: {
                        [cle]: {
                            id: 99999,
                            xtream_id: 99999,
                            type: 'movie',
                            title: 'Film vu hier',
                            poster_url: '/assets/icons/icon-192x192.png',
                            added_at: '2026-12-01',
                            position: 1,
                            catalog_status: 'present',
                        },
                    },
                })
            );
            localStorage.setItem(langue, 'fr');
        },
        { id, langue: LANGUE }
    );
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
}

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

test.beforeEach(async ({ page, request }) => {
    await request.post(
        `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
    );
    await page.route('https://**', (route) => route.abort());
    await configureMockProviderBackend(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

test.describe('@telephone Historique et Favoris, téléphone tenu debout', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: TELEPHONE, hasTouch: true, isMobile: true });

    test('Historique : sa frise et ses lignes simples ; Favoris : ses affiches, leur nom et leur étoile', async ({
        page,
    }) => {
        test.setTimeout(60_000);
        await preparer(page);

        await test.step('Historique : la frise des jours, des lignes simples, la marge de 16 px', async () => {
            await page.goto('/workspace/global-recent');
            const jours = page.locator('.hist-days');
            const ligne = jours.locator('li.hist-row').first();
            await expect(ligne).toBeVisible();

            // La marge de la maquette : 16 px, la frise 28 px plus loin.
            const j = await boite(jours);
            expect(Math.round(j.x)).toBe(16);
            expect(await style(jours, 'padding-left')).toBe('28px');

            // Le trait de la frise : 2 px, à 7 px du bord des jours.
            expect(await style(jours, 'width', '::before')).toBe('2px');
            expect(await style(jours, 'left', '::before')).toBe('7px');

            // Le jour : 15 px gras, son rond de 12 px sur le trait.
            const titre = jours.locator('.hist-day__title').first();
            expect(await style(titre, 'font-size')).toBe('15px');
            expect(await style(titre, 'font-weight')).toBe('700');
            expect(await style(titre, 'width', '::before')).toBe('12px');
            expect(await style(titre, 'border-radius', '::before')).toBe('50%');

            // La ligne : sans cadre ni fond ; l'affiche de 48 px en 2:3.
            expect(await style(ligne, 'border-top-width')).toBe('0px');
            expect(await style(ligne, 'padding')).toBe('8px 0px');
            const affiche = await boite(ligne.locator('.hist-poster'));
            expect(Math.round(affiche.width)).toBe(48);
            expect(Math.round(affiche.height)).toBe(72);
            expect(await style(ligne.locator('.hist-title'), 'font-size')).toBe(
                '15px'
            );
            expect(await style(ligne.locator('.hist-time'), 'font-size')).toBe(
                '13px'
            );

            // La corbeille : ronde, 30 px.
            const corbeille = await boite(ligne.locator('.hist-remove'));
            expect(Math.round(corbeille.width)).toBe(30);
            expect(Math.round(corbeille.height)).toBe(30);

            // Jamais commencé : ni « il reste », ni barre sous le texte.
            await expect(
                ligne.getByTestId('history-row-remaining')
            ).toHaveCount(0);
            await expect(ligne.getByTestId('history-row-bar')).toHaveCount(0);
        });

        await test.step('Favoris : les affiches à 16 px du bord, le nom dessous, l’étoile ronde', async () => {
            await page.goto('/workspace/global-favorites');
            const carte = page
                .locator('.fav-family__covers app-content-card')
                .first();
            await expect(carte).toBeVisible();

            // La marge : 16 px, pas plus (ni la page ni la famille n'en ajoutent).
            const affiche = await boite(carte.locator('.thumbnail-wrapper'));
            expect(Math.round(affiche.x)).toBe(16);

            // Trois colonnes de 112,67 px (358 − 2 × 10 = 338 / 3).
            expect(Math.round(affiche.width)).toBe(113);

            // Le nom SOUS l'affiche, comme le PC (4-C265A ; Hugo, 1 déc. 2026 à
            // 12:29, #1496 : « Le choix 265A » — « comme le PC : titre dessous,
            // langue en bas à droite, sur toutes les pages des maquettes »).
            const nom = await boite(carte.locator('.card-info h3'));
            expect(nom.height).toBeGreaterThan(0);
            expect(nom.y).toBeGreaterThanOrEqual(
                affiche.y + affiche.height - 1
            );

            // L'étoile : un rond de 30 px en haut à droite, à 6 px des bords.
            const etoile = await boite(carte.locator('.content-card__fav'));
            expect(Math.round(etoile.width)).toBe(30);
            expect(Math.round(etoile.height)).toBe(30);
            expect(
                Math.round(
                    affiche.x + affiche.width - (etoile.x + etoile.width)
                )
            ).toBe(6);
            expect(Math.round(etoile.y - affiche.y)).toBe(6);
        });
    });
});

test.describe('@telephone le PC garde son Historique et ses Favoris', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('les lignes encadrées, ni « il reste » ni barre sous le texte, le nom sous l’affiche', async ({
        page,
    }) => {
        await preparer(page);
        await page.goto('/workspace/global-recent');
        const ligne = page.locator('li.hist-row').first();
        await expect(ligne).toBeVisible();
        expect(await style(ligne, 'padding')).toBe('8px 12px 8px 8px');
        expect(await style(ligne, 'border-top-width')).toBe('1px');
        expect(await style(page.locator('.hist-days'), 'padding-left')).toBe(
            '0px'
        );

        await page.goto('/workspace/global-favorites');
        const carte = page
            .locator('.fav-family__covers app-content-card')
            .first();
        await expect(carte).toBeVisible();
        const affiche = await boite(carte.locator('.thumbnail-wrapper'));
        const nom = await boite(carte.locator('.card-info h3'));
        expect(nom.y).toBeGreaterThanOrEqual(affiche.y + affiche.height);
    });
});
