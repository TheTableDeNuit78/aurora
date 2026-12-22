import type { APIRequestContext, Browser, Locator, Page } from '@playwright/test';
import { expect, startInEnglish, test } from './fixtures';
import { fulfillBytes, makeSoundClip } from './phone-relay.fixture';
import { STORAGE_BACKEND_URL } from './server-storage-pwa.helpers';
import { MOCK_SERVER } from './xtream-series-playback.fixture';

/**
 * 3R-TEL-PISTES-SON-SOUS-TITRES-F5 (Hugo, 8 déc. 2026, TESTS.md, #376 : « sur
 * mobile je peux pas change la langue ou avoir des sous titres , est ce que
 * les films que j'ai choisis au pif n'ont aps d'autre langue audio et de sous
 * titre ? » — ils en ont : ffmpeg, `notes/fenetre-5-journal.md`).
 *
 * Le téléphone, servi par le PC (`#c=` comme son QR), lit un film tel quel :
 * Chrome n'y voit aucun des sous-titres du fichier. Le menu ⚙ du lecteur
 * propose « les sous-titres du film » : le film passe au relais du PC à la
 * seconde atteinte, le relais liste ses sous-titres, le menu les montre, une
 * ligne s'affiche. Le serveur des e2e n'a pas de PC derrière lui : l'essai
 * joue le relais du PC par ses routes (`hosted-audio-relay-bridge.ts`), comme
 * `phone-audio-relay.e2e.ts`.
 */
const RELAY = `${STORAGE_BACKEND_URL}/v1/aurora/audio-relay`;
const TOKEN = 'PhoneSubtitlesToken0123456';
const PORTAL = { id: 'phone-subtitles', title: 'Phone subtitles portal' };
const ACCOUNT = { username: 'user1', password: 'pass1' };
const CODE = 'phone-subtitles-code';
const DEBOUT = { width: 390, height: 844 };
const COUCHE = { width: 844, height: 390 };

/** Les sous-titres du film, comme le relais du PC les lit (`fre`, `eng`). */
const PISTES = [
    { index: 0, language: 'fre', title: '' },
    { index: 1, language: 'eng', title: '' },
];
const LIGNES = [
    { track: 0, startSeconds: 0, endSeconds: 3600, text: 'Bonjour' },
    { track: 1, startSeconds: 0, endSeconds: 3600, text: 'Hello' },
];

async function seedPortal(request: APIRequestContext): Promise<void> {
    await request.delete(`${STORAGE_BACKEND_URL}/v1/playlists/${PORTAL.id}`);
    const created = await request.put(
        `${STORAGE_BACKEND_URL}/v1/playlists/${PORTAL.id}`,
        {
            data: {
                _id: PORTAL.id,
                title: PORTAL.title,
                serverUrl: MOCK_SERVER,
                ...ACCOUNT,
            },
        }
    );
    expect(created.ok()).toBe(true);
}

/** Un téléphone (`newServerPage`, à la taille et au toucher d'un téléphone). */
async function newPhone(
    browser: Browser,
    ecran: { width: number; height: number }
): Promise<Page> {
    const context = await browser.newContext({
        serviceWorkers: 'block',
        viewport: ecran,
        hasTouch: true,
        isMobile: true,
    });
    await context.addInitScript(startInEnglish);
    const page = await context.newPage();
    await page.route('**/assets/app-config.js', (route) =>
        route.fulfill({
            contentType: 'application/javascript',
            body: `window.__IPTVNATOR_CONFIG__ = { BACKEND_URL: ${JSON.stringify(STORAGE_BACKEND_URL)} };\n`,
        })
    );
    // Rien vers Internet : ni TMDB ni affiches.
    await page.route('https://**', (route) => route.abort());
    return page;
}

/** Le relais du PC, joué : ce qu'il a reçu, et ce qu'il rend. */
interface RelaisJoue {
    ouvertures: Array<Record<string, unknown>>;
    lectures: string[];
    fermetures: string[];
}

