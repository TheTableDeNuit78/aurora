import type { APIRequestContext, Page } from '@playwright/test';
import { pictureForCase } from './case-picture.helpers';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { filmsGardes, importFini } from './telephone-import.fixture';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * « Afficher seulement le contenu en français » au téléphone
 * (3R-TEL-LANGUE-CONTENU-F5) : sur le PC, la base retire de Films, Séries et
 * Direct chaque titre et chaque catégorie d'une autre langue ; au téléphone,
 * le magasin ne le faisait pas (T-CATALOGUE-A, 7 déc. 2026 à 21:29) — Hugo
 * regarde Aurora sur son téléphone par le serveur de son PC (8 déc. 2026 à
 * 01:33). Coché : seul le français ; décoché : tout revient.
 *
 * Le compte `langues` du faux serveur : 6 films et 6 séries, 2 « FR - », les
 * 4 autres « DE - » ; le compte `ecoute` : une catégorie de films
 * « VOD - DOCUMENTAIRE [NL] ». Le compte `prefixes` ne sert pas : aucune de
 * ses catégories n'est d'une autre langue (scenarios.ts, PREFIXED_CATEGORY_NAMES).
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium --grep @telephone`.
 */

const LANGUE = 'iptvnator:preferred-language';
const LANGUES = { username: 'langues', password: 'langues' };
const ECOUTE = { username: 'ecoute', password: 'ecoute' };
const TELEPHONE = { width: 390, height: 844 };
/** Les cartes de Films et de Séries (aurora-telephone-films.e2e.ts). */
const CARTES = 'app-grid-list.grid-list--aurora .grid-list__grid > mat-card';
/** `langues` : 2 titres « FR - » sur 6, par type (scenario-fixtures.ts). */
const FRANCAIS = 2;
const TOUS = 6;
/** « Aussi en français », sa catégorie de films (french-audio.util.ts). */
const AUSSI_EN_FRANCAIS = '2000000001';

/**
 * Le nom de chaque carte tel que le fournisseur l'écrit : la carte montre
 * « Le film » et met « DE » à part, mais garde le nom entier dans son
 * infobulle (`title`, grid-list.aurora-cards.spec.ts) ; sans TMDB ici (les
 * adresses https sont coupées), rien ne le renomme.
 */
async function textesDesCartes(page: Page): Promise<string[]> {
    return page
        .locator(CARTES)
        .evaluateAll((cartes) =>
            cartes.map((carte) => (carte.getAttribute('title') ?? '').trim())
        );
}

/** Le nombre de « N résultat(s) », ou -1 tant qu'il n'est pas écrit. */
async function resultats(page: Page): Promise<number> {
    const texte = await page.getByTestId('catalog-result-count').innerText();
    const nombre = /(\d+)\s*résultat/.exec(texte.replace(/\s(?=\d)/g, ''));
    return nombre ? Number(nombre[1]) : -1;
}

/** Le compte ajouté (Films s'ouvre), l'app en français, Films relu. */
async function ouvrirFilms(
    page: Page,
    compte: { username: string; password: string }
): Promise<void> {
    await addXtreamPortal(page, compte);
    await page.evaluate((langue) => localStorage.setItem(langue, 'fr'), LANGUE);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    await expect(page.getByTestId('catalog-result-count')).toHaveText(
        /\d+ résultat/,
        { timeout: 20_000 }
    );
    await importFini(page);
}

/**
 * « Français seul » changé dans les Réglages, puis retour à la page d'avant
 * (Films ou Séries) : le réglage se garde dans le téléphone.
 */
async function francaisSeul(page: Page, coche: boolean): Promise<void> {
    const avant = page.url();
    await page.goto('/workspace/settings/general');
    const bouton = page.locator(
        '[data-test-id="show-french-content-only-toggle"] [role="switch"]'
    );
    await expect(bouton).toBeVisible({ timeout: 20_000 });
    await expect(bouton).toHaveAttribute('aria-checked', String(!coche));
    await bouton.click();
    await expect(bouton).toHaveAttribute('aria-checked', String(coche));
    const enregistrer = page.locator('[data-test-id="save-settings"]');
    await enregistrer.click();
    await expect(enregistrer).toBeHidden();
    await page.goBack();
    await page.waitForURL(avant);
    await expect(page.getByTestId('catalog-result-count')).toHaveText(
        /\d+ résultat/,
        { timeout: 20_000 }
    );
}

/** Ce que la grille doit montrer, « Français seul » coché. */
async function seulementLeFrancais(page: Page): Promise<void> {
    await expect
        .poll(() => resultats(page), { timeout: 20_000 })
        .toBe(FRANCAIS);
    await expect
        .poll(async () => (await textesDesCartes(page)).length)
        .toBe(FRANCAIS);
    // Les `expect` d'acceptation de la 5.
    await expect
        .poll(async () =>
            (await textesDesCartes(page)).some((t) => /^EN\s*-/.test(t))
        )
        .toBe(false);
    await expect
        .poll(async () =>
            (await textesDesCartes(page)).some(
                (t) => /^FR\s*-|^FR /.test(t) || !/^[A-Z]{2}\s*-/.test(t)
            )
        )
        .toBe(true);
    // La preuve avec ce compte : ses titres d'une autre langue sont « DE - ».
    await expect
        .poll(async () =>
            (await textesDesCartes(page)).some((t) => /^DE\s*-/.test(t))
        )
        .toBe(false);
    await expect
        .poll(async () =>
            (await textesDesCartes(page)).every((t) => /^FR\s*-/.test(t))
        )
        .toBe(true);
}

/** Ce que la grille doit montrer, « Français seul » décoché : tout. */
async function toutRevient(page: Page): Promise<void> {
    await expect.poll(() => resultats(page), { timeout: 20_000 }).toBe(TOUS);
    await expect
        .poll(
            async () =>
                (await textesDesCartes(page)).filter((t) => /^DE\s*-/.test(t))
                    .length
        )
        .toBe(TOUS - FRANCAIS);
}

/** Les derniers mots d'un film « DE - … » du compte, qu'aucun film français ne porte. */
async function motsAllemands(request: APIRequestContext): Promise<string> {
    const acces = `username=${LANGUES.username}&password=${LANGUES.password}`;
    const films = (await (
        await request.get(
            `${MOCK_SERVER}/player_api.php?${acces}&action=get_vod_streams`
        )
    ).json()) as Array<{ name: string }>;
    const allemand = films.find((f) => f.name.startsWith('DE - '));
    const mots = (allemand?.name.split(': ').pop() ?? '').toLowerCase();
    expect(mots.length).toBeGreaterThan(3);
    expect(
        films.filter(
            (f) =>
                f.name.startsWith('FR - ') &&
                f.name.toLowerCase().includes(mots)
        )
    ).toEqual([]);
    return mots;
}

/**
 * Les films que la Recherche montre pour ces mots, le compte relu en entier
 * (`importFini`) : 0 veut dire « rien trouvé », jamais « pas encore arrivé ».
 */
async function filmsTrouves(
    page: Page,
    portail: string,
    mots: string,
    capture: string
): Promise<number> {
    await page.goto(`${portail}/search?q=${encodeURIComponent(mots)}`);
    await importFini(page);
    const cartes = page
        .getByTestId('search-phone-group-movie')
        .locator('app-content-card');
    const rien = page.locator(
        '.results-container app-empty-state .empty-icon-container'
    );
    await expect(cartes.or(rien).first()).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: test.info().outputPath(capture) });
    return cartes.count();
}

/** L'id de la catégorie de films « … [NL] » du compte `ecoute`. */
async function categorieNeerlandaise(
    request: APIRequestContext
): Promise<string> {
    const acces = `username=${ECOUTE.username}&password=${ECOUTE.password}`;
    const categories = (await (
        await request.get(
            `${MOCK_SERVER}/player_api.php?${acces}&action=get_vod_categories`
        )
    ).json()) as Array<{ category_id: string; category_name: string }>;
    const neerlandaise = categories.filter((c) =>
        c.category_name.includes('[NL]')
    );
    // Une seule, à côté d'une catégorie sans langue : sinon l'essai ne
    // distinguerait rien.
    expect(neerlandaise).toHaveLength(1);
    expect(categories.length).toBeGreaterThan(1);
    return String(neerlandaise[0].category_id);
}

/** Un film de cette catégorie, comme le fournisseur le donne. */
async function filmDe(
    request: APIRequestContext,
    categorie: string
): Promise<{ id: number; nom: string }> {
    const acces = `username=${ECOUTE.username}&password=${ECOUTE.password}`;
    const films = (await (
        await request.get(
            `${MOCK_SERVER}/player_api.php?${acces}&action=get_vod_streams`
        )
    ).json()) as Array<{
        stream_id: number;
        name: string;
        category_id: string;
    }>;
    const siens = films.filter((f) => String(f.category_id) === categorie);
    // Plusieurs : un seul doit venir.
    expect(siens.length).toBeGreaterThan(1);
    return { id: siens[0].stream_id, nom: siens[0].name };
}

/** Les ids des pastilles des catégories (Tout compris, sans id). */
async function pastilles(page: Page): Promise<string[]> {
    return page
        .getByTestId('catalog-category-pills')
        .getByTestId('catalog-category-pill')
        .evaluateAll((liste) =>
            liste
                .map((p) => p.getAttribute('data-category-id') ?? '')
                .filter((id) => id !== '')
        );
}

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

test.beforeEach(async ({ page, request }) => {
    for (const compte of [LANGUES, ECOUTE]) {
        await request.post(
            `${MOCK_SERVER}/reset?username=${compte.username}&password=${compte.password}`
        );
    }
    await page.route(/^https:\/\//, (route) => route.abort());
    await configureMockProviderBackend(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

test.describe('@telephone « Français seul » au téléphone', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: TELEPHONE, hasTouch: true, isMobile: true });

    // Chaque `francaisSeul` redémarre l'app deux fois (`goto` des Réglages,
    // `goBack`) : 3 à 5 démarrages par essai, chacun caché derrière
    // « Préparation de la bibliothèque » (app-startup-status). Seul, 16,6 s
    // pour 5 ; sous la charge d'un passage, 30 s n'ont pas suffi
    // (3R-E2E-AURORA-TELEPHONE-LANGUE-INSTABLE-F1). La Recherche (3.38 : elle
    // trouvait les films d'une autre langue, la case cochée) : 3 démarrages de plus.
    test('Films, Séries et la Recherche : coché, seul le français ; décoché, tout revient ; recoché, seul le français', async ({
        page,
        request,
    }) => {
        test.setTimeout(150_000);
        const mots = await motsAllemands(request);
        await ouvrirFilms(page, LANGUES);
        const portail = new URL(page.url()).pathname.replace(/\/vod.*$/, '');
        await seulementLeFrancais(page);
        await page.getByTestId('bottom-tab-series').tap();
        await expect(page).toHaveURL(/\/series/);
        await seulementLeFrancais(page);

        await francaisSeul(page, false);
        await expect(page).toHaveURL(/\/series/);
        await toutRevient(page);
        await page.getByTestId('bottom-tab-movies').tap();
        await expect(page).toHaveURL(/\/vod/);
        await toutRevient(page);
        // read once: filmsTrouves attend les films, ou « rien »
        expect(
            await filmsTrouves(page, portail, mots, 'recherche-decoche.png')
        ).toBeGreaterThan(0);
        await page.goBack();
        await page.waitForURL(/\/vod/);

        await francaisSeul(page, true);
        await seulementLeFrancais(page);
        // read once: filmsTrouves attend les films, ou « rien »
        expect(
            await filmsTrouves(page, portail, mots, 'recherche-coche.png')
        ).toBe(0);
    });

    test('une catégorie d’une autre langue quitte les pastilles, et revient décoché', async ({
        page,
        request,
    }) => {
        test.setTimeout(120_000);
        const neerlandaise = await categorieNeerlandaise(request);
        await ouvrirFilms(page, ECOUTE);
        await expect
            .poll(() => pastilles(page), { timeout: 20_000 })
            .not.toHaveLength(0);
        await expect.poll(() => pastilles(page)).not.toContain(neerlandaise);

        await francaisSeul(page, false);
        await expect
            .poll(() => pastilles(page), { timeout: 20_000 })
            .toContain(neerlandaise);

        // 3.39 (Hugo, 23 déc. 2026 à 02:54 : « C'est vraiment tout le temps
        // l'écran de chargement ») : dans l'app du téléphone, que son petit
        // serveur dit par `AuroraPhone`, une page neuve montre les listes
        // gardées, sans rien redemander au fournisseur.
        await page.addInitScript(() => {
            Object.assign(window, { AuroraPhone: { tell: () => undefined } });
        });
        await page.reload();
        await expect.poll(() => filmsGardes(page), { timeout: 20_000 }).toBe(1);
        const demandes: string[] = [];
        page.on('request', (demande) => {
            const action = /action=(get_vod_\w+)/.exec(demande.url())?.[1];
            if (action) demandes.push(action);
        });
        await page.reload();
        await expect
            .poll(() => pastilles(page), { timeout: 20_000 })
            .toContain(neerlandaise);
        await expect(page.locator(CARTES).first()).toBeVisible();
        await importFini(page);
        expect(demandes).toEqual([]);

        // 4.7 (Hugo, 23 déc. 2026 à 03:22 : « Tout doit se gérer directement
        // dans l'application ») : un film de cette catégorie que ses PC ont
        // trouvé français, gardé ici comme l'app le prend dans sa sauvegarde
        // (`phone-heard.ts`). Coché, il est seul sous « Aussi en français »,
        // en tête ; sa catégorie reste cachée.
        const film = await filmDe(request, neerlandaise);
        await page.evaluate(({ id, nom }) => {
            const compte = /\/xtreams\/([^/]+)/.exec(location.pathname)?.[1];
            const entendu = { f: true, v: 'french', n: nom, t: Date.now() };
            localStorage.setItem(
                `aurora:heard-french:${compte}`,
                JSON.stringify({ [`movie:${id}`]: entendu })
            );
        }, film);
        await francaisSeul(page, true);
        await importFini(page);
        await pictureForCase(page, 'tel-aussi-en-francais');
        await expect
            .poll(async () => (await pastilles(page))[0], { timeout: 20_000 })
            .toBe(AUSSI_EN_FRANCAIS);
        await expect.poll(() => pastilles(page)).not.toContain(neerlandaise);
        await page
            .getByTestId('catalog-category-pills')
            .locator(`[data-category-id="${AUSSI_EN_FRANCAIS}"]`)
            .tap();
        await expect.poll(() => textesDesCartes(page)).toEqual([film.nom]);
        await pictureForCase(page, 'tel-aussi-en-francais-liste');
    });
});
