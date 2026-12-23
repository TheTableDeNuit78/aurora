import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
    playXtreamLiveChannel,
    xtreamLiveTile,
} from './xtream-live-channel.helpers';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * Provider EPG in the browser PWA (#1683). Xtream `get_short_epg` (row
 * previews) and `get_simple_data_table` (player panel) reach the portal
 * through the backend `/xtream` proxy. The mock's `epg:epg` scenario pins
 * the guide: "Timezone News" in "EPG Focus" airs "Global Headlines" now.
 */
const EPG_PORTAL = { name: 'EPG Portal', username: 'epg', password: 'epg' };

/**
 * After the provider's own programmes: four of 5 minutes, which the « day »
 * zoom groups, then one of 22: at « detail » its card has 47px for its two
 * hours, less than they ever take (50 to 80px).
 */
async function addShortProgrammes(page: Page): Promise<void> {
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const original = new URL(route.request().url());
        if (original.searchParams.get('action') !== 'get_simple_data_table')
            return route.fallback();
        const url = new URL(`${MOCK_SERVER}/xtream`);
        original.searchParams.forEach((value, key) => {
            if (key !== 'targetId') url.searchParams.set(key, value);
        });
        const response = await route.fetch({ url: url.toString() });
        const body = await response.json();
        let start = Math.floor(Date.now() / 1000) + 80 * 60;
        for (const [index, minutes] of [5, 5, 5, 5, 22].entries()) {
            const stop = start + minutes * 60;
            body.payload.epg_listings.push({
                id: `short-${index}`,
                title: Buffer.from(`Short ${index}`).toString('base64'),
                description: '',
                start_timestamp: String(start),
                stop_timestamp: String(stop),
            });
            start = stop;
        }
        await route.fulfill({ response, json: body });
    });
}

/**
 * What the cards of the guide under the player show wrong, at each height of
 * their panel (180 to 264px, and below it down to the ribbon's floor, where the
 * schedule-only notice takes it): a line of text cut through, or no title.
 */
function wrongCards(page: Page): Promise<string[]> {
    return page
        .locator('app-live-stream-layout .epg--inline')
        .evaluate((panel: HTMLElement) => {
            const wrong: string[] = [];
            panel.style.transition = 'none';
            const shownLines = (card: Element, height: number): number => {
                let titles = 0;
                const texts = document.createTreeWalker(
                    card,
                    NodeFilter.SHOW_TEXT
                );
                while (texts.nextNode()) {
                    const holder = texts.currentNode.parentElement;
                    if (!holder) continue;
                    const range = document.createRange();
                    range.selectNodeContents(texts.currentNode);
                    for (const line of Array.from(range.getClientRects())) {
                        let { top, bottom } = line;
                        for (
                            let box: Element | null = holder;
                            box && box !== card.parentElement;
                            box = box.parentElement
                        ) {
                            if (getComputedStyle(box).overflowY === 'visible')
                                continue;
                            const clip = box.getBoundingClientRect();
                            top = Math.max(top, clip.top);
                            bottom = Math.min(bottom, clip.bottom);
                        }
                        // Under 2px, a font's own margin around its letters.
                        if (bottom - top < 2) continue;
                        if (line.height - (bottom - top) > 2)
                            wrong.push(`${height}px: ${holder.className} cut`);
                        // Both hours, or the start alone: never « 13:00 – 13:4 ».
                        const hours = holder.closest(
                            '.epg-timeline__block-time'
                        );
                        if (
                            hours &&
                            line.right > hours.getBoundingClientRect().right + 1
                        )
                            wrong.push(`${height}px: hours cut on the right`);
                        if (
                            holder.matches(
                                '.epg-timeline__block-title, .epg-timeline__group-count'
                            )
                        )
                            titles++;
                    }
                }
                return titles;
            };
            for (let height = 140; height <= 264; height++) {
                panel.style.setProperty('--epg-inline-height', `${height}px`);
                for (const card of Array.from(
                    panel.querySelectorAll(
                        '.epg-timeline__block:is([data-tier="wide"], [data-tier="med"]), .epg-timeline__group'
                    )
                ))
                    if (!shownLines(card, height))
                        wrong.push(`${height}px: ${card.className} untitled`);
            }
            return wrong;
        });
}

