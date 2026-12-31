import type { Locator, Page } from '@playwright/test';
import {
    closeElectronApp,
    defaultXtreamPassword,
    defaultXtreamUsername,
    expect,
    launchElectronApp,
    openSources,
    resetMockServers,
    restartElectronApp,
    test,
    xtreamMockServer,
} from './electron-test-fixtures';
import { showM3uPlaylists } from './workspace-bar.helpers';

/**
 * 3R-AJOUTER-COMPTE-NOTRE-ECRAN-F5 (Hugo, 19 Dec 2026 at 01:17: « Et ajouter
 * un compte? Pourquoi il faut le refaire? On n'avait pas créé un écran, nous? »):
 * « Ajouter un compte » of Comptes opens the welcome of the first launch, in a
 * box — its checks while typed, the account added, the box closed on the
 * Accueil. IPTVnator's dialog only comes for a Stalker portal or a file.
 */
const CHECK_TIMEOUT = { timeout: 20_000 };

async function laidOut(locator: Locator) {
    const box = await locator.boundingBox();
    if (!box) throw new Error('Not laid out.');
    return box;
}

type Veiled = Window & { veilByFrame?: number[] };

/**
 * How opaque the darkest veil is, in each image from now on. Read as the
 * image is about to be painted, when a resize is told: a
 * `requestAnimationFrame` of ours could run before the CDK's own, which
 * shows a new veil.
 */
async function watchVeil(page: Page) {
    await page.evaluate(() => {
        const seen: number[] = [];
        (window as Veiled).veilByFrame = seen;
        const probe = document.createElement('i');
        probe.style.cssText = 'position: fixed; top: -9px; height: 1px';
        document.body.append(probe);
        new ResizeObserver(() => {
            const veils = document.querySelectorAll(
                '.cdk-overlay-dark-backdrop'
            );
            seen.push(
                Math.max(
                    0,
                    ...[...veils].map((veil) =>
                        Number(getComputedStyle(veil).opacity)
                    )
                )
            );
        }).observe(probe);
        let images = 0;
        const next = () => {
            probe.style.width = `${1 + (++images % 2)}px`;
            requestAnimationFrame(next);
        };
        next();
    });
}

async function openAddAccount(page: Page) {
    await openSources(page);
    await page.getByTestId('account-add').click();
    const box = page.getByRole('dialog');
    await expect(box.getByTestId('welcome-account')).toBeVisible();
    return box;
}

test('Comptes: « Add an account » opens our own welcome in a box, adds the second account and lands on the Accueil', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    let app = await launchElectronApp(dataDir);
    try {
        await app.mainWindow.evaluate(
            async ({ serverUrl, username, password }) => {
                await window.electron.dbUpsertAppPlaylist({
                    _id: 'mine',
                    title: 'Mon abonnement',
                    count: 0,
                    importDate: '2026-01-01',
                    lastUsage: '2026-01-01',
                    autoRefresh: false,
                    serverUrl,
                    username,
                    password,
                });
            },
            {
                serverUrl: xtreamMockServer,
                username: defaultXtreamUsername,
                password: defaultXtreamPassword,
            }
        );
        app = await restartElectronApp(app, dataDir);
        const page = app.mainWindow;
        const id = (name: string) => page.getByTestId(name);

        // Its « M3U playlist » kind, further down, shows with this (#3309).
        await showM3uPlaylists(page);

        // Ours, under one title; IPTVnator's dialog is not there.
        const box = await openAddAccount(page);
        await expect(page.locator('app-add-playlist')).toHaveCount(0);
        await expect(box.getByRole('heading')).toHaveText(['Add an account']);
        // The form and its checks side by side, nothing cut on the side.
        const form = await laidOut(box.locator('.welcome-card'));
        const checks = await laidOut(box.locator('.welcome-account__checks'));
        expect(checks.x).toBeGreaterThanOrEqual(form.x + form.width);
        const body = box.locator('mat-dialog-content');
        expect(
            await body.evaluate((e) => e.scrollWidth - e.clientWidth)
        ).toBeLessThanOrEqual(0);
        await test.info().attach('ajouter-un-compte', {
            body: await page.screenshot(),
            contentType: 'image/png',
        });

        // A file closes ours and goes on in IPTVnator's dialog, under one
        // veil to the eye: the page never shows between the two.
        await id('welcome-kind-m3u').click();
        await watchVeil(page);
        await id('welcome-m3u-file').click();
        await expect(page.locator('app-add-playlist')).toBeVisible();
        await expect(id('welcome-account')).toHaveCount(0);
        await expect(page.locator('mat-dialog-container')).toHaveCount(1);
        const veilByFrame = await page.evaluate(
            () => (window as Veiled).veilByFrame ?? []
        );
        expect(veilByFrame.length).toBeGreaterThan(1);
        expect(Math.min(...veilByFrame)).toBeGreaterThan(0.9);
        await page.keyboard.press('Escape');
        await expect(page.locator('mat-dialog-container')).toHaveCount(0);

        // Escape closes ours, with nothing added.
        await openAddAccount(page);
        await page.keyboard.press('Escape');
        await expect(page.locator('mat-dialog-container')).toHaveCount(0);

        // The second account, checked while typed, then added.
        await openAddAccount(page);
        await id('welcome-server').fill(xtreamMockServer);
        await id('welcome-username').fill('marketing');
        await id('welcome-password').fill('marketing');
        await id('welcome-name').fill('Salon');
        await expect(id('welcome-check-access')).toHaveAttribute(
            'data-state',
            'ok',
            CHECK_TIMEOUT
        );
        await id('welcome-connect').click();
        await expect(page.locator('mat-dialog-container')).toHaveCount(0);
        await expect(page).toHaveURL(/\/workspace\/dashboard/u, CHECK_TIMEOUT);
        await expect(id('dashboard-page')).toBeVisible(CHECK_TIMEOUT);

        // Comptes has both: the one just added is open, the first is a card.
        await openSources(page);
        await expect(id('account-poster').locator('.poster__name')).toHaveText(
            'Salon',
            CHECK_TIMEOUT
        );
        await expect(id('account-card')).toHaveCount(1);
        await expect(id('account-card')).toContainText('Mon abonnement');
    } finally {
        await closeElectronApp(app);
    }
});
