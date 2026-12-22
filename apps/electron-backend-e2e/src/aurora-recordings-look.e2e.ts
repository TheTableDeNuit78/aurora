import type { Page } from '@playwright/test';
import type { ElectronRecordingItem } from '@iptvnator/shared/interfaces';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    resetMockServers,
    saveSettings,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { seedDownloadStyles } from './downloads-style.fixture';
import { openBarTab } from './workspace-bar.helpers';

// T17 (Hugo, 18 Nov 2026 at 02:43; 19 Nov at 19:14): the Recordings tab
// redrawn on the old Aurora (`notes/ecrans-ancien/enregistrements.md`, its
// capture `125252.png`) — « Enregistrements » alone on top, then one column of
// rows (a red dot while it records, the channel, « — the programme », the
// file, « state · N min Ns · size », the buttons in words), or, with none, the
// halo, « Aucun enregistrement », its card and the footer. The captures come
// first, so the build before T17 leaves its own.

const PATH = 'C:\\Users\\viewer\\Videos\\Aurora';

function lookRecordings(): ElectronRecordingItem[] {
    // The running one started 12 min 34 s ago: its time is read live.
    const started = new Date(Date.now() - 754_000).toISOString();
    return [
        {
            id: 1,
            channelName: 'Northern Science',
            programTitle: 'The changing night sky',
            filePath: `${PATH}\\Northern Science 21-18.ts`,
            fileSizeBytes: 64 * 1024 * 1024,
            status: 'recording',
            startedAt: started,
            fileAvailability: 'available',
            playlistName: 'Visual source',
        },
        {
            id: 2,
            channelName: 'Cinéma Nord',
            programTitle: 'Le grand voyage',
            filePath: `${PATH}\\Cinéma Nord 20-00.ts`,
            fileSizeBytes: 1400 * 1024 * 1024,
            status: 'completed',
            startedAt: '2026-11-18T20:00:00Z',
            endedAt: '2026-11-18T20:52:30Z',
            fileAvailability: 'available',
        },
        {
            id: 3,
            channelName: 'Radio Lumière TV',
            filePath: `${PATH}\\Radio Lumière TV 19-00.ts`,
            fileSizeBytes: 210 * 1024 * 1024,
            status: 'interrupted',
            startedAt: '2026-11-17T19:00:00Z',
            endedAt: '2026-11-17T19:14:05Z',
            fileAvailability: 'available',
        },
        {
            id: 4,
            channelName: 'Discovery Coast',
            programTitle: 'Islands beyond the horizon',
            filePath: `${PATH}\\Discovery Coast 18-00.ts`,
            status: 'failed',
            startedAt: '2026-11-16T18:00:00Z',
            fileAvailability: 'missing',
            errorMessage: 'The destination is no longer available.',
        },
        {
            id: 5,
            channelName: 'Jazz Live',
            programTitle: 'Late session',
            filePath: `${PATH}\\Jazz Live 23-00.ts`,
            fileSizeBytes: 380 * 1024 * 1024,
            status: 'completed',
            startedAt: '2026-11-15T23:00:00Z',
            endedAt: '2026-11-15T23:45:00Z',
            fileAvailability: 'missing',
        },
    ];
}

async function openRecordingsInFrench(page: Page): Promise<void> {
    await page.setViewportSize({ width: 1600, height: 900 });
    await openBarTab(page, 'Recordings');
    await page.waitForURL(/\/workspace\/downloads\?filter=recording$/);
    await openSettings(page);
    await page.getByTestId('select-language').click();
    await page.getByTestId('fr').click();
    await saveSettings(page);
    await page.goBack();
    await page.waitForURL(/\/workspace\/downloads\?filter=recording$/);
    // Both builds: the page's title, in French.
    await expect(page.locator('#downloads-title')).toHaveText(
        /Téléchargements|Enregistrements/
    );
    await page.mouse.move(1, 1);
    // The 2 s « saved » toast would hide a part of the captures.
    await expect(page.locator('mat-snack-bar-container')).toHaveCount(0, {
        timeout: 10000,
    });
}

