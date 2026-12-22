import { expect, test } from './fixtures';
import { openAddPlaylist } from './workspace-bar.helpers';

// 3R-ENLEVER-TESTER-HTTPS-HTTP-F4 (Hugo, 18 Dec 2026): « Tester HTTPS et
// HTTP » left the add form. It tried the typed address, then the same one over
// plain HTTP, and wrote the one that answered into the form. An Xtream account
// is now typed without any connection test, and its address stays as typed.
test('@xtream the add form offers no connection test and sends none while typed', async ({
    page,
}) => {
    await page.goto('/');
    const requested: string[] = [];
    await page.route('**/localhost:3000/connectivity-guard/reset', (route) =>
        route.fulfill({ json: { reset: true } })
    );
    await page.route('**/localhost:3000/xtream**', async (route) => {
        requested.push(new URL(route.request().url()).search);
        await route.fulfill({
            json: { payload: { user_info: { auth: 1, status: 'Active' } } },
        });
    });
    await openAddPlaylist(page);
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: /Xtream credentials/i }).click();
    await dialog.locator('#title').fill('Synthetic account');
    await dialog
        .locator('#serverUrl')
        .fill('https://panel.example/base/get.php?type=m3u');
    await dialog.locator('#username').fill('user');
    await dialog.locator('#password').fill('pass');

    await expect(
        dialog.getByRole('button', { name: 'Add playlist', exact: true })
    ).toBeEnabled();
    await expect(dialog.getByRole('button', { name: /HTTPS/i })).toHaveCount(0);
    await expect(dialog.locator('#xtream-http-test-notice')).toHaveCount(0);
    await expect(
        dialog.locator('app-xtream-code-import [role="status"]')
    ).toHaveCount(0);
    await expect(dialog.locator('#serverUrl')).toHaveValue(
        'https://panel.example/base/get.php?type=m3u'
    );
    expect(requested).toEqual([]);
});
