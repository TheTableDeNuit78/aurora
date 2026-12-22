import { mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
} from './electron-test-fixtures';
import { noonTimezone } from './epg-guide.helpers';
import { openBarTab } from './workspace-bar.helpers';

// #3 (the 5's share of Hugo's list, 20 Nov 2026 at 14:15): the guide's
// « Programmer l'enregistrement » (`notes/maquettes-validees/guide-tv.html`;
// the old Aurora's `GuidePage.tsx:479,884-893`). A programme still to come is
// scheduled, says « Programmé » and can be cancelled; one on air starts
// recording at once — the main process's ffmpeg reads the provider's `.ts`
// (the mock's `enregistre` account loops a real MPEG-TS clip) — and the
// Recordings tab shows both, then the stopped file, not empty.

/** Every `.ts` the recordings folder holds, with its size. */
function recorded(folder: string): number[] {
    return readdirSync(folder)
        .filter((name) => name.endsWith('.ts'))
        .map((name) => statSync(join(folder, name)).size);
}

test.describe('Aurora: the guide schedules a recording (#3)', () => {
    test('schedules a later programme, cancels it, records one on air, then stops it with a file', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir, {
            env: { TZ: noonTimezone() },
        });
        const page = app.mainWindow;
        // Never the viewer's own Downloads: the engine files there when no
        // recordings folder is set.
        const folder = join(dataDir, 'e2e-guide-recordings');
        mkdirSync(folder, { recursive: true });
        await app.electronApp.evaluate(({ app: electronApp }, path) => {
            electronApp.setPath('downloads', path);
        }, folder);

        const guide = page.locator('app-epg-guide');
        const dock = page.locator('app-epg-guide-now-playing');
        const dockTitle = dock.locator('.now-playing__title');
        const dockButtons = dock.locator('.now-playing__actions button');
        const scheduledTag = dock.locator(
            '[data-testid="recording-scheduled"]'
        );
        // The toast on screen, not the one leaving as the next comes in.
        const toast = page.locator('mat-snack-bar-container:not([mat-exit])');
        const button = (name: string) =>
            dock.getByRole('button', { name, exact: true });
        try {
            await page.setViewportSize({ width: 1600, height: 1000 });
            await addXtreamPortal(page, {
                name: 'Guide Recording',
                username: 'enregistre',
                password: 'enregistre',
            });
            await page.getByTestId('bar-tab-live').click();
            const tile = page
                .locator('app-grid-list.live-all-items-grid mat-card')
                .first();
            await expect(tile).toBeVisible({ timeout: 30_000 });
            await tile.click();
            const shortcut = page.getByTestId('xtream-epg-guide');
            await expect(shortcut).toBeEnabled({ timeout: 30_000 });
            await shortcut.click();

            // The row under the playing one, held by its name, with the
            // programme on now and the next one (as the sheet's own e2e).
            const below = guide
                .locator('app-epg-guide-row')
                .filter({
                    has: page.locator(
                        '.epg-guide-row__channel[aria-pressed="true"]'
                    ),
                })
                .locator('xpath=following-sibling::app-epg-guide-row[1]');
            await expect(
                below.locator('.epg-guide-row__block.is-future').first()
            ).toBeInViewport({ timeout: 30_000 });
            const otherName =
                (await below
                    .locator('.epg-guide-row__channel')
                    .getAttribute('aria-label')) ?? '';
            expect(otherName).not.toBe('');
            const other = guide.locator('app-epg-guide-row').filter({
                has: page
                    .locator('.epg-guide-row__channel')
                    .and(page.getByLabel(otherName, { exact: true })),
            });
            const later = other
                .locator('.epg-guide-row__block.is-future')
                .first();
            const nowCard = other
                .locator('.epg-guide-row__block.is-now')
                .first();
            const laterTitle = (await later.getAttribute('aria-label')) ?? '';
            expect(laterTitle).not.toBe('');

            // A later programme: « Schedule recording » before « Close ».
            await later.click();
            await expect(dockTitle).toHaveText(laterTitle);
            await expect(dockButtons).toHaveText([
                /^\s*Schedule recording\s*$/,
                /^\s*Close details\s*Esc$/,
            ]);
            await button('Schedule recording').click();
            await expect(toast).toContainText(
                `Recording scheduled: ${laterTitle}`
            );

            // Opened again: « Scheduled », and the cancel button.
            await later.click();
            await expect(dockTitle).toHaveText(laterTitle);
            await expect(scheduledTag).toHaveText('Scheduled');
            await expect(dockButtons).toHaveText([
                /^\s*Cancel recording\s*$/,
                /^\s*Close details\s*Esc$/,
            ]);
            await page.mouse.move(8, 990);
            await page.screenshot({
                path: test.info().outputPath('guide-programme-programme.png'),
            });
            await button('Cancel recording').click();
            await expect(toast).toContainText(
                `Recording cancelled: ${laterTitle}`
            );
            await later.click();
            await expect(scheduledTag).toHaveCount(0);
            await button('Schedule recording').click();
            await expect(toast).toContainText(
                `Recording scheduled: ${laterTitle}`
            );

            // The programme on air, reached by the arrow then the I key:
            // « Watch », « Watch from the start » (idea 17, 900302806: the
            // mock channel keeps an archive), « Schedule recording »,
            // « Close »; it records at once.
            await later.click();
            await page.keyboard.press('Escape');
            await expect(later).toBeFocused();
            await page.keyboard.press('ArrowLeft');
            await expect(nowCard).toBeFocused();
            await page.keyboard.press('i');
            const nowTitle = (await dockTitle.textContent())?.trim() ?? '';
            expect(nowTitle).not.toBe('');
            // « Watch » draws its icon from the registry: no ligature text
            // (`play_arrow`) before its words since C99 A.
            const channel = otherName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            await expect(dockButtons).toHaveText([
                new RegExp(`^\\s*Watch ${channel}\\s*$`),
                /^\s*Watch from the start\s*$/,
                /^\s*Schedule recording\s*$/,
                /^\s*Close details\s*Esc$/,
            ]);
            await button('Schedule recording').click();
            await expect(toast).toContainText(
                `Recording scheduled: ${nowTitle}`
            );

            // The Recordings tab: the later one waits, the one on air
            // records into the folder, then stops with a file, not empty.
            await openBarTab(page, 'Recordings');
            await page.waitForURL(/\/workspace\/downloads\?filter=recording$/);
            await expect(
                page
                    .locator('[data-test-id^="scheduled-row-"]')
                    .filter({ hasText: laterTitle })
            ).toHaveCount(1, { timeout: 15_000 });
            const recording = page
                .locator('[data-test-id^="recording-row-"]')
                .filter({ hasText: nowTitle });
            const stop = recording.locator(
                '[data-test-action="stop-recording"]'
            );
            await expect(stop).toBeVisible({ timeout: 30_000 });
            await expect
                .poll(() => Math.max(0, ...recorded(folder)), {
                    timeout: 30_000,
                })
                .toBeGreaterThan(0);
            await page.mouse.move(1, 1);
            await page.screenshot({
                path: test
                    .info()
                    .outputPath('enregistrements-depuis-guide.png'),
            });
            await stop.click();
            await expect(
                recording.locator('[data-test-action="play-recording"]')
            ).toBeVisible({ timeout: 30_000 });
            await expect(stop).toHaveCount(0);
            const sizes = recorded(folder);
            expect(sizes).toHaveLength(1);
            expect(sizes[0]).toBeGreaterThan(0);
        } finally {
            await closeElectronApp(app);
        }
    });
});
