import type { Page, Route } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * 3R-TEL-BANDEAU-XTREAM-FOURNISSEUR-COUPE-F4 et
 * 3R-TEL-BANDEAU-XTREAM-NOM-INTROUVABLE-F4 (cédées à la 5, 10 déc. 2026) : au
 * téléphone, un fournisseur Xtream coupé. Le PC (web-backend) répond toujours
 * HTTP 200 avec son corps d'erreur à une requête (provider-error.ts,
 * host-guard.ts) : le téléphone ne disait rien dans son bandeau, là où le PC
 * dit « Ton fournisseur ne répond pas ». Et quand le PC refuse d'enregistrer
 * l'adresse dont il ne trouve pas le nom (provider-url-policy.ts, 400), le
 * bandeau disait « Échec de la requête Xtream : Http failure response for
 * http://<le PC>/provider-targets: 400 Bad Request ». Les deux disent
 * maintenant, une fois, en mots simples, que le fournisseur ne répond pas.
 *
 * Les corps du PC sont rejoués tels qu'il les écrit (comme
 * aurora-telephone-stalker-injoignable.e2e.ts pour Stalker).
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium aurora-telephone-xtream-injoignable`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'marketing', password: 'marketing' };

/** Ce qu'un bandeau en mots simples ne contient jamais. */
const TECHNIQUE = [
    'Échec de la requête Xtream',
    'Http failure',
    'Bad Gateway',
    'Bad Request',
    'ECONNREFUSED',
    'ECONNABORTED',
    'Provider URL',
    'Portal',
    'localhost:',
    '/xtream',
    '/provider-targets',
    'Provider answered',
    'Service Unavailable',
    '503',
];

/**
 * Chaque bandeau ouvert, relevé neuf à chaque chargement de la page (un
 * bandeau neuf chasse le précédent : un relevé ponctuel en raterait).
 */
async function releverLesBandeaux(
    page: Page
): Promise<() => Promise<string[]>> {
    await page.addInitScript(() => {
        const vus = new Map<Element, string>();
        (window as unknown as { bandeaux: Map<Element, string> }).bandeaux =
            vus;
        new MutationObserver(() => {
            for (const b of document.querySelectorAll(
                'mat-snack-bar-container'
            ))
                vus.set(b, b.textContent?.trim() || (vus.get(b) ?? ''));
        }).observe(document, {
            childList: true,
            subtree: true,
            characterData: true,
        });
    });
    return () =>
        page.evaluate(() => [
            ...(
                window as unknown as { bandeaux: Map<Element, string> }
            ).bandeaux.values(),
        ]);
}

/**
 * Le bandeau `phrase` (« Ton fournisseur ne répond pas ») part ; tous partis
 * (5 s chacun), il a été le seul, sans code, adresse ni anglais. Sa capture :
 * `capture`.
 */
async function unSeulBandeauEnMotsSimples(
    page: Page,
    bandeaux: () => Promise<string[]>,
    phrase = 'Ton fournisseur ne répond pas',
    capture = 'bandeau-xtream-injoignable.png'
): Promise<void> {
    const bandeau = page
        .locator('mat-snack-bar-container')
        .filter({ hasText: phrase })
        .last();
    await expect(bandeau).toBeVisible({ timeout: 20_000 });
    await expect(bandeau).toContainText('Réessaie dans un moment.');
    await page.screenshot({ path: test.info().outputPath(capture) });
    await expect(page.locator('mat-snack-bar-container')).toHaveCount(0, {
        timeout: 30_000,
    });
    const vus = await bandeaux();
    test.info().annotations.push({
        type: 'bandeaux',
        description: vus.join(' | '),
    });
    expect(vus).toHaveLength(1);
    for (const vu of vus)
        for (const technique of TECHNIQUE) expect(vu).not.toContain(technique);
}

/** Le compte ajouté et le français, une fois par essai ; rend l'adresse de Films. */
async function ajouterLeCompte(page: Page): Promise<string> {
    await addXtreamPortal(page, COMPTE);
    await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
    return `${page.url().replace(/\/vod.*$/, '')}/vod`;
}

/** Films (son adresse) chargé, une séance neuve ; sa 1re carte visible. */
async function ouvrirFilms(page: Page, films: string) {
    await page.goto(films);
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    const carte = page.locator('app-grid-list mat-card').first();
    await expect(carte).toBeVisible({ timeout: 20_000 });
    return carte;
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

test.describe('@telephone un fournisseur Xtream qui ne répond plus', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
    });

    test('le fournisseur ne répond pas, un film touché : un seul bandeau, en mots simples, pour les quatre corps du PC', async ({
        page,
    }) => {
        test.setTimeout(150_000);
        const films = await ajouterLeCompte(page);
        const bandeaux = await releverLesBandeaux(page);

        // Les corps que le PC écrit quand le fournisseur tombe, en 200 à une
        // requête (web-backend-app.ts, route /xtream).
        for (const [cas, corps] of [
            [
                'le fournisseur ne laisse entrer aucune connexion',
                {
                    message: 'Bad Gateway (ECONNREFUSED)',
                    status: 502,
                    code: 'ECONNREFUSED',
                },
            ],
            [
                'le PC ne trouve pas le nom du fournisseur',
                {
                    message: 'Provider URL host could not be resolved',
                    status: 400,
                },
            ],
            [
                'le fournisseur ne répond pas à temps',
                {
                    message: 'Bad Gateway (ECONNABORTED)',
                    status: 502,
                    code: 'ECONNABORTED',
                },
            ],
            [
                'la garde du PC a sauté le fournisseur',
                {
                    message: `Portal ${MOCK_SERVER} is not responding; skipped after repeated connection failures`,
                    status: 503,
                },
            ],
        ] as const) {
            await test.step(`${cas}, un film touché : un seul bandeau, en mots simples`, async () => {
                const carte = await ouvrirFilms(page, films);

                const tomber = (route: Route) => route.fulfill({ json: corps });
                await page.route('**/localhost:3000/xtream**', tomber);
                await carte.click();
                await page.waitForURL(/\/vod\/[^/]+\/[^/]+/, {
                    timeout: 15_000,
                });

                await unSeulBandeauEnMotsSimples(page, bandeaux);
                await page.unroute('**/localhost:3000/xtream**', tomber);
            });
        }
    });

    test("le fournisseur répond par une erreur, puis le PC refuse d'enregistrer son adresse : un seul bandeau à chaque fois, en mots simples", async ({
        page,
    }) => {
        test.setTimeout(120_000);
        const films = await ajouterLeCompte(page);
        const bandeaux = await releverLesBandeaux(page);

        // 3R-TEL-XTREAM-ERREUR-FOURNISSEUR-MUETTE-F5 (la 5, 11 déc. 2026) : le
        // fournisseur a RÉPONDU, par une erreur (503) ; le PC le dit dans les
        // mots du PC de bureau (provider-error.ts, xtreamProviderErrorBody).
        // Avant, aucun bandeau au téléphone, là où le PC le dit.
        await test.step('le fournisseur répond par une erreur, un film touché : un seul bandeau, en mots simples', async () => {
            const carte = await ouvrirFilms(page, films);

            const repondreUneErreur = (route: Route) =>
                route.fulfill({
                    json: {
                        message:
                            'Provider answered this request with an error (503)',
                        status: 503,
                    },
                });
            await page.route('**/localhost:3000/xtream**', repondreUneErreur);
            await carte.click();
            await page.waitForURL(/\/vod\/[^/]+\/[^/]+/, { timeout: 15_000 });

            const capture = 'bandeau-xtream-erreur-503.png';
            try {
                await unSeulBandeauEnMotsSimples(
                    page,
                    bandeaux,
                    'Ton fournisseur n’a pas pu répondre à cette demande',
                    capture
                );
            } catch (erreur) {
                // L'écran sans le bandeau attendu (l'« avant » de l'ancien code).
                await page.screenshot({
                    path: test.info().outputPath(capture),
                });
                throw erreur;
            }
            await page.unroute('**/localhost:3000/xtream**', repondreUneErreur);
        });

        await test.step("le PC refuse d'enregistrer l'adresse dont il ne trouve pas le nom : un seul bandeau, en mots simples", async () => {
            const carte = await ouvrirFilms(page, films);
            await carte.click();
            await page.waitForURL(/\/vod\/[^/]+\/[^/]+/, { timeout: 15_000 });
            const fiche = page.url();

            // La fiche rechargée : le téléphone enregistre de nouveau l'adresse
            // du fournisseur, et le PC la refuse (son nom introuvable).
            await refuserLEnregistrement(page, {
                message: 'Provider URL host could not be resolved',
                status: 400,
            });
            await page.goto(fiche);
            await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);

            await unSeulBandeauEnMotsSimples(page, bandeaux);
        });
    });
});

/**
 * Le PC refuse d'enregistrer l'adresse du fournisseur (`POST
 * /provider-targets`) avec `corps`, en 400 — l'en-tête CORS gardé : le
 * navigateur lit la réponse, comme celle du vrai PC.
 */
async function refuserLEnregistrement(
    page: Page,
    corps: Record<string, unknown>
): Promise<void> {
    const enTetes = {
        'access-control-allow-headers': 'content-type',
        'access-control-allow-methods': 'POST, OPTIONS',
        'access-control-allow-origin': new URL(page.url()).origin,
    };
    await page.route('**/localhost:3000/provider-targets**', (route) =>
        route.request().method() === 'OPTIONS'
            ? route.fulfill({ body: '', headers: enTetes })
            : route.fulfill({ json: corps, headers: enTetes, status: 400 })
    );
}
