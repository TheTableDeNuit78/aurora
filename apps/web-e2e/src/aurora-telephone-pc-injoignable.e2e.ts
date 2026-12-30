import { gzipSync } from 'node:zlib';
import type { Browser, BrowserContext, Page, Route } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { AURORA_STORAGE_BACKEND_URL } from './aurora-storage-backend.helpers';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * 3R-TEL-BANDEAU-PC-INJOIGNABLE-F4 (la 4, 10 déc. 2026) : au téléphone,
 * l'app demande tout au PC qui la sert ; quand il ne répond plus, le bandeau
 * disait « Échec de la requête Xtream : Http failure response for
 * http://<le PC>/xtream: 0 Unknown Error » — l'anglais d'Angular, l'adresse
 * du PC. Il dit en mots simples que le PC ne répond pas.
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium aurora-telephone-pc-injoignable`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'marketing', password: 'marketing' };

/**
 * Chaque bandeau ouvert dès maintenant, relevé (son texte, un par bandeau) :
 * un bandeau neuf chasse le précédent (MatSnackBar), un relevé ponctuel en
 * raterait.
 */
async function releverBandeaux(page: Page): Promise<() => Promise<string[]>> {
    await page.evaluate(() => {
        const vus = new Map<Element, string>();
        (window as unknown as { bandeaux: Map<Element, string> }).bandeaux =
            vus;
        new MutationObserver(() => {
            for (const b of document.querySelectorAll(
                'mat-snack-bar-container'
            ))
                vus.set(b, b.textContent?.trim() || (vus.get(b) ?? ''));
        }).observe(document.body, {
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
 * Le bandeau « Ton PC ne répond pas » part ; tous partis (5 s chacun), il a
 * été le seul, sans l'adresse du PC ni un mot technique.
 */
async function unSeulBandeauEnMotsSimples(
    page: Page,
    vus: () => Promise<string[]>
): Promise<void> {
    const bandeau = page
        .locator('mat-snack-bar-container')
        .filter({ hasText: 'Ton PC ne répond pas' })
        .last();
    await expect(bandeau).toBeVisible({ timeout: 15_000 });
    await expect(bandeau).toContainText('Réessaie dans un moment.');
    await page.screenshot({
        path: test.info().outputPath('bandeau-pc-injoignable.png'),
    });
    await expect(page.locator('mat-snack-bar-container')).toHaveCount(0, {
        timeout: 30_000,
    });
    const textes = await vus();
    test.info().annotations.push({
        type: 'bandeaux',
        description: textes.join(' | '),
    });
    expect(textes).toHaveLength(1);
    for (const technique of [
        'Échec de la requête Xtream',
        'Http failure',
        'Unknown Error',
        'Failed to fetch',
        'localhost',
        '/xtream',
    ])
        expect(textes[0]).not.toContain(technique);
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

test.describe('@telephone le PC qui sert l’app ne répond plus', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
    });

    test('un film touché, le code de la fiche déjà là ou pas encore : le bandeau dit que le PC ne répond pas', async ({
        page,
    }) => {
        test.setTimeout(120_000);
        await addXtreamPortal(page, COMPTE);
        await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
        const base = page.url().replace(/\/vod.*$/, '');
        const eteindre = (route: Route) => route.abort('connectionrefused');

        await test.step('une fiche ouverte : le bandeau dit que le PC ne répond pas, sans son adresse ni l’anglais d’Angular', async () => {
            await page.goto(`${base}/vod`);
            await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
            const carte = page.locator('app-grid-list mat-card').first();
            await expect(carte).toBeVisible({ timeout: 20_000 });

            // Chaque bandeau ouvert, relevé (son texte, un par bandeau) : un
            // bandeau neuf chasse le précédent (MatSnackBar), un relevé ponctuel
            // en raterait.
            await page.evaluate(() => {
                const vus = new Map<Element, string>();
                (
                    window as unknown as { bandeaux: Map<Element, string> }
                ).bandeaux = vus;
                new MutationObserver(() => {
                    for (const b of document.querySelectorAll(
                        'mat-snack-bar-container'
                    ))
                        vus.set(b, b.textContent?.trim() || (vus.get(b) ?? ''));
                }).observe(document.body, {
                    childList: true,
                    subtree: true,
                    characterData: true,
                });
            });
            const bandeaux = () =>
                page.evaluate(() => [
                    ...(
                        window as unknown as { bandeaux: Map<Element, string> }
                    ).bandeaux.values(),
                ]);

            // Le PC s'éteint : plus aucune réponse à l'adresse qui sert l'app —
            // le vrai XHR d'Angular échoue au statut 0, comme sans PC.
            await page.route('**/localhost:3000/xtream**', eteindre);
            await carte.click();
            await page.waitForURL(/\/vod\/[^/]+\/[^/]+/, { timeout: 15_000 });

            const bandeau = page
                .locator('mat-snack-bar-container')
                .filter({ hasText: 'Ton PC ne répond pas' })
                .last();
            await expect(bandeau).toBeVisible({ timeout: 15_000 });
            await expect(bandeau).toContainText('Réessaie dans un moment.');
            // Chaque bandeau dure 5 s : tous partis, ceux des autres requêtes
            // ratées de la fiche ont été vus aussi.
            await expect(page.locator('mat-snack-bar-container')).toHaveCount(
                0,
                {
                    timeout: 30_000,
                }
            );
            const vus = await bandeaux();
            test.info().annotations.push({
                type: 'bandeaux',
                description: vus.join(' | '),
            });
            // Un seul pour le clic : deux requêtes de la fiche échouent ensemble,
            // le 2e bandeau, la même phrase, chassait le 1er (un clignotement).
            expect(vus).toHaveLength(1);
            for (const vu of vus)
                for (const technique of [
                    'Échec de la requête Xtream',
                    'Http failure',
                    'Unknown Error',
                    'localhost:3000',
                    '/xtream',
                ])
                    expect(vu).not.toContain(technique);
            await page.screenshot({
                path: test.info().outputPath('bandeau-fiche-ouverte.png'),
            });
            await page.unroute('**/localhost:3000/xtream**', eteindre);
        });

        // 3R-TEL-PC-INJOIGNABLE-QUESTION-F4 (Hugo, 10 déc. 2026, 15:27 et 15:45 :
        // « Je n'ai pas vu le bandeau en bas de mon écran ») : Films ouvert, puis
        // Aurora quittée sur le PC tout de suite, avant que le téléphone ait
        // préchauffé le code des fiches (1 s, puis au repos : 6 s au plus). Plus
        // rien ne répond, ni /xtream, ni les modules pas encore chargés (le
        // téléphone joint le PC en http : aucun service worker ne les garde) : le
        // film touché ne s'ouvrait pas, sans un mot. Ici, le préchauffage, qui
        // attend le repos de la page, ne vient jamais : la coupure tombe avant.
        await test.step('Aurora quittée tout de suite, le code de la fiche pas encore chargé : le bandeau part', async () => {
            await page.addInitScript(() => {
                (
                    window as unknown as { requestIdleCallback: () => number }
                ).requestIdleCallback = () => 0;
            });
            await page.goto(`${base}/vod`);
            await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
            const carte = page.locator('app-grid-list mat-card').first();
            await expect(carte).toBeVisible({ timeout: 20_000 });
            const vus = await releverBandeaux(page);

            // Aurora quittée : le serveur du PC et ses fichiers ne répondent plus.
            await page.route('**/localhost:3000/**', eteindre);
            await page.route('**/*.js', eteindre);
            await carte.tap();

            await unSeulBandeauEnMotsSimples(page, vus);
            // La fiche, dont le code n'a pas pu venir, ne s'est pas ouverte.
            await expect(page).toHaveURL(/\/vod$/);
        });
    });
});

/** Un compte par processus d'essai (`--repeat-each`). */
const PORTAIL = { id: `phone-pc-cut-${process.pid}`, title: 'Phone PC cut' };
const COMPTE_PC = { username: 'user1', password: 'pass1' };
const CATALOGUE = `${AURORA_STORAGE_BACKEND_URL}/v1/aurora/catalog/${PORTAIL.id}/movie`;

/** Le catalogue des films comme le PC le pose : une catégorie, trois films. */
function catalogueDuPc() {
    return {
        version: 'v1',
        type: 'movie',
        categories: [
            {
                id: 7,
                name: 'FR | Action',
                playlist_id: PORTAIL.id,
                type: 'movies',
                xtream_id: 201,
                hidden: false,
                fr: 1,
            },
        ],
        items: [0, 1, 2].map((index) => ({
            id: 100 + index,
            category_id: 7,
            title: `Film ${index + 1}`,
            rating: '7',
            added: String(1_700_000_000 + index),
            poster_url: null,
            epg_channel_id: null,
            tv_archive: null,
            tv_archive_duration: null,
            direct_source: null,
            xtream_id: 500 + index,
            type: 'movie',
            backdrop_url: null,
            release_year: 2020,
            fr: 1,
        })),
    };
}

test.describe('@telephone @self-hosted le chemin de Hugo : Films du catalogue du PC, puis le PC quitté', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'One shared server database; touch emulation targets Chromium'
    );

    test.beforeEach(async ({ request }) => {
        await request.delete(
            `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${PORTAIL.id}`
        );
        const cree = await request.put(
            `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${PORTAIL.id}`,
            {
                data: {
                    _id: PORTAIL.id,
                    title: PORTAIL.title,
                    serverUrl: MOCK_SERVER,
                    ...COMPTE_PC,
                },
            }
        );
        expect(cree.ok()).toBe(true);
        const { instanceId } = (await (
            await request.get(`${AURORA_STORAGE_BACKEND_URL}/v1/instance`)
        ).json()) as { instanceId: string };
        const pose = await request.put(CATALOGUE, {
            headers: {
                'x-aurora-mirror': '1',
                'x-iptvnator-instance-id': instanceId,
                'content-type': 'application/json',
                'content-encoding': 'gzip',
            },
            data: gzipSync(JSON.stringify(catalogueDuPc())),
        });
        expect(pose.status()).toBe(204);
    });

    test.afterEach(async ({ request }) => {
        await request.delete(
            `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${PORTAIL.id}`
        );
    });

    // Hugo, 10 déc. 2026, 15:27 et 15:45 : Films ouvert au téléphone, Aurora
    // quittée sur le PC, un film touché — aucun bandeau en bas.
    test('Films ouvert, le PC quitté, un film touché : le bandeau part ; l’avis du haut dit le PC, comme lui', async ({
        browser,
    }) => {
        await filmTouchePcParti(
            browser,
            (route) => route.abort('connectionrefused'),
            async (page) => {
                // 3R-TEL-AVIS-HAUT-SERVEUR-MOT-F5 (la 5, 12 déc. 2026 ; Hugo, 10 déc. à
                // 15:03 : « en haut il me dit sreveur indisponible , les sources
                // enregistrees restant accessible ») : le PC quitté, l'avis du haut dit le
                // PC, comme le bandeau du bas, et plus « Serveur indisponible ».
                await test.step('Films ouvert, le PC quitté : l’avis du haut dit le PC, comme le bandeau', async () => {
                    // Le téléphone repris en main : la synchro regarde aussitôt
                    // (`focus`, source-sync.service.ts), sans attendre sa minuterie.
                    await page.evaluate(() =>
                        window.dispatchEvent(new Event('focus'))
                    );
                    const avis = page.locator(
                        '[data-test-id="source-sync-status"]'
                    );
                    await expect(avis).toContainText(
                        'Ton PC ne répond pas. Les sources enregistrées restent accessibles.',
                        { timeout: 20_000 }
                    );
                    await expect(avis).not.toContainText(
                        'Serveur indisponible'
                    );
                    await page.screenshot({
                        path: test
                            .info()
                            .outputPath('avis-haut-pc-injoignable.png'),
                    });
                });
            }
        );
    });

    // 3R-TEL-BANDEAU-PC-QUITTE-FICHE-OUVERTE-F5 (Hugo, 10 déc. 2026, 19:31 :
    // « Je l'ai toujours pas, donc je t'ai pris un screen ») : chez lui, le
    // pare-feu du PC, Aurora quittée, jette les paquets du téléphone sans les
    // refuser. Plus rien ne répond, ni refus ni réponse : la fiche, déjà
    // vérifiée, attendait le délai du téléphone (des minutes), sans bandeau.
    test('Films ouvert, le PC muet (ni réponse ni refus), un film touché : le bandeau part en quelques secondes', async ({
        browser,
    }) => {
        await filmTouchePcParti(browser, () => {
            // Ni réponse ni refus : la requête attend, comme chez lui.
        });
    });

    // 3R-TEL-BANDEAU-SOURCE-OFFLINE-CLE-F4 (la 4, 10 déc. 2026) : le PC
    // répond à sa vérification (`/v1/instance`), mais pas comme Aurora — un
    // autre programme sur son port, Aurora qui redémarre. Le bandeau disait
    // « Échec de la requête Xtream : SOURCE_SYNC.OFFLINE », la clé telle
    // quelle, et la fiche une raison inconnue.
    test('Films ouvert, le PC qui répond à sa vérification sans être Aurora, un film touché : le bandeau dit le PC, jamais la clé', async ({
        browser,
    }) => {
        test.setTimeout(120_000);
        const { context, page } = await telephoneSurFilms(browser);
        try {
            const cartes = page.locator('app-grid-list mat-card');
            const bandeaux = page.locator('mat-snack-bar-container');
            const xtream = (url: URL) =>
                url.origin === new URL(AURORA_STORAGE_BACKEND_URL).origin &&
                url.pathname.endsWith('/xtream');
            const refuser = (route: Route) => route.abort('connectionrefused');
            const vus = await releverBandeaux(page);

            // 1. Le PC ne répond pas à une requête : sa vérification est à
            // refaire (`source-proxy.ts`, status 0) ; dès lors, elle reçoit
            // une réponse qui n'est pas celle d'Aurora.
            await page.route(
                `${AURORA_STORAGE_BACKEND_URL}/v1/instance`,
                (route) =>
                    route.fulfill({
                        status: 503,
                        contentType: 'text/plain',
                        body: 'Service Unavailable',
                    })
            );
            await page.route(xtream, refuser);
            await cartes.first().tap({ timeout: 10_000 });
            await expect(bandeaux.first()).toBeVisible({ timeout: 10_000 });
            await expect(bandeaux).toHaveCount(0, { timeout: 30_000 });

            // 2. Le PC répond de nouveau à /xtream ; un autre film touché :
            // sa requête tombe à la vérification.
            await page.unroute(xtream, refuser);
            await page.goBack();
            await expect(cartes.nth(1)).toBeVisible({ timeout: 20_000 });
            await cartes.nth(1).tap({ timeout: 10_000 });
            await expect(bandeaux.last()).toBeVisible({ timeout: 10_000 });
            await page.screenshot({
                path: test.info().outputPath('bandeau-pc-pas-aurora.png'),
            });
            expect((await bandeaux.last().textContent())?.trim()).toContain(
                'Ton PC ne répond pas'
            );
            await expect(
                page.locator('[data-testid="vod-detail-failure-text"]')
            ).toContainText('Ton PC ne répond pas', { timeout: 5_000 });
            await expect(page.getByText(/SOURCE_SYNC/)).toHaveCount(0);
            await page.screenshot({
                path: test.info().outputPath('fiche-pc-pas-aurora.png'),
            });

            // Chaque bandeau des deux films, en mots simples.
            await expect(bandeaux).toHaveCount(0, { timeout: 30_000 });
            const textes = await vus();
            test.info().annotations.push({
                type: 'bandeaux',
                description: textes.join(' | '),
            });
            expect(textes.length).toBeGreaterThan(0);
            for (const texte of textes) {
                expect(texte).toContain('Ton PC ne répond pas');
                for (const technique of [
                    'SOURCE_SYNC',
                    'Échec de la requête Xtream',
                    'Http failure',
                    'localhost',
                ])
                    expect(texte).not.toContain(technique);
            }
        } finally {
            await context.close();
        }
    });
});

/**
 * Le chemin de Hugo : le téléphone se joint au PC, Films du catalogue du PC
 * ouvert, le préchauffage des fiches fini — la mise en place commune des
 * essais du PC qui part. Le contexte se ferme par l'appelant.
 */
async function telephoneSurFilms(
    browser: Browser
): Promise<{ context: BrowserContext; page: Page }> {
    const context = await browser.newContext({
        serviceWorkers: 'block',
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
    });
    await context.addInitScript((cle) => {
        localStorage.setItem(cle, 'fr');
    }, LANGUE);
    const page = await context.newPage();
    try {
        await page.route('**/assets/app-config.js', (route) =>
            route.fulfill({
                contentType: 'application/javascript',
                // SERVED_BY_PC : comme le serveur du PC le dit à la page
                // qu'il sert (hosted-web-app.ts).
                body: `window.__IPTVNATOR_CONFIG__ = { BACKEND_URL: ${JSON.stringify(AURORA_STORAGE_BACKEND_URL)}, SERVED_BY_PC: true };\n`,
            })
        );
        await page.route(/^https:\/\//, (route) => route.abort());
        // Ce téléphone ne voit que le compte de l'essai (la base du
        // serveur est commune aux e2e qui tournent en même temps).
        await page.route(
            (url) =>
                url.origin === new URL(AURORA_STORAGE_BACKEND_URL).origin &&
                url.pathname === '/v1/sources',
            async (route) => {
                if (route.request().method() !== 'GET') return route.fallback();
                const headers = { ...route.request().headers() };
                delete headers['if-none-match'];
                const response = await route.fetch({ headers });
                const liste = (await response.json()) as {
                    entries: { source: { id: string } }[];
                };
                await route.fulfill({
                    response,
                    json: {
                        ...liste,
                        entries: liste.entries.filter(
                            (entry) => entry.source.id === PORTAIL.id
                        ),
                    },
                });
            }
        );
        await page.goto(`/#c=phone-pc-cut-code`);
        await expect.poll(() => new URL(page.url()).hash).toBe('');
        await page.goto(`/workspace/xtreams/${PORTAIL.id}/vod`);
        await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
        await expect(
            page.locator('app-grid-list mat-card').first()
        ).toBeVisible({ timeout: 30_000 });
        // Le temps d'aller au PC et de quitter Aurora : le préchauffage
        // des fiches a tourné (1 s, puis au repos, 5 s au plus).
        await page.waitForTimeout(8000);
        return { context, page };
    } catch (error) {
        await context.close();
        throw error;
    }
}