async function jouerLeRelais(page: Page, clip: Buffer): Promise<RelaisJoue> {
    const joue: RelaisJoue = { ouvertures: [], lectures: [], fermetures: [] };
    await page.route(RELAY, async (route) => {
        joue.ouvertures.push(route.request().postDataJSON());
        await route.fulfill({
            json: {
                ok: true,
                token: TOKEN,
                url: `/v1/aurora/audio-relay/stream/${TOKEN}`,
                durationSeconds: 30,
            },
        });
    });
    await page.route(`${RELAY}/stream/${TOKEN}**`, (route) =>
        fulfillBytes(route, clip)
    );
    await page.route(`${RELAY}/${TOKEN}/subtitles**`, async (route) => {
        const after = new URL(route.request().url()).searchParams.get('after');
        joue.lectures.push(after ?? '');
        await route.fulfill({
            json: {
                tracks: PISTES,
                cues: after === '0' ? LIGNES : [],
                next: 1,
            },
        });
    });
    await page.route(`${RELAY}/${TOKEN}`, async (route) => {
        joue.fermetures.push(route.request().method());
        await route.fulfill({ status: 204 });
    });
    return joue;
}

/**
 * Le 1er film du compte : sa fiche le donne en .mp4 (le chemin natif, que
 * le relais surveille), son fichier est le petit film avec du son.
 */
async function premierFilm(
    page: Page,
    request: APIRequestContext,
    clip: Buffer
): Promise<string> {
    const credentials = new URLSearchParams(ACCOUNT);
    const [category] = (await (
        await request.get(
            `${MOCK_SERVER}/player_api.php?${credentials}&action=get_vod_categories`
        )
    ).json()) as Array<{ category_id: string }>;
    const [film] = (await (
        await request.get(
            `${MOCK_SERVER}/player_api.php?${credentials}&action=get_vod_streams&category_id=${category.category_id}`
        )
    ).json()) as Array<{ stream_id: number | string }>;
    await page.route(
        (url) =>
            url.origin === STORAGE_BACKEND_URL &&
            url.searchParams.get('action') === 'get_vod_info',
        async (route) => {
            const response = await route.fetch();
            const body = await response.json();
            const holder = body?.payload ?? body;
            holder.movie_data.container_extension = 'mp4';
            await route.fulfill({ response, json: body });
        }
    );
    await page.route(
        (url) => url.origin === MOCK_SERVER && url.pathname.startsWith('/movie/'),
        (route) => fulfillBytes(route, clip)
    );
    return `/workspace/xtreams/${PORTAL.id}/vod/${category.category_id}/${film.stream_id}`;
}

const video = (page: Page) => page.locator('app-portal-inline-player video');

/** Les sous-titres que le menu liste (une piste retirée est « disabled »). */
function sousTitres(element: HTMLVideoElement): string[] {
    return Array.from(element.textTracks)
        .filter(
            (track) => track.kind === 'subtitles' && track.mode !== 'disabled'
        )
        .map((track) => `${track.label}|${track.language}`);
}

/** Les lignes françaises à l'écran, maintenant. */
function lignesFrancaises(element: HTMLVideoElement): string[] {
    const francais = Array.from(element.textTracks).find(
        (track) => track.language === 'fr' && track.kind === 'subtitles'
    );
    return Array.from(francais?.activeCues ?? []).map(
        (cue) => (cue as VTTCue).text
    );
}

/** Touche un bouton des commandes, montrées d'un toucher sur l'image (loin
 * du milieu, où se tient le bouton lecture) si elles sont cachées. */
async function toucherCommande(page: Page, bouton: Locator): Promise<void> {
    await expect(async () => {
        if (!(await bouton.isVisible())) {
            const b = await video(page).boundingBox();
            if (b) await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height * 0.15);
        }
        await bouton.tap({ timeout: 1_500 });
    }).toPass({ timeout: 15_000 });
}

/** Le groupe « Subtitles » du menu ⚙, ouvert s'il ne l'est pas. */
async function menuSousTitres(page: Page): Promise<Locator> {
    const panneau = page.getByTestId('player-controls-settings-panel');
    if (!(await panneau.isVisible())) {
        await toucherCommande(
            page,
            page.getByTestId('player-controls-settings-button')
        );
    }
    const groupe = page.getByTestId('player-settings-subtitles');
    await expect(groupe).toBeVisible({ timeout: 10_000 });
    return groupe;
}

test.use({ testIdAttribute: 'data-test-id' });

