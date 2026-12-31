import type { Locator, Page, Route } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addStalkerPortal,
    fillStalkerPortalForm,
    interceptStalkerRequests,
    MOCK_SERVER,
} from './stalker-portal.fixture';
import { showStalkerPortals } from './stalker-portals.helpers';
import { showM3uPlaylists } from './workspace-bar.helpers';

/**
 * 3R-TEL-BANDEAU-STALKER-F4 (la 4, 10 déc. 2026) : au téléphone, un portail
 * Stalker coupé disait « Échec de la requête Stalker : HTTP Error 502: Bad
 * Gateway (ENOTFOUND) (statut 502) » — et, la garde de connexion du PC
 * sautée, l'adresse du portail. Il dit en mots simples que le fournisseur ne
 * répond pas, une fois, sans code ni adresse.
 *
 * Le PC (web-backend) répond toujours HTTP 200 avec un corps d'erreur : ses
 * deux corps sont rejoués tels qu'il les écrit (provider-error.ts,
 * host-guard.ts).
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium aurora-telephone-stalker-injoignable`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 */

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

test.beforeEach(async ({ page }) => {
    await configureMockProviderBackend(page);
    await page.goto('/');
    await interceptStalkerRequests(page);
});

/**
 * L'app en français par les Réglages, puis la page d'avant. Enregistrés (la
 * méthode « Stalker portal » y allume « Portails Stalker », C546 D), ils
 * gardent leur langue et l'emportent sur celle du démarrage : la poser dans
 * `localStorage` ne suffit plus.
 */
async function passerEnFrancais(page: Page): Promise<void> {
    const avant = page.url();
    await page.goto('/workspace/settings/general');
    await page.getByTestId('select-language').click();
    await page.locator('mat-option[data-test-id="fr"]').click();
    const enregistrer = page.getByTestId('save-settings');
    // Un envoi de formulaire qu'Angular arrête : aucune navigation à attendre.
    await enregistrer.click({ noWaitAfter: true });
    await expect(enregistrer).toBeHidden();
    await page.goto(avant);
}

/**
 * Chaque bandeau ouvert, relevé dès le chargement suivant de la page (un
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

/** La boîte d'un élément à l'écran ; absente, l'essai tombe en le disant. */
async function boite(
    element: Locator
): Promise<{ x: number; y: number; width: number; height: number }> {
    const b = await element.boundingBox();
    if (!b) throw new Error(`Pas à l'écran : ${element}`);
    return b;
}

