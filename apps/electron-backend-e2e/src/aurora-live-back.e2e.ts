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
import { readVisibleSidebarCategories } from './sidebar-categories.e2e-support';
import {
    configureLiveFormat,
    expectLiveFormatPlaying,
} from './xtream-live-format.fixture';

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

/**
 * DEFAUT-LISTE-CHAINES-PERDUE-AU-RETOUR (24 Dec 2026): a channel plays at the
 * bottom of a long list, Direct is left while the mini plays it, then comes
 * back: its list stands where it was left. It came back empty by Accueil, at
 * its first channels by Films.
 *
 * DEFAUT-LISTE-AUTRE-CATEGORIE-AU-MILIEU (24 Dec 2026): then the other
 * category, chosen while that channel plays, opened at its end. It opens at
 * its top; the channel's own, beside the channel.
 *
 * DEFAUT-RECHERCHE-CHAINES-AU-MILIEU (25 Dec 2026): a search over that list
 * opened where the list stood, its first channels hidden above.
 */
async function listKeptThroughDetours(page: Page): Promise<void> {
    await addXtreamPortal(page, {
        name: 'Long list account',
        username: 'longue',
        password: 'longue',
    });
    await waitForXtreamWorkspaceReady(page);
    await page.getByTestId('bar-tab-live').click();
    await playFirstChannel(page);

    const list = page.locator('#live-channels');
    const last = list.getByTestId('channel-item').last();
    const top = () => list.evaluate((pane) => Math.round(pane.scrollTop));
    await list.evaluate((pane) => pane.scrollTo({ top: pane.scrollHeight }));
    await expect(last).toBeInViewport();
    const channel = await last.locator('.channel-name').innerText();
    await last.click();
    await expectLiveFormatPlaying(page, 'html5');
    await expect(last).toBeInViewport();
    const left = await top();
    expect(left).toBeGreaterThan(1_000);

    const mini = page.locator('[data-testid="mini-desktop"]');
    const enlarge = () => page.locator('[data-testid="mini-expand"]').click();
    for (const [by, away, back] of [
        ['accueil-agrandir', 'bar-tab-home', enlarge],
        [
            'accueil-onglet',
            'bar-tab-home',
            () => page.getByTestId('bar-tab-live').click(),
        ],
        ['films-agrandir', 'bar-tab-movies', enlarge],
    ] as const) {
        await page.getByTestId(away).click();
        await expect(mini).toBeVisible();
        await expect(list).toHaveCount(0);
        await back();
        await expect(mini).toHaveCount(0);
        await expect(list).toBeVisible();
        await settle(page);
        await page.screenshot({
            path: test.info().outputPath(`liste-chaines-${by}.png`),
        });
        expect(await top(), by).toBe(left);
        await expect(last, by).toBeInViewport();
        await expect(last.locator('.channel-name'), by).toHaveText(channel);
    }

    const category = (id: string) =>
        page.locator(
            `app-workspace-context-panel .category-item[data-category-id="${id}"]`
        );
    const [own, other] = (await readVisibleSidebarCategories(page)).filter(
        ({ id }) => /^\d+$/u.test(id)
    );
    await expect(category(own.id)).toHaveAttribute('aria-current', 'true');
    await category(other.id).click();
    await expect(category(other.id)).toHaveAttribute('aria-current', 'true');
    await settle(page);
    await page.screenshot({
        path: test.info().outputPath('liste-chaines-autre-categorie.png'),
    });
    expect(await top(), 'another category').toBe(0);
    await category(own.id).click();
    await expect(category(own.id)).toHaveAttribute('aria-current', 'true');
    await settle(page);
    await expect(last.locator('.channel-name')).toHaveText(channel);
    await expect(last).toBeInViewport();

    // Every channel's name ends in « TV »: the one that plays stays the last.
    const search = page.locator('.sidebar').getByTestId('catalog-list-search');
    await search.fill('tv');
    await settle(page);
    await page.screenshot({
        path: test.info().outputPath('liste-chaines-recherche.png'),
    });
    expect(await top(), 'a search').toBe(0);
    await search.fill('');
    await settle(page);
    await expect(last, 'the word gone').toBeInViewport();
}

test.describe('Aurora: « précédent » takes one step at a time (S2-3a)', () => {
    test("a channel playing in Direct: the first « précédent » gives the grid back, the next one goes to Séries; Accueil → Comptes, then « précédent »: Accueil again; a channel that will not load: « précédent » leaves the player's error for the grid; a long list of channels left and opened again: where it was left, another category and a search at their top", async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const error = page.getByTestId('playback-diagnostic-banner');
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
            // Idea 50: what it really sends, read on its picture, whatever
            // its name says; the channels never watched say nothing.
            const seen = /^\s*90p · 25 fps\s*$/;
            await expect(page.getByTestId('channel-seen-quality')).toHaveText(
                [seen],
                { timeout: 30_000 }
            );
            await page.screenshot({
                path: test.info().outputPath('direct-qualite-vue-liste.png'),
            });
            await pressMouseBack(cdp, await backPoint(page));
            await expectDirectGrid(page);
            await expect(page.getByTestId('channel-tile-seen')).toHaveText([
                seen,
            ]);
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: test.info().outputPath('direct-precedent-grille.png'),
            });
            await page.getByTestId('live-view-list').click();
            await expect(page.getByTestId('channel-row-seen')).toHaveText([
                seen,
            ]);
            await page.screenshot({
                path: test.info().outputPath('direct-qualite-vue-lignes.png'),
            });
            await page.getByTestId('live-view-grid').click();
            await expect(tiles(page).first()).toBeVisible();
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

            // Accueil → Comptes, then « précédent »: Accueil again.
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

            // Hugo, 29 Nov 2026 at 17:26 (Direct, a channel that does not
            // load): « je clique sur un chaine et que je vois l'erreur et que
            // je fais retour que le triangle apparait ». While the error
            // showed, « précédent » did nothing: video.js drew it in a
            // `role="dialog"`, which the Back gestures took for an open popup.
            // HTML5, the one inline player since C318 c, and the `refuse`
            // portal (a 407 without a byte, nobody on the account): with its
            // diagnostic on screen, each « précédent » gives Direct its grid
            // back. The triangle is gone since (Hugo, 18 Dec 2026 at 23:19:
            // « les triangles sur les affiches dans le direct et le sablier »).
            await addXtreamPortal(page, {
                name: 'Refusing account',
                username: 'refuse',
                password: 'refuse',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-live').click();

            // The mouse's Back button, the error on screen.
            await playFirstChannel(page);
            await expect(error).toBeVisible({ timeout: 60_000 });
            await pressMouseBack(cdp, await backPoint(page));
            await expectDirectGrid(page);
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: test.info().outputPath('direct-erreur-precedent.png'),
            });

            // Alt+←, the same step.
            await playFirstChannel(page);
            await expect(error).toBeVisible({ timeout: 60_000 });
            await page.keyboard.press(backChord);
            await expectDirectGrid(page);

            await listKeptThroughDetours(page);
        } finally {
            await closeElectronApp(app);
        }
    });
});
