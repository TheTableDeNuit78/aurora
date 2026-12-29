import type {
    APIRequestContext,
    Browser,
    Locator,
    Page,
    Request,
} from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * Les maquettes du téléphone, le grand titre (T-HERO, 3R-TEL-ACCUEIL /
 * FILMS / SERIES) : sur un téléphone tenu debout, des cartes que le doigt
 * fait glisser, aimantées, les voisines visibles, « Lire » rose et l'étoile,
 * puis une barrette par titre ; sur le PC, la vitrine ne change pas (Hugo,
 * 7 déc. 2026 à 19:53, #2170 : « fait les autres ecrans de telephone »).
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

/**
 * Le compte ajouté, quatre de ses films en favoris (le faux serveur n'a ni
 * historique ni favoris : sans eux, l'accueil est vide), l'app en français,
 * puis l'accueil.
 */
async function preparer(
    page: Page,
    request: APIRequestContext
): Promise<string[]> {
    await addXtreamPortal(page, COMPTE);
    const chemin = new URL(page.url()).pathname.replace(/\/vod.*$/, '');
    const id = decodeURIComponent(chemin.split('/').pop() ?? '');
    if (!id) throw new Error('playlist sans identifiant');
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
        ({ id, films, langue }) => {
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
                    poster_url: '/assets/icons/icon-192x192.png',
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
            localStorage.setItem(langue, 'fr');
        },
        { id, films, langue: LANGUE }
    );
    await page.goto('/workspace/dashboard');
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    return films.map((f) => f.name);
}

