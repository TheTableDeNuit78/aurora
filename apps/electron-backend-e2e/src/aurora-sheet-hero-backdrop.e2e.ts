import { createServer } from 'node:http';
import type { Locator, Page } from '@playwright/test';
import { goBackFromDetail } from './dashboard-e2e-flows';
import {
    addXtreamPortal,
    clickCategoryById,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    restPointerOffTheCards,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';

// 4.2 b, c and d (Hugo, 24 Nov 2026 at 20:23: « faudrait faire par série […]
// commence par la série 1 »): the head of a movie's and a series' sheet, as
// the old Aurora drew it (notes/ecrans-ancien/fiche-film.md, fiche-serie.md).
// - b: a real backdrop or no band at all — the veil alone on the page's ink
//   (MovieDetailPage.tsx:274,438; SeriesDetailPage.tsx:387,717). IPTVnator
//   blurred the poster in its place, and did so too when the provider sent
//   the poster twice.
// - c: the backdrop hidden until it has arrived and been decoded, then there
//   at once, with no fade (the old `ImageDeFond`, fiche-film.md:199-207).
// - d: the summary whole: the old `p.plot` was never cut (fiche-film.md:295).
// - e: the poster as the old `Poster` drew it (common.tsx:384-465, 540-570):
//   the title's avatar under it — its colour at once, its letters after
//   300 ms while a poster is on its way —, the card's poster over the avatar
//   while the sheet's own loads (D1229), and the sheet's own faded in over
//   both in 130 ms once it has arrived.
// A local portal relays the marketing mock (Electron's main process fetches
// the provider, past page.route()) and rewrites the sheet's own answer: its
// backdrop, its poster, and a summary long enough to have been cut after six
// lines.

type Look =
    | 'as-sent'
    | 'held'
    | 'none'
    | 'poster-twice'
    | 'poster-held'
    | 'poster-none'
    | 'poster-broken'
    | 'poster-tmdb-dead';

/**
 * C160 b (Hugo, 27 Nov 2026 at 16:55: « C160 B »): a poster of a dead site
 * under a TMDB file name — the portal answers it 404 — and the same file on
 * TMDB, which `page.route()` serves.
 */
const TMDB_FILE = '4eovOD3B1W4EpPGFdLezjYesVfz.jpg';
/** The series' own: the film's, already drawn, would not be asked again. */
const TMDB_SERIES_FILE = '7Kq2vRw9XbT4mZcY1sLdHf8NpJg.jpg';

const SENTENCES = 14;
const LONG_PLOT = Array.from(
    { length: SENTENCES },
    (_, index) =>
        `Sentence ${index + 1} of a summary the old sheet always showed whole.`
).join(' ');

const BACKDROP_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0" stop-color="#2a4a6e"/><stop offset="1" stop-color="#0b1320"/>' +
    '</linearGradient></defs><rect width="1280" height="720" fill="url(#g)"/></svg>';

const POSTER_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450">' +
    '<rect width="300" height="450" fill="#7a3b2e"/></svg>';

/**
 * e′: a provider's language tag, before the name its list and its detail
 * send alike (« FR - Black Harbor »). The card draws its avatar from that
 * name; the sheet's title has lost it (« Black Harbor » under a « FR » chip).
 */
function tagged(name: unknown): unknown {
    return typeof name === 'string' && name ? `FR - ${name}` : name;
}

async function createLookPortal() {
    const state = {
        look: 'as-sent' as Look,
        /** e′: « FR - » before every name, in the lists and the sheets. */
        tagged: false,
        heldRequests: 0,
        heldPosters: 0,
        rewritten: [] as {
            action: string;
            backdrop: string[];
            poster: string;
        }[],
    };
    const held: (() => void)[] = [];
    let origin = '';
    const server = createServer(async (request, response) => {
        const incoming = new URL(request.url ?? '/', xtreamMockServer);
        if (incoming.pathname === '/held-backdrop.svg') {
            state.heldRequests += 1;
            await new Promise<void>((release) => held.push(release));
            response
                .writeHead(200, {
                    'content-type': 'image/svg+xml',
                    'cache-control': 'no-store',
                })
                .end(BACKDROP_SVG);
            return;
        }
        if (incoming.pathname === '/held-poster.svg') {
            state.heldPosters += 1;
            await new Promise<void>((release) => held.push(release));
            response
                .writeHead(200, {
                    'content-type': 'image/svg+xml',
                    'cache-control': 'no-store',
                })
                .end(POSTER_SVG);
            return;
        }
        if (
            incoming.pathname === '/missing-poster.svg' ||
            incoming.pathname.startsWith('/images/movies/')
        ) {
            response.writeHead(404).end();
            return;
        }
        const upstream = new URL(xtreamMockServer);
        upstream.pathname = incoming.pathname;
        upstream.search = incoming.search;
        try {
            const result = await fetch(upstream, {
                signal: AbortSignal.timeout(30_000),
            });
            const action = incoming.searchParams.get('action') ?? '';
            const sheet =
                action === 'get_vod_info' || action === 'get_series_info';
            const list =
                action === 'get_vod_streams' || action === 'get_series';
            if (list && state.tagged) {
                const items = await result.json();
                response
                    .writeHead(result.status, {
                        'content-type': 'application/json',
                    })
                    .end(
                        JSON.stringify(
                            Array.isArray(items)
                                ? items.map((item) => ({
                                      ...item,
                                      name: tagged(item.name),
                                      ...(item.title
                                          ? { title: tagged(item.title) }
                                          : {}),
                                  }))
                                : items
                        )
                    );
                return;
            }
            if (!sheet || state.look === 'as-sent') {
                // The whole body first, then the headers: a body that fails
                // leaves the catch below free to answer 502.
                const payload = Buffer.from(await result.arrayBuffer());
                response
                    .writeHead(result.status, {
                        'content-type':
                            result.headers.get('content-type') ??
                            'application/octet-stream',
                    })
                    .end(payload);
                return;
            }
            const body = await result.json();
            const info = body.info;
            const posterLook = state.look.startsWith('poster-')
                ? state.look
                : null;
            if (posterLook && posterLook !== 'poster-twice') {
                // The poster the sheet shows (vod-details-route: movie_image,
                // else cover_big; serial-details: cover), and nothing else.
                const address =
                    posterLook === 'poster-held'
                        ? `${origin}/held-poster.svg`
                        : posterLook === 'poster-broken'
                          ? `${origin}/missing-poster.svg`
                          : posterLook === 'poster-tmdb-dead'
                            ? `${origin}/images/movies//${action === 'get_vod_info' ? TMDB_FILE : TMDB_SERIES_FILE}`
                            : '';
                if (action === 'get_vod_info') {
                    info.movie_image = address;
                    info.cover_big = '';
                } else {
                    info.cover = address;
                }
            }
            if (state.tagged) {
                info.name = tagged(info.name);
                if (body.movie_data?.name) {
                    body.movie_data.name = tagged(body.movie_data.name);
                }
            }
            const poster: string =
                action === 'get_vod_info'
                    ? info.movie_image || info.cover_big
                    : info.cover;
            info.plot = LONG_PLOT;
            info.description = LONG_PLOT;
            info.backdrop_path =
                state.look === 'held'
                    ? [`${origin}/held-backdrop.svg`]
                    : state.look === 'poster-twice'
                      ? [poster]
                      : [];
            state.rewritten.push({
                action,
                backdrop: info.backdrop_path,
                poster,
            });
            response
                .writeHead(result.status, {
                    'content-type': 'application/json',
                })
                .end(JSON.stringify(body));
        } catch {
            // A relay still on its way when the test closed the portal
            // (closeAllConnections) must not throw into the next test.
            if (response.headersSent || response.destroyed) {
                response.destroy();
            } else {
                response.writeHead(502).end();
            }
        }
    });
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string')
        throw new Error('Missing fixture port');
    origin = `http://127.0.0.1:${address.port}`;
    const releaseAll = () => held.splice(0).forEach((release) => release());
    return {
        origin,
        state,
        releaseAll,
        close: () =>
            new Promise<void>((resolve, reject) => {
                releaseAll();
                server.close((error) => (error ? reject(error) : resolve()));
                server.closeAllConnections();
            }),
    };
}

type Box = { x: number; y: number; width: number; height: number };

async function box(locator: Locator): Promise<Box> {
    const found = await locator.boundingBox();
    expect(found).not.toBeNull();
    return found as Box;
}

function css(locator: Locator, property: string): Promise<string> {
    return locator.evaluate(
        (element, name) => getComputedStyle(element).getPropertyValue(name),
        property
    );
}

/** « Action & Mystery » and « Urban Drama », their number and their cards. */
const FIRST_CATEGORY = {
    movies: ['5201', 14],
    series: ['5301', 2],
} as const;

async function openFirstCategory(page: Page, tab: 'movies' | 'series') {
    await page.getByTestId(`bar-tab-${tab}`).click();
    await expect(page).toHaveURL(tab === 'movies' ? /\/vod/ : /\/series/);
    const [category, cards] = FIRST_CATEGORY[tab];
    await openCategory(page, category, cards);
}

/**
 * Opens a category of the open tab and waits for its own grid: by its number
 * and its count of cards, the other tab's may still be there.
 */
async function openCategory(page: Page, category: string, cards: number) {
    await clickCategoryById(page, category);
    await expect(page.locator('.category-content-layout mat-card')).toHaveCount(
        cards,
        { timeout: 20_000 }
    );
    // Each card's sheet is asked with the look set just before it opens: no
    // card may be hovered, and asked ahead, under the pointer left here (the
    // grid of the category comes in under it).
    await restPointerOffTheCards(page);
}

/** Opens the n-th card and waits for the rewritten answer on the sheet. */
async function openCard(page: Page, index: number) {
    const card = page.locator('.category-content-layout mat-card').nth(index);
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();
    // Nor under the pointer left on the sheet (a similar title) or on the
    // grid again after the Back.
    await restPointerOffTheCards(page);
    await expect(
        page.locator('app-content-hero .details__description')
    ).toContainText(`Sentence ${SENTENCES} `, { timeout: 20_000 });
}

/**
 * C263 a (Hugo, 1 Dec 2026 at 03:31): a sheet runs under the top bar and its
 * Back pill, its band as much taller at its top. What they cover, read from
 * the head's own clearance (20px of `.page`, plus the cover).
 */
async function barCover(page: Page): Promise<number> {
    return page
        .locator('app-content-hero .hero')
        .evaluate((hero) => parseFloat(getComputedStyle(hero).paddingTop) - 20);
}

/** b: no band, no blurred poster, the veil alone. */
async function expectVeilAlone(page: Page) {
    await expect(page.locator('app-content-hero .hero__backdrop')).toHaveCount(
        0
    );
    await expect(
        page.locator('app-content-hero .hero__backdrop--blurred')
    ).toHaveCount(0);
    const veil = page.locator('app-content-hero .hero__vignette');
    await expect(veil).toHaveCount(1);
    expect((await box(veil)).height - (await barCover(page))).toBeCloseTo(
        420,
        0
    );
    // The only pictures in the head are the poster's (e: the card's may lie
    // under the sheet's own, in the same frame).
    expect(
        await page
            .locator('app-content-hero .hero img')
            .evaluateAll(
                (images) =>
                    images.filter((image) => !image.closest('.poster')).length
            )
    ).toBe(0);
    await expect(
        page.locator('app-content-hero .poster .poster__image')
    ).toHaveCount(1);
}

/** A title's avatar: its two letters and the hue of its gradient. */
interface Avatar {
    readonly letters: string | null;
    readonly hue: string;
}

/** The avatar a card draws, before it is opened. */
async function cardLetters(page: Page, index: number): Promise<Avatar> {
    const card = page.locator('.category-content-layout mat-card').nth(index);
    await expect(card).toBeVisible({ timeout: 20_000 });
    const initials = card.locator('.grid-poster-initials');
    return {
        letters: await initials.getAttribute('data-initials'),
        hue: await initials.evaluate((element) =>
            getComputedStyle(element)
                .getPropertyValue('--grid-poster-hue')
                .trim()
        ),
    };
}

/** The poster a card has painted — the one its copy flies with. */
async function cardPoster(page: Page, index: number) {
    const painted = page
        .locator('.category-content-layout mat-card')
        .nth(index)
        .locator('img.stream-icon.is-loaded');
    await expect(painted).toHaveCount(1, { timeout: 20_000 });
    return painted.evaluate(
        (img: HTMLImageElement) => img.currentSrc || img.src
    );
}

function letters(locator: Locator, property: string): Promise<string> {
    return locator.evaluate(
        (element, name) =>
            getComputedStyle(element, '::before').getPropertyValue(name),
        property
    );
}

/**
 * e: the title's avatar, as the old `.posterFallback.avatar` drew it — the
 * card's, letters and colour (e′: the old card and sheet both took `hueFor`
 * of the provider's name, MediaCard.tsx:281, MovieDetailPage.tsx:445,
 * SeriesDetailPage.tsx:724).
 */
async function expectAvatar(page: Page, expected: Avatar) {
    const avatar = page.locator('app-content-hero .poster .poster__initials');
    await expect(avatar).toHaveCount(1);
    expect(expected.hue).toMatch(/^\d+$/);
    // The card drew its letters: two missing ones would match for nothing.
    expect(expected.letters).toMatch(/\S/);
    await expect(avatar).toHaveAttribute(
        'data-initials',
        expected.letters ?? ''
    );
    expect(
        await avatar.evaluate((element) =>
            getComputedStyle(element).getPropertyValue('--poster-hue').trim()
        )
    ).toBe(expected.hue);
    expect(await css(avatar, 'background-image')).toMatch(
        /^linear-gradient\(140deg, rgb/
    );
    expect(await css(avatar, 'color')).toBe('rgba(255, 255, 255, 0.82)');
    expect(await css(avatar, 'font-size')).toBe('18px');
    expect(await css(avatar, 'font-weight')).toBe('700');
    expect(await letters(avatar, 'content')).toBe(`"${expected.letters}"`);
    return avatar;
}

/** e: no poster to wait for — the letters at once, nothing over them. */
async function expectLettersAtOnce(page: Page, expected: Avatar) {
    await expect(page.locator('app-content-hero .poster img')).toHaveCount(0);
    const avatar = await expectAvatar(page, expected);
    await expect(avatar).not.toHaveClass(/poster__initials--waiting/);
    expect(await letters(avatar, 'animation-name')).toBe('none');
    expect(await letters(avatar, 'opacity')).toBe('1');
    await expectPosterNeverAwaiting(page.locator('app-content-hero .poster'));
    expect(await css(avatar, 'visibility')).toBe('visible');
}

/**
 * C150 c: no copy flies to the sheet's poster any more, so it is never hidden
 * waiting for one (`poster--awaiting`, D604). The frame first, then its class
 * read once, at once: a retried `not.toHaveClass` passes on no frame at all,
 * and waits out a landing (4-R8, the window 1's sort, f1-03).
 */
async function expectPosterNeverAwaiting(frame: Locator) {
    await expect(frame).toHaveCount(1);
    expect(await frame.getAttribute('class')).not.toMatch(/poster--awaiting/);
}

/** d: the summary whole — no clamp, nothing hidden, no « More ». */
async function expectWholeSummary(page: Page) {
    const plot = page.locator('app-content-hero .details__description');
    expect(await css(plot, '-webkit-line-clamp')).toBe('none');
    const [scrollHeight, clientHeight] = await plot.evaluate(
        (element: HTMLElement) => [element.scrollHeight, element.clientHeight]
    );
    expect(scrollHeight).toBeLessThanOrEqual(clientHeight + 1);
    // 14 px on 1.5: more than the six lines IPTVnator kept.
    expect(clientHeight).toBeGreaterThan(6 * 21 + 1);
    await expect(
        page.locator('app-content-hero .details__description-toggle')
    ).toHaveCount(0);
}

test('@electron @aurora the head of a film’s sheet, then of a series’: the avatar under the poster, each picture shown once decoded, the veil alone without a backdrop, and the summary whole', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(300_000);
    await resetMockServers(request, ['xtream']);
    const portal = await createLookPortal();
    // e′: « FR - Black Harbor » on the card, « Black Harbor » on the sheet —
    // the avatar keeps the card's colour. The series' too.
    portal.state.tagged = true;
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await addXtreamPortal(page, {
            name: 'Sheet backdrops',
            serverUrl: portal.origin,
            username: 'marketing',
            password: 'marketing',
        });
        // The grid comes in under the pointer left on the dialog's « Add »:
        // a card resting there would be asked ahead before its look is set.
        await restPointerOffTheCards(page);
        await waitForXtreamWorkspaceReady(page);
        await openFirstCategory(page, 'movies');

        // Every sheet below is a card never opened before: a sheet opened
        // twice draws the answer kept from its first look.
        await test.step('a film: the title’s avatar under the poster — its letters at once without one, after 300 ms while one comes, the card’s poster over it, then the sheet’s faded in', async () => {
            // A poster on its way, held by the portal; the card's flies in.
            portal.state.look = 'poster-held';
            const expected = await cardLetters(page, 0);
            const handedSrc = await cardPoster(page, 0);
            await openCard(page, 0);
            await expect
                .poll(() => portal.state.heldPosters)
                .toBeGreaterThanOrEqual(1);
            const frame = page.locator('app-content-hero .poster');
            await expectPosterNeverAwaiting(frame);
            const avatar = await expectAvatar(page, expected);
            await expect(avatar).toHaveClass(/poster__initials--waiting/);
            // Angular scopes the keyframes' name to the component.
            expect(await letters(avatar, 'animation-name')).toMatch(
                /(^|_)poster-letters$/
            );
            expect(await letters(avatar, 'animation-delay')).toBe('0.3s');
            await expect.poll(() => letters(avatar, 'opacity')).toBe('1');

            const own = frame.locator('.poster__image');
            const handed = frame.locator('.poster__handed');
            await expect(own).toHaveAttribute(
                'src',
                `${portal.origin}/held-poster.svg`
            );
            await expect(own).toHaveAttribute('decoding', 'async');
            await expect(own).not.toHaveClass(/poster__image--shown/);
            expect(await css(own, 'opacity')).toBe('0');
            // D1229: the card's poster stays over the avatar meanwhile, under
            // the sheet's own (first in the frame: the flight back reads it).
            await expect(handed).toHaveAttribute('src', handedSrc);
            expect(await css(handed, 'visibility')).toBe('visible');
            expect(
                await frame
                    .locator('img')
                    .evaluateAll((images) =>
                        images.map((image) => image.className)
                    )
            ).toEqual(['poster__image', 'poster__handed']);

            portal.releaseAll();
            await expect(own).toHaveClass(/poster__image--shown/);
            expect(
                await own.evaluate(
                    (img: HTMLImageElement) =>
                        img.complete && img.naturalWidth > 0
                )
            ).toBe(true);
            expect(await css(own, 'transition-duration')).toBe('0.13s');
            await expect.poll(() => css(own, 'opacity')).toBe('1');
            await expect.poll(() => css(avatar, 'visibility')).toBe('hidden');
            await expect.poll(() => css(handed, 'visibility')).toBe('hidden');

            // No poster at all: the letters at once, nothing over them.
            await goBackFromDetail(page);
            portal.state.look = 'poster-none';
            const none = await cardLetters(page, 1);
            await openCard(page, 1);
            expect(portal.state.rewritten.at(-1)?.poster).toBe('');
            await expectLettersAtOnce(page, none);

            // A broken poster (piste 3, Hugo, 27 Nov 2026 at 12:52: « Piste 3,
            // oui »): the card's own poster takes its place, not the letters —
            // they are left for a title sent without one (« poster-none », above).
            await goBackFromDetail(page);
            portal.state.look = 'poster-broken';
            const cardSrc = await cardPoster(page, 2);
            await openCard(page, 2);
            const stand = page.locator(
                'app-content-hero .poster .poster__image'
            );
            await expect(stand).toHaveClass(/poster__image--shown/);
            await expect(stand).toHaveAttribute('src', cardSrc);
            expect(
                await stand.evaluate(
                    (img: HTMLImageElement) =>
                        img.complete && img.naturalWidth > 0
                )
            ).toBe(true);

            // C160 b: a poster of a dead site under a TMDB file name comes back
            // from TMDB, the same file, before the card's.
            await goBackFromDetail(page);
            const tmdb = await serveTmdbTwin(page);
            portal.state.look = 'poster-tmdb-dead';
            await openCard(page, 3);
            await expectTmdbTwinShown(page, tmdb, TMDB_FILE);
        });

        await test.step('a film: the backdrop shown once decoded, sharp even when it is the poster, the veil alone without one, and the summary whole', async () => {
            // c: a real backdrop, held by the portal while the test looks.
            await goBackFromDetail(page);
            portal.state.look = 'held';
            await openCard(page, 4);
            await expect
                .poll(() => portal.state.heldRequests)
                .toBeGreaterThanOrEqual(1);
            const image = page.locator(
                'app-content-hero .hero__backdrop-image'
            );
            await expect(image).toHaveCount(1);
            await expect(image).toHaveAttribute('decoding', 'async');
            expect(await css(image, 'visibility')).toBe('hidden');
            await expect(image).not.toHaveClass(/hero__backdrop-image--shown/);

            portal.releaseAll();
            await expect(image).toHaveClass(/hero__backdrop-image--shown/);
            expect(
                await image.evaluate(
                    (img: HTMLImageElement) =>
                        img.complete && img.naturalWidth > 0
                )
            ).toBe(true);
            expect(await css(image, 'visibility')).toBe('visible');
            // At once: no fade, no transition of any kind.
            expect(await css(image, 'opacity')).toBe('1');
            expect(await css(image, 'transition-duration')).toBe('0s');
            // At 1600 px the sheet is under the bar (90 px) and the Back pill's
            // band (38 px); its band runs up to the window's top.
            const cover = await barCover(page);
            expect(cover).toBeCloseTo(90 + 38, 0);
            const artwork = await box(
                page.locator('app-content-hero .hero__backdrop')
            );
            expect(artwork.y).toBeCloseTo(0, 0);
            expect(artwork.height - cover).toBeCloseTo(420, 0);
            await expectWholeSummary(page);

            // 3R-FICHE-DEFILE (Allen's sheet scrolled by 330px, 1 Dec 2026 at
            // 04:50: the summary ran under the still transparent bar). The bar
            // stays clear only while the top of the text is below it: at rest,
            // over the image; scrolled by 60px, the text would reach it, so the
            // bar takes its background back; back at the top, clear again.
            const rail = page.locator('app-workspace-shell-rail .app-rail');
            const sheet = page.locator('app-portal-detail-shell');
            await expect(rail).toHaveClass(/is-over-showcase/);
            // The mock film's sheet fits the window: a spacer at its end lets it
            // scroll as a real one (cast, similar rows) does.
            expect(
                await sheet.evaluate((el) => {
                    const spacer = el.ownerDocument.createElement('div');
                    spacer.style.height = '2000px';
                    el.appendChild(spacer);
                    el.scrollTo({ top: 60, behavior: 'instant' });
                    return el.scrollTop;
                })
            ).toBe(60);
            await expect(rail).not.toHaveClass(/is-over-showcase/);
            await expect(rail).toHaveClass(/is-over-content/);
            await expect
                .poll(() => css(rail, 'background-color'))
                .not.toBe('rgba(0, 0, 0, 0)');
            await sheet.evaluate((el) =>
                el.scrollTo({ top: 0, behavior: 'instant' })
            );
            await expect(rail).toHaveClass(/is-over-showcase/);

            // b: no backdrop at all.
            await goBackFromDetail(page);
            portal.state.look = 'none';
            await openCard(page, 5);
            await expectVeilAlone(page);
            await expectWholeSummary(page);

            // b: the poster sent as the backdrop is the band, sharp — the old
            // film sheet showed `m.backdrop[0]` as sent (MovieDetailPage.tsx:274;
            // xtream/client.ts:1190); IPTVnator blurred it (SUIVI-f4.md, 4.2 b).
            await goBackFromDetail(page);
            portal.state.look = 'poster-twice';
            await openCard(page, 6);
            const sent = portal.state.rewritten.at(-1);
            expect(sent?.backdrop).toEqual([sent?.poster]);
            const band = page.locator('app-content-hero .hero__backdrop-image');
            await expect(band).toHaveClass(/hero__backdrop-image--shown/);
            // Nothing sent: no src can be this.
            const sentPoster = sent?.poster ?? 'nothing sent';
            await expect(band).toHaveAttribute('src', sentPoster);
            expect(await css(band, 'filter')).toBe('none');
            expect(await css(band, 'transform')).toBe('none');
            await expect(
                page.locator('app-content-hero .hero__backdrop--blurred')
            ).toHaveCount(0);
            await expect(
                page.locator('app-content-hero .poster .poster__image')
            ).toHaveAttribute('src', sentPoster);
        });

        await test.step('a series: no backdrop leaves the veil alone, the summary whole, and its poster as a film’s', async () => {
            await goBackFromDetail(page);
            await openFirstCategory(page, 'series');
            portal.state.look = 'none';
            await openCard(page, 0);
            expect(portal.state.rewritten.at(-1)?.action).toBe(
                'get_series_info'
            );
            await expectVeilAlone(page);
            await expectWholeSummary(page);

            // e: a series without a poster draws the title's avatar too.
            await goBackFromDetail(page);
            portal.state.look = 'poster-none';
            const none = await cardLetters(page, 1);
            await openCard(page, 1);
            expect(portal.state.rewritten.at(-1)?.poster).toBe('');
            await expectLettersAtOnce(page, none);

            // The first category holds two series, both opened: the next two
            // come from the second one (Speculative Series, four).
            await goBackFromDetail(page);
            await openCategory(page, '5302', 4);

            // Hugo, 16:58 (« B »): a series whose poster breaks shows its card's,
            // as a film does (piste 3), not its letters.
            portal.state.look = 'poster-broken';
            const cardSrc = await cardPoster(page, 0);
            await openCard(page, 0);
            const stand = page.locator(
                'app-content-hero .poster .poster__image'
            );
            await expect(stand).toHaveClass(/poster__image--shown/);
            await expect(stand).toHaveAttribute('src', cardSrc);

            // C160 b: a series' poster of a dead site comes back from TMDB.
            await goBackFromDetail(page);
            const tmdb = await serveTmdbTwin(page);
            portal.state.look = 'poster-tmdb-dead';
            await openCard(page, 1);
            await expectTmdbTwinShown(page, tmdb, TMDB_SERIES_FILE);
        });
    } finally {
        await closeElectronApp(app);
        await portal.close();
    }
});

/** C160 b: TMDB's answer, from `page.route()`; the addresses it was asked. */
async function serveTmdbTwin(page: Page): Promise<string[]> {
    const asked: string[] = [];
    await page.route('https://image.tmdb.org/**', (route) => {
        asked.push(route.request().url());
        return route.fulfill({
            status: 200,
            contentType: 'image/svg+xml',
            body: POSTER_SVG,
        });
    });
    return asked;
}

/**
 * C160 b: the sheet shows TMDB's copy of the dead poster, arrived — at the
 * size of the cards, whose picture is already there (5-AFFICHES-TAILLE-CARTE-PC-F8).
 */
async function expectTmdbTwinShown(page: Page, asked: string[], file: string) {
    const twin = `https://image.tmdb.org/t/p/w342/${file}`;
    const stand = page.locator('app-content-hero .poster .poster__image');
    await expect(stand).toHaveAttribute('src', twin);
    await expect(stand).toHaveClass(/poster__image--shown/);
    expect(
        await stand.evaluate(
            (img: HTMLImageElement) => img.complete && img.naturalWidth > 0
        )
    ).toBe(true);
    expect(asked).toContain(twin);
}