test.beforeEach(async ({ page, request }) => {
    await request.post(`${MOCK_SERVER}/reset?username=epg&password=epg`);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

test('@xtream @epg PWA opens the multi-channel programme guide in Aurora', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    let refreshed = false;
    let countSwitchReads = false;
    const switchReads: (string | null)[] = [];
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (
            countSwitchReads &&
            params.get('action') === 'get_simple_data_table'
        )
            switchReads.push(params.get('stream_id'));
        if (
            !refreshed ||
            params.get('action') !== 'get_simple_data_table' ||
            params.get('stream_id') !== '10000'
        ) {
            await route.fallback();
            return;
        }
        const now = Math.floor(Date.now() / 1000);
        await route.fulfill({
            json: {
                payload: {
                    epg_listings: [
                        {
                            id: 'synthetic-refreshed',
                            title: Buffer.from(
                                'Synthetic Refreshed Programme'
                            ).toString('base64'),
                            channel_id: 'synthetic',
                            start_timestamp: String(now - 1200),
                            stop_timestamp: String(now + 3600),
                        },
                    ],
                },
            },
        });
    });
    await page.route('**/live/**', (route) => route.abort());
    await addXtreamPortal(page, EPG_PORTAL);
    await page.getByRole('link', { name: 'Live TV', exact: true }).click();
    await page
        .locator('.context-panel .category-item')
        .filter({ hasText: 'EPG Focus' })
        .click();
    await playXtreamLiveChannel(page, 'Timezone News');

    const guide = page.locator('app-epg-guide');
    const shortcut = page.locator('[data-test-id="xtream-epg-guide"]');
    await shortcut.click();
    await expect(guide).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(
        guide.locator('[data-epg-guide-grid][tabindex="0"]')
    ).toBeFocused();
    await expect(
        guide.getByRole('grid', { name: 'Programme guide' })
    ).toBeVisible();
    await expect(
        guide.getByRole('button', { name: 'Global Headlines', exact: true })
    ).toBeVisible();
    await expect(
        guide.getByRole('button', { name: 'Night Sports', exact: true })
    ).toBeVisible();
    for (const row of await guide.locator('app-epg-guide-row').all()) {
        await expect(
            row.locator('.epg-guide-row__block, .epg-guide-row__empty').first()
        ).toBeAttached();
    }
    const channelRows = guide.locator('.epg-guide-row__channel');
    countSwitchReads = true;
    for (const index of [1, 0]) {
        await channelRows.nth(index).click();
        await expect(channelRows.nth(index)).toHaveAttribute(
            'aria-pressed',
            'true'
        );
    }
    expect(switchReads).toEqual([]);
    countSwitchReads = false;

    const isRetryChannel = (url: string) =>
        /^\/live\/.+\/10001\.(m3u8|ts)$/.test(new URL(url).pathname);
    const failedPlayback = page.waitForEvent('requestfailed', (request) =>
        isRetryChannel(request.url())
    );
    await channelRows.nth(1).dblclick();
    await failedPlayback;
    await expect(channelRows.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(guide).toBeVisible();
    await expect(page.locator('app-playback-diagnostic-panel')).toBeVisible();
    const retried = page.waitForEvent('requestfailed', (request) =>
        isRetryChannel(request.url())
    );
    await channelRows.nth(1).press('Enter');
    await retried;
    await expect(guide).toBeVisible();
    await channelRows.nth(0).click();

    // C65 A (2): one field filters the channels and searches programmes.
    const search = guide.getByPlaceholder(
        'Search for a programme or a channel'
    );
    await search.fill('Global Headlines');
    const results = guide.getByRole('listbox');
    const match = results
        .getByRole('option')
        .filter({ hasText: 'Global Headlines' })
        .first();
    await expect(match).toBeVisible();
    await expect
        .poll(async () =>
            Math.abs(
                ((await results.boundingBox())?.width ?? 0) -
                    ((await match.boundingBox())?.width ?? 0)
            )
        )
        .toBeLessThan(1);
    await search.fill('');
    await search.blur();

    const nowPlayingBody = page.locator(
        'app-epg-guide-now-playing .now-playing__body'
    );
    await expect(nowPlayingBody).toContainText('Global Headlines');
    refreshed = true;
    await page.clock.setFixedTime(new Date(Date.now() + 360_000));
    await guide.getByRole('button', { name: 'Next day' }).click();
    // « Revenir à maintenant » (T11, Idée 2): the same jump, the maquette's words.
    await guide
        .getByRole('button', { name: 'Back to now', exact: true })
        .click();
    await expect(
        guide.getByRole('button', {
            name: 'Synthetic Refreshed Programme',
            exact: true,
        })
    ).toBeVisible();
    await expect(nowPlayingBody).toContainText('Synthetic Refreshed Programme');

    await page.setViewportSize({ width: 320, height: 700 });
    await expect
        .poll(async () => (await nowPlayingBody.boundingBox())?.width ?? 0)
        .toBeGreaterThan(80);
    for (const [width, height] of [
        [320, 568],
        [568, 320],
    ]) {
        await page.setViewportSize({ width, height });
        await expect
            .poll(
                async () =>
                    (await guide.locator('.epg-guide__viewport').boundingBox())
                        ?.height ?? 0
            )
            .toBeGreaterThanOrEqual(52);
    }
    await page
        .locator('app-epg-guide-now-playing')
        .getByRole('button', { name: /^Close guide/ })
        .press('Escape');
    await expect(guide).toHaveCount(0);
    await expect(
        page.locator('app-live-stream-layout app-epg-timeline')
    ).toContainText('Synthetic Refreshed Programme');
});

