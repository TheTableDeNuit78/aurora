import type { Page } from '@playwright/test';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    xtreamMockServer,
} from './electron-test-fixtures';
import {
    expectRendererReloadedOnRoute,
    reloadFromRenderer,
} from './renderer-reload.support';
import { showM3uPlaylists } from './workspace-bar.helpers';

/**
 * 3B-BIENVENUE-MAQUETTE (C270 idée 3, C331 b, C332 a, C343 1b + 2a): with no
 * account, the first screen is the welcome of the maquette « La vérification
 * qui parle » and the bar greys what an account brings. The checks speak
 * while the address and the access are typed; « Se connecter » adds the
 * account and the usual dashboard and bar come back.
 */
const byId = (page: Page, id: string) => page.locator(`[data-test-id="${id}"]`);

const CHECK_TIMEOUT = { timeout: 20_000 };

test('with no account, the welcome checks an M3U list address, then an Xtream access as it is typed, and adds each', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(240_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        const id = (name: string) => byId(page, name);

        // The empty profile: the welcome, the bar greyed and cut down.
        await expect(id('welcome-account')).toBeVisible({ timeout: 30_000 });
        await expect(id('bar-tab-movies')).toHaveAttribute(
            'aria-disabled',
            'true'
        );
        await expect(id('bar-tab-favorites')).toHaveCount(0);
        await expect(id('bar-tab-accounts')).toHaveCount(0);
        // Two kinds to choose from once M3U shows (#3309), kept at a reload.
        await showM3uPlaylists(page);
        await expect(id('welcome-kind-xtream')).toHaveAttribute(
            'aria-pressed',
            'true'
        );

        // The M3U list.
        await id('welcome-kind-m3u').click();
        await expect(id('welcome-kind-m3u')).toHaveAttribute(
            'aria-pressed',
            'true'
        );

        // The list answers, and it is an M3U list.
        await id('welcome-m3u-url').fill(`${xtreamMockServer}/playlist.m3u`);
        await expect(id('welcome-check-list')).toHaveAttribute(
            'data-state',
            'ok',
            CHECK_TIMEOUT
        );
        await expect(id('welcome-check-m3u')).toHaveAttribute(
            'data-state',
            'ok',
            CHECK_TIMEOUT
        );
        await expect(id('welcome-error')).toHaveCount(0);

        // « Se connecter »: the list is added, the bar is the usual one.
        await id('welcome-m3u-connect').click();
        await expect(id('welcome-account')).toHaveCount(0, {
            timeout: 60_000,
        });
        await expect(id('bar-tab-home')).not.toHaveAttribute(
            'aria-disabled',
            'true'
        );
        await expect(id('bar-tab-favorites')).toHaveCount(1, CHECK_TIMEOUT);
        await expect(id('bar-tab-accounts')).toHaveCount(1);

        // The list leaves the database and the page loads anew: no account
        // again, so the welcome.
        await page.evaluate(async () => {
            for (const row of await window.electron.dbGetAppPlaylists()) {
                await window.electron.dbDeletePlaylist(row._id);
            }
        });
        await reloadFromRenderer(app);
        await expectRendererReloadedOnRoute(page, /\/workspace\//);
        await expect(id('welcome-account')).toBeVisible({ timeout: 30_000 });
        await expect(id('welcome-kind-xtream')).toHaveAttribute(
            'aria-pressed',
            'true'
        );

        // The address alone: the server answers.
        await id('welcome-server').fill(xtreamMockServer);
        await expect(id('welcome-check-server')).toHaveAttribute(
            'data-state',
            'ok',
            CHECK_TIMEOUT
        );

        // A refused access: said on its line and under the card.
        await id('welcome-username').fill('inactive');
        await id('welcome-password').fill('inactive');
        await expect(id('welcome-check-access')).toHaveAttribute(
            'data-state',
            'fail',
            CHECK_TIMEOUT
        );
        await expect(id('welcome-error')).toBeVisible();

        // The right access: accepted, the subscription read.
        await id('welcome-username').fill('user1');
        await id('welcome-password').fill('pass1');
        await expect(id('welcome-check-access')).toHaveAttribute(
            'data-state',
            'ok',
            CHECK_TIMEOUT
        );
        await expect(id('welcome-check-subscription')).toHaveAttribute(
            'data-state',
            'ok',
            CHECK_TIMEOUT
        );
        await expect(id('welcome-error')).toHaveCount(0);

        // « Se connecter »: the dashboard of an account, the usual bar.
        await id('welcome-connect').click();
        await expect(id('dashboard-page')).toBeVisible(CHECK_TIMEOUT);
        // C353 a: the Accueil stays (no jump to Films once the account is written).
        await page.waitForTimeout(3000);
        await expect(id('dashboard-page')).toBeVisible();
        await expect(page).toHaveURL(/\/workspace\/dashboard/);
        await expect(id('welcome-account')).toHaveCount(0, CHECK_TIMEOUT);
        await expect(id('bar-tab-movies')).toHaveCount(1, CHECK_TIMEOUT);
        await expect(id('bar-tab-movies')).not.toHaveAttribute(
            'aria-disabled',
            'true'
        );
        await expect(id('bar-tab-movies')).toHaveAttribute('href', /vod/);
        await expect(id('bar-tab-accounts')).toHaveCount(1);
    } finally {
        await closeElectronApp(app);
    }
});
