import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
    AURORA_STORAGE_BACKEND_URL,
    newAuroraServerPage,
} from './aurora-storage-backend.helpers';
import { pictureForCase } from './case-picture.helpers';
import { enterAccount } from './sources-pwa.helpers';
import { MOCK_SERVER } from './xtream-series-playback.fixture';

/**
 * C510 B (Hugo, 11 Dec 2026 at 15:51: « 510. On fait ton avis »; his phone's
 * diagnostic of 10 Dec 2026 at 02:07 said no cause). The phone's page —
 * served by the PC, as `newAuroraServerPage` stands for it, joined by its
 * code — plays an episode that fails before its first picture: it asks the
 * server for the PC's probe of that very episode (its browser cannot ask the
 * provider itself), then says what the PC heard — « Your provider is not
 * answering » when no connection got in, and the same in the copied
 * diagnostic. The PC's side (the server's route, its link to the PC, the
 * probe) has its own specs: the hosted server only listens on 4334, Hugo's
 * own, never a test's — its answer is played here by `page.route`.
 */
const PROBE = `${AURORA_STORAGE_BACKEND_URL}/v1/aurora/stream-probe`;
const PORTAL = { id: 'phone-stream-probe', title: 'Phone probe portal' };
const ACCOUNT = { username: 'user1', password: 'pass1' };
const CODE = 'phone-probe-code';

/** The PC's Xtream account, on the server the phone joins. */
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

/** Every episode the provider sends is no video: it fails before a picture. */
async function episodesUnreadable(page: Page): Promise<void> {
    await page.route(
        (url) =>
            url.origin === MOCK_SERVER && url.pathname.startsWith('/series/'),
        (route) =>
            route.fulfill({
                status: 200,
                contentType: 'video/mp4',
                body: 'not a video',
            })
    );
}

/**
 * The phone joins by the PC's QR, opens the first series — where nothing is
 * asked of the PC yet (`beforeEpisode`) — then its first episode.
 */
async function joinAndPlayFirstEpisode(
    page: Page,
    request: APIRequestContext,
    beforeEpisode: () => Promise<void>
): Promise<Locator> {
    const credentials = new URLSearchParams(ACCOUNT);
    const [category] = (await (
        await request.get(
            `${MOCK_SERVER}/player_api.php?${credentials}&action=get_series_categories`
        )
    ).json()) as Array<{ category_id: string; category_name: string }>;
    const [series] = (await (
        await request.get(
            `${MOCK_SERVER}/player_api.php?${credentials}&action=get_series&category_id=${category.category_id}`
        )
    ).json()) as Array<{ name: string }>;

    await page.goto(`/#c=${CODE}`);
    await expect.poll(() => new URL(page.url()).hash).toBe('');
    // index.html says « fr » until the app has read its language (English
    // here): the banner's words are read once it has.
    await expect(page.locator('html')).toHaveAttribute('lang', 'en', {
        timeout: 20_000,
    });
    await enterAccount(page, PORTAL.title, 'Series');
    const categoryItem = page
        .locator('.context-panel .category-item')
        .filter({ hasText: category.category_name })
        .first();
    await expect(categoryItem).toBeVisible({ timeout: 15_000 });
    await categoryItem.click();
    const seriesCard = page
        .locator('app-grid-list mat-card')
        .filter({ hasText: series.name })
        .first();
    await expect(seriesCard).toBeVisible({ timeout: 15_000 });
    await seriesCard.click();
    const episode = page.locator('.episode-item').first();
    await expect(episode).toBeVisible({ timeout: 15_000 });
    await beforeEpisode();
    return failFirstEpisode(page);
}

/** The first episode of the open series' sheet: its error banner. */
async function failFirstEpisode(page: Page): Promise<Locator> {
    const episode = page.locator('.episode-item').first();
    await expect(episode).toBeVisible({ timeout: 15_000 });
    await episode.click();
    const banner = page.getByTestId('playback-diagnostic-banner');
    await expect(banner).toBeVisible({ timeout: 20_000 });
    return banner;
}

/** The badge, the headline and the description, as the phone shows them. */
const said = (banner: Locator) =>
    banner
        .locator(
            '.web-player-diagnostic__badge, .web-player-diagnostic__headline, .web-player-diagnostic__description'
        )
        .allInnerTexts()
        .then((texts) => texts.join(' '));

/**
 * What a button of the card copies from now on, caught in the page before
 * the phone's clipboard (the CDK copies through `execCommand('copy')` on a
 * hidden textarea of its own).
 */
async function catchCopies(page: Page): Promise<() => Promise<string[]>> {
    await page.evaluate(() => {
        const host = window as unknown as { copied: string[] };
        host.copied = [];
        document.execCommand = (command: string) => {
            if (command !== 'copy') return false;
            const area = [
                ...document.querySelectorAll<HTMLTextAreaElement>(
                    'textarea[aria-hidden="true"]'
                ),
            ].pop();
            host.copied.push(area?.value ?? '');
            return true;
        };
    });
    return () =>
        page.evaluate(() => (window as unknown as { copied: string[] }).copied);
}

