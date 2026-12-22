import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForDbOperationEvent,
    waitForXtreamCatalog,
} from './electron-test-fixtures';
import { openBarTab } from './workspace-bar.helpers';

/**
 * NV-C184-preparer (C184, Hugo, 28 Nov 2026): « Arrêter la suppression » keeps
 * the account. Stopped while its content is being deleted, the account keeps
 * only part of its catalogue (`playlist.operations.ts`, the content goes in
 * category groups, each committed): the poster says so, and Préparer brings
 * the whole catalogue back.
 */
const portalName = 'Stress Xtream Portal';
// The stress catalogue is 1,920 rows per type; with 100 rows per commit and
// 20 ms between batches, the content takes long enough to delete that a stop
// lands in the middle of it (as in xtream-responsiveness.e2e.ts).
const slowDeletion = {
    IPTVNATOR_DB_WORKER_BATCH_DELAY_MS: '20',
    IPTVNATOR_DB_WORKER_ROWS_PER_TRANSACTION: '100',
};

test('a delete stopped mid-content keeps part of the catalogue, and Préparer brings it all back', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir, { env: slowDeletion });
    try {
        const page = app.mainWindow;
        await addXtreamPortal(page, {
            name: portalName,
            password: 'stress',
            username: 'stress',
        });
        await waitForXtreamCatalog(page);
        await openBarTab(page, 'Sources');
        await page.waitForURL(/\/workspace\/sources$/);

        const poster = page.getByTestId('account-poster');
        await expect(poster.locator('.poster__name')).toHaveText(portalName, {
            timeout: 20000,
        });
        const catalogue = poster.getByTestId('account-catalogue');
        // « … » while it counts, then the three counts.
        await expect(catalogue).toContainText(/\d/, { timeout: 20000 });
        const whole = ((await catalogue.textContent()) ?? '').trim();

        await poster.getByTestId('account-delete').click();
        const started = await waitForDbOperationEvent(page, {
            operation: 'delete-playlist',
            status: 'started',
            timeoutMs: 20000,
        });
        await waitForDbOperationEvent(page, {
            operation: 'delete-playlist',
            operationId: started.operationId,
            predicate: (event) =>
                event.status === 'progress' &&
                event.phase === 'deleting-content' &&
                (event.current ?? 0) > 0,
            timeoutMs: 30000,
        });
        await poster.getByTestId('account-stop-delete').click();
        await waitForDbOperationEvent(page, {
            operation: 'delete-playlist',
            operationId: started.operationId,
            status: 'cancelled',
            timeoutMs: 30000,
        });

        // The account stays, free again, with part of its catalogue.
        await expect(poster.locator('.poster__name')).toHaveText(portalName);
        await expect(poster.getByTestId('account-busy')).toHaveCount(0, {
            timeout: 20000,
        });
        await expect(catalogue).toContainText(/\d/, { timeout: 20000 });
        await expect(catalogue).not.toHaveText(whole, { timeout: 20000 });

        // Préparer updates it in place since R5 (C216 a): no confirmation, no
        // other page; the rows the stop left out come back by difference, and
        // the poster counts the whole catalogue again.
        const prepare = poster.getByTestId('account-prepare');
        await expect(prepare).toBeEnabled();
        await prepare.click();
        await expect(prepare).toBeDisabled({ timeout: 5000 });
        await expect(page.locator('mat-dialog-container')).toHaveCount(0);
        await expect(prepare).toBeEnabled({ timeout: 90000 });
        await expect(page).toHaveURL(/\/workspace\/sources$/u);
        await expect(catalogue).toHaveText(whole, { timeout: 30000 });
        await expect(poster.getByTestId('account-busy')).toHaveCount(0);
    } finally {
        await closeElectronApp(app);
    }
});
