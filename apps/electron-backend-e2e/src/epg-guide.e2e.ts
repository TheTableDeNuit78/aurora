import { Page } from '@playwright/test';
import {
    buildM3uContent,
    channelItemByTitle,
    closeElectronApp,
    createMutableTextServer,
    expect,
    importM3uPlaylistFromUrl,
    launchElectronApp,
    openSources,
    openWorkspaceSection,
    restartElectronApp,
    test,
    waitForM3uCatalog,
} from './electron-test-fixtures';
import { guideImports, watchGuideImports } from './guide-imports.helpers';

function formatXmltvDate(date: Date): string {
    const pad = (value: number) => String(value).padStart(2, '0');
    return [
        date.getUTCFullYear(),
        pad(date.getUTCMonth() + 1),
        pad(date.getUTCDate()),
        pad(date.getUTCHours()),
        pad(date.getUTCMinutes()),
        pad(date.getUTCSeconds()),
    ].join('');
}

function xmltvWithCurrentProgramme(
    channelId: string,
    channelName: string,
    title: string
): string {
    const start = new Date(Date.now() - 15 * 60 * 1000);
    const stop = new Date(Date.now() + 45 * 60 * 1000);
    return `<?xml version="1.0" encoding="UTF-8"?>
<tv>
  <channel id="${channelId}"><display-name>${channelName}</display-name></channel>
  <programme start="${formatXmltvDate(start)} +0000" stop="${formatXmltvDate(stop)} +0000" channel="${channelId}">
    <title>${title}</title>
    <desc>Guide E2E programme.</desc>
  </programme>
</tv>
`;
}

/** One transparent pixel: letters left under this logo would show. */
const PIXEL = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64'
);
const LATE_LOGO = 'https://example.com/late-logo.png';

/** True when the now-line is painted inside the visible programme lane. */
function nowLineInLane(page: Page): Promise<boolean> {
    return page.evaluate(() => {
        const lane = document
            .querySelector('.epg-guide__now-clip')
            ?.getBoundingClientRect();
        const line = document
            .querySelector('.epg-guide__now-line')
            ?.getBoundingClientRect();
        return (
            !!lane &&
            !!line &&
            line.left >= lane.left &&
            line.right <= lane.right
        );
    });
}

/** Scroll the lane to whichever end of the day is farther from now. */
async function scrollAwayFromNow(page: Page): Promise<void> {
    await page.evaluate(() => {
        const viewport = document.querySelector(
            '.epg-guide__viewport'
        ) as HTMLElement;
        const badge = document.querySelector(
            '.epg-guide__now-badge'
        ) as HTMLElement;
        const nowLeft = parseFloat(badge.style.left);
        const end = viewport.scrollWidth - viewport.clientWidth;
        viewport.scrollTo({ left: nowLeft > end / 2 ? 0 : end });
    });
}

