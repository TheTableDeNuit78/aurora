import type { Locator } from '@playwright/test';
import { setSwitch } from './e2e-helpers';
import { expect as baseExpect, test } from './fixtures';
import { selectUiLanguage } from './ui-consistency.fixture';

const server = 'http://127.0.0.1:49990';
const token = 'synthetic-setup-token';

// Every reload here, and every « Connect » that moves the library to the
// server (the app restarts on it), passes the cold « Preparing your
// library » start again: 7.1 to 7.3 s with eight workers on a cold dev
// server (20 Nov 2026), past the default 5 s — two tests failed so under
// load and passed alone. So the whole file waits as long as its beforeEach,
// and a test, which can restart the app several times, gets 90 s.
const expect = baseExpect.configure({ timeout: 20_000 });
test.describe.configure({ timeout: 180_000 });

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

test.beforeEach(async ({ page }) => {
    await page.route(/^https:\/\//, (route) => route.abort());
    await page.goto('/workspace/settings/server');
    // The first page of every test: with eight workers starting together on a
    // cold dev server, « Preparing your library » left 7.1 to 7.3 s after the
    // goto began and the field came 5 ms later — past the default 5 s, so all
    // eight failed in parallel and passed in series (20 Nov 2026). Same wait
    // as m3u-movie-details.e2e.ts for the same cold settings page.
    await expect(page.getByTestId('source-server-url')).toBeVisible({
        timeout: 20_000,
    });
});

// C531 A (Hugo #2347, 16 Dec 2026: « À propos de la synchronisation par
// serveur : sup »): IPTVnator's « About server sync » box and the links to its
// GitHub (its docker README) are gone; the page links nowhere outside.
test('@settings @ui @pwa a device on its own library: its connection, the address checked, a wait and a failure, a server kept then forgotten', async ({
    page,
}, testInfo) => {
    await expect(
        page.getByRole('heading', { name: 'Connection on this device' })
    ).toBeVisible();
    await expect(
        page.getByRole('heading', { name: 'Server on this computer' })
    ).toHaveCount(0);
    await expect(
        page.getByRole('button', { name: 'Start server' })
    ).toHaveCount(0);
    await expect(
        page.getByRole('button', { name: 'About server sync' })
    ).toHaveCount(0);
    await expect(page.getByTestId('source-server-help')).toHaveCount(0);
    await expect(page.locator('app-settings-server-section a')).toHaveCount(0);

    await test.step('the address is checked inline, without losing the token', async () => {
        const address = page.getByTestId('source-server-url');
        await page.getByTestId('source-server-token').fill(token);
        await address.fill('nas');
        await page.getByTestId('source-server-connect').click();
        await expect(address).toHaveAttribute('aria-invalid', 'true');
        await expect(page.locator('#server mat-error')).toContainText(
            'http://'
        );
        await expect(page.getByTestId('source-server-token')).toHaveValue(
            token
        );
        await expect(page.getByTestId('source-server-message')).toBeEmpty();
        await address.fill(server);
        await address.press('Tab');
        await expect(address).toHaveAttribute('aria-invalid', 'false');
    });

    await test.step('waiting is announced, and the inputs stay for a retry after a failure', async () => {
        let release!: () => void;
        const wait = new Promise<void>((resolve) => {
            release = resolve;
        });
        await page.route(`${server}/api/v1/instance`, async (route) => {
            await wait;
            await route.abort('connectionrefused');
        });
        const address = page.getByTestId('source-server-url');
        const secret = page.getByTestId('source-server-token');
        await address.fill(server);
        await secret.fill(token);
        const connect = page.getByTestId('source-server-connect');
        await connect.click();
        await expect(connect).toBeDisabled();
        await expect(connect).toContainText('Connecting');
        await expect(page.getByTestId('source-server-message')).toContainText(
            'Connecting'
        );
        await expect(address).toHaveAttribute('readonly', '');
        await expect(secret).toHaveAttribute('readonly', '');
        release();
        await expect(page.getByTestId('source-server-message')).toContainText(
            'Check the server address'
        );
        await expect(address).toHaveValue(server);
        await expect(secret).toHaveValue(token);
        await expect(connect).toBeEnabled();
        await expect(address).not.toHaveAttribute('readonly', '');
    });

    await test.step('it reconnects after a reload and can forget the server', async () => {
        let instanceId = 'setup-fixture';
        const authorizedRequests: string[] = [];
        await page.route(`${server}/api/v1/**`, async (route) => {
            const request = route.request();
            const headers = {
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Allow-Headers':
                    'Authorization, X-IPTVnator-Instance-Id',
            };
            if (request.method() === 'OPTIONS') {
                await route.fulfill({ status: 204, headers });
            } else if (request.url().endsWith('/instance')) {
                await route.fulfill({
                    json: {
                        service: 'iptvnator',
                        apiVersion: 1,
                        storage: 'server',
                        instanceId,
                        auth: 'token',
                        capabilities: ['sources-v1'],
                    },
                    headers,
                });
            } else {
                const authorized =
                    request.headers()['authorization'] === `Bearer ${token}`;
                if (authorized) authorizedRequests.push(instanceId);
                await route.fulfill({
                    status: authorized ? 200 : 401,
                    json: { entries: [] },
                    headers: { ...headers, ETag: '"setup"' },
                });
            }
        });
        await page.getByTestId('source-server-url').fill(server);
        const secret = page.getByTestId('source-server-token');
        await secret.fill('wrong-token');
        await page.getByTestId('source-server-connect').click();
        await expect(page.getByTestId('source-server-message')).toContainText(
            "This code isn't the right one."
        );
        await expect(secret).toHaveValue('wrong-token');
        await secret.fill(token);
        await page.getByTestId('source-server-connect').click();
        await expect(page.getByTestId('source-server-state')).toHaveText(
            'Connected'
        );
        await expect(secret).toHaveValue('');
        await expect(page.getByTestId('source-server-url')).toHaveValue(
            `${server}/api`
        );
        await expect(page.getByTestId('source-server-connect')).toBeDisabled();
        await page.evaluate(() =>
            Reflect.set(window, '__connectionSession', 'kept')
        );
        await secret.fill(token);
        await page.getByTestId('source-server-connect').click();
        await expect(secret).toHaveValue('');
        await expect(page.getByTestId('source-server-connect')).toBeDisabled();
        expect(
            await page.evaluate(() =>
                Reflect.get(window, '__connectionSession')
            )
        ).toBe('kept');
        await page.getByTestId('source-server-refresh').click();
        expect(
            await page.evaluate(() =>
                Reflect.get(window, '__connectionSession')
            )
        ).toBe('kept');

        const disconnect = page.getByRole('button', {
            name: 'Disconnect',
            exact: true,
        });
        const reconnect = page.getByRole('button', {
            name: 'Reconnect',
            exact: true,
        });
        await disconnect.click();
        await expect(reconnect).toBeVisible();
        await page.reload();
        await expect(page.getByTestId('source-server-state')).toHaveCount(0);
        await expect(
            page.getByText('Local library', { exact: true })
        ).toBeVisible();
        await expect(page.getByTestId('source-server-url')).toHaveValue(
            `${server}/api`
        );
        await expect(secret).toHaveValue('');
        await expect(page.getByText('Saved access code')).toBeVisible();
        instanceId = 'replacement-fixture';
        await reconnect.click();
        await expect(page.getByTestId('source-server-message')).toContainText(
            'The server has changed.'
        );
        expect(authorizedRequests).not.toContain(instanceId);
        instanceId = 'setup-fixture';
        await reconnect.click();
        await expect(page.getByTestId('source-server-state')).toHaveText(
            'Connected'
        );

        await disconnect.click();
        await expect(reconnect).toBeVisible();
        await page
            .getByRole('button', { name: 'Forget server', exact: true })
            .click();
        await expect(page.getByTestId('source-server-url')).toBeFocused();
        await page.reload();
        await expect(reconnect).toHaveCount(0);
        await expect(page.getByTestId('source-server-url')).toHaveValue('');
        await page.getByTestId('source-server-url').fill(server);
        await page.getByTestId('source-server-connect').click();
        await expect(page.getByTestId('source-server-message')).toContainText(
            "This code isn't the right one."
        );
    });

    await test.step('the server page fits Aurora and a narrow translated view', async () => {
        await page.evaluate(
            ({ apiUrl, token }) => {
                const instanceId = 'saved-settings-fixture';
                localStorage.setItem(
                    'iptvnator:source-server-disabled',
                    JSON.stringify({ apiUrl, instanceId })
                );
                sessionStorage.setItem(
                    `iptvnator:server-token:${JSON.stringify([apiUrl, instanceId])}`,
                    token
                );
            },
            { apiUrl: `${server}/api`, token }
        );
        await page.reload();
        await expect(
            page.getByRole('button', { name: 'Reconnect', exact: true })
        ).toBeVisible();
        await page.screenshot({
            path: testInfo.outputPath('server-aurora.png'),
        });
        await selectUiLanguage(page, 'fr');
        await page.goto('/workspace/settings/server');
        await page.setViewportSize({ width: 390, height: 844 });
        await expect(
            page.getByRole('heading', { name: 'Connexion de cet appareil' })
        ).toBeVisible();
        await expect(page.getByTestId('source-server-url')).toBeVisible();
        await expect(
            page.getByTestId('source-server-connect')
        ).toBeInViewport();
        expect(
            await page.evaluate(() => document.documentElement.scrollWidth)
        ).toBeLessThanOrEqual(390);
        await page.screenshot({
            path: testInfo.outputPath('server-mobile-fr.png'),
        });
    });
});

test('@settings @ui a connected device: the kit buttons, an empty import, activity on, then a disable cut short and retried', async ({
    page,
}, testInfo) => {
    await page.route(`${server}/api/v1/**`, async (route) => {
        const headers = {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': 'Authorization',
            ETag: '"disable-fixture"',
        };
        await route.fulfill({
            status: route.request().method() === 'OPTIONS' ? 204 : 200,
            headers,
            json: route.request().url().endsWith('/instance')
                ? {
                      service: 'iptvnator',
                      apiVersion: 1,
                      storage: 'server',
                      instanceId: 'disable-fixture',
                      auth: 'none',
                      capabilities: ['sources-v1', 'activity-v1'],
                  }
                : { entries: [] },
        });
    });
    await page.addInitScript(() => {
        Reflect.set(window, '__activityDisableBlocked', true);
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
            if (
                key.endsWith(':activity-consent-v1') &&
                JSON.parse(value).enabled === false &&
                Reflect.get(window, '__activityDisableBlocked')
            )
                throw new DOMException(
                    'Synthetic storage failure',
                    'QuotaExceededError'
                );
            set.call(this, key, value);
        };
    });
    // The app restarts on the server: the script above runs from there.
    await page.getByTestId('source-server-url').fill(server);
    await page.getByTestId('source-server-connect').click();
    await expect(page.getByTestId('source-server-state')).toHaveText(
        'Connected'
    );

    await test.step('its actions use the kit primary, secondary and destructive roles', async () => {
        const section = page.locator('#server');
        const connect = section.getByRole('button', {
            name: 'Connected',
            exact: true,
        });
        const check = section.getByRole('button', {
            name: 'Check connection',
            exact: true,
        });
        const importSources = section.getByRole('button', {
            name: 'Import local sources',
            exact: true,
        });
        const disconnect = section.getByRole('button', {
            name: 'Disconnect',
            exact: true,
        });
        await expect(connect).toBeDisabled();
        await expect(connect).toHaveCSS('opacity', '0.4');
        await expect(connect).toHaveClass(/settings-primary-button/);
        await expect(disconnect).toHaveClass(/app-destructive-button/);
        for (const button of [connect, check, importSources, disconnect]) {
            await expect(button).toHaveCSS('height', '40px');
            await expect(button).toHaveCSS('border-top-left-radius', '10px');
            await expect(button).toHaveCSS('border-top-style', 'none');
        }

        const background = (button: Locator) =>
            button.evaluate(
                (element) => getComputedStyle(element).backgroundColor
            );
        const secondary = await background(check);
        await expect(importSources).toHaveCSS('background-color', secondary);
        await expect(connect).not.toHaveCSS('background-color', secondary);
        await expect(disconnect).not.toHaveCSS('background-color', secondary);

        await check.press('Tab');
        await expect(importSources).toBeFocused();
        await check.press('Enter');
        await expect(check).toBeEnabled();
    });

    await test.step('an import with nothing to take says so', async () => {
        await page.getByTestId('source-server-import').click();
        const emptyPreview = page.getByTestId('source-server-import-preview');
        await expect(page.getByTestId('source-server-import-empty')).toHaveText(
            'There are no sources in your original local library to import.'
        );
        await expect(emptyPreview.locator('ul')).toHaveCount(0);
        await expect(
            page.getByTestId('source-server-import-confirm')
        ).toHaveCount(0);
        expect((await emptyPreview.boundingBox())!.height).toBeLessThan(110);
        await emptyPreview.screenshot({
            path: testInfo.outputPath('import-empty-aurora.png'),
        });
        await page.getByTestId('source-server-import-close').click();
        await expect(emptyPreview).toHaveCount(0);
    });

    const checkbox = page
        .getByTestId('activity-sync-enabled')
        .getByRole('switch');
    await setSwitch(checkbox, true);
    await expect(page.getByTestId('activity-sync-state')).toHaveText(
        'Activity is synchronized'
    );
    await test.step('activity on: its status, its place under the connection', async () => {
        const connection = await page.locator('#server').boundingBox();
        const activity = await page
            .getByTestId('activity-sync-settings')
            .boundingBox();
        expect(
            activity!.y - (connection!.y + connection!.height)
        ).toBeGreaterThanOrEqual(28);
        await expect(
            page.locator('#server .sync-status--success')
        ).toBeVisible();
        expect(
            await page.locator('#server time').getAttribute('datetime')
        ).toMatch(/^\d{4}-\d{2}-\d{2}T/);
        await page.screenshot({
            path: testInfo.outputPath('connected-aurora.png'),
            fullPage: true,
        });
    });

    await checkbox.click();
    await expect(checkbox).toBeChecked();
    const status = page.getByTestId('activity-sync-state');
    await expect(status).toHaveText(
        'Saving activity locally. Synchronization is paused.'
    );
    await expect(page.getByTestId('activity-import-preview')).toBeDisabled();
    await expect(page.getByTestId('activity-sync-refresh')).toBeEnabled();
    await page.getByTestId('activity-sync-settings').screenshot({
        path: testInfo.outputPath('disable-paused-aurora.png'),
    });

    // A connected page bootstraps only after its lazy sync runtime arrives;
    // holding that chunk makes the next start end after `load`, every time.
    // It is told by a pattern only source-sync-runtime.ts holds, which a
    // production build keeps as written: there, the name of its function sits
    // in the main script too.
    let held = false;
    await page.route('**/*.js', async (route) => {
        const response = await route.fetch();
        const body = await response.text();
        if (body.includes('(?:playlists|xtreams|stalker)')) {
            held = true;
            await new Promise((resolve) => setTimeout(resolve, 1500));
        }
        await route.fulfill({ response, body });
    });
    // Aurora ships English and French only (Hugo, 16 nov. 2026).
    for (const language of ['fr'] as const) {
        // selectUiLanguage decides by the form, not by the static <html lang>:
        // this start ends after `load`.
        await selectUiLanguage(page, language);
        expect(held).toBe(true);
        await page.unroute('**/*.js');
        await page.goto('/workspace/settings/server');
        await page.setViewportSize({ width: 390, height: 844 });
        await status.scrollIntoViewIfNeeded();
        await expect(checkbox).toBeChecked();
        await expect(
            page.getByTestId('activity-import-preview')
        ).toBeDisabled();
        expect(
            await page.evaluate(() => document.documentElement.scrollWidth)
        ).toBeLessThanOrEqual(390);
        await page.screenshot({
            path: testInfo.outputPath(`disable-paused-mobile-${language}.png`),
        });
    }
    await page.evaluate(() =>
        Reflect.set(window, '__activityDisableBlocked', false)
    );
    await page.getByTestId('activity-sync-refresh').click();
    await expect(checkbox).not.toBeChecked();

    await test.step('activity on again, on a phone in French', async () => {
        await setSwitch(checkbox, true);
        // Synchronized: the import is offered again.
        await expect(page.getByTestId('activity-import-preview')).toBeEnabled();
        await page
            .getByTestId('activity-sync-settings')
            .scrollIntoViewIfNeeded();
        await expect(
            page.getByTestId('activity-import-preview')
        ).toBeInViewport();
        expect(
            await page.evaluate(() => document.documentElement.scrollWidth)
        ).toBeLessThanOrEqual(390);
        await page.screenshot({
            path: testInfo.outputPath('connected-mobile-fr.png'),
            fullPage: true,
        });
    });
});