/** Les images que Chrome dessine pendant ce temps-là. */
async function dessinees(
    browser: Browser,
    page: Page,
    ms: number
): Promise<number> {
    await browser.startTracing(page, {
        categories: [
            'devtools.timeline.frame',
            'disabled-by-default-devtools.timeline.frame',
        ],
    });
    // eslint-disable-next-line playwright/no-wait-for-timeout -- on compte ce qui se dessine pendant ce temps-là
    await page.waitForTimeout(ms);
    const trace = JSON.parse(
        (await browser.stopTracing()).toString('utf8')
    ) as { traceEvents: { name: string }[] };
    return trace.traceEvents.filter(({ name }) => name === 'DrawFrame').length;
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

test.describe('@telephone le grand titre au téléphone tenu debout', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: TELEPHONE, hasTouch: true, isMobile: true });

    test('des cartes qui glissent sous le doigt, puis le titre touché ouvre la fiche, sans la lancer', async ({
        page,
        request,
    }) => {
        test.setTimeout(60_000);
        await preparer(page, request);

        await test.step('des cartes qui glissent, la voisine visible, « Lire » rose, la barrette suit le doigt', async () => {
            const vitrine = page.locator('lib-dashboard-hero-phone');
            await expect(vitrine).toBeVisible({ timeout: 20_000 });
            // Plus rien de la scène du PC au téléphone.
            await expect(
                page.locator('lib-dashboard-hero .hero__backdrop')
            ).toHaveCount(0);
            const cartes = vitrine.locator('.hero-phone__card');
            await expect.poll(() => cartes.count()).toBeGreaterThanOrEqual(2);

            // La rotation arrêtée d'abord : rien ne bouge que le doigt.
            const pause = vitrine.getByTestId('dashboard-hero-pause');
            await pause.tap();
            await expect(pause).toHaveAttribute('aria-pressed', 'true');

            // 1re carte : 16 px du bord, 86 % de la largeur utile, en 4/5 ; la
            // 2e dépasse à droite, dans l'écran.
            const une = await boite(cartes.nth(0));
            const deux = await boite(cartes.nth(1));
            expect(Math.round(une.x)).toBe(16);
            expect(
                Math.abs(une.width - 0.86 * (TELEPHONE.width - 32))
            ).toBeLessThan(2);
            expect(Math.abs(une.height - une.width * 1.25)).toBeLessThan(2);
            expect(deux.x).toBeGreaterThan(une.x + une.width);
            expect(deux.x).toBeLessThan(TELEPHONE.width);

            // « Lire » rose, 48 px, et l'étoile, dans la carte montrée.
            const montree = vitrine.locator(
                '.hero-phone__card[aria-current="true"]'
            );
            await expect(montree).toHaveCount(1);
            const lire = montree.locator('.hero-phone__primary');
            await expect(lire).toBeVisible();
            expect(Math.round((await boite(lire)).height)).toBe(48);
            await expect(lire).toHaveCSS(
                'background-image',
                /rgb\(247, 176, 220\)/
            );
            await expect(montree.locator('.hero-phone__star')).toBeVisible();

            // Une barrette par carte ; la 1re pleine.
            const barrettes = vitrine.getByTestId('dashboard-hero-dot');
            await expect(barrettes).toHaveCount(await cartes.count());
            await expect(barrettes.nth(0)).toHaveAttribute(
                'aria-current',
                'true'
            );

            // Le doigt pousse la piste jusqu'à la 2e carte : au repos, elle est
            // la carte montrée, et sa barrette s'allume.
            const piste = vitrine.locator('.hero-phone__track');
            await piste.evaluate((el) => {
                const carte =
                    el.querySelectorAll<HTMLElement>('.hero-phone__card')[1];
                el.scrollTo({
                    left:
                        carte.offsetLeft +
                        carte.offsetWidth / 2 -
                        el.clientWidth / 2,
                });
            });
            await expect(barrettes.nth(1)).toHaveAttribute(
                'aria-current',
                'true'
            );
            await expect(cartes.nth(1)).toHaveAttribute('aria-current', 'true');
            await expect(barrettes.nth(0)).not.toHaveAttribute(
                'aria-current',
                'true'
            );

            // Une barrette touchée ramène sa carte sous le doigt.
            await barrettes.nth(0).tap();
            await expect(cartes.nth(0)).toHaveAttribute('aria-current', 'true');
            await expect
                .poll(() => piste.evaluate((el) => Math.round(el.scrollLeft)))
                .toBe(0);
        });

        // Le choix C120 1 de Hugo (24 nov. 2026) : « Un clic sur le titre ouvre
        // la fiche » — au téléphone, le doigt posé sur le titre (la carte hors de
        // ses boutons) ouvre la fiche du film, sans le lancer.
        await test.step('le doigt sur le titre ouvre la fiche du film, sans le lancer', async () => {
            const vitrine = page.locator('lib-dashboard-hero-phone');
            await expect(vitrine).toBeVisible({ timeout: 20_000 });
            const pause = vitrine.getByTestId('dashboard-hero-pause');
            // Encore en pause : la retoucher relancerait la rotation.
            await expect(pause).toHaveAttribute('aria-pressed', 'true');

            const montree = vitrine.locator(
                '.hero-phone__card[aria-current="true"]'
            );
            const titre = montree.locator('.hero-phone__title');
            await expect(titre).toBeVisible();
            // Le doigt là où le titre est dessiné : le texte laisse passer le
            // toucher jusqu'au lien de la carte.
            const b = await boite(titre);
            await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);

            await expect(page).not.toHaveURL(/\/workspace\/dashboard$/);
            await expect(
                page.locator('[data-testid="vod-primary-action"]')
            ).toBeVisible({ timeout: 20_000 });
            await page.waitForTimeout(2_000);
            await expect(page.locator('app-web-player-view')).toHaveCount(0);
        });
    });

    // L'app mobile, 3.20 : un seul point qui bat sans fin garde tout l'écran
    // en train de dessiner, et empêche le téléphone de ralentir le sien. Les
    // points battent quelques secondes puis restent allumés ; la vitrine
    // s'arrête une fois hors de l'écran. Le compte se prouve d'abord sur la
    // vitrine qui tourne : là, Chrome dessine.
    test('rien ne se dessine quand rien ne se passe : l’Accueil sous sa vitrine, Direct, les comptes, les Favoris vides', async ({
        page,
        request,
        browser,
    }) => {
        test.setTimeout(180_000);
        // Trois secondes de suite sans une image : une minuterie de l'app
        // peut en demander une de temps en temps, jamais une animation.
        const immobile = (ecran: string) =>
            expect
                .poll(() => dessinees(browser, page, 3_000), {
                    message: `images dessinées en 3 s, ${ecran}`,
                    timeout: 45_000,
                    intervals: [0],
                })
                .toBe(0);
        await preparer(page, request);
        const compte = await page.evaluate(
            () =>
                Object.keys(
                    JSON.parse(localStorage.getItem('xtream-favorites') ?? '{}')
                )[0]
        );

        await test.step('l’Accueil', async () => {
            const vitrine = page.getByTestId('dashboard-hero');
            await expect(
                vitrine.locator('.hero-phone__fill--running')
            ).toBeVisible({ timeout: 20_000 });
            await expect(vitrine).not.toHaveClass(/hero--paused/);
            await expect
                .poll(() => dessinees(browser, page, 2_000), {
                    timeout: 45_000,
                    intervals: [0],
                })
                .toBeGreaterThan(10);

            // La page du faux compte est courte : de quoi descendre dessous.
            await page.locator('lib-dashboard-hero').evaluate((el) => {
                const suite = document.createElement('div');
                suite.style.height = '2000px';
                el.after(suite);
                suite.scrollIntoView({ block: 'end' });
            });
            await expect(vitrine).not.toBeInViewport();
            await expect(vitrine).toHaveClass(/hero--paused/);
            await immobile('l’Accueil sous sa vitrine');

            await vitrine.evaluate((el) => el.scrollIntoView());
            await expect(vitrine).not.toHaveClass(/hero--paused/);
        });

        await test.step('Direct', async () => {
            await page.goto(`/workspace/xtreams/${compte}/live`);
            await expect(
                page
                    .locator('#live-channel-tiles .channel-tile-live-dot')
                    .first()
            ).toBeVisible({ timeout: 20_000 });
            await immobile('Direct');
        });

        await test.step('les comptes', async () => {
            await page.goto('/workspace/sources');
            await expect(
                page.locator('.state__dot--alive').first()
            ).toBeVisible({
                timeout: 20_000,
            });
            await immobile('les comptes');
        });

        await test.step('les Favoris vides', async () => {
            await page.evaluate(() => {
                localStorage.removeItem('xtream-favorites');
                localStorage.removeItem('xtream-collection-items');
            });
            await page.goto('/workspace/global-favorites');
            await expect(page.locator('.fav-empty__halo')).toBeVisible({
                timeout: 20_000,
            });
            await immobile('les Favoris vides');
        });
    });
});