test('@epg @electron opens the programme guide with the playlist channels, switches channels and keeps the player mounted; after a restart, loads saved sources and a global guide, skipping a null EPG entry', async ({
    dataDir,
}) => {
    test.setTimeout(180000);
    const epgServer = await createMutableTextServer(
        xmltvWithCurrentProgramme(
            'guide-news',
            'Guide News',
            'Guide Bulletin Now'
        ),
        {
            contentType: 'application/xml; charset=utf-8',
            resourcePath: '/guide.xml',
        }
    );
    const playlistServer = await createMutableTextServer(
        buildM3uContent([
            {
                name: 'Guide News',
                tvgId: 'guide-news',
                url: 'https://example.com/live/guide-news.m3u8',
            },
            {
                name: 'Guide Silent',
                tvgId: 'guide-silent',
                logo: LATE_LOGO,
                url: 'https://example.com/live/guide-silent.m3u8',
            },
        ]).replace('#EXTM3U', `#EXTM3U x-tvg-url="${epgServer.resourceUrl}"`),
        {
            contentType: 'application/x-mpegurl; charset=utf-8',
            resourcePath: '/guide-playlist.m3u',
        }
    );
    // Its channel is in no guide but the global one.
    const globalGuide = await createMutableTextServer(
        xmltvWithCurrentProgramme('saved-news', 'Saved News', 'Saved Bulletin'),
        { contentType: 'application/xml', resourcePath: '/global-guide.xml' }
    );
    const savedPlaylist = await createMutableTextServer(
        buildM3uContent([
            {
                name: 'Saved News',
                tvgId: 'saved-news',
                url: 'https://example.test/saved-news.m3u8',
            },
        ]),
        {
            contentType: 'application/x-mpegurl',
            resourcePath: '/saved-list.m3u',
        }
    );
    let app = await launchElectronApp(dataDir);

    try {
        await app.electronApp.evaluate(({ BrowserWindow }) => {
            BrowserWindow.getAllWindows()[0].setSize(1600, 1000);
        });
        // The demo stream URLs are unreachable; the player still mounts.
        await app.mainWindow.route('https://example.com/**', (route) =>
            route.abort()
        );
        let sendLogo = (): void => undefined;
        const logoSent = new Promise<void>((resolve) => (sendLogo = resolve));
        await app.mainWindow.route(LATE_LOGO, async (route) => {
            await logoSent;
            await route.fulfill({ contentType: 'image/png', body: PIXEL });
        });

        await watchGuideImports(app.mainWindow);
        await importM3uPlaylistFromUrl(
            app.mainWindow,
            playlistServer.resourceUrl
        );
        await expect
            .poll(() => guideImports(app.mainWindow), { timeout: 30000 })
            .toEqual({ [epgServer.resourceUrl]: 'complete' });

        // IPTVnator's « All channels » is the bar's « Live TV » tab since the
        // old Aurora's top bar (17 Nov 2026, 189020f69).
        await openWorkspaceSection(app.mainWindow, 'Live TV');
        const newsRow = channelItemByTitle(app.mainWindow, 'Guide News');
        await expect(newsRow).toBeVisible();
        await newsRow.click();

        const timeline = app.mainWindow.locator('app-epg-timeline');
        await expect(timeline).toBeVisible({ timeout: 20000 });
        await app.mainWindow.evaluate(() =>
            document
                .querySelector('app-web-player-view')
                ?.setAttribute('data-e2e-guide-marker', 'kept')
        );

        // Entry point: the Guide button in the timeline toolbar.
        await timeline.locator('.epg-timeline__guide').click();
        const guide = app.mainWindow.locator('app-epg-guide');
        await expect(guide).toBeVisible();
        // The sidebar stays mounted (its channel list resets the active
        // channel on destroy) and is hidden while the guide owns the layout.
        await expect(app.mainWindow.locator('.sidebar')).toBeHidden();
        await expect(timeline).toHaveCount(0);

        // Rows are the playlist's channels, in order, with the playing row marked.
        const rows = guide.locator('app-epg-guide-row');
        await expect(rows).toHaveCount(2);
        await expect(rows.nth(0).locator('.epg-guide-row__name b')).toHaveText(
            'Guide News'
        );
        await expect(rows.nth(1).locator('.epg-guide-row__name b')).toHaveText(
            'Guide Silent'
        );
        await expect(rows.nth(0)).toHaveClass(/is-active/);
        await expect(
            rows.nth(0).locator('.epg-guide-row__block.is-now')
        ).toContainText('Guide Bulletin Now', { timeout: 20000 });
        await expect(rows.nth(1).locator('.epg-guide-row__empty')).toBeVisible({
            timeout: 20000,
        });

        // 3R-GUIDE-CHAINE-SANS-LOGO-INITIALES-F1: the playlist gives the
        // first channel no logo, so it shows its letters (`guide-tv.html`
        // `.logo.l28`, the Direct list's rule), not a TV icon.
        const noLogo = rows.nth(0).locator('.epg-guide-row__logo');
        await expect(noLogo).toHaveText('GU');
        await expect(noLogo.locator('mat-icon')).toHaveCount(0);
        // 5-GUIDE-LETTRES-AVANT-LOGO-F5: the second one's is on its way, its
        // letters show until it has painted, then the logo alone.
        const lateLogo = rows.nth(1).locator('.epg-guide-row__logo');
        const letters = lateLogo.locator('.epg-guide-row__initials');
        await expect(letters).toBeVisible();
        expect(
            await letters.evaluate(
                (element) => getComputedStyle(element, '::before').content
            )
        ).toBe('"GU"');
        await app.mainWindow.screenshot({
            path: test.info().outputPath('guide-logo-en-attente.png'),
        });
        sendLogo();
        await expect(letters).toBeHidden();
        await expect(lateLogo.locator('img')).toBeVisible();
        await app.mainWindow.screenshot({
            path: test.info().outputPath('guide-logo-arrive.png'),
        });

        // The guide opens on "now", and the Now button and N jump back to it
        // on both axes at once (#1733: the lane stayed at midnight).
        await expect.poll(() => nowLineInLane(app.mainWindow)).toBe(true);
        await scrollAwayFromNow(app.mainWindow);
        await expect.poll(() => nowLineInLane(app.mainWindow)).toBe(false);
        await guide.locator('.guide-toolbar__now').click();
        await expect.poll(() => nowLineInLane(app.mainWindow)).toBe(true);

        await scrollAwayFromNow(app.mainWindow);
        await expect.poll(() => nowLineInLane(app.mainWindow)).toBe(false);
        // Keys are left alone while a toolbar button holds the focus.
        await app.mainWindow.evaluate(() =>
            (document.activeElement as HTMLElement | null)?.blur()
        );
        await app.mainWindow.keyboard.press('n');
        await expect.poll(() => nowLineInLane(app.mainWindow)).toBe(true);
        // The keyboard focus follows the jump to the playing row.
        await expect(
            rows.nth(0).locator('[data-epg-guide-grid][tabindex="0"]')
        ).toBeFocused();

        // "Only with EPG" hides the silent channel once coverage is known.
        // C65 A (3): it is in the round « Display » menu, which stays open
        // while it switches, and Escape then closes the menu, not the guide.
        await guide
            .getByRole('button', { name: 'Display', exact: true })
            .click();
        const toggle = app.mainWindow.getByRole('menuitemcheckbox', {
            name: 'Only with EPG',
        });
        await expect(toggle).toBeEnabled({ timeout: 20000 });
        await toggle.click();
        await expect(rows).toHaveCount(1);
        await expect(toggle).toHaveAttribute('aria-checked', 'true');
        await toggle.click();
        await expect(rows).toHaveCount(2);
        await app.mainWindow.keyboard.press('Escape');
        await expect(toggle).toHaveCount(0);
        await expect(guide).toBeVisible();

        // Clicking a channel switches playback without closing the guide.
        await rows.nth(1).locator('.epg-guide-row__channel').click();
        await expect(rows.nth(1)).toHaveClass(/is-active/);
        await expect(rows.nth(0)).not.toHaveClass(/is-active/);
        await expect(guide).toBeVisible();
        await expect(
            app.mainWindow.locator('app-epg-guide-now-playing')
        ).toContainText('Guide Silent');

        // The player element survived both the mode switch and the channel switch.
        await expect(
            app.mainWindow.locator(
                'app-web-player-view[data-e2e-guide-marker="kept"]'
            )
        ).toHaveCount(1);

        // Escape closes the guide and restores the sidebar and timeline.
        await app.mainWindow.keyboard.press('Escape');
        await expect(guide).toHaveCount(0);
        await expect(app.mainWindow.locator('.sidebar')).toBeVisible();
        await expect(app.mainWindow.locator('app-epg-timeline')).toBeVisible();
        await expect(
            app.mainWindow.locator(
                'app-web-player-view[data-e2e-guide-marker="kept"]'
            )
        ).toHaveCount(1);

        // 5-M3U-PROGRAMME-DE-LA-CHAINE-D-AVANT-F2: no guide knows the channel
        // now playing. Folded, its panel says so, never what was on the
        // previous one.
        const fold = timeline.locator('.epg-timeline__collapse');
        await fold.click();
        await expect(timeline.locator('.epg-timeline__heading b')).toHaveText(
            'Guide Silent'
        );
        const folded = timeline.locator('.epg-timeline__summary-title');
        await expect(folded).toBeVisible();
        await app.mainWindow.screenshot({
            path: test.info().outputPath('m3u-panneau-replie.png'),
        });
        await expect(folded).toHaveText('No program information available');
        await fold.click();
        await expect(folded).toHaveCount(0);

        // G reopens it; the header shortcut is highlighted while open.
        await app.mainWindow.keyboard.press('g');
        await expect(guide).toBeVisible();
        await expect(
            app.mainWindow.locator('.header-shortcut.is-active')
        ).toHaveCount(1);
        await app.mainWindow.keyboard.press('Escape');
        await expect(guide).toHaveCount(0);

        // A playlist without a guide of its own, and the global guide saved
        // behind a null entry: both serve after a restart.
        await importM3uPlaylistFromUrl(
            app.mainWindow,
            savedPlaylist.resourceUrl
        );
        await waitForM3uCatalog(app.mainWindow);
        await app.mainWindow.evaluate(async (guideUrl) => {
            const database = await new Promise<IDBDatabase>(
                (resolve, reject) => {
                    const request = indexedDB.open('ngStorage', 1);
                    request.onupgradeneeded = () =>
                        request.result.createObjectStore('localStorage');
                    request.onsuccess = () => resolve(request.result);
                    request.onerror = () => reject(request.error);
                }
            );
            try {
                await new Promise<void>((resolve, reject) => {
                    const transaction = database.transaction(
                        'localStorage',
                        'readwrite'
                    );
                    transaction.oncomplete = () => resolve();
                    transaction.onabort = () => reject(transaction.error);
                    const store = transaction.objectStore('localStorage');
                    // Keep the saved settings, and the suite's English: a
                    // settings object without a language opens the app in its
                    // default French, where « Sources » is « Comptes »
                    // (18 Nov 2026).
                    const saved = store.get('settings');
                    saved.onsuccess = () =>
                        store.put(
                            {
                                language: 'en',
                                ...(saved.result ?? {}),
                                epgUrl: [null, guideUrl],
                            },
                            'settings'
                        );
                });
            } finally {
                database.close();
            }
        }, globalGuide.resourceUrl);

        app = await restartElectronApp(app, dataDir);
        await openSources(app.mainWindow);
        await app.mainWindow
            .locator('app-source-row')
            .filter({ hasText: 'saved-list.m3u' })
            .locator('.source-row__body')
            .click();
        await waitForM3uCatalog(app.mainWindow);
        await expect(
            channelItemByTitle(app.mainWindow, 'Saved News').locator(
                '.epg-title, .channel-tile-now-title'
            )
        ).toHaveText('Saved Bulletin', { timeout: 30000 });
    } finally {
        await closeElectronApp(app);
        await savedPlaylist.close();
        await globalGuide.close();
        await playlistServer.close();
        await epgServer.close();
    }
});
