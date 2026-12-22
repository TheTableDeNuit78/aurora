import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { createPwaMockIdentity } from './pwa-mock-state';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

/**
 * The old Direct toolbar's grid / list switch and size pill
 * (`notes/ecrans-ancien/direct.md` § 6 points 5 and 6, § 1 « La vue liste »):
 * the sizes set the tiles' least width — 320px × 0.65 / 0.8 / 1 / 1.22 —,
 * the list lays one channel per 56px row, 8px apart, its logo 40px.
 */
test('@xtream Direct switches its tiles to rows, and its sizes set the tiles’ width', async ({
    page,
}, testInfo) => {
    // Its own account (user1's catalog): resetting the shared user1 here
    // regenerated it under parallel tests that had read it (26 Nov 2026).
    const { username, password } = createPwaMockIdentity(
        testInfo.parallelIndex
    );
    await configureMockProviderBackend(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
    await addXtreamPortal(page, { username, password });
    await page.goto(page.url().replace(/\/vod.*$/, '/live'));
    await page.locator('.context-panel .category-item').first().click();

    const grid = page.locator('#live-channel-tiles');
    const tiles = grid.locator('mat-card.grid-card--tile');
    await expect(tiles.first()).toBeVisible();
    await expect(page.getByTestId('live-view-grid')).toHaveAttribute(
        'aria-pressed',
        'true'
    );

    // As many columns as the grid's width holds at the size's least width,
    // 16px apart.
    const columns = () =>
        grid
            .locator('.grid-list__grid')
            .evaluate(
                (element) =>
                    getComputedStyle(element).gridTemplateColumns.split(' ')
                        .length
            );
    const expectedColumns = async (leastWidth: number) => {
        const width = await grid
            .locator('.grid-list__grid')
            .evaluate((element) => element.clientWidth);
        return Math.max(1, Math.floor((width + 16) / (leastWidth + 16)));
    };
    for (const [size, leastWidth] of [
        ['xsmall', 208],
        ['small', 256],
        ['large', 390],
        ['medium', 320],
    ] as const) {
        await page.getByTestId(`live-size-${size}`).click();
        await expect(page.getByTestId(`live-size-${size}`)).toHaveAttribute(
            'aria-pressed',
            'true'
        );
        const expected = await expectedColumns(leastWidth);
        await expect.poll(columns).toBe(expected);
        if (size === 'xsmall') {
            await page.screenshot({
                path: testInfo.outputPath('direct-tres-petites.png'),
            });
        }
    }

    // The list: one row per channel, the sizes gone.
    await page.getByTestId('live-view-list').click();
    const rows = grid.locator('mat-card.grid-card--row');
    await expect(rows.first()).toBeVisible();
    await expect(tiles).toHaveCount(0);
    await expect(page.getByTestId('live-size-toggle')).toHaveCount(0);
    const [first, second] = await Promise.all([
        rows.nth(0).boundingBox(),
        rows.nth(1).boundingBox(),
    ]);
    expect(first?.height).toBe(56);
    // The old 64px step: 56px rows, 8px apart.
    expect((second?.y ?? 0) - (first?.y ?? 0)).toBe(64);
    const logo = await rows.first().locator('.channel-row-logo').boundingBox();
    expect([logo?.width, logo?.height]).toEqual([40, 40]);
    // The old `.chRow`: no frame, no fill, a line under it — at once, the
    // tile's fill not fading out (seen at 0.886 opacity, 21 Nov 2026).
    expect(
        await rows.first().evaluate((row) => {
            const style = getComputedStyle(row);
            return [
                style.borderBottomWidth,
                style.borderTopWidth,
                style.backgroundColor,
            ];
        })
    ).toEqual(['1px', '0px', 'rgba(0, 0, 0, 0)']);
    await page.screenshot({ path: testInfo.outputPath('direct-liste.png') });

    // Kept for Direct's next visit. The reload reads the catalogue again: on
    // a loaded machine that outlasts the default 5 s.
    await page.reload();
    await expect(grid.locator('mat-card.grid-card--row').first()).toBeVisible({
        timeout: 30_000,
    });
    await expect(page.getByTestId('live-view-list')).toHaveAttribute(
        'aria-pressed',
        'true'
    );

    await page.getByTestId('live-view-grid').click();
    await expect(tiles.first()).toBeVisible();
    await expect(page.getByTestId('live-size-toggle')).toBeVisible();
});

/**
 * D798 and D820 on an account's own channels (`pays`, the mock server): the
 * country at the end stays only where it tells two channels apart, then in
 * full; Quebec is written out, on the tag and at the end — the old tile's
 * `libelleDePrefixe` and `titreSansPays` (TuileChaine.tsx:88-90).
 */
test('@xtream Direct writes a closing country only where it tells, and Quebec out', async ({
    page,
    request,
}, testInfo) => {
    await request.post(`${MOCK_SERVER}/reset?username=pays&password=pays`);
    await configureMockProviderBackend(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
    await addXtreamPortal(page, { username: 'pays', password: 'pays' });
    await page.goto(page.url().replace(/\/vod.*$/, '/live'));
    await page.locator('.context-panel .category-item').first().click();

    const tiles = page.locator('#live-channel-tiles mat-card.grid-card--tile');
    await expect(tiles).toHaveCount(6);
    // « tag | name » per tile, as the screen writes them.
    const shown = () =>
        tiles.evaluateAll((cards) =>
            cards.map((card) =>
                ['channel-tile-prefix', 'channel-tile-title']
                    .map(
                        (id) =>
                            card
                                .querySelector(`[data-test-id="${id}"]`)
                                ?.textContent?.trim() ?? ''
                    )
                    .join(' | ')
            )
        );
    await expect
        .poll(shown)
        .toEqual(
            expect.arrayContaining([
                'FR | TF1 (France)',
                expect.stringMatching(/^FR \| TF1 \((Belgique|Belgium)\)$/),
                'FR | Gulli',
                'FR | TVA (Québec)',
                'Québec | Noovo',
            ])
        );
    // Nothing else closes with a code any more.
    expect(
        (await shown()).some((tile) => /\([A-Z]{2}\)|\sQC$/.test(tile))
    ).toBe(false);
    await page.screenshot({ path: testInfo.outputPath('direct-pays.png') });
});
