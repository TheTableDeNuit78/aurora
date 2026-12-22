import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// D1202, a defect met while checking Films and Series (Hugo, 21 Nov 2026 at
// 21:21: « meme les defauts rencontre sont aussi corriger ? »). The old sheet
// read a title's language from its tag, otherwise from its category
// (`langueDuTitre(nom, catégorie)`, MovieDetailPage.tsx:277,
// SeriesDetailPage.tsx:378). The new sheets read only the tag: a title of « FR
// - Policier » without « FR - » had no chip. The `prefixes` account names its
// categories as providers do, and its titles carry no tag.
// ---------------------------------------------------------------------------

const kinds = [
    { section: 'Movies', segment: 'vod', db: 'movies' },
    { section: 'Series', segment: 'series', db: 'series' },
] as const;

/**
 * The column's category of that name, opened — its address ends with `id`, the
 * stored row's. A grouped one shows « Policier » under « FR » with the whole
 * name in its title; it may sit below the window. Clicked again until the
 * address follows: just back from a page, the column is still being drawn.
 */
async function openCategory(
    page: Page,
    name: string,
    id: string
): Promise<void> {
    await expect
        .poll(
            () =>
                page.evaluate(
                    ({ wanted, id }) => {
                        if (location.href.endsWith(`/${id}`)) return true;
                        [
                            ...document.querySelectorAll<HTMLElement>(
                                'app-workspace-context-panel .category-item'
                            ),
                        ]
                            .find(
                                (item) =>
                                    item.getAttribute('title') === wanted ||
                                    item
                                        .querySelector('.nav-item-label')
                                        ?.textContent?.trim() === wanted
                            )
                            ?.click();
                        return false;
                    },
                    { wanted: name, id }
                ),
            { timeout: 30_000, intervals: [500] }
        )
        .toBe(true);
}

test.describe("Aurora: a page's language chip from its category", () => {
    test('chips a film and a series of « FR - Policier » « FR », and nothing for « Documentaires »', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const cards = page.locator('app-grid-list mat-card');
        const chip = page.locator('[data-test-id="detail-language"]');
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'prefixes',
                password: 'prefixes',
            });
            await waitForXtreamWorkspaceReady(page);
            for (const kind of kinds) {
                await openWorkspaceSection(page, kind.section);
                const section = new RegExp(`/xtreams/([^/]+)/${kind.segment}`);
                await expect(page).toHaveURL(section, { timeout: 30_000 });
                const playlistId = section.exec(page.url())?.[1] ?? '';
                const ids = await page.evaluate(
                    async ({ playlistId, type }) => {
                        const rows = (await window.electron.dbGetCategories(
                            decodeURIComponent(playlistId),
                            type
                        )) as { id: number; name: string }[];
                        const id = (name: string) =>
                            String(rows.find((row) => row.name === name)?.id);
                        return {
                            french: id('FR - Policier'),
                            none: id('Documentaires'),
                        };
                    },
                    { playlistId, type: kind.db }
                );

                const cases = [
                    { name: 'FR - Policier', id: ids.french, chip: 'FR' },
                    // Films only: one category with no language is enough.
                    ...(kind.segment === 'vod'
                        ? [{ name: 'Documentaires', id: ids.none, chip: null }]
                        : []),
                ];
                for (const entry of cases) {
                    await openCategory(page, entry.name, entry.id);
                    await expect(page).toHaveURL(
                        new RegExp(`/${kind.segment}/${entry.id}$`)
                    );
                    await expect(cards).toHaveCount(2, { timeout: 30_000 });
                    const title = (
                        (await cards.first().locator('.title').textContent()) ??
                        ''
                    ).trim();
                    // The title itself names no language.
                    expect(title).not.toMatch(/^(FR|EN|DE)\b/);
                    // Its card wears its category's (the grid's
                    // `categoryNames`, as the old `MediaCard.tsx:80`).
                    const cardChip = cards
                        .first()
                        .locator('[data-test-id="grid-card-language"]');
                    if (entry.chip) {
                        await expect(cardChip).toHaveText(entry.chip, {
                            timeout: 30_000,
                        });
                    } else {
                        await expect(cardChip).toHaveCount(0);
                    }
                    await cards.first().click();
                    await expect(page).toHaveURL(
                        new RegExp(`/${kind.segment}/${entry.id}/[^/]+$`),
                        { timeout: 30_000 }
                    );
                    if (entry.chip) {
                        await expect(chip).toHaveText(entry.chip, {
                            timeout: 30_000,
                        });
                    } else {
                        await expect(page.locator('h1').first()).toBeVisible({
                            timeout: 30_000,
                        });
                        await expect(chip).toHaveCount(0);
                    }
                    if (entry !== cases[cases.length - 1]) {
                        // Back to the category, for the next one.
                        await page.keyboard.press('Escape');
                        await expect(page).toHaveURL(
                            new RegExp(`/${kind.segment}/${entry.id}$`),
                            { timeout: 30_000 }
                        );
                    }
                }
            }
        } finally {
            await closeElectronApp(app);
        }
    });
});
