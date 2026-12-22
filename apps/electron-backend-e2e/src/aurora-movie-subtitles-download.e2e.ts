import { existsSync, mkdirSync, readFileSync } from 'fs';
import { join, parse } from 'path';
import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { fetchXtreamVodFixture } from './portal-mock-fixtures';
import { openDownloads } from './workspace-bar.helpers';

// 4-14 (F7 and idea 19, Hugo, 9 Dec 2026 at 20:17: « pour les sous titre a
// part fait le faire alors ecrit le dans les md »): the subtitles a provider
// sends apart from the film are downloaded with it, beside it
// (`Film.fr.srt`, `Film.en.srt`), the sheet says so before (« 2 subtitle
// tracks will be downloaded with the film. » in English, as the e2e app
// runs), and « Supprimer du disque » takes them away with the film.
// `marketing` lists French and English for the movie next to « Black Harbor »,
// served by the mock itself: nothing leaves the machine.

const credentials = { username: 'marketing', password: 'marketing' };

async function openMovieCard(page: Page, index: number): Promise<void> {
    await page.getByTestId('bar-tab-movies').click();
    await expect(page).toHaveURL(/\/vod/);
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .first()
        .click();
    const card: Locator = page
        .locator('.category-content-layout mat-card')
        .nth(index);
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();
    await expect(page.locator('.details__title')).toBeVisible({
        timeout: 20_000,
    });
}

async function vodRows(page: Page) {
    return page.evaluate(async () =>
        ((await window.electron?.downloadsGetList?.()) ?? [])
            .filter((row) => row.contentType === 'vod')
            .map((row) => ({
                id: row.id,
                status: row.status,
                filePath: row.filePath,
            }))
    );
}

test('@electron @aurora downloads the subtitles sent apart with the film, and deletes them with it', async ({
    dataDir,
    request,
}, testInfo) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    const catalog = await fetchXtreamVodFixture(request, credentials);
    const harbor = catalog.items.find((item) => item.name === 'Black Harbor');
    expect(harbor).toBeDefined();
    const subtitled = catalog.items.filter(
        (item) => item.category_id === harbor?.category_id
    )[1];
    expect(subtitled).toBeDefined();

    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await addXtreamPortal(page, credentials);
        await waitForXtreamWorkspaceReady(page);

        // This test's folder, chosen as a user would, before anything starts.
        const folder = join(dataDir, 'e2e-subtitles-downloads');
        mkdirSync(folder, { recursive: true });
        await openDownloads(page);
        await page.waitForURL(/\/workspace\/downloads(?:\?.*)?$/);
        await app.electronApp.evaluate(({ dialog }, target) => {
            dialog.showOpenDialog = async () =>
                ({ canceled: false, filePaths: [target] }) as Awaited<
                    ReturnType<typeof dialog.showOpenDialog>
                >;
        }, folder);
        await page.getByRole('button', { name: 'Change Folder' }).click();
        await expect(page.getByTestId('downloads-folder')).toContainText(
            'e2e-subtitles-downloads'
        );

        // « Black Harbor » lists none: the sheet says nothing about them.
        await openMovieCard(page, 0);
        await expect(page.locator('.details__title')).toContainText(
            'Black Harbor'
        );
        await expect(
            page.getByTestId('vod-subtitles-download-note')
        ).toHaveCount(0);

        // The movie next to it lists two: the sheet says both will come.
        await openMovieCard(page, 1);
        await expect(page.locator('.details__title')).toContainText(
            String(subtitled?.name)
        );
        const note = page.getByTestId('vod-subtitles-download-note');
        await expect(note).toHaveText(
            '2 subtitle tracks will be downloaded with the film.'
        );
        // The sheet as he sees it, the line under its buttons (CAPTURE_PNG
        // puts it in notes/captures-cases/ for the passage).
        await page.screenshot({
            animations: 'disabled',
            path:
                process.env['CAPTURE_PNG'] ||
                testInfo.outputPath('vod-subtitles-download-note.png'),
        });

        await page.locator('[data-testid="vod-download-start"]').click();
        await expect
            .poll(async () => (await vodRows(page))[0]?.status ?? null, {
                timeout: 60_000,
            })
            .toBe('completed');
        const [row] = await vodRows(page);
        expect(row.filePath?.startsWith(folder)).toBe(true);
        const film = String(row.filePath);
        const { dir, name } = parse(film);
        const french = join(dir, `${name}.fr.srt`);
        const english = join(dir, `${name}.en.srt`);

        // Beside the film, each in its language, once the film is complete.
        await expect.poll(() => existsSync(english)).toBe(true);
        expect(existsSync(french)).toBe(true);
        expect(readFileSync(french, 'utf8')).toContain('[fr] ');
        expect(readFileSync(english, 'utf8')).toContain('[en] ');
        expect(readFileSync(french, 'utf8')).toContain(
            '00:00:01,000 --> 00:00:04,000'
        );
        // Downloaded: the sheet no longer announces them.
        await expect(note).toHaveCount(0);

        // « Supprimer du disque »: the subtitles leave with the film.
        const removed = await page.evaluate(
            (id) => window.electron?.downloadsRemoveFile?.(id, 'permanent'),
            row.id
        );
        expect(removed).toBeTruthy();
        await expect.poll(() => existsSync(film)).toBe(false);
        expect(existsSync(french)).toBe(false);
        expect(existsSync(english)).toBe(false);
    } finally {
        await closeElectronApp(app);
    }
});