test('@xtream @epg PWA fits a long channel name and programme in the compact dock', async ({
    page,
}) => {
    const title =
        'Synthetic Regional International Documentary Network Test Channel';
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const action = new URL(route.request().url()).searchParams.get(
            'action'
        );
        if (action !== 'get_live_streams') return route.fallback();
        await route.fulfill({
            json: {
                payload: [
                    {
                        name: title,
                        stream_id: 10000,
                        category_id: '100',
                        stream_type: 'live',
                    },
                ],
            },
        });
    });
    await page.route('**/live/**', (route) => route.abort());
    await addXtreamPortal(page, EPG_PORTAL);
    await page.getByRole('link', { name: 'Live TV', exact: true }).click();
    await page
        .locator('app-live-stream-layout')
        .getByText(title, { exact: true })
        .first()
        .click();
    await page.locator('[data-test-id="xtream-epg-guide"]').click();
    await page.setViewportSize({ width: 320, height: 568 });

    const dock = page.locator('app-epg-guide-now-playing');
    await expect(dock.locator('.now-playing__on')).toBeVisible();
    await expect(
        dock.getByRole('button', { name: /^Close guide/ })
    ).toBeInViewport();
    const bounds = await dock.evaluate((element) => {
        const dockBounds = element
            .closest('.video-player')!
            .getBoundingClientRect();
        const channel = element
            .querySelector('.now-playing__eyebrow > span')!
            .getBoundingClientRect();
        const programme = element
            .querySelector('.now-playing__title')!
            .getBoundingClientRect();
        return {
            overhang: Math.max(
                0,
                dockBounds.top - channel.top,
                channel.bottom - dockBounds.bottom
            ),
            channelWidth: channel.width,
            programmeWidth: programme.width,
        };
    });
    expect(bounds.overhang).toBe(0);
    expect(bounds.channelWidth).toBeGreaterThan(0);
    expect(bounds.programmeWidth).toBeGreaterThan(0);
});

