import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    expectPortalDebugSuccess,
    expectRendererFramesAdvance,
    launchElectronApp,
    resetMockServers,
    test,
    waitForDbOperationEvent,
    waitForXtreamCatalog,
    xtreamMockServer,
} from './electron-test-fixtures';
import { pressScrollKey } from './keyboard-scroll';
import { openBarTab } from './workspace-bar.helpers';
import { sourceNamed } from './support/open-active-account';

const stressPortalName = 'Stress Xtream Portal';
const stressXtreamUsername = 'stress';
const stressXtreamPassword = 'stress';
const dbWorkerBatchDelayMs = '20';
// The stress catalog is 1,920 rows per type; at the production budget of
// 5,000 rows per commit that is one commit per type, too few checkpoints and
// progress events to observe the import mid-flight. Shrinking the budget
// keeps the batches this suite slows down and watches.
const dbWorkerRowsPerTransaction = '100';

async function openSources(page: Parameters<typeof addXtreamPortal>[0]) {
    await openBarTab(page, 'Sources');
    await page.waitForURL(/\/workspace\/sources$/);
}

function xtreamBlockedStateTitle(page: Parameters<typeof addXtreamPortal>[0]) {
    return page.locator('.xtream-content-gate .error-view__title');
}

test.describe('Electron Xtream Responsiveness', () => {
    test.describe.configure({ mode: 'serial' });
    test.setTimeout(120000);

    test('keeps the UI responsive during large Xtream imports', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);

        const app = await launchElectronApp(dataDir, {
            env: {
                IPTVNATOR_DB_WORKER_BATCH_DELAY_MS: dbWorkerBatchDelayMs,
                IPTVNATOR_DB_WORKER_ROWS_PER_TRANSACTION:
                    dbWorkerRowsPerTransaction,
            },
        });

        try {
            await addXtreamPortal(app.mainWindow, {
                name: stressPortalName,
                password: stressXtreamPassword,
                username: stressXtreamUsername,
            });

            const overlay = app.mainWindow.locator(
                '.workspace-loading-overlay, [data-test-id="aurora-loading-screen"]'
            );
            await expect(overlay).toBeVisible({ timeout: 15000 });
            await expect(
                overlay.getByRole('button', {
                    name: /stop sync|cancel import/i,
                })
            ).toBeVisible({ timeout: 20000 });

            await waitForDbOperationEvent(app.mainWindow, {
                operation: 'save-content',
                predicate: (event) =>
                    event.status === 'progress' &&
                    (event.current ?? 0) > 0 &&
                    (event.total ?? 0) > 0,
                timeoutMs: 30000,
            });

            await expect
                .poll(
                    async () =>
                        (await app.mainWindow.evaluate(
                            () =>
                                (window.__dbOperationEvents ?? []).filter(
                                    (event) =>
                                        event.operation === 'save-content' &&
                                        event.status === 'progress'
                                ).length
                        )) > 2,
                    { timeout: 30000 }
                )
                .toBeTruthy();

            await expectRendererFramesAdvance(app.mainWindow, {
                minimumDelta: 5,
                sampleMs: 400,
            });

            // Aurora's screen counts what has arrived: in the step being
            // imported ("1 234…") and in its journal line.
            await expect
                .poll(
                    async () =>
                        (
                            await overlay
                                .locator(
                                    '.aurora-loading__step--current .aurora-loading__count, .aurora-loading__line-count'
                                )
                                .allInnerTexts()
                        ).some((text) => /\d/.test(text)),
                    { timeout: 30000 }
                )
                .toBeTruthy();

            await waitForXtreamCatalog(app.mainWindow);
            await expectPortalDebugSuccess(app.mainWindow, 'xtream');
        } finally {
            await closeElectronApp(app);
        }
    });

    test('stops importing after cancel until the user explicitly retries', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);

        const app = await launchElectronApp(dataDir, {
            env: {
                IPTVNATOR_DB_WORKER_BATCH_DELAY_MS: dbWorkerBatchDelayMs,
                IPTVNATOR_DB_WORKER_ROWS_PER_TRANSACTION:
                    dbWorkerRowsPerTransaction,
            },
        });

        try {
            await addXtreamPortal(app.mainWindow, {
                name: stressPortalName,
                password: stressXtreamPassword,
                username: stressXtreamUsername,
            });

            const overlay = app.mainWindow.locator(
                '.workspace-loading-overlay, [data-test-id="aurora-loading-screen"]'
            );
            const cancelButton = overlay.getByRole('button', {
                name: /stop sync|cancel import/i,
            });

            await expect(overlay).toBeVisible({ timeout: 15000 });
            await expect(cancelButton).toBeVisible({ timeout: 20000 });

            await waitForDbOperationEvent(app.mainWindow, {
                operation: 'save-content',
                predicate: (event) =>
                    event.status === 'progress' &&
                    (event.current ?? 0) > 0 &&
                    (event.total ?? 0) > 0,
                timeoutMs: 30000,
            });

            await cancelButton.click();

            await expect(overlay).toHaveCount(0, { timeout: 20000 });
            await expect(xtreamBlockedStateTitle(app.mainWindow)).toHaveText(
                'Import cancelled',
                { timeout: 20000 }
            );

            await app.mainWindow.waitForTimeout(1200);
            await expect(overlay).toHaveCount(0);

            const retryButton = app.mainWindow.getByRole('button', {
                name: 'Retry',
                exact: true,
            });
            await retryButton.click();

            await waitForXtreamCatalog(app.mainWindow);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('blocks expired and inactive Xtream accounts before import starts, never one past its date that the provider accepts', async ({
        dataDir,
        request,
    }, testInfo) => {
        await resetMockServers(request, ['xtream']);

        const app = await launchElectronApp(dataDir);

        try {
            // DEFAUT-COMPTE-DIT-EXPIRE-MAIS-ACCEPTE-F6: nothing saved yet, as
            // on a new PC, and the catalogue comes; Comptes tells the date.
            await addXtreamPortal(app.mainWindow, {
                name: 'Overdue Xtream Portal',
                password: 'overdue',
                username: 'overdue',
            });
            await waitForXtreamCatalog(app.mainWindow);
            await app.mainWindow.screenshot({
                path: testInfo.outputPath('compte-date-passee-films.png'),
            });
            await openSources(app.mainWindow);
            await expect(app.mainWindow.getByTestId('account-big')).toHaveText(
                'Past its date.',
                { timeout: 20000 }
            );
            await expect(
                app.mainWindow.getByTestId('account-state')
            ).toHaveText('Active');
            await app.mainWindow.screenshot({
                path: testInfo.outputPath('compte-date-passee-comptes.png'),
            });

            await addXtreamPortal(app.mainWindow, {
                name: 'Expired Xtream Portal',
                password: 'expired',
                username: 'expired',
            });

            await expect(xtreamBlockedStateTitle(app.mainWindow)).toHaveText(
                'Account expired',
                { timeout: 20000 }
            );
            await expect(
                app.mainWindow.locator(
                    '.workspace-loading-overlay, [data-test-id="aurora-loading-screen"]'
                )
            ).toHaveCount(0);

            await openSources(app.mainWindow);

            await addXtreamPortal(app.mainWindow, {
                name: 'Inactive Xtream Portal',
                password: 'inactive',
                username: 'inactive',
            });

            await expect(xtreamBlockedStateTitle(app.mainWindow)).toHaveText(
                'Account inactive',
                { timeout: 20000 }
            );
            await expect(
                app.mainWindow.locator(
                    '.workspace-loading-overlay, [data-test-id="aurora-loading-screen"]'
                )
            ).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('blocks unreachable Xtream portals immediately without an import loop', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);

        const app = await launchElectronApp(dataDir);

        try {
            await addXtreamPortal(app.mainWindow, {
                name: 'Unavailable Xtream Portal',
                password: stressXtreamPassword,
                serverUrl: xtreamMockServer.replace(/:\d+$/, ':65530'),
                username: stressXtreamUsername,
            });

            await expect(xtreamBlockedStateTitle(app.mainWindow)).toHaveText(
                'Portal unavailable',
                { timeout: 20000 }
            );
            await expect(
                app.mainWindow.locator(
                    '.workspace-loading-overlay, [data-test-id="aurora-loading-screen"]'
                )
            ).toHaveCount(0);
            await app.mainWindow.waitForTimeout(1200);
            await expect(
                app.mainWindow.locator(
                    '.workspace-loading-overlay, [data-test-id="aurora-loading-screen"]'
                )
            ).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('keeps the UI responsive during large Xtream playlist deletion', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);

        const app = await launchElectronApp(dataDir, {
            env: {
                IPTVNATOR_DB_WORKER_BATCH_DELAY_MS: dbWorkerBatchDelayMs,
                IPTVNATOR_DB_WORKER_ROWS_PER_TRANSACTION:
                    dbWorkerRowsPerTransaction,
            },
        });

        try {
            await addXtreamPortal(app.mainWindow, {
                name: stressPortalName,
                password: stressXtreamPassword,
                username: stressXtreamUsername,
            });
            await waitForXtreamCatalog(app.mainWindow);
            await openSources(app.mainWindow);

            // « Comptes » is the account's poster alone since S2-6 (C167 b).
            const poster = app.mainWindow.getByTestId('account-poster');
            await expect(poster.locator('.poster__name')).toHaveText(
                stressPortalName,
                { timeout: 20000 }
            );

            // Delete with the poster's bin; the delete starts when the Undo
            // toast closes, and the poster comes back to show its progress
            // (C184 a: what the list row showed of it, kept).
            await poster.getByTestId('account-delete').click();

            await waitForDbOperationEvent(app.mainWindow, {
                operation: 'delete-playlist',
                status: 'started',
                timeoutMs: 20000,
            });

            const busy = poster.getByTestId('account-busy');
            await expect(busy).toBeVisible({ timeout: 20000 });
            await expect(busy.locator('.poster__busy-step')).not.toBeEmpty();
            const cancel = busy.getByTestId('account-stop-delete');
            await expect(cancel).toHaveText('Stop deleting');
            // Stop must read as destructive, in the bin's own red and never
            // in the poster's ink, in Aurora.
            const [stopColor, binColor, inkColor] = await Promise.all([
                cancel.evaluate((el) => getComputedStyle(el).color),
                poster
                    .getByTestId('account-delete')
                    .evaluate((el) => getComputedStyle(el).color),
                poster
                    .locator('.poster__name')
                    .evaluate((el) => getComputedStyle(el).color),
            ]);
            expect(stopColor, 'stop color in Aurora').toBe(binColor);
            expect(stopColor, 'stop color in Aurora').not.toBe(inkColor);

            await waitForDbOperationEvent(app.mainWindow, {
                operation: 'delete-playlist',
                predicate: (event) =>
                    event.status === 'progress' &&
                    (event.current ?? 0) > 0 &&
                    (event.total ?? 0) > 0,
                timeoutMs: 30000,
            });

            await expectRendererFramesAdvance(app.mainWindow, {
                minimumDelta: 5,
                sampleMs: 400,
            });

            await expect(
                sourceNamed(app.mainWindow, stressPortalName)
            ).toHaveCount(0, { timeout: 60000 });
        } finally {
            await closeElectronApp(app);
        }
    });
});

test('keeps Live TV scrolling, row actions and resizing independently accessible', async ({
    dataDir,
    request,
}) => {
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await addXtreamPortal(page);
        await waitForXtreamCatalog(page);
        await page.getByRole('link', { name: 'Live TV', exact: true }).click();
        // The column turns to the live categories only once the navigation
        // ends; clicked before, the first row is a Movies category.
        await expect(
            page.getByRole('heading', { name: 'Live Categories', exact: true })
        ).toBeVisible();
        const categories = page.locator('.context-panel .category-item');
        const category = categories.first();
        await category.click();
        // C63 A: the category shows tiles until a channel plays. ArrowRight
        // on it lands on the first tile on screen, without playing; Enter
        // plays it, and the list comes with it (and stays while it plays).
        const firstTile = page
            .locator('#live-channel-tiles mat-card.grid-card--tile')
            .first();
        await expect(firstTile).toBeVisible();
        // The root already shows every channel as tiles, so a visible tile
        // does not mean the click has landed: ArrowRight hands focus over
        // only from the current category, painted a frame after the click
        // (13 ms measured on the web, 20 Nov 2026), as the user sees it.
        await expect(category).toHaveAttribute('aria-current', 'true');
        await category.focus();
        await page.keyboard.press('ArrowRight');
        await expect(firstTile).toBeFocused();
        await expect(page.locator('app-web-player-view')).toHaveCount(0);
        await page.keyboard.press('Enter');
        const viewport = page.locator('.scroll-viewport-portals');
        await expect(viewport).toBeVisible();
        await category.focus();
        await page.keyboard.press('ArrowRight');
        await expect(viewport).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(
            viewport.locator('button.channel-content').first()
        ).toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await expect(viewport).toBeFocused();
        await viewport.locator('.channel-name').first().click();
        await expect(viewport).toBeFocused();
        // Each key's scroll ends before the next input; see pressScrollKey.
        await pressScrollKey(page, viewport, 'PageDown');
        const position = await viewport.evaluate((el) => el.scrollTop);
        expect(position).toBeGreaterThan(100);
        await pressScrollKey(page, viewport, 'PageDown');
        expect(await viewport.evaluate((el) => el.scrollTop)).toBeGreaterThan(
            position
        );
        await pressScrollKey(page, viewport, 'Home');
        expect(await viewport.evaluate((el) => el.scrollTop)).toBe(0);
        const before = (await viewport.boundingBox())!;
        const handle = page.locator(
            'app-live-stream-layout .sidebar > .resize-handle'
        );
        const resize = (await handle.boundingBox())!;
        expect(before.x + before.width).toBeLessThanOrEqual(resize.x);
        expect(
            await handle.evaluate((el) =>
                getComputedStyle(el).getPropertyValue('app-region')
            )
        ).toBe('no-drag');
        // Start inside the thumb, below the native Windows up-arrow button.
        // The 40-channel mock leaves a thumb taller than 100 px here.
        await page.mouse.move(before.x + before.width - 3, before.y + 40);
        await page.mouse.down();
        await page.mouse.move(before.x + before.width - 3, before.y + 160, {
            steps: 10,
        });
        await page.mouse.up();
        await expect
            .poll(() => viewport.evaluate((el) => el.scrollTop))
            .toBeGreaterThan(100);
        expect((await viewport.boundingBox())!.width).toBe(before.width);
        // Dragged, then let go as it moves, the column never slides.
        const slides = await handle.evaluateHandle((el) => {
            const seen: string[] = [];
            const sidebar = el.parentElement as HTMLElement;
            sidebar.addEventListener('transitionrun', (event) => {
                if (event.target === sidebar) seen.push(event.propertyName);
            });
            return seen;
        });
        await page.mouse.move(resize.x + 2, resize.y + 100);
        await page.mouse.down();
        await page.mouse.move(resize.x + 62, resize.y + 100, { steps: 10 });
        await page.mouse.up();
        await expect
            .poll(async () => (await viewport.boundingBox())!.width)
            .toBeGreaterThan(before.width + 30);
        expect(await slides.jsonValue()).toEqual([]);
        await viewport.focus();
        await page.keyboard.press('ArrowLeft');
        await expect(category).toBeFocused();
        await categories.nth(1).focus();
        await page.keyboard.press('Enter');
        await expect(categories.nth(1)).toBeFocused();
        await expect(categories.nth(1)).toHaveAttribute('aria-current', 'true');
        await page.keyboard.press('ArrowRight');
        await expect(viewport).toBeFocused();
    } finally {
        await closeElectronApp(app);
    }
});
