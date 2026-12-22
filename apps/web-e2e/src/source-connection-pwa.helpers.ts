import type { APIRequestContext, Page } from '@playwright/test';
import { expect } from './fixtures';
import { STORAGE_BACKEND_URL } from './server-storage-pwa.helpers';
import { openSources } from './sources-pwa.helpers';

/** Another tab disconnects while this one still looks for the server. */
export async function verifyNewerDisconnect(page: Page): Promise<void> {
    let offline = true;
    await page.route(`${STORAGE_BACKEND_URL}/v1/instance`, (route) =>
        offline ? route.abort('connectionfailed') : route.continue()
    );
    await page.goto('/workspace/sources');
    const status = page.locator('[data-test-id="source-sync-status"]');
    await expect(status).toContainText('Server unavailable');
    const sibling = await page.context().newPage();
    await sibling.route('**/__preferences__', (route) =>
        route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html>',
        })
    );
    await sibling.goto('/__preferences__');
    await sibling.evaluate(() => {
        localStorage.removeItem('iptvnator:source-server');
        localStorage.setItem('iptvnator:source-server-disabled', '1');
    });
    offline = false;
    await page.bringToFront();
    await status
        .getByRole('button', {
            name: 'Retry connection',
            exact: true,
        })
        .click();
    await expect(status).toHaveCount(0);
    // read once: the banner gone, the choice is made
    expect(
        await page.evaluate(() =>
            localStorage.getItem('iptvnator:source-server')
        )
    ).toBeNull();
    // read once: the same moment
    expect(
        await page.evaluate(() =>
            localStorage.getItem('iptvnator:source-server-disabled')
        )
    ).toBe('1');
    // Connected again, for the part that follows.
    await sibling.close();
    await page.evaluate(() =>
        localStorage.removeItem('iptvnator:source-server-disabled')
    );
}

/** The saved code of the former server never goes to its replacement. */
export async function verifyReplacedConnection(
    page: Page,
    request: APIRequestContext
): Promise<void> {
    await openSources(page);
    const original = await (
        await request.get(`${STORAGE_BACKEND_URL}/v1/instance`)
    ).json();
    const replacement = {
        apiUrl: STORAGE_BACKEND_URL,
        instanceId: 'replacement-token-owner',
    };
    await page.evaluate(
        ({ apiUrl, originalId, replacement }) => {
            sessionStorage.setItem(
                `iptvnator:server-token:${JSON.stringify([apiUrl, originalId])}`,
                'old-instance-secret'
            );
            // Another tab changes shared selection without changing this tab's session storage.
            localStorage.setItem(
                'iptvnator:source-server',
                JSON.stringify(replacement)
            );
        },
        {
            apiUrl: STORAGE_BACKEND_URL,
            originalId: original.instanceId,
            replacement,
        }
    );
    await page.route(`${STORAGE_BACKEND_URL}/v1/instance`, (route) =>
        route.fulfill({
            json: {
                ...original,
                instanceId: replacement.instanceId,
            },
        })
    );
    const credentials: Array<string | undefined> = [];
    const revisions: Array<string | undefined> = [];
    await page.route(`${STORAGE_BACKEND_URL}/v1/sources`, (route) => {
        if (route.request().method() !== 'GET') return route.continue();
        const authorization = route.request().headers()['authorization'];
        credentials.push(authorization);
        const revision = route.request().headers()['if-none-match'];
        revisions.push(revision);
        const accepted = authorization === 'Bearer new-instance-token';
        const unchanged = accepted && revision === '"replacement-library"';
        return route.fulfill({
            status: unchanged ? 304 : accepted ? 200 : 401,
            headers: {
                'Access-Control-Allow-Origin': new URL(page.url()).origin,
                'Access-Control-Expose-Headers': 'ETag',
                ETag: '"replacement-library"',
            },
            ...(unchanged
                ? {}
                : {
                      json: accepted
                          ? { entries: [] }
                          : { code: 'unauthorized' },
                  }),
        });
    });
    await page.reload();
    // 3R-TEL-CODE6 (Hugo, 1 Dec 2026 at 14:57): refused at the first
    // answer, the page goes by itself to the code field, taken.
    await expect(page).toHaveURL(/\/workspace\/settings\/server$/);
    const code = page.locator('[data-test-id="source-server-token"]');
    await expect(code).toBeFocused();
    const status = page.locator('[data-test-id="source-sync-status"]');
    const settings = status.getByRole('link', {
        name: 'Open server settings',
    });
    await expect(settings).toBeVisible();
    await expect(status.locator('input')).toHaveCount(0);
    expect(credentials).toEqual([undefined]);
    // The banner's link stays, and keeps the page on the code field.
    await settings.click();
    await code.fill('new-instance-token');
    await page.locator('[data-test-id="source-server-connect"]').click();
    await expect(status).toHaveCount(0);
    // The code taken: back to the page it was sent from.
    await expect(page).toHaveURL(/\/workspace\/sources$/);
    await page.goto('/workspace/settings/server');
    await page.locator('[data-test-id="source-server-refresh"]').click();
    await expect.poll(() => revisions).toContain('"replacement-library"');
    expect(credentials.slice(1)).not.toHaveLength(0);
    expect(
        credentials
            .slice(1)
            .every((value) => value === 'Bearer new-instance-token')
    ).toBe(true);
}