test('@xtream @epg PWA keeps CJK narrow titles upright without rotating other scripts differently', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1800, height: 1000 });
    // CI's WenQuanYi Zen Hei has zero vertical advances for Han glyphs.
    // Noto CJK is installed by the web E2E workflow; other hosts use fallback.
    await page.addStyleTag({
        content: `[data-upright] { font-family: 'Noto Sans CJK SC', sans-serif; }`,
    });
    const titles = [
        { title: '测试甲乙', upright: true },
        { title: '測試甲乙', upright: true },
        { title: 'てすと', upright: true },
        { title: 'テスト', upright: true },
        { title: '테스트', upright: true },
        { title: 'Test 12（测试）', upright: true },
        { title: '测试甲乙'.repeat(12), upright: true },
        { title: 'Test programme', upright: false },
        { title: 'Тестовая передача', upright: false },
        { title: 'Δοκιμαστική εκπομπή', upright: false },
        { title: 'برنامج تجريبي', upright: false },
    ];
    const start = Math.floor(Date.now() / 1000) - 15 * 60;
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const action = new URL(route.request().url()).searchParams.get(
            'action'
        );
        if (action !== 'get_simple_data_table') {
            await route.fallback();
            return;
        }
        await route.fulfill({
            json: {
                action,
                payload: {
                    epg_listings: titles.map(({ title }, index) => ({
                        id: String(index + 1),
                        title: Buffer.from(title).toString('base64'),
                        description: '',
                        start_timestamp: String(start + index * 30 * 60),
                        stop_timestamp: String(start + (index + 1) * 30 * 60),
                    })),
                },
            },
        });
    });
    // Keep playback local; this test only needs the guide.
    await page.route('**/live/**', (route) => route.abort());
    await addXtreamPortal(page, EPG_PORTAL);
    await page.getByRole('link', { name: 'Live TV', exact: true }).click();
    await page
        .locator('.context-panel .category-item')
        .filter({ hasText: 'EPG Focus' })
        .click();
    await playXtreamLiveChannel(page, 'Timezone News');

    const timeline = page.locator('app-live-stream-layout app-epg-timeline');
    const ribbon = timeline.locator('.epg-timeline__ribbon');
    const firstLeft = await timeline
        .getByRole('button', { name: titles[0].title, exact: true })
        .evaluate((element) => (element as HTMLElement).offsetLeft);
    for (const [index, { title, upright }] of titles.entries()) {
        // Scroll before looking up the node: the track windows its blocks.
        await ribbon.evaluate(
            (element, left) => {
                element.scrollLeft = left;
            },
            firstLeft + index * 30 * 1.75 - 40
        );
        const block = timeline.getByRole('button', {
            name: title,
            exact: true,
        });
        await expect(block).toHaveAttribute('data-tier', 'narrow');
        const label = block.locator('.epg-timeline__block-title');
        await expect(label).toHaveCSS('writing-mode', 'vertical-rl');
        await expect(label).toHaveCSS('text-orientation', 'mixed');
        await expect(label).toHaveCSS(
            'transform',
            upright ? 'none' : 'matrix(-1, 0, 0, -1, 0, 0)'
        );
    }
    await ribbon.evaluate((element, left) => {
        element.scrollLeft = left;
    }, firstLeft - 40);
    for (const { title } of titles.filter((entry) => entry.upright)) {
        const label = timeline
            .getByRole('button', { name: title, exact: true })
            .locator('.epg-timeline__block-title');
        const direction = await label.evaluate((element) => {
            const text = element.firstChild;
            if (!text) throw new Error('Expected a programme title text node');
            const characters = Array.from(
                (text.textContent ?? '').matchAll(
                    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu
                )
            );
            const [first, second] = characters;
            if (!first || !second)
                throw new Error('Expected two native vertical characters');
            const range = document.createRange();
            range.setStart(text, first.index);
            range.setEnd(text, first.index + first[0].length);
            const firstTop = range.getBoundingClientRect().top;
            range.setStart(text, second.index);
            range.setEnd(text, second.index + second[0].length);
            return range.getBoundingClientRect().top - firstTop;
        });
        expect(
            direction,
            `Vertical character order in ${title}`
        ).toBeGreaterThan(0);
    }
    const longLabel = timeline
        .getByRole('button', { name: titles[6].title, exact: true })
        .locator('.epg-timeline__block-title');
    expect(
        await longLabel.evaluate(
            (element) => element.scrollHeight > element.clientHeight
        )
    ).toBe(true);
    await expect(longLabel).toHaveCSS('text-overflow', 'ellipsis');
    await expect(longLabel).toHaveCSS('overflow', 'hidden');
    await page.screenshot({
        path: test.info().outputPath('epg-title-scripts.png'),
    });

    await timeline.locator('.epg-timeline__zoom').click();
    await timeline.locator('.epg-timeline__jump').click();
    const medium = timeline.getByRole('button', {
        name: titles[0].title,
        exact: true,
    });
    await expect(medium).toHaveAttribute('data-tier', 'med');
    await expect(medium.locator('.epg-timeline__block-title')).toHaveCSS(
        'writing-mode',
        'horizontal-tb'
    );
    await expect(medium.locator('.epg-timeline__block-title')).toHaveCSS(
        'transform',
        'none'
    );
});