/**
 * Le PC part (`couper` dit ce que deviennent ses requêtes), un film touché →
 * un seul bandeau en mots simples, en moins de 10 s (le guet du proxy : 2 s,
 * puis 5 s au plus pour la demande au PC), et la fiche qui le dit au lieu
 * d'attendre. `ensuite` : la suite de l'essai, la fiche ouverte et le PC parti.
 */
async function filmTouchePcParti(
    browser: Browser,
    couper: (route: Route) => Promise<void> | void,
    ensuite?: (page: Page) => Promise<void>
): Promise<void> {
    test.setTimeout(120_000);
    const { context, page } = await telephoneSurFilms(browser);
    try {
        const carte = page.locator('app-grid-list mat-card').first();
        const vus = await releverBandeaux(page);

        // Aurora quittée sur le PC : son serveur et les fichiers de l'app
        // ne répondent plus.
        await page.route(`${AURORA_STORAGE_BACKEND_URL}/**`, couper);
        await page.route('**/*.js', couper);
        const touche = Date.now();
        // A delay of its own: a card gone from the page (the shared server
        // wiped by another file's essay, 10 Dec 2026 at 21:56) made the tap
        // wait for it until the essay's 120 s, with no word of why.
        await carte.tap({ timeout: 10_000 });

        await expect(
            page
                .locator('mat-snack-bar-container')
                .filter({ hasText: 'Ton PC ne répond pas' })
        ).toBeVisible({ timeout: 10_000 });
        const delai = String(Date.now() - touche);
        test.info().annotations.push({
            type: 'delai-bandeau-ms',
            description: delai,
        });
        // Lu dans la sortie du rapporteur « line », qui tait les annotations.
        console.debug(`delai-bandeau-ms ${delai}`);
        await unSeulBandeauEnMotsSimples(page, vus);
        // La fiche n'attend plus des minutes : elle a sa réponse. C487 C
        // (3R-FICHE-HORS-LIGNE-F5 ; Hugo, 20:54 : « impossible de charger
        // cette fiche. C'est quand je n'ai pas de connexion ») : elle garde ce
        // qu'elle sait du film (sa tête, celle de la carte) et dit pourquoi
        // le reste manque, au lieu de « Impossible de charger cette fiche ».
        await expect(page.locator('.details__title')).toBeVisible({
            timeout: 1_000,
        });
        await expect(
            page.locator('[data-testid="vod-detail-failure-text"]')
        ).toContainText('Ton PC ne répond pas', { timeout: 1_000 });
        await expect(
            page.locator('[data-testid="vod-detail-failure-text"]')
        ).toContainText('la fiche complète revient seule');
        await expect(
            page.getByText('Impossible de charger cette fiche')
        ).toHaveCount(0);
        // L'icône ⚠ et le début de la phrase sur la même ligne, la phrase à
        // sa droite, « Réessayer » dessous : au téléphone, la phrase était
        // passée sous l'icône, laissée seule (capture du 11 déc. 2026, 02:53).
        const place = await page
            .locator('[data-testid="vod-detail-failure"]')
            .evaluate((ligne) => {
                const cadre = (selecteur: string) =>
                    ligne.querySelector(selecteur)?.getBoundingClientRect();
                const icone = cadre('mat-icon');
                const texte = cadre('span');
                const bouton = cadre('button');
                if (!icone || !texte || !bouton) {
                    return null;
                }
                return {
                    memeLigne: texte.top < icone.bottom,
                    aDroite: texte.left >= icone.right,
                    boutonDessous: bouton.top >= texte.bottom - 1,
                };
            });
        expect(place).toEqual({
            memeLigne: true,
            aDroite: true,
            boutonDessous: true,
        });
        await page.screenshot({
            path: test.info().outputPath('fiche-pc-muet.png'),
        });
        await ensuite?.(page);
    } finally {
        await context.close();
    }
}
