import type {
    APIRequestContext,
    Browser,
    Locator,
    Page,
} from '@playwright/test';
import { expect, startInEnglish, test } from './fixtures';
import { fulfillBytes, makeSoundClip } from './phone-relay.fixture';
import { AURORA_STORAGE_BACKEND_URL } from './aurora-storage-backend.helpers';
import { tropPetits } from './touch-target.fixture';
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
const RELAY = `${AURORA_STORAGE_BACKEND_URL}/v1/aurora/audio-relay`;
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
    await request.delete(
        `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${PORTAL.id}`
    );
    const created = await request.put(
        `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${PORTAL.id}`,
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

/** Un téléphone (`newAuroraServerPage`, à la taille et au toucher d'un téléphone). */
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
            body: `window.__IPTVNATOR_CONFIG__ = { BACKEND_URL: ${JSON.stringify(AURORA_STORAGE_BACKEND_URL)} };\n`,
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
 * Les films de la 1re catégorie du compte : leur fiche les donne en .mp4 (le
 * chemin natif, que le relais surveille), leur fichier est le petit film avec
 * du son. Rend l'adresse de chaque fiche.
 */
async function lesFilms(
    page: Page,
    request: APIRequestContext,
    clip: Buffer
): Promise<string[]> {
    const credentials = new URLSearchParams(ACCOUNT);
    const [category] = (await (
        await request.get(
            `${MOCK_SERVER}/player_api.php?${credentials}&action=get_vod_categories`
        )
    ).json()) as Array<{ category_id: string }>;
    const films = (await (
        await request.get(
            `${MOCK_SERVER}/player_api.php?${credentials}&action=get_vod_streams&category_id=${category.category_id}`
        )
    ).json()) as Array<{ stream_id: number | string }>;
    await page.route(
        (url) =>
            url.origin === AURORA_STORAGE_BACKEND_URL &&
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
        (url) =>
            url.origin === MOCK_SERVER && url.pathname.startsWith('/movie/'),
        (route) => fulfillBytes(route, clip)
    );
    return films.map(
        (film) =>
            `/workspace/xtreams/${PORTAL.id}/vod/${category.category_id}/${film.stream_id}`
    );
}

/**
 * La fiche ouverte debout (couché, l'app demande de redresser le téléphone :
 * 3R-TEL-VERTICAL-F5), l'app relancée, puis « Lire » : ce que le relais a
 * reçu avant est oublié.
 */
async function lireLaFiche(
    page: Page,
    joue: RelaisJoue,
    fiche: string
): Promise<void> {
    await page.setViewportSize(DEBOUT);
    await page.goto(fiche);
    joue.ouvertures.length = 0;
    joue.lectures.length = 0;
    joue.fermetures.length = 0;
    const lire = page.locator('[data-testid="vod-primary-action"]');
    await expect(lire).toBeVisible({ timeout: 20_000 });
    await lire.tap();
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
            if (b)
                await page.touchscreen.tap(
                    b.x + b.width / 2,
                    b.y + b.height * 0.15
                );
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

/**
 * C416 A — les langues du film, comme le PC les lit (Hugo, 8 déc. 2026 à
 * 22:48 : « B , fait aussi l'audio dutelephone »).
 */
const SONS = [
    { index: 0, language: 'fre', title: '' },
    { index: 1, language: 'eng', title: '' },
];

/** Le groupe « Audio tracks » du menu ⚙, ouvert s'il ne l'est pas. */
async function menuLangue(page: Page): Promise<Locator> {
    const panneau = page.getByTestId('player-controls-settings-panel');
    if (!(await panneau.isVisible())) {
        await toucherCommande(
            page,
            page.getByTestId('player-controls-settings-button')
        );
    }
    const groupe = page.getByTestId('player-settings-audio');
    await expect(groupe).toBeVisible({ timeout: 20_000 });
    return groupe;
}

test.use({ testIdAttribute: 'data-test-id' });

test.describe('@telephone les sous-titres du film au téléphone, par le PC @self-hosted', () => {
    test.describe.configure({ mode: 'serial' });
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'One shared server database; touch emulation targets Chromium'
    );

    test("⚙ → « Film subtitles », debout puis couché : le relais du PC les lit, une ligne s'affiche ; 3R-TEL-SOUS-TITRES-EMBLEE-F5 : ⚙ les nomme d'emblée, « French » touché, un seul relais ; 3R-TEL-LANGUES-SOUS-TITRES-DIRECT-F5 : rien à toucher pendant la lecture ; 3R-NOMS-PISTES-REDITE-F5 : les titres du fournisseur, sans redite ni format ; 3R-MENU-SOUS-TITRES-EN-IMAGE-DIT-AUCUN-F4 : seulement en image, ⚙ le dit", async ({
        browser,
        request,
    }, testInfo) => {
        test.setTimeout(180_000);
        const clip = makeSoundClip();
        await seedPortal(request);
        const page = await newPhone(browser, DEBOUT);
        try {
            const joue = await jouerLeRelais(page, clip);
            // Un autre film par partie : le téléphone retient, par titre, les
            // sous-titres choisis et la seconde atteinte.
            const fiches = await lesFilms(page, request, clip);
            expect(fiches.length).toBeGreaterThanOrEqual(5);
            await page.goto(`/#c=${CODE}`);
            await expect.poll(() => new URL(page.url()).hash).toBe('');

            // Seul le film qui joue se couche.
            for (const [rang, ecran] of [DEBOUT, COUCHE].entries()) {
                await lireLaFiche(page, joue, fiches[rang]);
                await page.setViewportSize(ecran);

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
                const ligne = page.getByTestId(
                    'player-controls-film-subtitles'
                );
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
                const depart = await video(page).evaluate(
                    (v: HTMLVideoElement) =>
                        Number(
                            /[?&]start=([\d.]+)/.exec(v.currentSrc)?.[1] ?? NaN
                        )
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
                await expect(choix.filter({ hasText: 'English' })).toHaveCount(
                    1
                );
                await choix.filter({ hasText: 'French' }).first().tap();
                await expect
                    .poll(() => video(page).evaluate(lignesFrancaises), {
                        timeout: 20_000,
                    })
                    .toEqual(['Bonjour']);
                expect(joue.lectures[0]).toBe('0');
                // Le film n'a jamais été mis en pause.
                expect(
                    await video(page).evaluate(
                        (v: HTMLVideoElement) => v.paused
                    )
                ).toBe(false);
            }

            // 3R-TEL-SOUS-TITRES-EMBLEE-F5 : ⚙ nomme les sous-titres du film
            // d'emblée ; « French » touché, un seul relais, le français affiché.
            // La lecture des pistes du PC nomme aussi les sous-titres du film
            // (`audio-relay.events.ts`, `listAudioRelayTracks`).
            const demandes: Array<Record<string, unknown>> = [];
            let leLu: () => void = () => undefined;
            const lu = new Promise<void>((resolve) => (leLu = resolve));
            await page.route(`${RELAY}/tracks`, async (route) => {
                demandes.push(route.request().postDataJSON());
                await lu;
                await route.fulfill({
                    json: { audioTracks: SONS, subtitleTracks: PISTES },
                });
            });
            await lireLaFiche(page, joue, fiches[2]);
            await expect
                .poll(
                    () =>
                        video(page).evaluate(
                            (v: HTMLVideoElement) =>
                                !v.paused && v.currentTime > 1
                        ),
                    { timeout: 20_000 }
                )
                .toBe(true);
            expect(joue.ouvertures).toEqual([]);

            // 3R-TEL-LANGUES-SOUS-TITRES-DIRECT-F5 (Hugo, 22 déc. 2026 à
            // 09:27 : « au lieu de qui propose directement des sous-titres ou
            // des audios ») : tant que le PC lit, ⚙ le dit, rien à toucher.
            const menu = await menuSousTitres(page);
            const ligne = page.getByTestId('player-controls-film-subtitles');
            await expect(ligne).toHaveText("Looking for the film's subtitles…");
            await expect(ligne).toBeDisabled();
            leLu();

            // Lus : les langues et les sous-titres du film arrivent seuls,
            // « Off » coché ; plus de ligne « Film subtitles ».
            const lignes = menu.getByTestId(
                'player-controls-film-subtitle-lines'
            );
            await expect(lignes).toBeVisible({ timeout: 20_000 });
            await expect(
                page.getByTestId('player-settings-audio').getByRole('radio')
            ).toHaveText(['VFF', 'English']);
            await expect(lignes.getByRole('radio')).toHaveText([
                'Off',
                'French',
                'English',
            ]);
            await expect(
                lignes.getByRole('radio').filter({ hasText: 'Off' })
            ).toHaveAttribute('aria-checked', 'true');
            await expect(ligne).toHaveCount(0);
            expect(demandes).toHaveLength(1);
            expect(joue.ouvertures).toEqual([]);

            // « French » : le film passe au relais, une fois, et le français
            // s'affiche dès que le relais liste ses sous-titres.
            await lignes.getByRole('radio').filter({ hasText: 'French' }).tap();
            await expect
                .poll(() => joue.ouvertures.length, { timeout: 20_000 })
                .toBe(1);
            await expect
                .poll(() => video(page).evaluate(lignesFrancaises), {
                    timeout: 20_000,
                })
                .toEqual(['Bonjour']);
            expect(joue.lectures[0]).toBe('0');

            // Le menu montre maintenant les pistes du relais, le français
            // coché ; ni 2e relais ni 2e lecture des pistes.
            const apres = await menuSousTitres(page);
            await expect(
                apres.getByRole('radio').filter({ hasText: 'French' }).first()
            ).toHaveAttribute('aria-checked', 'true');
            await expect(
                apres.getByTestId('player-controls-film-subtitle-lines')
            ).toHaveCount(0);
            expect(joue.ouvertures).toHaveLength(1);
            expect(demandes).toHaveLength(1);
            expect(
                await video(page).evaluate((v: HTMLVideoElement) => v.paused)
            ).toBe(false);

            // 4.55 : ⚙ au plus plein (langues, sous-titres, décalage, taille
            // et couleurs), chaque choix sous le doigt, debout puis couché.
            const petits: string[] = [];
            for (const [nom, ecran] of [
                ['debout', DEBOUT],
                ['couche', COUCHE],
            ] as const) {
                await page.setViewportSize(ecran);
                await menuSousTitres(page);
                for (const partie of [
                    'player-settings-audio',
                    'player-controls-subtitle-delay',
                    'player-controls-subtitle-style',
                    'player-settings-speed',
                ])
                    await expect(page.getByTestId(partie)).toBeVisible();
                await page.screenshot({
                    path: testInfo.outputPath(`telephone-reglages-${nom}.png`),
                });
                for (const petit of await tropPetits(page))
                    petits.push(`${nom} — ${petit}`);
            }
            expect(petits, '⚙, trop petits sous le doigt').toEqual([]);

            // 3R-NOMS-PISTES-REDITE-F5 : les titres du fournisseur, sans redite
            // ni format — « VFF », « English », « French · SDH ».
            // Les titres de « Un Noël à couper le souffle (2026) », tels que
            // le fournisseur les écrit (avant : « VFF · AAC LC 2.0 @ 128
            // kb/s », « English · English - AAC LC 2.0 @ 128 kb/s »,
            // « French · French SDH - SubRip »).
            await page.route(`${RELAY}/tracks`, (route) =>
                route.fulfill({
                    json: {
                        audioTracks: [
                            {
                                index: 0,
                                language: 'fre',
                                title: 'French - AAC LC 2.0 @ 128 kb/s',
                            },
                            {
                                index: 1,
                                language: 'eng',
                                title: 'English - AAC LC 2.0 @ 128 kb/s',
                            },
                        ],
                        subtitleTracks: [
                            {
                                index: 0,
                                language: 'fre',
                                title: 'French SDH - SubRip',
                            },
                        ],
                    },
                })
            );
            await lireLaFiche(page, joue, fiches[3]);
            await expect
                .poll(
                    () =>
                        video(page).evaluate(
                            (v: HTMLVideoElement) =>
                                !v.paused && v.currentTime > 1
                        ),
                    { timeout: 20_000 }
                )
                .toBe(true);

            const sons = await menuLangue(page);
            await expect(sons.getByRole('radio')).toHaveText([
                'VFF',
                'English',
            ]);
            const sousTitresDuFilm = (await menuSousTitres(page)).getByTestId(
                'player-controls-film-subtitle-lines'
            );
            await expect(sousTitresDuFilm.getByRole('radio')).toHaveText([
                'Off',
                'French · SDH',
            ]);
            expect(joue.ouvertures).toEqual([]);

            // 3R-MENU-SOUS-TITRES-EN-IMAGE-DIT-AUCUN-F4 : un film qui n'a que
            // des sous-titres en image (un Blu-ray, un DVD) — ⚙ le dit, au
            // lieu de « This film has no subtitles », sans rien à toucher.
            await page.route(`${RELAY}/tracks`, (route) =>
                route.fulfill({
                    json: {
                        audioTracks: SONS,
                        subtitleTracks: [],
                        pictureSubtitlesOnly: true,
                    },
                })
            );
            await lireLaFiche(page, joue, fiches[4]);
            await expect
                .poll(
                    () =>
                        video(page).evaluate(
                            (v: HTMLVideoElement) =>
                                !v.paused && v.currentTime > 1
                        ),
                    { timeout: 20_000 }
                )
                .toBe(true);
            const enImage = await menuSousTitres(page);
            const dit = enImage.getByTestId(
                'player-controls-film-subtitles-pictures'
            );
            await expect(dit).toHaveText(
                'This film only has picture subtitles: Aurora cannot show them yet'
            );
            await expect(ligne).toHaveCount(0);
            expect(joue.ouvertures).toEqual([]);
            // En entier à l'écran du téléphone, sans déborder de son menu.
            await dit.scrollIntoViewIfNeeded();
            await expect(dit).toBeInViewport({ ratio: 1 });
            await expect
                .poll(() => dit.evaluate((p) => p.scrollWidth <= p.clientWidth))
                .toBe(true);
            await page.screenshot({
                path: testInfo.outputPath('telephone-sous-titres-en-image.png'),
            });
        } finally {
            await page.context().close();
            await request.delete(
                `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${PORTAL.id}`
            );
        }
    });

    test('C416 A : ⚙ → Audio tracks → English ; le film repart du relais du PC, à la seconde atteinte, avec ce son ; C423 B : la langue retenue repart dès la 1re image, la page rechargée (la mémoire de la séance perdue)', async ({
        browser,
        request,
    }) => {
        test.setTimeout(150_000);
        const clip = makeSoundClip();
        await seedPortal(request);
        const page = await newPhone(browser, DEBOUT);
        try {
            const joue = await jouerLeRelais(page, clip);
            const demandes: Array<Record<string, unknown>> = [];
            await page.route(`${RELAY}/tracks`, async (route) => {
                demandes.push(route.request().postDataJSON());
                await route.fulfill({ json: { audioTracks: SONS } });
            });
            const [fiche] = await lesFilms(page, request, clip);
            await page.goto(`/#c=${CODE}`);
            await expect.poll(() => new URL(page.url()).hash).toBe('');
            await page.goto(fiche);
            const lire = page.locator('[data-testid="vod-primary-action"]');
            await expect(lire).toBeVisible({ timeout: 20_000 });
            await lire.tap();

            // Le film tel quel, qui joue : ni relais, ni question au PC.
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
            expect(demandes).toEqual([]);
            expect(joue.ouvertures).toEqual([]);

            // ⚙ : le PC lit les langues du film ; « Audio tracks » les montre.
            const menu = await menuLangue(page);
            expect(demandes).toHaveLength(1);
            expect(String(demandes[0]['url'])).toMatch(
                new RegExp(
                    `^${MOCK_SERVER}/movie/${ACCOUNT.username}/${ACCOUNT.password}/`
                )
            );
            const choix = menu.getByRole('radio');
            await expect(choix).toHaveCount(2);
            // C313 : « toujours VFF pour français ».
            await expect(choix.filter({ hasText: 'VFF' })).toHaveAttribute(
                'aria-checked',
                'true'
            );
            const atteint = await video(page).evaluate(
                (v: HTMLVideoElement) => v.currentTime
            );
            await choix.filter({ hasText: 'English' }).tap();

            // Le film passe au relais du PC, à la seconde atteinte, en anglais.
            await expect
                .poll(() => joue.ouvertures.length, { timeout: 20_000 })
                .toBe(1);
            await expect
                .poll(
                    () =>
                        video(page).evaluate(
                            (v: HTMLVideoElement) => v.currentSrc
                        ),
                    { timeout: 20_000 }
                )
                .toMatch(
                    new RegExp(
                        `^${RELAY}/stream/${TOKEN}\\?start=[\\d.]+&audio=1$`
                    )
                );
            const depart = await video(page).evaluate((v: HTMLVideoElement) =>
                Number(/[?&]start=([\d.]+)/.exec(v.currentSrc)?.[1] ?? NaN)
            );
            expect(depart).toBeGreaterThanOrEqual(atteint - 0.5);
            expect(depart).toBeLessThan(atteint + 5);
            await expect
                .poll(
                    () =>
                        video(page).evaluate(
                            (v: HTMLVideoElement) =>
                                !v.paused && v.currentTime > 0.5
                        ),
                    { timeout: 20_000 }
                )
                .toBe(true);

            // Le menu coche l'anglais ; le relais l'a dit, sans 2e question.
            const apres = await menuLangue(page);
            await expect(
                apres.getByRole('radio').filter({ hasText: 'English' })
            ).toHaveAttribute('aria-checked', 'true');
            expect(demandes).toHaveLength(1);
            expect(joue.ouvertures).toHaveLength(1);

            // C423 B : la langue retenue repart dès la 1re image.
            // L'ouverture du relais donne les langues du film, comme le PC
            // (`audio-relay.events.ts`, `choiceOfSounds`).
            await page.route(RELAY, async (route) => {
                joue.ouvertures.push(route.request().postDataJSON());
                await route.fulfill({
                    json: {
                        ok: true,
                        token: TOKEN,
                        url: `/v1/aurora/audio-relay/stream/${TOKEN}`,
                        durationSeconds: 30,
                        audioTracks: SONS,
                    },
                });
            });
            const flux: string[] = [];
            const fournisseur: string[] = [];
            page.on('request', (sent) => {
                const url = new URL(sent.url());
                if (sent.url().startsWith(`${RELAY}/stream/`))
                    flux.push(url.search);
                if (
                    url.origin === MOCK_SERVER &&
                    url.pathname.startsWith('/movie/')
                )
                    fournisseur.push(url.pathname);
            });

            // Le téléphone rechargé : la mémoire de la séance est perdue, seule
            // la mémoire par titre (sur le téléphone) reste.
            await page.reload();
            joue.ouvertures.length = 0;
            flux.length = 0;
            fournisseur.length = 0;
            demandes.length = 0;
            await page.goto(fiche);
            await expect(lire).toBeVisible({ timeout: 20_000 });
            await lire.tap();

            // Le relais s'ouvre avant tout chargement ; son 1er flux est déjà
            // en anglais : aucune coupure, aucune 2e lecture des langues.
            await expect
                .poll(() => flux.length, { timeout: 20_000 })
                .toBeGreaterThan(0);
            expect(flux[0]).toMatch(/^\?start=[\d.]+&audio=1$/);
            expect(joue.ouvertures).toHaveLength(1);
            expect(fournisseur).toEqual([]);
            await expect
                .poll(
                    () =>
                        video(page).evaluate(
                            (v: HTMLVideoElement) =>
                                !v.paused && v.currentTime > 0.5
                        ),
                    { timeout: 20_000 }
                )
                .toBe(true);
            const retenue = await menuLangue(page);
            await expect(
                retenue.getByRole('radio').filter({ hasText: 'English' })
            ).toHaveAttribute('aria-checked', 'true');
            expect(demandes).toEqual([]);
            expect(flux.every((search) => search.endsWith('&audio=1'))).toBe(
                true
            );
        } finally {
            await page.context().close();
            await request.delete(
                `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${PORTAL.id}`
            );
        }
    });
});
