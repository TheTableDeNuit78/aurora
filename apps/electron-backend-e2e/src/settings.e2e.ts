import { Page } from '@playwright/test';
import {
    addXtreamPortal,
    channelItemByTitle,
    clickCategoryByNameExact,
    clickFirstGridListCard,
    closeElectronApp,
    createMutableTextServer,
    expect,
    goToDashboard,
    importM3uPlaylistFromNativeDialog,
    launchCompetingElectronInstance,
    launchElectronApp,
    LaunchedElectronApp,
    m3uFixturePath,
    openGlobalRecent,
    openSettings,
    openSettingsSection,
    openWorkspaceSection,
    resetMockServers,
    restartElectronApp,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    defaultXtreamPassword,
    defaultXtreamUsername,
} from './electron-test-fixtures';
import { fetchXtreamVodFixture } from './portal-mock-fixtures';

const epgFixtureXml = `<?xml version="1.0" encoding="UTF-8"?>
<tv>
  <channel id="news-1">
    <display-name>News One</display-name>
  </channel>
  <programme start="20260328070000 +0000" stop="20260328080000 +0000" channel="news-1">
    <title>Morning Bulletin</title>
    <desc>Daily morning news.</desc>
  </programme>
</tv>
`;

/**
 * Once this resolves, what the page sent to the main process before it has
 * been processed: both go through the same pipe, in order.
 */
async function roundTripToMain(page: Page): Promise<void> {
    await page.evaluate(async () => {
        await window.electron.dbGetAppPlaylists();
    });
}