test('@downloads @electron draws the Recordings tab like the old Aurora', async ({
    dataDir,
}) => {
    test.setTimeout(120000);
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await seedDownloadStyles(app, lookRecordings());
        await openRecordingsInFrench(page);
        await page.screenshot({
            animations: 'disabled',
            path: test.info().outputPath('enregistrements-rempli.png'),
        });

        // « Enregistrements » alone: no folder, no throughput, no chips.
        await expect(page.locator('#downloads-title')).toHaveText(
            'Enregistrements'
        );
        await expect(page.getByTestId('downloads-folder')).toHaveCount(0);
        await expect(page.getByTestId('downloads-throughput')).toHaveCount(0);
        await expect(page.getByTestId('downloads-filters')).toHaveCount(0);

        // One column of rows, newest first, no section titles.
        const rows = page.locator('[data-test-id^="recording-row-"]');
        await expect(rows).toHaveCount(5);
        await expect(page.locator('app-recording-queue')).toHaveCount(0);
        await expect(page.locator('app-recording-library')).toHaveCount(0);
        const row = (id: number) => page.getByTestId(`recording-row-${id}`);
        const stats = (id: number) => row(id).locator('.recording-list__stats');

        // Recording: the red dot, « — the programme », its time, « Arrêter ».
        await expect(row(1).locator('.recording-list__dot')).toHaveCount(1);
        await expect(row(1).locator('.recording-list__title')).toHaveText(
            'Northern Science — The changing night sky'
        );
        await expect(row(1).locator('.recording-list__path')).toHaveText(
            `${PATH}\\Northern Science 21-18.ts`
        );
        await expect(stats(1)).toContainText('Enregistrement…');
        await expect(stats(1)).toContainText(/1[23] min \d+s/);
        // Défaut croisé #19: « 64 Mo » on a French screen, never « 64 MB ».
        await expect(stats(1)).toContainText(/64\sMo/);
        await expect(stats(1)).not.toContainText('MB');
        await expect(
            row(1).locator('[data-test-action="stop-recording"]')
        ).toHaveText('Arrêter');

        // Finished: « Terminé · 52 min 30s », « Lire », the folder, « Retirer ».
        await expect(stats(2)).toContainText('Terminé');
        await expect(stats(2)).toContainText('52 min 30s');
        await expect(stats(2)).toContainText(/1,4\sGo/);
        // « ▶ Lire »: the icon is hidden from the name.
        await expect(
            row(2).locator('[data-test-action="play-recording"]')
        ).toHaveAccessibleName('Lire');
        await expect(
            row(2).locator('[data-test-action="reveal-recording"]')
        ).toHaveAttribute('aria-label', 'Ouvrir le dossier');
        await expect(
            row(2).locator('[data-test-action="remove-recording"]')
        ).toHaveAttribute('aria-label', 'Retirer');
        await expect(stats(3)).toContainText('Interrompu');
        await expect(stats(3)).toContainText('14 min 5s');
        await expect(stats(4)).toContainText('Erreur');
        await expect(stats(4)).toContainText(
            'The destination is no longer available.'
        );
        await expect(
            row(4).locator('[data-test-action="play-recording"]')
        ).toHaveCount(0);
        // A file gone from the disk: « Terminé », then « Fichier introuvable ».
        await expect(stats(5)).toContainText('Terminé');
        await expect(row(5).getByTestId('recording-file-not-found')).toHaveText(
            /Fichier introuvable/
        );

        // `.pageHeader` 28 px, `.dlList` 10 px apart, `.dlRow` 15 px round,
        // red line while recording or failed, 72 % once finished.
        const looks = await page.evaluate(() => {
            const style = (selector: string) => {
                const el = document.querySelector(selector);
                return el ? getComputedStyle(el) : null;
            };
            const row = (id: number) =>
                style(`[data-test-id="recording-row-${id}"]`);
            return {
                title: style('#downloads-title')?.fontSize,
                gap: style('.recording-list')?.rowGap,
                radius: row(2)?.borderTopLeftRadius,
                padding: row(2)?.padding,
                recordingLine: row(1)?.borderTopColor,
                failedLine: row(4)?.borderTopColor,
                finished: row(2)?.opacity,
                path: style('.recording-list__path')?.fontSize,
            };
        });
        expect(looks).toEqual({
            title: '28px',
            gap: '10px',
            radius: '15px',
            padding: '15px 17px',
            recordingLine: 'rgb(255, 93, 103)',
            failedLine: 'rgb(255, 93, 103)',
            finished: '0.72',
            path: '12px',
        });
    } finally {
        await closeElectronApp(app);
    }
});

test('@downloads @electron says « Aucun enregistrement » like the old Aurora', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(120000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await addXtreamPortal(page, {
            name: 'Empty Recordings Portal',
            username: 'user1',
            password: 'pass1',
        });
        await waitForXtreamWorkspaceReady(page);
        await openRecordingsInFrench(page);
        await page.screenshot({
            animations: 'disabled',
            path: test.info().outputPath('enregistrements-vide.png'),
        });

        await expect(page.locator('#downloads-title')).toHaveText(
            'Enregistrements'
        );
        await expect(page.getByTestId('downloads-throughput')).toHaveCount(0);
        await expect(page.getByTestId('downloads-filters')).toHaveCount(0);
        const empty = page.getByTestId('recordings-empty');
        await expect(empty.getByRole('heading')).toHaveText(
            'Aucun enregistrement'
        );
        // The guide first, its pip in the old `--accent`; then the player.
        await expect(
            page.getByTestId('recordings-empty-card').locator('strong')
        ).toHaveText(['Depuis le Guide TV', 'Pendant que tu regardes']);
        await expect(page.locator('.recordings-empty__pip--guide')).toHaveCSS(
            'background-color',
            'rgb(124, 92, 255)'
        );
        await expect(page.getByTestId('recordings-empty-later')).toHaveText(
            'Ce qui est programmé apparaîtra ici'
        );

        // The halo 74 px, the card 292 px, 18 × 20 px, 14 px round; the
        // footer 16 × 20 px, 15 px round.
        const looks = await page.evaluate(() => {
            const box = (selector: string) =>
                document.querySelector(selector)?.getBoundingClientRect();
            const style = (selector: string) => {
                const el = document.querySelector(selector);
                return el ? getComputedStyle(el) : null;
            };
            return {
                halo: box('.recordings-empty__halo')?.width,
                card: box('.recordings-empty__card')?.width,
                cardPadding: style('.recordings-empty__card')?.padding,
                cardRadius: style('.recordings-empty__card')
                    ?.borderTopLeftRadius,
                title: style('.recordings-empty h2')?.fontSize,
                footerPadding: style('.recordings-empty__foot')?.padding,
                footerRadius: style('.recordings-empty__foot')
                    ?.borderTopLeftRadius,
            };
        });
        expect(looks).toEqual({
            halo: 74,
            card: 292,
            cardPadding: '18px 20px',
            cardRadius: '14px',
            title: '24px',
            footerPadding: '16px 20px',
            footerRadius: '15px',
        });
    } finally {
        await closeElectronApp(app);
    }
});
