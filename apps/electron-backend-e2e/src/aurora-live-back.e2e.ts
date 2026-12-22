import type { CDPSession, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { configureLiveFormat } from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// S2-3a (Hugo, 28 Nov 2026 at 20:32: « quand je suis dans le direct, je
// clique sur un direct et que je fais bouton de souris, bah, ça me remet dans
// le direct et non pas dans Serie ou autre »): with a channel playing in
// Direct's own player, the mouse's Back button and Alt+← take one step inside
// Direct — the channel stops and Direct's grid comes back — and only the next
// one leaves for the screen before. No « Retour » pill on the bar's screens
// (barre.md § 2.1). One step at a time elsewhere too: Accueil → Comptes, then
// « précédent », is Accueil again.
// ---------------------------------------------------------------------------

const backChord = 'Alt+ArrowLeft';

type Point = { x: number; y: number };

/** The middle of the workspace, read before a press (back-gestures.e2e.ts). */
async function backPoint(page: Page): Promise<Point> {
    const box = await page.locator('main').first().boundingBox();
    return {
        x: Math.round((box?.x ?? 0) + (box?.width ?? 400) / 2),
        y: Math.round((box?.y ?? 0) + (box?.height ?? 400) / 2),
    };
}

/** A mouse Back press through Chromium's input pipeline. */
async function pressMouseBack(cdp: CDPSession, point: Point): Promise<void> {
    for (const type of ['mousePressed', 'mouseReleased'] as const) {
        await cdp.send('Input.dispatchMouseEvent', {
            type,
            ...point,
            button: 'back',
            buttons: type === 'mousePressed' ? 8 : 0,
            clickCount: 1,
        });
    }
}

/** Time for a late second step (a duplicated press) to surface. */
function settle(page: Page): Promise<unknown> {
    return page.evaluate(
        () => new Promise((resolve) => setTimeout(resolve, 400))
    );
}

const tiles = (page: Page) =>
    page.locator('app-grid-list.live-all-items-grid mat-card.grid-card--tile');
const player = (page: Page) => page.locator('app-web-player-view');
const pill = (page: Page) => page.getByTestId('workspace-header-back');

/** A tile played in Direct's own player; no pill under the bar. */
async function playFirstChannel(page: Page): Promise<void> {
    await expect(tiles(page).first()).toBeVisible({ timeout: 60_000 });
    await tiles(page).first().click();
    await expect(player(page)).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(/\/live(\?|$)/);
    await expect(pill(page)).toHaveCount(0);
}

/**
 * The Comptes tab (« Sources » in English): in the bar when it fits, else
 * under « … », as Hugo reaches it (at 1600 px it is under « … »).
 */
async function openAccounts(page: Page): Promise<void> {
    const tab = page.getByTestId('bar-tab-accounts');
    if (await tab.isVisible()) {
        await tab.click();
    } else {
        await page.getByTestId('rail-more').click();
        await page
            .getByTestId('rail-more-panel')
            .getByRole('link', { name: 'Sources', exact: true })
            .click();
    }
    await expect(page).toHaveURL(/\/workspace\/sources/);
}

/** One step back: still Direct, its grid again, nothing playing. */
async function expectDirectGrid(page: Page): Promise<void> {
    await expect(player(page)).toHaveCount(0);
    await expect(tiles(page).first()).toBeVisible({ timeout: 30_000 });
    await settle(page);
    await expect(page).toHaveURL(/\/live(\?|$)/);
    await expect(player(page)).toHaveCount(0);
    await expect(pill(page)).toHaveCount(0);
}

test.describe('Aurora: « précédent » takes one step at a time (S2-3a)', () => {
    test('a channel playing in Direct: the first « précédent » gives the grid back, the next one goes to Séries', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            const cdp = await app.electronApp.context().newCDPSession(page);
            // The built-in player: Direct plays the channel itself.
            await configureLiveFormat(page, 'html5', 'ts');
            // Its channels loop a real MPEG-TS clip, so one really plays.
            await addXtreamPortal(page, {
                username: 'enregistre',
                password: 'enregistre',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-series').click();
            await expect(page).toHaveURL(/\/series$/);
            await page.getByTestId('bar-tab-live').click();

            // The mouse's Back button.
            await playFirstChannel(page);
            await pressMouseBack(cdp, await backPoint(page));
            await expectDirectGrid(page);
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: test.info().outputPath('direct-precedent-grille.png'),
            });
            await pressMouseBack(cdp, await backPoint(page));
            await expect(page).toHaveURL(/\/series$/);

            // Alt+←, the same steps.
            await page.getByTestId('bar-tab-live').click();
            await playFirstChannel(page);
            await page.keyboard.press(backChord);
            await expectDirectGrid(page);
            await page.keyboard.press(backChord);
            await expect(page).toHaveURL(/\/series$/);

            // Nothing playing: « précédent » leaves Direct at once.
            await page.getByTestId('bar-tab-live').click();
            await expect(tiles(page).first()).toBeVisible({ timeout: 60_000 });
            await pressMouseBack(cdp, await backPoint(page));
            await expect(page).toHaveURL(/\/series$/);
        } finally {
            await closeElectronApp(app);
        }
    });

    // Hugo, 29 Nov 2026 at 17:26 (Direct, a channel that does not load): « je
    // clique sur un chaine et que je vois l'erreur et que je fais retour que
    // le triangle apparait ». While the error showed, « précédent » did
    // nothing: video.js drew it in a `role="dialog"`, which the Back
    // gestures took for an open popup. HTML5, the one inline player since
    // C318 c, and the `refuse` portal (a 407 without a byte, nobody on the
    // account): with its diagnostic on screen, each « précédent » gives Direct
    // its grid back, the channel's tile marked ⚠.
    test("a channel that will not load: « précédent » leaves the player's error for the grid, its tile marked", async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const error = page.getByTestId('playback-diagnostic-banner');
        const marks = page.getByTestId('channel-tile-muted');
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            const cdp = await app.electronApp.context().newCDPSession(page);
            await configureLiveFormat(page, 'html5', 'ts');
            await addXtreamPortal(page, {
                username: 'refuse',
                password: 'refuse',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-live').click();

            // The mouse's Back button, the error on screen.
            await playFirstChannel(page);
            await expect(error).toBeVisible({ timeout: 60_000 });
            // C201 a (Hugo, 29 Nov 2026 at 18:05: « je veux pas qu'il
            // apparaisse après le retour […] qu'il apparaisse direct »): the
            // channel's row in the list beside the player carries the ⚠
            // during the error, before any « précédent ».
            const listMark = page
                .locator('app-portal-channels-list')
                .getByTestId('channel-list-muted');
            await expect(listMark).toHaveCount(1, { timeout: 30_000 });
            await expect(listMark).toBeVisible();
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: test.info().outputPath('direct-erreur-avant.png'),
            });
            await pressMouseBack(cdp, await backPoint(page));
            await expectDirectGrid(page);
            await expect(marks).toHaveCount(1, { timeout: 30_000 });
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: test.info().outputPath('direct-erreur-precedent.png'),
            });

            // Alt+←, the same step.
            await playFirstChannel(page);
            await expect(error).toBeVisible({ timeout: 60_000 });
            await page.keyboard.press(backChord);
            await expectDirectGrid(page);
            await expect(marks).toHaveCount(1);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('Accueil → Comptes, then « précédent »: Accueil again', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            const cdp = await app.electronApp.context().newCDPSession(page);
            await addXtreamPortal(page, {
                username: 'enregistre',
                password: 'enregistre',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-home').click();
            await expect(page).toHaveURL(/\/workspace\/dashboard/);
            await openAccounts(page);
            await expect(pill(page)).toHaveCount(0);

            await pressMouseBack(cdp, await backPoint(page));
            await expect(page).toHaveURL(/\/workspace\/dashboard/);
            await settle(page);
            await expect(page).toHaveURL(/\/workspace\/dashboard/);

            await openAccounts(page);
            await page.keyboard.press(backChord);
            await expect(page).toHaveURL(/\/workspace\/dashboard/);
        } finally {
            await closeElectronApp(app);
        }
    });
});