test.describe('Electron Settings', () => {
    // No About, no app version, no update control (Hugo, 16 and 17 Nov 2026):
    // their test left with the hunt for duplicate tests
    // (3O-CHASSE-QUASI-DOUBLONS-F1, Hugo #189, 21 Dec 2026) — none of its ids
    // is left in apps/web or libs, startup-recovery.e2e.ts checks the same
    // absences in Electron (and the menu with no « check for updates »), and
    // web-e2e settings.e2e.ts the settings nav and About's old address.

    // 3R-ELECTRON-FR-JSON-ADRESSE-RELATIVE-F1: the packaged `<base href="./">`
    // followed every route, so French picked in Settings was asked for under
    // …/workspace/settings/assets/i18n/ and the page stayed English; the
    // templates' relative images broke the same way (pin-base-href.ts).
    test('@settings @electron switches to French and keeps the app images after moving through the app', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const downloadsTab = page.locator(
            'nav.rail-scroller a.bar-tab[data-rail-key="downloads"]'
        );

        try {
            await openSettings(page);
            await expect(page).toHaveURL(/\/workspace\/settings\//);
            await expect(downloadsTab).toContainText('Downloads');
            await selectSettingsOption(page, 'select-language', 'fr');
            await saveSettings(page);
            await expect(downloadsTab).toContainText('Téléchargements');
            // For one run only: the settings that left, the hidden M3U.
            const picture = async (name: string, row?: string) => {
                if (row) {
                    const last = page.locator(row).last();
                    await expect(last).toBeVisible({ timeout: 30_000 });
                    await last.evaluate((e) =>
                        e.scrollIntoView({
                            block: 'center',
                            behavior: 'instant',
                        })
                    );
                }
                await page.mouse.move(0, 0);
                const { CAPTURE_DIR: dir, CAPTURE_TAG: tag } = process.env;
                await page.screenshot({
                    path: `${dir}/${name}-${tag}.png`,
                    animations: 'disabled',
                });
            };
            await page.setViewportSize({ width: 1600, height: 900 });
            await picture(
                'OPTION-SUSPENDRE-REQUETES-F5',
                '[data-setting-id="wait-during-games"]'
            );
            await openSettingsSection(page, 'playback');
            await picture('OPTION-FORMAT-DU-FLUX-F5', '.settings-section');
            await openSettingsSection(page, 'dashboard');
            await picture(
                'OPTION-TABLEAU-DE-BORD-F5',
                '[data-setting-id="dashboard-hero"]'
            );
            await goToDashboard(page);
            await picture(
                'IDEE-M3U-CACHE-REGLAGE-F5',
                '[data-test-id="welcome-account"]'
            );
            // The base still names the renderer's directory, deep in a route.
            expect(await page.evaluate(() => document.baseURI)).toMatch(
                /\/dist\/apps\/web\/$/
            );
            const loaded = await page.evaluate(
                (sources) =>
                    Promise.all(
                        sources.map(
                            (src) =>
                                new Promise<number>((resolve) => {
                                    const image = new Image();
                                    image.onload = () =>
                                        resolve(image.naturalWidth);
                                    image.onerror = () => resolve(-1);
                                    image.src = src;
                                })
                        )
                    ),
                // IPTVnator's broken TV left with C531: the two error
                // screens draw the warning triangle in the page.
                [
                    './assets/images/default-poster.png',
                    './assets/icons/icon-64.png',
                ]
            );
            expect(
                loaded.every((width) => width > 0),
                `${loaded}`
            ).toBe(true);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@settings @persistence @electron refuses a second instance so it cannot break settings storage', async ({
        dataDir,
    }) => {
        const runningApp = await launchElectronApp(dataDir);

        try {
            const competing = await launchCompetingElectronInstance(dataDir);

            expect(
                {
                    exitCode: competing.exitCode,
                    signal: competing.signal,
                    timedOut: competing.timedOut,
                },
                competing.stderr
            ).toEqual({ exitCode: 0, signal: null, timedOut: false });
            // The running instance keeps its window and its storage lock.
            expect(runningApp.electronApp.windows().length).toBeGreaterThan(0);
            await expect(runningApp.mainWindow.locator('body')).toBeVisible();
        } finally {
            await closeElectronApp(runningApp);
        }
        // The lock is released on exit, so a later launch starts normally:
        // every test that relaunches the same profile proves it (« persists
        // changed desktop settings across app restart », below), and the
        // refused instance quits before it could take anything
        // (single-instance.ts). Its own relaunch left with the hunt for
        // duplicate tests (3O-CHASSE-SETTINGS-ELECTRON-FONDUS-F1, Hugo #2446).
    });

    test('@settings @persistence @electron persists changed desktop settings across app restart', async ({
        dataDir,
    }) => {
        const epgServer = await createMutableTextServer(epgFixtureXml, {
            contentType: 'application/xml; charset=utf-8',
            resourcePath: '/settings-guide.xml',
        });
        const firstLaunch = await launchElectronApp(dataDir);

        try {
            await openSettings(firstLaunch.mainWindow);
            await selectSettingsOption(
                firstLaunch.mainWindow,
                'select-language',
                'fr'
            );
            await openSettingsSection(firstLaunch.mainWindow, 'appearance');
            // The cover size, since Aurora is the only theme (C99 A).
            await firstLaunch.mainWindow
                .locator('[data-test-id="cover-size-large"]')
                .click();
            await openSettingsSection(firstLaunch.mainWindow, 'playback');
            const sharedControlsCheckbox = firstLaunch.mainWindow
                .getByTestId('web-player-shared-controls-setting')
                .locator('[role="switch"]');
            await expect(sharedControlsCheckbox).toBeVisible();
            // Shared controls default ON — persist the discriminating opt-out
            // so the relaunch proves an explicit false survives the
            // absent-means-true coercion.
            await setSwitch(sharedControlsCheckbox, false);
            await selectSettingsOption(
                firstLaunch.mainWindow,
                'select-stream-format',
                'ts'
            );
            await openSettingsSection(firstLaunch.mainWindow, 'epg');
            await firstLaunch.mainWindow
                .getByRole('button', { name: 'Add EPG source' })
                .click();
            await firstLaunch.mainWindow
                .locator('.epg-source-row input')
                .first()
                .fill(epgServer.resourceUrl);
            // The guide's list view and its display offset, and the TMDB
            // rail below: each had a test of its own with two more launches,
            // fused here (3O-CHASSE-SETTINGS-ELECTRON-FONDUS-F1, Hugo #2446).
            const listToggle = firstLaunch.mainWindow.locator(
                '[data-test-id="epg-view-mode-list"]'
            );
            await expect(listToggle).toBeVisible();
            await listToggle.click();
            await expect(listToggle).toHaveAttribute('aria-checked', 'true');
            const offsetInput = firstLaunch.mainWindow.locator(
                '[data-test-id="epg-offset-minutes"]'
            );
            await expect(offsetInput).toHaveValue('0');
            await offsetInput.fill('-90');
            // The TMDB recommendations rail itself needs the TMDB opt-in, live
            // TMDB data and catalog matches, so its rendering is covered by
            // unit tests rather than here. What IS deterministic — and what a
            // form regression would silently break — is that its toggle
            // persists.
            await openSettingsSection(firstLaunch.mainWindow, 'dashboard');
            const tmdbRailToggle = firstLaunch.mainWindow
                .getByTestId('toggle-dashboard-rail-tmdb-recommendations')
                .locator('[role="switch"]');
            await expect(tmdbRailToggle).toBeChecked();
            await setSwitch(tmdbRailToggle, false);
            await saveSettings(firstLaunch.mainWindow);
        } finally {
            await closeElectronApp(firstLaunch);
        }

        const secondLaunch = await launchElectronApp(dataDir);

        try {
            await openSettings(secondLaunch.mainWindow);

            await expect(
                secondLaunch.mainWindow.getByTestId('select-language')
            ).toContainText('Français');
            await openSettingsSection(secondLaunch.mainWindow, 'appearance');
            await expect(
                secondLaunch.mainWindow.locator(
                    '[data-test-id="cover-size-large"]'
                )
            ).toHaveAttribute('aria-checked', 'true');
            await openSettingsSection(secondLaunch.mainWindow, 'playback');
            await expect(
                secondLaunch.mainWindow
                    .getByTestId('web-player-shared-controls-setting')
                    .locator('[role="switch"]')
            ).not.toBeChecked();
            await expect(
                secondLaunch.mainWindow.getByTestId('select-stream-format')
            ).toContainText('ts');
            // MPV and VLC are gone: no « now playing footer » switch (nor its
            // « Desktop » section) is left to save.
            await expect(
                secondLaunch.mainWindow.locator(
                    '[data-setting-id="show-external-playback-bar"]'
                )
            ).toHaveCount(0);
            // 3R-TELECOMMANDE-SUPPRIMER-F5 (Hugo #1018: « La télécommande,
            // supprime-la »): its settings page left with it.
            await expect(
                secondLaunch.mainWindow.getByTestId(
                    'settings-section-remote-control'
                )
            ).toHaveCount(0);
            // The row of section tabs without it, to set beside an older one.
            await secondLaunch.mainWindow.screenshot({
                path: test.info().outputPath('reglages-sans-telecommande.png'),
            });
            await openSettingsSection(secondLaunch.mainWindow, 'epg');
            await expect(
                secondLaunch.mainWindow.locator('.epg-source-row input').first()
            ).toHaveValue(epgServer.resourceUrl);
            await expect(
                secondLaunch.mainWindow.locator(
                    '[data-test-id="epg-view-mode-list"]'
                )
            ).toHaveAttribute('aria-checked', 'true');
            await expect(
                secondLaunch.mainWindow.locator(
                    '[data-test-id="epg-offset-minutes"]'
                )
            ).toHaveValue('-90');
            await openSettingsSection(secondLaunch.mainWindow, 'dashboard');
            await expect(
                secondLaunch.mainWindow
                    .getByTestId('toggle-dashboard-rail-tmdb-recommendations')
                    .locator('[role="switch"]')
            ).not.toBeChecked();
        } finally {
            await closeElectronApp(secondLaunch);
            await epgServer.close();
        }
    });

    test('@settings @playback @electron applies shared controls to the next HTML5 session', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir);

        try {
            await openSettings(app.mainWindow);
            await openSettingsSection(app.mainWindow, 'playback');
            // C316 b (Hugo, 3 Dec 2026): a fresh profile plays in HTML5 (the
            // only player, 3R-LECTEURS-HTML5-SEUL-F5) with the shared controls
            // on — the default, nothing to save.
            const sharedControlsCheckbox = app.mainWindow
                .getByTestId('web-player-shared-controls-setting')
                .locator('[role="switch"]');
            await expect(sharedControlsCheckbox).toBeChecked();
            await expect(
                app.mainWindow.getByTestId('save-settings')
            ).toBeHidden();

            await goToDashboard(app.mainWindow);
            await importM3uPlaylistFromNativeDialog(app, m3uFixturePath);
            await app.mainWindow.waitForURL(/\/workspace\/playlists\/.+/);
            await app.mainWindow.route(
                'https://example.channels/path-to-file/1.m3u8',
                () => {
                    // Keep the synthetic stream pending so its network failure
                    // cannot replace the shared controls with a diagnostic.
                }
            );

            const firstChannel = channelItemByTitle(
                app.mainWindow,
                'Channel 1'
            ).first();

            await expect(firstChannel).toBeVisible({ timeout: 20000 });
            await firstChannel.click();
            const video = app.mainWindow.locator('app-html-video-player video');
            await expect(video).toBeAttached();
            await video.evaluate((video: HTMLVideoElement) => {
                const ownerDocument = video.ownerDocument;
                let activePictureInPictureElement: Element | null = null;
                video.dataset['pictureInPictureRequestCount'] = '0';
                video.dataset['pictureInPictureExitCount'] = '0';

                Object.defineProperty(
                    ownerDocument,
                    'pictureInPictureEnabled',
                    {
                        configurable: true,
                        value: true,
                    }
                );
                Object.defineProperty(
                    ownerDocument,
                    'pictureInPictureElement',
                    {
                        configurable: true,
                        get: () => activePictureInPictureElement,
                    }
                );
                Object.defineProperty(ownerDocument, 'exitPictureInPicture', {
                    configurable: true,
                    value: async (): Promise<void> => {
                        video.dataset['pictureInPictureExitCount'] = String(
                            Number(
                                video.dataset['pictureInPictureExitCount'] ??
                                    '0'
                            ) + 1
                        );
                        const previousOwner = activePictureInPictureElement;
                        activePictureInPictureElement = null;
                        previousOwner?.dispatchEvent(
                            new Event('leavepictureinpicture')
                        );
                    },
                });
                Object.defineProperty(video, 'requestPictureInPicture', {
                    configurable: true,
                    value: async (): Promise<PictureInPictureWindow> => {
                        video.dataset['pictureInPictureRequestCount'] = String(
                            Number(
                                video.dataset['pictureInPictureRequestCount'] ??
                                    '0'
                            ) + 1
                        );
                        activePictureInPictureElement = video;
                        video.dispatchEvent(new Event('enterpictureinpicture'));

                        const pictureInPictureWindow: PictureInPictureWindow =
                            Object.assign(new EventTarget(), {
                                height: video.videoHeight,
                                onresize: null,
                                width: video.videoWidth,
                            });
                        return pictureInPictureWindow;
                    },
                });
                Object.defineProperty(video, 'disablePictureInPicture', {
                    configurable: true,
                    value: false,
                });
                Object.defineProperty(video, 'readyState', {
                    configurable: true,
                    value: HTMLMediaElement.HAVE_METADATA,
                });
                video.dispatchEvent(new Event('loadedmetadata'));
            });

            const playerControls = app.mainWindow.locator(
                'app-html-video-player app-player-controls'
            );
            await expect(playerControls).toBeVisible();
            await expect(
                app.mainWindow.locator('app-html-video-player video[controls]')
            ).toHaveCount(0);
            const enterPictureInPicture = playerControls.getByRole('button', {
                name: 'Enter picture-in-picture',
            });

            await expect(enterPictureInPicture).toBeVisible();
            await expect(enterPictureInPicture).toBeEnabled();
            await expect(enterPictureInPicture).toHaveAttribute(
                'aria-pressed',
                'false'
            );
            await expect(video).toHaveAttribute(
                'data-picture-in-picture-request-count',
                '0'
            );
            await enterPictureInPicture.click();
            await expect(video).toHaveAttribute(
                'data-picture-in-picture-request-count',
                '1'
            );

            const exitPictureInPicture = playerControls.getByRole('button', {
                name: 'Exit picture-in-picture',
            });
            await expect(exitPictureInPicture).toBeVisible();
            await expect(exitPictureInPicture).toHaveAttribute(
                'aria-pressed',
                'true'
            );
            await expect(video).toHaveAttribute(
                'data-picture-in-picture-exit-count',
                '0'
            );
            await exitPictureInPicture.click();
            await expect(video).toHaveAttribute(
                'data-picture-in-picture-exit-count',
                '1'
            );
            await expect(enterPictureInPicture).toBeVisible();
            await expect(enterPictureInPicture).toHaveAttribute(
                'aria-pressed',
                'false'
            );
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@settings @electron intercepts window close while settings edits are unsaved', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir);

        try {
            await openSettings(app.mainWindow);
            await selectSettingsOption(app.mainWindow, 'select-language', 'fr');
            await expect(
                app.mainWindow.getByTestId('settings-unsaved-bar')
            ).toBeVisible();
            // Round-trip on the same renderer->main IPC pipe: once this
            // resolves, the earlier close-guard arming has been processed.
            await roundTripToMain(app.mainWindow);

            const requestWindowClose = () =>
                app.electronApp.evaluate(({ BrowserWindow }) => {
                    BrowserWindow.getAllWindows()[0]?.close();
                });

            await requestWindowClose();

            // The close is intercepted: the window stays open and the same
            // save/discard/stay dialog the router guard shows takes over.
            await expect(
                app.mainWindow.getByTestId('unsaved-dialog-stay')
            ).toBeVisible();
            expect(app.electronApp.windows()).toHaveLength(1);

            await app.mainWindow.getByTestId('unsaved-dialog-stay').click();
            await expect(
                app.mainWindow.getByTestId('unsaved-dialog-stay')
            ).toHaveCount(0);
            expect(app.electronApp.windows()).toHaveLength(1);

            // Second attempt, this time saving: the close then completes.
            await requestWindowClose();
            await expect(
                app.mainWindow.getByTestId('unsaved-dialog-save')
            ).toBeVisible();
            await app.mainWindow
                .getByTestId('unsaved-dialog-save')
                .click({ noWaitAfter: true });
            // Closed — or, on Windows, hidden next to the clock (Aurora's
            // close-to-tray.service.ts): either way no window is left on screen.
            await expect.poll(() => noVisibleWindow(app)).toBe(true);
        } finally {
            await closeElectronApp(app);
        }

        // The save the dialog promised actually landed before the close.
        const relaunch = await launchElectronApp(dataDir);
        const page = relaunch.mainWindow;

        try {
            await openSettings(page);
            await expect(page.getByTestId('select-language')).toContainText(
                'Français'
            );

            // « shares one unsaved-settings decision between navigation and
            // window close » was a test of its own, two more launches; it goes
            // on in this one (3O-CHASSE-SETTINGS-ELECTRON-FONDUS-F1, Hugo
            // #2446), on another setting: once French is saved, English is no
            // longer offered (offeredAppLanguages keeps the default and the
            // languages already seen).
            await openSettingsSection(page, 'playback');
            await selectSettingsOption(page, 'select-stream-format', 'ts');
            await expect(
                page.getByTestId('settings-unsaved-bar')
            ).toBeVisible();
            await roundTripToMain(page);

            const stay = page.getByTestId('unsaved-dialog-stay');
            for (const choice of ['stay', 'save']) {
                // « Aurora », the way home: without an account the bar's Home
                // tab is greyed and leads nowhere (3B-BIENVENUE-MAQUETTE).
                await page.getByTestId('bar-brand').click();
                await expect(stay).toHaveCount(1);
                await page.evaluate(() => {
                    delete document.documentElement.dataset['closeRequested'];
                    const stop = window.electron.onWindowCloseRequested?.(
                        () => {
                            document.documentElement.dataset['closeRequested'] =
                                '';
                            stop?.();
                        }
                    );
                });
                await relaunch.electronApp.evaluate(({ BrowserWindow }) => {
                    BrowserWindow.getAllWindows()[0].close();
                });
                await expect(
                    page.locator('html[data-close-requested]')
                ).toHaveCount(1);
                await expect(stay).toHaveCount(1);
                await page.getByTestId(`unsaved-dialog-${choice}`).click();

                if (choice === 'stay') {
                    await expect(stay).toHaveCount(0);
                    await expect(
                        page.getByTestId('settings-unsaved-bar')
                    ).toBeVisible();
                }
            }
            await expect.poll(() => noVisibleWindow(relaunch)).toBe(true);
        } finally {
            await closeElectronApp(relaunch);
        }

        const lastLaunch = await launchElectronApp(dataDir);
        try {
            await openSettings(lastLaunch.mainWindow);
            await openSettingsSection(lastLaunch.mainWindow, 'playback');
            await expect(
                lastLaunch.mainWindow.getByTestId('select-stream-format')
            ).toContainText('ts');
        } finally {
            await closeElectronApp(lastLaunch);
        }
    });

    test('@settings @electron starts on sources when dashboard is disabled', async ({
        dataDir,
    }) => {
        const firstLaunch = await launchElectronApp(dataDir);

        try {
            await openSettings(firstLaunch.mainWindow);
            await openSettingsSection(firstLaunch.mainWindow, 'dashboard');
            await firstLaunch.mainWindow
                .locator(
                    'mat-slide-toggle[formcontrolname="showDashboard"] [role="switch"]'
                )
                .click();
            for (const toggleId of [
                'toggle-dashboard-hero',
                'toggle-dashboard-rail-continue-watching',
                'toggle-dashboard-rail-live-favorites',
                'toggle-dashboard-rail-recently-watched-live',
                'toggle-dashboard-rail-favorite-movies-and-series',
                'toggle-dashboard-rail-xtream-recently-added',
                'toggle-dashboard-rail-tmdb-trending',
                'toggle-dashboard-rail-tmdb-recommendations',
            ]) {
                await expect(
                    firstLaunch.mainWindow
                        .getByTestId(toggleId)
                        .locator('[role="switch"]')
                ).toBeDisabled();
            }
            // No « Recently used sources » switch: that rail never shows on
            // the Home page (Hugo, 17 Nov 2026 at 21:13).
            await expect(
                firstLaunch.mainWindow.getByTestId(
                    'toggle-dashboard-rail-recent-sources'
                )
            ).toHaveCount(0);
            await saveSettings(firstLaunch.mainWindow);
        } finally {
            await closeElectronApp(firstLaunch);
        }

        const secondLaunch = await launchElectronApp(dataDir);

        try {
            await secondLaunch.mainWindow.waitForURL(/\/workspace\/sources$/);
            await expect(
                secondLaunch.mainWindow.getByRole('link', {
                    name: 'Dashboard',
                    exact: true,
                })
            ).toHaveCount(0);
            // The bar has no Home tab, and none of its tabs leads there.
            await expect(
                secondLaunch.mainWindow.getByTestId('bar-tab-home')
            ).toHaveCount(0);
            await expect(
                secondLaunch.mainWindow.locator(
                    'nav.rail-scroller a[href$="/workspace/dashboard"]'
                )
            ).toHaveCount(0);
            await expect(
                secondLaunch.mainWindow.locator('nav.rail-scroller a.bar-tab')
            ).not.toHaveCount(0);
        } finally {
            await closeElectronApp(secondLaunch);
        }
    });

    test('@settings @dashboard @electron hides an individually disabled dashboard rail while dashboard remains enabled, and puts the rails in the order he chose', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);

        try {
            await importM3uPlaylistFromNativeDialog(app, m3uFixturePath);
            await app.mainWindow.waitForURL(/\/workspace\/playlists\/.+/);
            // `nouveautes` dates its titles as real panels do, so the « New
            // Movies » and « New Series » rails fill (see
            // aurora-home-new-rows.e2e.ts).
            await addXtreamPortal(app.mainWindow, {
                username: 'nouveautes',
                password: 'nouveautes',
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);

            await goToDashboard(app.mainWindow);
            const newMovies = app.mainWindow.getByTestId(
                'dashboard-xtream-recently-added-rail'
            );
            const newSeries = app.mainWindow.getByTestId(
                'dashboard-xtream-recent-series-rail'
            );
            await expect(newMovies).toBeVisible({ timeout: 20000 });
            await expect(newSeries).toBeVisible();
            // Two sources were just used, yet the Home page never shows a
            // « Recently used sources » rail (Hugo, 17 Nov 2026 at 21:13:
            // « dans accueil ne jamais montre les sources recement »).
            await expect(
                app.mainWindow.getByTestId('dashboard-recent-sources-rail')
            ).toHaveCount(0);
            await expect(
                app.mainWindow.getByTestId(
                    'dashboard-recent-sources-rail-skeleton'
                )
            ).toHaveCount(0);

            // Idea 195: « dans les Réglages, tu montes ou descends chaque
            // rangée ». A favourite film gives the page a second row; tall
            // enough, the window shows them all.
            const page = app.mainWindow;
            await page.setViewportSize({ width: 1600, height: 1500 });
            const newRows = [
                'dashboard-xtream-recently-added-rail',
                'dashboard-xtream-recent-series-rail',
            ];
            const rows = () =>
                page
                    .locator('lib-dashboard-rail [data-test-id$="-rail"]')
                    .evaluateAll((found) =>
                        found.map((row) => row.getAttribute('data-test-id'))
                    );
            const picture = (name: string) =>
                page.screenshot({
                    animations: 'disabled',
                    path: test.info().outputPath(name),
                });
            await newMovies.getByTestId('rail-card-fav').first().click();
            await expect
                .poll(rows)
                .toEqual(['dashboard-favorite-vod-rail', ...newRows]);
            await picture('accueil-rangees-origine.png');

            await openSettings(page);
            await openSettingsSection(page, 'dashboard');
            const lines = page.getByTestId('dashboard-rail-order-item');
            await expect(lines).toHaveCount(8);
            for (let place = 4; place >= 0; place--) {
                await page
                    .getByTestId('dashboard-rail-order-up-xtreamRecentlyAdded')
                    .click();
                await expect(lines.nth(place)).toHaveAttribute(
                    'data-order-key',
                    'xtreamRecentlyAdded'
                );
            }
            await page
                .getByTestId('dashboard-rail-order-reset')
                .scrollIntoViewIfNeeded();
            await picture('reglages-ordre-des-rangees.png');
            await saveSettings(page);

            await goToDashboard(page);
            await expect
                .poll(rows)
                .toEqual([...newRows, 'dashboard-favorite-vod-rail']);
            await picture('accueil-rangees-choisies.png');

            await openSettings(app.mainWindow);
            await app.mainWindow
                .locator('.settings-section-item')
                .filter({ hasText: 'Dashboard' })
                .first()
                .click();
            await expect(
                app.mainWindow
                    .getByTestId('toggle-show-dashboard')
                    .locator('[role="switch"]')
            ).toBeChecked();
            await setSwitch(
                app.mainWindow
                    .getByTestId('toggle-dashboard-rail-xtream-recently-added')
                    .locator('[role="switch"]'),
                false
            );
            await saveSettings(app.mainWindow);

            await goToDashboard(app.mainWindow);
            await app.mainWindow.waitForURL(/\/workspace\/dashboard$/);
            // The URL changes before the settings view is torn down and the
            // dashboard renders. Wait for the dashboard itself, or the rail
            // check passes vacuously and the "Dashboard" link below also
            // matches the settings page's own "Dashboard" section link.
            await expect(
                app.mainWindow.getByTestId('dashboard-page')
            ).toBeAttached({ timeout: 20000 });
            await expect(
                app.mainWindow.getByTestId('settings-section-dashboard')
            ).toHaveCount(0);
            await expect(newMovies).toHaveCount(0);
            await expect(newSeries).toHaveCount(0);
            await expect(
                app.mainWindow.getByTestId('dashboard-recent-sources-rail')
            ).toHaveCount(0);
            await expect(
                app.mainWindow
                    .getByRole('link', { name: 'Dashboard', exact: true })
                    .and(app.mainWindow.locator('.bar-tab'))
            ).toBeVisible();
        } finally {
            await closeElectronApp(app);
        }
    });

    // « restores the last section-level view across restart when configured »
    // and « ignores settings and restores only the section root after a
    // detail route » were two tests, two launches each; chained here, the
    // second restart brings back the section-level view opened after the
    // first one: three launches (3O-CHASSE-SETTINGS-ELECTRON-FONDUS-F1,
    // Hugo #2446).
    test('ignores settings and restores only the section root after a detail route, then the last section-level view', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const vodFixture = await fetchXtreamVodFixture(request, {
            password: defaultXtreamPassword,
            username: defaultXtreamUsername,
        });
        let app = await launchElectronApp(dataDir);

        try {
            await openSettings(app.mainWindow);
            await selectSettingsOption(
                app.mainWindow,
                'select-startup-behavior',
                'restore-last-view'
            );
            await saveSettings(app.mainWindow);

            await addXtreamPortal(app.mainWindow);
            await waitForXtreamWorkspaceReady(app.mainWindow);

            await openWorkspaceSection(app.mainWindow, 'Movies');
            await clickCategoryByNameExact(
                app.mainWindow,
                vodFixture.categoryName
            );
            await clickFirstGridListCard(app.mainWindow);
            await app.mainWindow.waitForURL(
                /\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/[^/]+$/
            );

            await openSettings(app.mainWindow);
        } finally {
            app = await restartElectronApp(app, dataDir);
        }

        try {
            await app.mainWindow.waitForURL(
                /\/workspace\/xtreams\/[^/]+\/vod$/
            );

            await openGlobalRecent(app.mainWindow);
        } finally {
            app = await restartElectronApp(app, dataDir);
        }

        try {
            await app.mainWindow.waitForURL(/\/workspace\/global-recent$/);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@settings @electron @persistence sizes and clears the TMDB metadata cache', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir);

        try {
            // Seeded through the same preload bridge the enrichment service
            // uses, so this exercises real IPC -> DB worker -> SQLite.
            // Enrichment itself cannot run here: it needs a TMDB API key,
            // which builds outside the release pipeline do not carry.
            await app.mainWindow.evaluate(async () => {
                await window.electron.dbSetTmdbMetadata({
                    mediaType: 'movie',
                    lookupKey: 'id:603|v2',
                    language: 'en-US',
                    tmdbId: 603,
                    payload: JSON.stringify({ id: 603, title: 'The Matrix' }),
                    fetchedAt: new Date().toISOString(),
                });
            });

            await openSettings(app.mainWindow);
            await app.mainWindow.getByTestId('settings-section-tmdb').click();

            // Sizing is deferred until this section is the active one
            await expect(
                app.mainWindow.getByTestId('tmdb-cache-size')
            ).toHaveText(/\b1 entries/);

            const clearButton = app.mainWindow.getByTestId('tmdb-clear-cache');
            await expect(clearButton).toBeEnabled();

            // 4-18: it asks first, and « Cancel » keeps every entry.
            const question = app.mainWindow.getByRole('dialog');
            await clearButton.click();
            await expect(
                question.getByRole('heading', {
                    name: 'Clear the metadata cache',
                })
            ).toBeVisible();
            await question.getByTestId('confirm-dialog-cancel').click();
            await expect(question).toHaveCount(0);
            await expect(clearButton).toBeEnabled();
            await expect(
                app.mainWindow.getByTestId('tmdb-cache-size')
            ).toHaveText(/\b1 entries/);
            expect(
                await app.mainWindow.evaluate(() =>
                    window.electron.dbGetTmdbMetadata(
                        'movie',
                        'id:603|v2',
                        'en-US'
                    )
                )
            ).not.toBeNull();

            await clearButton.click();
            await question.getByTestId('confirm-dialog-confirm').click();

            // Re-read reports an empty cache, so there is nothing to clear
            await expect(clearButton).toBeDisabled();
            await expect(
                app.mainWindow.getByTestId('tmdb-cache-size')
            ).toHaveText(/\b0 entries/);

            // ...and the row is gone from the database, not just the panel
            const remaining = await app.mainWindow.evaluate(() =>
                window.electron.dbGetTmdbMetadata('movie', 'id:603|v2', 'en-US')
            );
            expect(remaining).toBeNull();
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@settings @persistence @electron launches fullscreen once the startup window mode is saved and toggles it with F11', async ({
        dataDir,
    }) => {
        let app = await launchElectronApp(dataDir);

        try {
            await openSettings(app.mainWindow);
            await expect(
                app.mainWindow.getByTestId('startup-window-mode-setting')
            ).toBeVisible();
            await selectSettingsOption(
                app.mainWindow,
                'select-startup-window-mode',
                'startup-window-mode-fullscreen'
            );
            await saveSettings(app.mainWindow);

            // The mode is read when the window is created, so saving it
            // leaves the running window alone.
            expect(await isMainWindowFullScreen(app)).toBe(false);
        } finally {
            app = await restartElectronApp(app, dataDir);
        }

        try {
            await expect
                .poll(() => isMainWindowFullScreen(app), { timeout: 10_000 })
                .toBe(true);
            await openSettings(app.mainWindow);
            await expect(
                app.mainWindow.getByTestId('select-startup-window-mode')
            ).toContainText(/Fullscreen/);

            // F11 is the way out on Windows/Linux, where the title bar is
            // hidden and the custom window controls hide while fullscreen.
            await app.mainWindow.keyboard.press('F11');
            await expect
                .poll(() => isMainWindowFullScreen(app), { timeout: 10_000 })
                .toBe(false);

            await app.mainWindow.keyboard.press('F11');
            await expect
                .poll(() => isMainWindowFullScreen(app), { timeout: 10_000 })
                .toBe(true);
            await expectPageToFillScreen(app.mainWindow);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@settings @persistence @electron --fullscreen forces one fullscreen launch without persisting it, and the maximized mode, once saved, launches maximized', async ({
        dataDir,
    }) => {
        let app = await launchElectronApp(dataDir, {
            appArgs: ['--fullscreen'],
        });

        try {
            await expect
                .poll(() => isMainWindowFullScreen(app), { timeout: 10_000 })
                .toBe(true);
            await expectPageToFillScreen(app.mainWindow);
        } finally {
            app = await restartElectronApp(app, dataDir);
        }

        try {
            // The switch is a one-shot: the next plain launch follows the
            // stored setting, which is still the default.
            expect(await isMainWindowFullScreen(app)).toBe(false);
            await openSettings(app.mainWindow);
            await expect(
                app.mainWindow.getByTestId('select-startup-window-mode')
            ).toContainText(/Last window size/);

            await selectSettingsOption(
                app.mainWindow,
                'select-startup-window-mode',
                'startup-window-mode-maximized'
            );
            await saveSettings(app.mainWindow);
        } finally {
            app = await restartElectronApp(app, dataDir);
        }

        try {
            await expect
                .poll(
                    () =>
                        app.electronApp.evaluate(({ BrowserWindow }) => {
                            const mainWindow = BrowserWindow.getAllWindows()[0];
                            return mainWindow
                                ? mainWindow.isMaximized()
                                : false;
                        }),
                    { timeout: 10_000 }
                )
                .toBe(true);
            expect(await isMainWindowFullScreen(app)).toBe(false);
        } finally {
            await closeElectronApp(app);
        }
    });
});