/** What « Copy diagnostic » copies: never the address nor the account. */
async function copiedDiagnostic(
    page: Page,
    banner: Locator
): Promise<Record<string, unknown>> {
    const copies = await catchCopies(page);
    await banner.getByTestId('playback-copy-diagnostic').click();
    await expect(
        banner.getByTestId('playback-copy-diagnostic-status')
    ).toHaveText('Diagnostics copied');
    const copied = await copies();
    expect(copied).toHaveLength(1);
    for (const secret of [
        new URL(MOCK_SERVER).host,
        `${ACCOUNT.username}/${ACCOUNT.password}`,
        '/series/',
    ])
        expect(copied[0]).not.toContain(secret);
    return JSON.parse(copied[0]) as Record<string, unknown>;
}

// The app's test ids are `data-test-id` (the web config has none).
test.use({ testIdAttribute: 'data-test-id' });

test.describe('phone probe through the PC @self-hosted', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'One shared server database'
    );

    test('an episode that fails before its first picture: the PC probes it for the phone, which says its provider is not answering; without the PC (a server it did not start), the phone says nothing it could not check', async ({
        browser,
        request,
    }) => {
        test.setTimeout(120_000);
        const { instanceId } = await (
            await request.get(`${AURORA_STORAGE_BACKEND_URL}/v1/instance`)
        ).json();
        await seedPortal(request);
        const page = await newAuroraServerPage(browser);
        try {
            const asked: Array<{
                headers: Record<string, string>;
                body: Record<string, unknown>;
            }> = [];
            await episodesUnreadable(page);
            // The PC's probe let no connection in.
            await page.route(PROBE, async (route) => {
                asked.push({
                    headers: route.request().headers(),
                    body: route.request().postDataJSON(),
                });
                await route.fulfill({
                    json: { status: 0, unreachable: true },
                });
            });

            const banner = await joinAndPlayFirstEpisode(
                page,
                request,
                // A series' page asks nothing of the PC: its checks stay the
                // PC's own (C510 B), only a failed playback asks.
                async () => expect(asked).toEqual([])
            );

            try {
                await expect(banner).toContainText(
                    'Your provider is not answering',
                    { timeout: 30_000 }
                );
            } finally {
                // The phone's error, before (the old code: it never asked)
                // and after: notes/captures-cases/, by `CAPTURE_PNG`.
                // Every finite fade run to its end: the page as it settles.
                await page.screenshot({
                    animations: 'disabled',
                    path:
                        process.env['CAPTURE_PNG'] ||
                        test.info().outputPath('phone-provider-word.png'),
                });
            }
            await expect(banner).toContainText(
                "No connection to your provider's server"
            );
            expect(await said(banner)).not.toMatch(
                /container|could not be opened/i
            );
            await expect(banner.getByTestId('playback-codec-hint')).toHaveCount(
                0
            );

            // The ask: to the server this phone verified, with its code, for
            // the episode that failed: its first 4 KB, nothing more.
            expect(asked.length).toBeGreaterThanOrEqual(1);
            const [first] = asked;
            expect(first.headers['authorization']).toBe(`Bearer ${CODE}`);
            expect(first.headers['x-iptvnator-instance-id']).toBe(instanceId);
            expect(String(first.body['url'])).toMatch(
                new RegExp(
                    `^${MOCK_SERVER}/series/${ACCOUNT.username}/${ACCOUNT.password}/`
                )
            );
            expect(first.body['method']).toBe('GET');
            expect(first.body['detectEmptyBody']).toBe(true);
            // Only that episode, never another title.
            for (const { body } of asked)
                expect(body['url']).toBe(first.body['url']);

            // 5-CARTE-ERREUR-COPIER-URL-MUETTE-F8: « Copy stream URL » is
            // answered as its neighbour is, in its own words.
            const copies = await catchCopies(page);
            await banner.getByTestId('playback-copy-url').click();
            try {
                await expect(
                    banner.getByTestId('playback-copy-diagnostic-status')
                ).toHaveText('Stream URL copied to clipboard');
            } finally {
                await pictureForCase(page, 'carte-erreur-copier-url');
            }
            await expect.poll(copies).toEqual([first.body['url']]);

            // 3R-DIAG-SANS-CAUSE-F5, on the phone: the copy says the server
            // let no connection in.
            expect(await copiedDiagnostic(page, banner)).toMatchObject({
                phase: 'load',
                providerProbe: 'unreachable',
            });

            // Without the PC (a server it did not start): the phone says
            // nothing it could not check. The page reloaded: it keeps an
            // unreachable server for 2 minutes.
            let answered = 0;
            // The hosted server's answer without its PC (Docker).
            await page.route(PROBE, async (route) => {
                await route.fulfill({ status: 503, json: null });
                answered += 1;
            });

            await page.reload();
            await failFirstEpisode(page);

            await expect
                .poll(() => answered, { timeout: 30_000 })
                .toBeGreaterThanOrEqual(1);
            // Its answer heard, the copy says no probe answered…
            expect(await copiedDiagnostic(page, banner)).toMatchObject({
                phase: 'load',
                providerProbe: 'none',
            });
            // …and the phone never blames the provider it could not ask.
            expect(await said(banner)).not.toContain(
                'Your provider is not answering'
            );
        } finally {
            await page.context().close();
            await request.delete(
                `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${PORTAL.id}`
            );
        }
    });
});
