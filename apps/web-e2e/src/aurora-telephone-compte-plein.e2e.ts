import type { APIRequestContext, Browser, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { AURORA_STORAGE_BACKEND_URL } from './aurora-storage-backend.helpers';
import { MOCK_SERVER } from './xtream-series-playback.fixture';

/**
 * 4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1 (2/2, C560 point 1 B ; Hugo,
 * 16 déc. 2026 à 16:38 : « 5 oui ») : au téléphone servi par le PC (`#c=`
 * comme son QR), quand la place prise sur le compte est celle que son PC dit
 * lire, la feuille « Compte plein » dit « ton PC », plus « un autre
 * appareil ». Un inconnu sur le compte garde « un autre appareil ».
 *
 * Le serveur des e2e n'a pas de PC derrière lui : ce que le PC lit, il le
 * reçoit de son processus principal (`parent-pc-stops.ts`, prouvé de bout en
 * bout par l'e2e Electron `aurora-place-gardee-telephone.e2e.ts`). L'essai
 * joue donc la réponse du serveur à la question du téléphone
 * (`GET /v1/aurora/playing`, champ `pc`), comme le PC la donnerait.
 *
 * Le faux serveur : `plein:plein`, une place sur une, prise
 * (apps/xtream-mock-server/src/app/aurora-scenarios.ts).
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium aurora-telephone-compte-plein`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'plein', password: 'plein' };
/** Un compte par processus d'essai : la base du serveur est commune. */
const PORTAIL = {
    id: `phone-account-full-${process.pid}`,
    title: 'Phone account full',
};
const CODE = 'phone-account-full-code';

const feuille = (page: Page) =>
    page.locator('[data-test-id="account-full-sheet"]');

async function poserLeCompte(request: APIRequestContext): Promise<void> {
    await request.post(
        `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
    );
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
                ...COMPTE,
            },
        }
    );
    expect(cree.ok()).toBe(true);
}

/** Le 1er film du compte : l'adresse de sa fiche, et celle de son flux. */
async function premierFilm(
    request: APIRequestContext
): Promise<{ fiche: string; flux: string }> {
    const credentials = new URLSearchParams(COMPTE);
    const [categorie] = (await (
        await request.get(
            `${MOCK_SERVER}/player_api.php?${credentials}&action=get_vod_categories`
        )
    ).json()) as Array<{ category_id: string }>;
    const [film] = (await (
        await request.get(
            `${MOCK_SERVER}/player_api.php?${credentials}&action=get_vod_streams&category_id=${categorie.category_id}`
        )
    ).json()) as Array<{
        stream_id: number | string;
        container_extension?: string;
    }>;
    return {
        fiche: `/workspace/xtreams/${PORTAIL.id}/vod/${categorie.category_id}/${film.stream_id}`,
        flux: `${MOCK_SERVER}/movie/${COMPTE.username}/${COMPTE.password}/${film.stream_id}.${film.container_extension ?? 'mkv'}`,
    };
}

/**
 * Le téléphone joint au PC, en français ; le serveur du PC répond à sa
 * question « qui lit quoi » : le PC lit `pc`, personne n'a rien lâché. Rend
 * la page et le nombre de questions reçues.
 */
async function telephone(
    browser: Browser,
    pc: string[]
): Promise<{ page: Page; questions: () => number }> {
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
    await page.route('**/assets/app-config.js', (route) =>
        route.fulfill({
            contentType: 'application/javascript',
            body: `window.__IPTVNATOR_CONFIG__ = { BACKEND_URL: ${JSON.stringify(AURORA_STORAGE_BACKEND_URL)} };\n`,
        })
    );
    // Rien vers Internet : ni TMDB ni affiches.
    await page.route('https://**', (route) => route.abort());
    let questions = 0;
    await page.route(
        (url) =>
            url.origin === AURORA_STORAGE_BACKEND_URL &&
            url.pathname === '/v1/aurora/playing',
        (route) => {
            if (route.request().method() !== 'GET') return route.fallback();
            questions++;
            return route.fulfill({ json: { stopped: [], pc } });
        }
    );
    return { page, questions: () => questions };
}

/** Joint au PC, puis {@link lireLaFiche}. */
async function lireSurLeTelephone(page: Page, fiche: string): Promise<void> {
    await page.goto(`/#c=${CODE}`);
    await expect.poll(() => new URL(page.url()).hash).toBe('');
    await lireLaFiche(page, fiche);
}

/** La fiche du film ouverte (l'app relancée), « Lire » touché : la feuille. */
async function lireLaFiche(page: Page, fiche: string): Promise<void> {
    await page.goto(fiche);
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    const lire = page.locator('[data-testid="vod-primary-action"]');
    await expect(lire).toBeVisible({ timeout: 20_000 });
    await lire.tap();
    await expect(feuille(page)).toBeVisible({ timeout: 15_000 });
    await expect(feuille(page)).toContainText('Compte plein');
}

test.describe('@telephone @self-hosted @compte-plein au téléphone, « Compte plein » nomme le PC qui tient la place', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'One shared server database; touch emulation targets Chromium'
    );

    test.beforeEach(async ({ request }) => {
        await poserLeCompte(request);
    });

    test.afterEach(async ({ request }) => {
        await request.delete(
            `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${PORTAIL.id}`
        );
    });

    test('le PC lit un film du compte : la feuille dit « ton PC » ; un autre compte : elle garde « un autre appareil »', async ({
        browser,
        request,
    }, testInfo) => {
        test.setTimeout(90_000);
        const { fiche, flux } = await premierFilm(request);
        /** Ce que le PC lit, relu à chaque question du téléphone. */
        const pc = [flux];
        const { page, questions } = await telephone(browser, pc);
        try {
            await lireSurLeTelephone(page, fiche);
            // La capture d'abord : sur l'ancien code aussi (la fausse), pour
            // poser l'avant à côté de l'après.
            await expect(feuille(page)).toContainText(
                'Ce compte est déjà utilisé sur'
            );
            await page.screenshot({
                animations: 'disabled',
                path: testInfo.outputPath('compte-plein-ton-pc.png'),
            });
            await expect(feuille(page)).toContainText(
                'Ce compte est déjà utilisé sur ton PC.'
            );
            await expect(feuille(page)).not.toContainText('un autre appareil');
            // 3R-TEL-COMPTE-PLEIN-ANNULER-DEPASSE-F5 : les deux boutons
            // tiennent dans la feuille, l'un sous l'autre (« Annuler » sortait
            // de la feuille et de l'écran).
            const boites = await feuille(page).evaluate((cadre) => {
                const boite = (element: Element) => {
                    const { left, right, top, bottom } =
                        element.getBoundingClientRect();
                    return { left, right, top, bottom };
                };
                const bouton = (id: string) =>
                    boite(
                        cadre.querySelector(
                            `[data-test-id="account-full-${id}"]`
                        ) as Element
                    );
                return {
                    cadre: boite(cadre),
                    lancer: bouton('start'),
                    annuler: bouton('cancel'),
                };
            });
            for (const bouton of [boites.lancer, boites.annuler]) {
                expect(bouton.left).toBeGreaterThan(boites.cadre.left);
                expect(bouton.right).toBeLessThan(boites.cadre.right);
            }
            expect(boites.annuler.top).toBeGreaterThan(boites.lancer.bottom);
            // Demandé au serveur du PC juste avant la feuille, une fois.
            expect(questions()).toBe(1);

            // Annuler : rien ne démarre, le PC garde sa place.
            await feuille(page)
                .locator('[data-test-id="account-full-cancel"]')
                .tap();
            await expect(feuille(page)).toHaveCount(0);
            await expect(page.locator('app-portal-inline-player')).toHaveCount(
                0
            );

            // Le PC lit un autre compte : la feuille garde « un autre appareil ».
            pc.splice(0, pc.length, `${MOCK_SERVER}/movie/autre/autre/1.mkv`);
            await lireLaFiche(page, fiche);
            await expect(feuille(page)).toContainText(
                'Ce compte est déjà utilisé sur un autre appareil.'
            );
            await expect(feuille(page)).not.toContainText('ton PC');
            // Une question de plus : une par feuille.
            expect(questions()).toBe(2);
        } finally {
            await page.context().close();
        }
    });
});