function isMainWindowFullScreen(app: LaunchedElectronApp): Promise<boolean> {
    return app.electronApp.evaluate(({ BrowserWindow }) => {
        const mainWindow = BrowserWindow.getAllWindows()[0];
        return mainWindow ? mainWindow.isFullScreen() : false;
    });
}

/**
 * `isFullScreen()` turns true before the window's last resize, so a test that
 * stopped there closed on a page still at its old size, or halfway: what it
 * left on screen depended on timing (C530, 12 Dec 2026). Fullscreen is
 * reached once the page itself covers the screen, but for the one pixel of
 * height Chromium takes off while another app is in front
 * (`OnBackgroundFullscreen`), as when two tests run at once.
 */
async function expectPageToFillScreen(page: Page): Promise<void> {
    await expect
        .poll(
            () =>
                page.evaluate(() => {
                    const { innerWidth, innerHeight, screen } = window;
                    const short = screen.height - innerHeight;
                    return {
                        width: screen.width - innerWidth,
                        height: short === 1 ? 0 : short,
                    };
                }),
            { timeout: 10_000 }
        )
        .toEqual({ width: 0, height: 0 });
}

/**
 * True once no window is left on screen: a close hides Aurora's window next
 * to the clock.
 */
async function noVisibleWindow(app: LaunchedElectronApp): Promise<boolean> {
    return app.electronApp.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().every(
            (window) => window.isDestroyed() || !window.isVisible()
        )
    );
}

async function selectSettingsOption(
    page: Page,
    selectTestId: string,
    optionTestId: string
): Promise<void> {
    await page.getByTestId(selectTestId).click();
    await page.getByTestId(optionTestId).click();
    // The panel closes with an animation, and its transparent backdrop keeps
    // covering the page until then: the next click would be intercepted, and
    // Playwright's retries scroll the page to its bottom (C530, 12 Dec 2026).
    await expect(
        page.locator(
            '.cdk-overlay-transparent-backdrop.cdk-overlay-backdrop-showing'
        )
    ).toHaveCount(0);
}
