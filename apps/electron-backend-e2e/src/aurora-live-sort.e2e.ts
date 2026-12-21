import type { Locator } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    defaultXtreamPassword,
    defaultXtreamUsername,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import { openActiveAccount } from './support/open-active-account';

// ---------------------------------------------------------------------------
// Direct's sort list (C64 A, Hugo, 18 Nov 2026 at 12:55; capture 125224.png:
// « Numéro de chaîne ▾ » after the field). « Tout » no longer lists the
// newest channels first (his question of 19 Nov 2026 at 16:51: the NETFLIX
// channels on top): it keeps the provider's order — the old « Numéro de
// chaîne » —, or sorts by name either way; one sort for the grid and the
// channel list, kept from one visit to the next.
// ---------------------------------------------------------------------------

const COLLATOR = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: 'base',
});

async function titles(tiles: Locator, count = 12): Promise<string[]> {
    const all = await tiles.evaluateAll((cards) =>
        cards.map((card) => card.getAttribute('title') ?? '')
    );
    return all.slice(0, count);
}

function inOrder(names: readonly string[], direction: 1 | -1): boolean {
    return names.every(
        (name, i) =>
            i === 0 || direction * COLLATOR.compare(names[i - 1], name) <= 0
    );
}

test.describe("Aurora: Direct's sort list", () => {
    test('keeps the provider order, sorts by name either way, and keeps the choice', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        let app = await launchElectronApp(dataDir);
        try {
            let page = app.mainWindow;
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);

            await page.getByTestId('bar-tab-live').click();
            await expect(page).toHaveURL(/\/live(\?|$)/);
            let tiles = page.locator(
                'app-grid-list.live-all-items-grid mat-card'
            );
            await expect(tiles.first()).toBeVisible({ timeout: 30_000 });

            // After the field, before « Rafraîchir », Films' list.
            const toolbar = page.locator('app-live-showcase-toolbar');
            let select = toolbar.getByTestId('live-sort-select');
            await expect(select).toBeVisible();
            expect(
                await select.evaluate((el) => [
                    el.previousElementSibling?.tagName ?? '',
                    el.nextElementSibling?.getAttribute('data-test-id') ?? '',
                ])
            ).toEqual(['APP-LIVE-LIST-SEARCH', 'live-refresh']);
            await expect(select).toHaveValue('server');
            expect(
                (await select.locator('option').allTextContents()).map(
                    (label) => label.trim()
                )
            ).toEqual(['Channel number', 'Name (A→Z)', 'Name (Z→A)']);
            const filmsLook = async () => {
                await page.getByTestId('bar-tab-movies').click();
                const films = page.getByTestId('catalog-sort-select');
                await expect(films).toBeVisible({ timeout: 30_000 });
                const look = await films.evaluate((el) => {
                    const s = getComputedStyle(el);
                    return [
                        s.paddingTop,
                        s.paddingLeft,
                        s.borderTopLeftRadius,
                        s.fontSize,
                        s.backgroundColor,
                        s.minWidth,
                    ];
                });
                await page.getByTestId('bar-tab-live').click();
                await expect(tiles.first()).toBeVisible({ timeout: 30_000 });
                return look;
            };
            const liveLook = await select.evaluate((el) => {
                const s = getComputedStyle(el);
                return [
                    s.paddingTop,
                    s.paddingLeft,
                    s.borderTopLeftRadius,
                    s.fontSize,
                    s.backgroundColor,
                    s.minWidth,
                ];
            });
            expect(liveLook).toEqual(await filmsLook());

            // The provider's order: the tiles come in the order of its list.
            const server = await titles(tiles);
            expect(server.length).toBeGreaterThan(5);
            const response = await request.get(
                `${xtreamMockServer}/player_api.php`,
                {
                    params: {
                        username: defaultXtreamUsername,
                        password: defaultXtreamPassword,
                        action: 'get_live_streams',
                    },
                }
            );
            const streams = (await response.json()) as {
                name: string;
                stream_id: number;
                category_id: string;
            }[];
            const provider = streams.map((stream) => stream.name);
            // Each tile ends on its own channel's logo (the mock's
            // `seed/live-<stream_id>`), not the one of the tile that stood
            // there before the sort.
            const idByName = new Map(
                streams.map((stream) => [stream.name, stream.stream_id])
            );
            const wrongLogos = async (): Promise<string[]> => {
                const shown = await tiles.evaluateAll((cards) =>
                    cards.slice(0, 12).map((card) => {
                        const img = card.querySelector('img');
                        return [
                            card.getAttribute('title') ?? '',
                            img?.currentSrc ?? '',
                        ];
                    })
                );
                return shown
                    .filter(
                        ([title, src]) =>
                            src &&
                            !src.includes(`/live-${idByName.get(title)}/`)
                    )
                    .map(([title, src]) => `${title} → ${src}`);
            };
            await expect.poll(wrongLogos).toEqual([]);
            let at = -1;
            for (const name of server) {
                const next = provider.indexOf(name, at + 1);
                expect(next, `${name} after position ${at}`).toBeGreaterThan(
                    at
                );
                at = next;
            }
            await page.screenshot({
                path: test.info().outputPath('direct-tri-numero.png'),
            });

            // Each <img> on screen remembers its logo: one still there after
            // the sort must show the same logo (Chrome keeps painting an
            // <img>'s old picture while its new one loads).
            await tiles.evaluateAll((cards) => {
                for (const img of cards.map((card) =>
                    card.querySelector('img')
                )) {
                    if (img) img.dataset['before'] = img.currentSrc;
                }
            });
            await select.selectOption('name-asc');
            await expect
                .poll(async () => inOrder(await titles(tiles), 1))
                .toBe(true);
            const ascending = await titles(tiles);
            expect(ascending).not.toEqual(server);
            const reused = await tiles.evaluateAll((cards) =>
                cards
                    .map((card) => card.querySelector('img'))
                    .filter(
                        (img): img is HTMLImageElement =>
                            !!img?.dataset['before'] &&
                            img.dataset['before'] !== img.getAttribute('src')
                    )
                    .map((img) => `${img.dataset['before']} → ${img.src}`)
            );
            expect(reused).toEqual([]);
            await expect.poll(wrongLogos).toEqual([]);
            await page.screenshot({
                path: test.info().outputPath('direct-tri-a-z.png'),
            });

            await select.selectOption('name-desc');
            await expect
                .poll(async () => inOrder(await titles(tiles), -1))
                .toBe(true);
            expect(await titles(tiles)).not.toEqual(ascending);

            // C63 A (Hugo, 18 Nov 2026 at 12:55): a category keeps the page —
            // the header, the bar and its own tiles, in the same sort; no list.
            const namesByCategory = new Map<string, Set<string>>();
            for (const stream of streams) {
                const key = String(stream.category_id);
                const names = namesByCategory.get(key) ?? new Set<string>();
                namesByCategory.set(key, names.add(stream.name));
            }
            const oneCategory = (shown: readonly string[]): boolean =>
                [...namesByCategory.values()].some((names) =>
                    shown.every((name) => names.has(name))
                );
            expect(oneCategory(await titles(tiles, 1000))).toBe(false);
            await page
                .locator('app-workspace-context-panel .category-item:visible')
                .nth(1)
                .click();
            const sidebar = page.locator('app-live-stream-layout .sidebar');
            await expect
                .poll(async () => {
                    const shown = await titles(tiles, 1000);
                    return (
                        shown.length > 0 &&
                        oneCategory(shown) &&
                        inOrder(shown, -1)
                    );
                })
                .toBe(true);
            await expect(page.locator('app-live-page-header')).toBeVisible();
            await expect(toolbar).toBeVisible();
            await expect(select).toHaveValue('name-desc');
            await expect(sidebar).toHaveCount(0);
            await page.screenshot({
                path: test.info().outputPath('direct-categorie.png'),
            });

            // A tile plays its channel: the list comes, in the same sort.
            await tiles.first().click();
            const rows = sidebar.getByTestId('channel-item');
            await expect(rows.first()).toBeVisible({ timeout: 20_000 });
            await expect
                .poll(async () =>
                    inOrder(
                        (
                            await rows
                                .locator('.channel-name')
                                .allTextContents()
                        ).map((row) => row.trim()),
                        -1
                    )
                )
                .toBe(true);

            // Kept from one visit to the next.
            await closeElectronApp(app);
            app = await launchElectronApp(dataDir);
            page = app.mainWindow;
            await page.setViewportSize({ width: 1600, height: 900 });
            await openActiveAccount(page);
            await page.getByTestId('bar-tab-live').click();
            await expect(page).toHaveURL(/\/live(\?|$)/);
            tiles = page.locator('app-grid-list.live-all-items-grid mat-card');
            await expect(tiles.first()).toBeVisible({ timeout: 30_000 });
            select = page
                .locator('app-live-showcase-toolbar')
                .getByTestId('live-sort-select');
            await expect(select).toHaveValue('name-desc');
            await expect
                .poll(async () => inOrder(await titles(tiles), -1))
                .toBe(true);

            await select.selectOption('server');
            await expect.poll(() => titles(tiles)).toEqual(server);
        } finally {
            await closeElectronApp(app);
        }
    });
});