test('@xtream @epg @collections PWA shows the provider guide in the channel list and beside the player, starts a favorite while it is pending, and names the keys under it in the app language', async ({
    page,
}) => {
    test.setTimeout(120_000);
    const proxiedActions: string[] = [];
    page.on('request', (request) => {
        const url = new URL(request.url());
        const action = url.searchParams.get('action');
        if (url.pathname.endsWith('/xtream') && action) {
            proxiedActions.push(action);
        }
    });

    await addXtreamPortal(page, EPG_PORTAL);
    const portalUrl = page.url();

    await test.step('the provider guide in the channel list and beside the player', async () => {
        await addShortProgrammes(page);
        await page.getByRole('link', { name: 'Live TV', exact: true }).click();
        await page
            .locator('.context-panel .category-item')
            .filter({ hasText: 'EPG Focus' })
            .click();

        // C63 A: the category shows tiles until a channel plays; the list comes
        // with it, its rows with the provider's short guide.
        const channel = await playXtreamLiveChannel(page, 'Timezone News');
        await expect(page.locator('app-web-player-view')).toBeVisible({
            timeout: 20_000,
        });
        await expect(channel.locator('.epg-title')).toHaveText(
            'Global Headlines',
            {
                timeout: 20_000,
            }
        );
        // The playing row may take its programme from the player's guide; the
        // list asks the provider for its other rows 300 ms after it shows.
        await expect
            .poll(() => proxiedActions, { timeout: 10_000 })
            .toContain('get_short_epg');
        const timeline = page.locator(
            'app-live-stream-layout app-epg-timeline'
        );
        const onNow = timeline
            .locator('.epg-timeline__block')
            .filter({ hasText: 'Global Headlines' })
            .first();
        await expect(onNow).toBeVisible({ timeout: 20_000 });
        expect(proxiedActions).toContain('get_simple_data_table');

        // Its texts seldom all fit: whole lines or nothing, the title first
        // (22 Dec 2026: the title of what was on now was cut through).
        await timeline.locator('.epg-timeline__zoom').click();
        await timeline.locator('.epg-timeline__jump').click();
        await expect(onNow).toHaveAttribute('data-tier', 'med');
        await expect(
            timeline.getByRole('button', { name: 'Short 4', exact: true })
        ).toHaveAttribute('data-tier', 'med');
        await expect(
            timeline
                .locator('[data-tier="wide"] .epg-timeline__block-desc')
                .first()
        ).toBeAttached();
        await expect
            .poll(() => wrongCards(page), { message: 'The cards of the guide' })
            .toEqual([]);
        await timeline.locator('.epg-timeline__zoom').click();
        await expect(timeline.locator('.epg-timeline__group')).toBeAttached();
        await expect
            .poll(() => wrongCards(page), {
                message: 'The group of short ones',
            })
            .toEqual([]);
    });

    await test.step('a favorite starts playing while the provider guide is pending', async () => {
        await page.goto(portalUrl);
        await page.getByRole('link', { name: 'Live TV', exact: true }).click();
        await page
            .locator('.context-panel .category-item')
            .filter({ hasText: 'EPG Focus' })
            .click();
        // C63 A: before any playback the category shows tiles; the star is the
        // tile's, top right. (`getByTestId` reads `data-testid` here: this config
        // has no `testIdAttribute`.)
        const tile = xtreamLiveTile(page, 'Timezone News');
        const star = tile.locator('[data-test-id="grid-card-fav"]');
        await tile.hover();
        await expect(star).toHaveAttribute('aria-pressed', 'false');
        await star.click();
        await expect(star).toHaveAttribute('aria-pressed', 'true');
        await page.goto('/workspace/global-favorites');
        // The row and its guide live on « Chaînes » (« Tout » shows tiles).
        await page.locator('.fav-pill[data-pill="live"]').click();
        const row = page
            .locator('app-global-favorites-list [data-test-id="channel-item"]')
            .filter({ hasText: 'Timezone News' });
        await expect(row).toBeVisible();

        let releaseGuide!: () => void;
        const pendingGuide = new Promise<void>((resolve) => {
            releaseGuide = resolve;
        });
        let guideStarted!: () => void;
        const guideRequest = new Promise<void>((resolve) => {
            guideStarted = resolve;
        });
        await page.route('**/localhost:3000/xtream**', async (route) => {
            const action = new URL(route.request().url()).searchParams.get(
                'action'
            );
            if (
                action === 'get_simple_data_table' ||
                action === 'get_simple_date_table'
            ) {
                guideStarted();
                await pendingGuide;
            }
            await route.fallback();
        });
        try {
            await row.click();
            await guideRequest;
            // The previous implementation waited up to 10 seconds for this request.
            await expect(
                page.locator('app-unified-live-tab app-web-player-view')
            ).toBeVisible({ timeout: 3000 });
            releaseGuide();
            await expect(
                page
                    .locator(
                        'app-unified-live-tab app-epg-timeline .epg-timeline__block'
                    )
                    .filter({ hasText: 'Global Headlines' })
                    .first()
            ).toBeVisible();
        } finally {
            releaseGuide();
        }
    });

    // 3R-GUIDE-TOUCHES-FR (8 Dec 2026): the keys under the guide carry their
    // names in the app's language (« Entrée », « Échap » in French, not « Enter »,
    // « Esc »). Aurora, the app's only theme, keeps that strip
    // hidden (`--app-guide-keys-display`, apps/web/src/_theme-palettes.scss: its
    // maquette has none), so the test also holds it hidden: a size measured on a
    // hidden strip would prove nothing.
    await test.step('the keys under the guide are named in the app language and stay hidden in Aurora', async () => {
        await page.route('**/live/**', (route) => route.abort());
        await page.goto(portalUrl);
        await page.getByRole('link', { name: 'Live TV', exact: true }).click();
        const guide = page.locator('app-epg-guide');
        const keysUnderGuide = async (named: readonly string[]) => {
            await page
                .locator('.context-panel .category-item')
                .filter({ hasText: 'EPG Focus' })
                .click();
            await playXtreamLiveChannel(page, 'Timezone News');
            await page.locator('[data-test-id="xtream-epg-guide"]').click();
            await expect(guide).toBeFocused();
            const bar = guide.locator('.epg-guide__keys');
            const [enter, pageUp, pageDown, escape] = named;
            await expect(bar.locator('kbd')).toHaveText([
                '↑',
                '↓',
                '←',
                '→',
                enter,
                'I',
                'N',
                pageUp,
                pageDown,
                escape,
            ]);
            await expect(page.locator('body')).toHaveAttribute(
                'data-app-theme',
                'aurora'
            );
            await expect(bar).toBeHidden();
            await page.keyboard.press('Escape');
            await expect(guide).toHaveCount(0);
        };

        await keysUnderGuide(['Enter', 'Page Up', 'Page Down', 'Esc']);
        await page.evaluate(() =>
            localStorage.setItem('iptvnator:preferred-language', 'fr')
        );
        await page.reload();
        await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
        await keysUnderGuide(['Entrée', 'Page préc.', 'Page suiv.', 'Échap']);
    });
});