test.describe('@telephone un portail Stalker qui ne répond plus', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
    });

    // Le nom du portail que le PC ne trouve pas (son Internet coupé, le domaine
    // parti) : sa règle d'adresse l'arrête avant toute connexion
    // (provider-url-policy.ts), en 400.
    const nomIntrouvable = {
        message: 'Provider URL host could not be resolved',
        status: 400,
    };
    // Le portail tombe : le PC répond désormais par son corps d'erreur —
    // toujours en 200 à une requête ; en 400 quand il refuse d'enregistrer
    // l'adresse.
    const repondre =
        (corps: Record<string, unknown>) =>
        async (page: Page): Promise<() => Promise<void>> => {
            const chemin = '**/localhost:3000/stalker**';
            const tombe = (route: Route) => route.fulfill({ json: corps });
            await page.route(chemin, tombe);
            return () => page.unroute(chemin, tombe);
        };
    test('le fournisseur ne répond pas, de trois façons : un seul bandeau à chaque fois, en mots simples, sans code ni adresse', async ({
        page,
    }) => {
        test.setTimeout(150_000);
        await addStalkerPortal(page);
        await passerEnFrancais(page);
        const bandeaux = await releverLesBandeaux(page);

        for (const [cas, tomber] of [
            [
                'le portail ne laisse entrer aucune connexion',
                repondre({
                    message: 'Bad Gateway (ECONNREFUSED)',
                    status: 502,
                    code: 'ECONNREFUSED',
                }),
            ],
            [
                'la garde du PC a sauté le portail',
                repondre({
                    message: `Portal ${MOCK_SERVER} is not responding; skipped after repeated connection failures`,
                    status: 502,
                }),
            ],
            // À une requête, ce corps suit le chemin d'ECONNREFUSED
            // (host-unreachable.util.spec.ts).
            [
                "le PC ne trouve pas le nom du portail à l'enregistrement de son adresse",
                (page: Page) => refuserLEnregistrement(page, nomIntrouvable),
            ],
        ] as const) {
            await test.step(`${cas} : un seul bandeau, en mots simples, sans code ni adresse`, async () => {
                const relever = await tomber(page);
                await page.reload();
                await expect(page.locator('html')).toHaveAttribute(
                    'lang',
                    /^fr/
                );

                const bandeau = page
                    .locator('mat-snack-bar-container')
                    .filter({ hasText: 'Ton fournisseur ne répond pas' })
                    .last();
                await expect(bandeau).toBeVisible({ timeout: 20_000 });
                await expect(bandeau).toContainText('Réessaie dans un moment.');
                // Chaque bandeau dure 5 s : tous partis, ceux des autres requêtes
                // ratées de l'écran ont été vus aussi.
                await expect(
                    page.locator('mat-snack-bar-container')
                ).toHaveCount(0, { timeout: 30_000 });
                const vus = await bandeaux();
                test.info().annotations.push({
                    type: 'bandeaux',
                    description: vus.join(' | '),
                });
                expect(vus).toHaveLength(1);
                for (const vu of vus)
                    for (const technique of [
                        'Échec de la requête Stalker',
                        'HTTP Error',
                        'Bad Gateway',
                        'ECONNREFUSED',
                        'ENOTFOUND',
                        'Provider URL',
                        'Http failure',
                        'Portal',
                        'localhost:',
                        'statut',
                    ])
                        expect(vu).not.toContain(technique);
                await page.screenshot({
                    path: test
                        .info()
                        .outputPath('bandeau-stalker-injoignable.png'),
                });
                await relever();
            });
        }
    });

    test("le PC ne répond plus : un seul bandeau, au-dessus de la barre d'onglets, parti dès le PC revenu", async ({
        page,
    }) => {
        test.setTimeout(150_000);
        await addStalkerPortal(page);
        await passerEnFrancais(page);
        const portail = page.url();
        const bandeaux = await releverLesBandeaux(page);
        const couper = (route: Route) => route.abort('connectionrefused');

        // 3R-TEL-BANDEAU-STALKER-PC-MUET-F4 (le plan de la 4, 10 déc. 2026) : le
        // PC qui sert le téléphone ne répond plus du tout. Avant : « Échec de la
        // requête Stalker : Failed to fetch (statut —) » ou, l'adresse pas encore
        // enregistrée, l'anglais d'Angular avec l'adresse du PC. Comme Xtream
        // (aurora-telephone-pc-injoignable.e2e.ts) : « Ton PC ne répond pas ».
        for (const [cas, chemin] of [
            ['le PC ne répond plus', '**/localhost:3000/stalker**'],
            [
                "le PC ne répond plus à l'enregistrement de l'adresse",
                '**/localhost:3000/provider-targets**',
            ],
        ] as const) {
            await test.step(`${cas} : un seul bandeau, « Ton PC ne répond pas », sans anglais ni adresse`, async () => {
                await page.route(chemin, couper);
                await page.goto(portail);
                await expect(page.locator('html')).toHaveAttribute(
                    'lang',
                    /^fr/
                );

                const bandeau = page
                    .locator('mat-snack-bar-container')
                    .filter({ hasText: 'Ton PC ne répond pas' })
                    .last();
                await expect(bandeau).toBeVisible({ timeout: 20_000 });
                await expect(bandeau).toContainText('Réessaie dans un moment.');
                await expect(
                    page.locator('mat-snack-bar-container')
                ).toHaveCount(0, { timeout: 30_000 });
                const vus = await bandeaux();
                test.info().annotations.push({
                    type: 'bandeaux',
                    description: vus.join(' | '),
                });
                expect(vus).toHaveLength(1);
                for (const technique of [
                    'Échec de la requête Stalker',
                    'Failed to fetch',
                    'Http failure',
                    'Unknown Error',
                    'fournisseur',
                    'localhost:',
                    'statut',
                ])
                    expect(vus[0]).not.toContain(technique);
                await page.screenshot({
                    path: test.info().outputPath('bandeau-stalker-pc-muet.png'),
                });
                await page.unroute(chemin, couper);
            });
        }

        // 3R-TEL-BANDEAU-STALKER-RESTE-APRES-RETOUR-F5 (la 5, 11 déc. 2026) : le PC
        // revenu, la réponse Stalker suivante ne fermait pas le bandeau de la
        // panne — il restait jusqu'à 5 s à côté du contenu revenu, faux. Xtream le
        // fermait déjà (xtream-fiche-hors-ligne.e2e.ts) ; Stalker aussi, désormais.
        const chemin = '**/localhost:3000/stalker**';
        await test.step('le PC revenu, le bandeau « Ton PC ne répond pas » part avec la réponse suivante', async () => {
            await page.route(chemin, couper);
            await page.goto(portail);
            await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
            await expect(
                page
                    .locator('mat-snack-bar-container')
                    .filter({ hasText: 'Ton PC ne répond pas' })
                    .last()
            ).toBeVisible({ timeout: 20_000 });
            const vu = Date.now();

            // Le PC répond de nouveau ; un autre écran demande au portail.
            await page.unroute(chemin, couper);
            const repondu = page.waitForResponse(
                (reponse) => reponse.url().includes('/stalker?') && reponse.ok()
            );
            // Un vrai toucher, le bandeau encore là : il se pose au-dessus de la
            // barre d'onglets (3R-TEL-BANDEAU-COUVRE-ONGLETS-F5, l'étape suivante) ;
            // avant, il la couvrait, et ce tap() attendait son départ (5 s).
            await page.getByTestId('bottom-tab-series').tap({ timeout: 1_500 });
            await repondu;
            // Pas de faux vert : répondu tard, le bandeau serait parti de lui-même
            // (5 s), sur l'ancien code aussi.
            expect(
                Date.now() - vu,
                'le portail répond avant la fin du bandeau (5 s)'
            ).toBeLessThan(2_500);
            try {
                await expect(
                    page.locator('mat-snack-bar-container')
                ).toHaveCount(0, { timeout: 1_500 });
            } finally {
                // L'écran du retour, le bandeau parti — ou, sur l'ancien code,
                // encore là (la capture « avant »).
                await page.screenshot({
                    path: test.info().outputPath('stalker-pc-revenu.png'),
                });
            }
        });

        // 3R-TEL-BANDEAU-COUVRE-ONGLETS-F5 (la 5, 11 déc. 2026) : le bandeau,
        // pleine largeur tout en bas, couvrait la barre d'onglets — un toucher sur
        // un onglet allait au bandeau jusqu'à son départ (5 s ; le tap() de
        // l'étape d'avant attendait 5,04 s). Il se pose au-dessus de la barre.
        await test.step("le bandeau se pose au-dessus de la barre d'onglets : un toucher va à l'onglet", async () => {
            await page.route(chemin, couper);
            await page.goto(portail);
            const bandeau = page
                .locator('mat-snack-bar-container')
                .filter({ hasText: 'Ton PC ne répond pas' })
                .last();
            await expect(bandeau).toBeVisible({ timeout: 20_000 });
            // Entré pour de bon : Material le fait grandir de 0,8 à 1, et plus
            // petit, son bas remonte d'environ 6 px — un bandeau qui mord un
            // peu sur la barre passait. Sa taille et son opacité vont ensemble.
            await expect(bandeau).toHaveCSS('opacity', '1');
            const onglet = page.getByTestId('bottom-tab-series');
            try {
                const b = await boite(bandeau);
                const barre = await boite(
                    page.locator('app-workspace-shell-bottom-bar')
                );
                expect(
                    b.y + b.height,
                    'le bas du bandeau, au-dessus de la barre'
                ).toBeLessThanOrEqual(barre.y + 0.5);
                // Le point d'un toucher au milieu de l'onglet : l'onglet lui-même.
                const o = await boite(onglet);
                expect(
                    await page.evaluate(
                        ([x, y]) =>
                            document
                                .elementFromPoint(x, y)
                                ?.closest(
                                    '[data-test-id="bottom-tab-series"]'
                                ) != null,
                        [o.x + o.width / 2, o.y + o.height / 2]
                    ),
                    "un toucher au milieu de l'onglet arrive à l'onglet"
                ).toBe(true);
            } finally {
                // Le bandeau au-dessus des onglets — ou, sur l'ancien code, dessus
                // (la capture « avant »).
                await page.screenshot({
                    path: test
                        .info()
                        .outputPath('bandeau-au-dessus-des-onglets.png'),
                });
            }
            // Un vrai toucher, le bandeau encore là : l'onglet le prend aussitôt.
            await expect(bandeau).toBeVisible();
            await onglet.tap({ timeout: 1_500 });
            await expect(onglet).toHaveClass(/is-active/);
        });
    });

    // La case de Hugo, qui n'a aucun portail Stalker : il en ajoute un dont le
    // PC ne trouve pas le nom. L'ajout passe (« ajouté sans validation » :
    // stalker-portal-import.component.ts, une adresse façon panneau), puis
    // l'app l'ouvre. En anglais : l'aide d'ajout lit ses libellés anglais.
    test('un portail ajouté dont le PC ne trouve pas le nom : « ajouté sans validation », puis le bandeau simple, une fois', async ({
        page,
    }) => {
        await refuserLEnregistrement(page, nomIntrouvable);
        // « Portails Stalker » et « Playlists M3U » (la porte de la boîte
        // d'ajout, #3309) allumés avant le rechargement, où le relevé
        // commence (C546 D) : leur « Settings saved » n'est pas un bandeau du
        // portail, et les réglages tiennent au rechargement.
        await showStalkerPortals(page);
        await showM3uPlaylists(page);
        const bandeaux = await releverLesBandeaux(page);
        await page.reload();
        await fillStalkerPortalForm(page, { name: 'Portail introuvable' });

        const simple = 'Your provider is not answering right now';
        await expect(
            page
                .locator('mat-snack-bar-container')
                .filter({ hasText: simple })
                .last()
        ).toBeVisible({ timeout: 20_000 });
        await expect(page.locator('mat-snack-bar-container')).toHaveCount(0, {
            timeout: 30_000,
        });
        const vus = await bandeaux();
        test.info().annotations.push({
            type: 'bandeaux',
            description: vus.join(' | '),
        });
        expect(vus.filter((vu) => vu.includes(simple))).toHaveLength(1);
        for (const vu of vus) {
            expect(
                vu.includes(simple) ||
                    vu.includes(
                        'The portal did not respond. It was added without validation.'
                    )
            ).toBe(true);
            for (const technique of [
                'Stalker request failed',
                'HTTP Error',
                'Http failure',
                'Provider URL',
                'localhost:',
                'status',
            ])
                expect(vu).not.toContain(technique);
        }
    });
});

/**
 * Le PC refuse d'enregistrer l'adresse du portail avec `corps`, en 400, avec
 * les en-têtes d'une autre origine (l'app et lui n'ont pas le même port) ;
 * rend de quoi le lever.
 */
async function refuserLEnregistrement(
    page: Page,
    corps: { message: string; status: number }
): Promise<() => Promise<void>> {
    const enTetes = {
        'access-control-allow-headers': 'content-type',
        'access-control-allow-methods': 'POST, OPTIONS',
        'access-control-allow-origin': new URL(page.url()).origin,
    };
    const chemin = '**/localhost:3000/provider-targets**';
    const refuser = (route: Route) =>
        route.request().method() === 'OPTIONS'
            ? route.fulfill({ body: '', headers: enTetes })
            : route.fulfill({ json: corps, headers: enTetes, status: 400 });
    await page.route(chemin, refuser);
    return () => page.unroute(chemin, refuser);
}