test.describe('@telephone les sous-titres du film au téléphone, par le PC @self-hosted', () => {
    test.describe.configure({ mode: 'serial' });
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'One shared server database; touch emulation targets Chromium'
    );

    for (const [nom, ecran] of [
        ['debout', DEBOUT],
        ['couché', COUCHE],
    ] as const) {
        test(`${nom} : ⚙ → « Film subtitles » ; le relais du PC les lit, une ligne s'affiche`, async ({
            browser,
            request,
        }) => {
            test.setTimeout(120_000);
            const clip = makeSoundClip();
            await seedPortal(request);
            const page = await newPhone(browser, ecran);
            try {
                const joue = await jouerLeRelais(page, clip);
                const fiche = await premierFilm(page, request, clip);
                await page.goto(`/#c=${CODE}`);
                await expect.poll(() => new URL(page.url()).hash).toBe('');
                await page.goto(fiche);
                const lire = page.locator('[data-testid="vod-primary-action"]');
                await expect(lire).toBeVisible({ timeout: 20_000 });
                await lire.tap();

                // Le film tel quel, qui joue, avec son son : aucun relais.
                await expect
                    .poll(
                        () =>
                            video(page).evaluate(
                                (v: HTMLVideoElement, fournisseur: string) => ({
                                    telQuel: v.currentSrc.startsWith(
                                        `${fournisseur}/movie/`
                                    ),
                                    joue: !v.paused && v.currentTime > 1,
                                }),
                                MOCK_SERVER
                            ),
                        { timeout: 20_000 }
                    )
                    .toEqual({ telQuel: true, joue: true });
                expect(joue.ouvertures).toEqual([]);
                expect(await video(page).evaluate(sousTitres)).toEqual([]);

                // ⚙ : la ligne « Film subtitles ».
                await menuSousTitres(page);
                const ligne = page.getByTestId('player-controls-film-subtitles');
                await expect(ligne).toHaveText('Film subtitles');
                await expect(ligne).toBeEnabled();
                const atteint = await video(page).evaluate(
                    (v: HTMLVideoElement) => v.currentTime
                );
                await ligne.tap();

                // Le film passe au relais du PC, à la seconde atteinte.
                await expect
                    .poll(() => joue.ouvertures.length, { timeout: 20_000 })
                    .toBe(1);
                expect(String(joue.ouvertures[0]['url'])).toMatch(
                    new RegExp(
                        `^${MOCK_SERVER}/movie/${ACCOUNT.username}/${ACCOUNT.password}/`
                    )
                );
                await expect
                    .poll(
                        () =>
                            video(page).evaluate(
                                (v: HTMLVideoElement) => v.currentSrc
                            ),
                        { timeout: 20_000 }
                    )
                    .toMatch(
                        new RegExp(`^${RELAY}/stream/${TOKEN}\\?start=[\\d.]+$`)
                    );
                const depart = await video(page).evaluate((v: HTMLVideoElement) =>
                    Number(/[?&]start=([\d.]+)/.exec(v.currentSrc)?.[1] ?? NaN)
                );
                expect(depart).toBeGreaterThanOrEqual(atteint - 0.5);
                expect(depart).toBeLessThan(atteint + 5);

                // Ses deux sous-titres arrivent au menu ; la ligne en part.
                await expect
                    .poll(() => video(page).evaluate(sousTitres), {
                        timeout: 20_000,
                    })
                    .toEqual(['French|fr', 'English|en']);
                const menu = await menuSousTitres(page);
                await expect(ligne).toHaveCount(0);
                const choix = menu.getByRole('radio');
                await expect(choix.filter({ hasText: 'English' })).toHaveCount(1);
                await choix.filter({ hasText: 'French' }).first().tap();
                await expect
                    .poll(() => video(page).evaluate(lignesFrancaises), {
                        timeout: 20_000,
                    })
                    .toEqual(['Bonjour']);
                expect(joue.lectures[0]).toBe('0');
                // Le film n'a jamais été mis en pause.
                expect(
                    await video(page).evaluate((v: HTMLVideoElement) => v.paused)
                ).toBe(false);
            } finally {
                await page.context().close();
                await request.delete(
                    `${STORAGE_BACKEND_URL}/v1/playlists/${PORTAL.id}`
                );
            }
        });
    }
});