test.describe('@telephone le grand titre sur le PC', () => {
    test('la vitrine du PC ne change pas : sa scène, aucune carte du téléphone', async ({
        page,
        request,
    }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await preparer(page, request);
        // L'Accueil lit lui-même le compte, une fois par chargement, quand ses
        // rangées sont là (l'avis du fournisseur) : chargé à neuf, cette
        // lecture passée, seules celles de la souris se comptent plus bas.
        const compteLu = (demande: Request) => {
            const adresse = new URL(demande.url());
            return (
                adresse.pathname.endsWith('/xtream') &&
                adresse.searchParams.get('action') === 'get_account_info'
            );
        };
        await page.goto('about:blank');
        const parLAccueil = page.waitForRequest(compteLu);
        await page.goto('/workspace/dashboard');
        await parLAccueil;
        // La diapositive montrée et son image de fond : la scène du PC.
        await expect(
            page
                .locator('lib-dashboard-hero')
                .getByTestId('dashboard-hero-slide')
        ).toBeVisible({ timeout: 20_000 });
        await expect(
            page.locator('lib-dashboard-hero .hero__backdrop--active')
        ).toHaveCount(1);
        await expect(page.locator('lib-dashboard-hero-phone')).toHaveCount(0);
        await expect(page.locator('.hero-phone__card')).toHaveCount(0);

        // 5-VITRINE-PLACE-DEMANDEE-AVANT-LE-CLIC-F5 : la souris posée sur
        // « Lire », sans clic, demande déjà combien de places prend le compte ;
        // sa fiche, qui lance en arrivant, n'attend plus la réponse.
        const places: string[] = [];
        page.on('request', (demande) => {
            if (compteLu(demande)) places.push(demande.url());
        });
        const vitrine = page.locator('lib-dashboard-hero');
        const lire = vitrine.getByTestId('dashboard-hero-primary-action');
        await expect(lire).toContainText('Lire');
        await lire.hover();
        await expect.poll(() => places.length).toBe(1);

        // La vitrine tourne toutes les 6 s, même sous une souris laissée là,
        // et la réponse ne vaut que 10 s : le « Lire » du titre suivant arrive
        // sous la souris, qui n'a pas bougé, et rien ne se redemande. Son nom
        // le dit : quatre favoris ont tous la même adresse.
        const titre = vitrine.getByTestId('dashboard-hero-slide').locator('h2');
        const premier = (await titre.innerText()).trim();
        await page.evaluate(() => {
            const vraie = Date.now.bind(Date);
            Date.now = () => vraie() + 11_000;
        });
        await vitrine
            .locator('[data-test-id="dashboard-hero-dot"]:not([aria-current])')
            .last()
            .evaluate((bouton: HTMLElement) => bouton.click());
        await expect(titre).not.toHaveText(premier);
        await expect(lire).toContainText('Lire');
        await expect
            .poll(() => lire.evaluate((bouton) => bouton.matches(':hover')))
            .toBe(true);
        // eslint-disable-next-line playwright/no-wait-for-timeout -- la souris posée 0,15 s demande : le temps de voir qu'elle ne l'a pas fait
        await page.waitForTimeout(600);
        expect(places).toHaveLength(1);

        // Appuyé, « Lire » redemande : la réponse d'avant était bien trop vieille.
        await page.mouse.down();
        await expect.poll(() => places.length).toBe(2);
        await expect(page).toHaveURL(/\/workspace\/dashboard$/);
    });
});
