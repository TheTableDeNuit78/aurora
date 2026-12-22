import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
    configureMockProviderBackend,
    getRegisteredProviderUrl,
    interceptProviderTargetRegistration,
} from './provider-target-route';
import { openAddPlaylist } from './workspace-bar.helpers';

const providerUrl = 'https://panel.example:8443/base';
const playlistUrl = `${providerUrl}/get.php?username=demo&password=p%26ss&type=m3u_plus&output=ts`;

/**
 * The dialog, once its own focus move is done. Material moves focus to the
 * first tabbable control (the active method) after the open animation — a
 * 150 ms timer, then the next render — and its code loads on demand, so
 * under load that move can land in the middle of the test. A Space on a
 * <summary> only toggles on a keyup received where its keydown was: the
 * move in between and the disclosure stays as it was (the groupe-5 passage,
 * 14 Dec 2026, line 163). Keys and focus checks start after the move;
 * 15 s, as `sources-pwa.helpers.ts` waits for that code under load.
 */
async function openAddPlaylistSettled(page: Page): Promise<void> {
    await openAddPlaylist(page);
    await expect(page.getByRole('dialog').locator(':focus')).toHaveCount(1, {
        timeout: 15_000,
    });
}

// 3R-ENLEVER-TESTER-HTTPS-HTTP-F4 (Hugo, 18 Dec 2026): « Tester HTTPS et
// HTTP » left the form, so nothing asks the provider while the draft is typed.
// The two drafts differ by how the link writes the password: as typed, or
// percent-encoded.
for (const encoded of [false, true]) {
    test(`@web @m3u @xtream URL suggestion is optional and keeps the draft: encoded password=${encoded}`, async ({
        page,
    }) => {
        const password = encoded ? 'p&ss' : "sec'ret!";
        const sourceUrl = encoded
            ? playlistUrl
            : `${providerUrl}/get.php?username=demo&password=${password}`;
        await configureMockProviderBackend(page);
        const targets = await interceptProviderTargetRegistration(page);
        const requested: string[] = [];
        await page.route(
            '**/localhost:3000/connectivity-guard/reset',
            (route) => route.fulfill({ json: { reset: true } })
        );
        await page.route('**/localhost:3000/xtream**', async (route) => {
            const url = new URL(route.request().url());
            requested.push(getRegisteredProviderUrl(url, targets) ?? '');
            await route.fulfill({
                json: { payload: { user_info: { auth: 1, status: 'Active' } } },
            });
        });
        await page.goto('/');
        await openAddPlaylistSettled(page);
        const dialog = page.getByRole('dialog');
        const urlInput = dialog.locator('[formcontrolname="playlistUrl"]');
        await urlInput.fill(sourceUrl);
        await dialog
            .locator('[formcontrolname="playlistName"]')
            .fill('My provider');
        await dialog
            .locator('[data-test-id="url-advanced-settings"] > summary')
            .click();
        await dialog
            .locator('[formcontrolname="userAgent"]')
            .fill('VLC/3.0.21');
        await expect(
            dialog.getByText('Xtream may be available', { exact: true })
        ).toBeVisible();
        await expect(
            dialog.getByRole('button', { name: 'Add playlist', exact: true })
        ).toBeEnabled();
        expect(requested).toEqual([]);

        await dialog
            .getByRole('button', { name: 'Set up Xtream', exact: true })
            .click();
        await expect(dialog.locator('#title')).toHaveValue('My provider');
        await expect(dialog.locator('#title')).toBeFocused();
        await expect(dialog.locator('#serverUrl')).toHaveValue(providerUrl);
        await expect(dialog.locator('#username')).toHaveValue('demo');
        await expect(dialog.locator('#password')).toHaveValue(password);
        await expect(dialog.locator('#password')).toHaveAttribute(
            'type',
            'password'
        );
        await expect(
            dialog.locator(
                'app-xtream-code-import [formcontrolname="userAgent"]'
            )
        ).toHaveValue('VLC/3.0.21');
        await expect(
            dialog.locator('[data-test-id="xtream-advanced-settings"]')
        ).toHaveAttribute('open', '');
        // No connection test to click: only « Add playlist » and the way back.
        await expect(
            dialog.getByRole('button', { name: /HTTPS/i })
        ).toHaveCount(0);
        await expect(dialog.locator('#xtream-http-test-notice')).toHaveCount(0);
        await expect(
            dialog.locator('app-xtream-code-import [role="status"]')
        ).toHaveCount(0);
        expect(requested).toEqual([]);

        await dialog
            .getByRole('button', { name: 'Back to M3U link', exact: true })
            .click();
        await expect(urlInput).toBeFocused();
        await expect(urlInput).toHaveValue(sourceUrl);
        await expect(
            dialog.locator('[formcontrolname="playlistName"]')
        ).toHaveValue('My provider');
        await expect(
            dialog.locator('app-url-upload [formcontrolname="userAgent"]')
        ).toHaveValue('VLC/3.0.21');
        await expect(
            dialog.getByRole('button', { name: 'Add playlist', exact: true })
        ).toBeEnabled();

        await dialog
            .getByRole('button', { name: 'Clear', exact: true })
            .click();
        await expect(
            dialog.getByRole('button', { name: 'Set up Xtream', exact: true })
        ).toHaveCount(0);
        await expect(
            dialog.getByRole('button', { name: 'Add playlist', exact: true })
        ).toBeDisabled();
        expect(requested).toEqual([]);
    });
}

test('@web @m3u plain and tokenized playlist URLs stay on the M3U path', async ({
    page,
}) => {
    await page.goto('/');
    await openAddPlaylist(page);
    const dialog = page.getByRole('dialog');
    for (const url of [
        'https://lists.example/main.m3u',
        `${playlistUrl}&token=provider-specific`,
    ]) {
        await dialog.locator('[formcontrolname="playlistUrl"]').fill(url);
        await expect(
            dialog.getByRole('button', { name: 'Set up Xtream', exact: true })
        ).toHaveCount(0);
        await expect(
            dialog.getByRole('button', { name: 'Add playlist', exact: true })
        ).toBeEnabled();
    }
});

test('@web @m3u @xtream optional settings and server details are disclosed only when needed', async ({
    page,
}) => {
    await page.goto('/');
    await openAddPlaylistSettled(page);
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('.app-dialog__subtitle')).toHaveCount(0);
    const userAgent = dialog.locator(
        'app-url-upload [formcontrolname="userAgent"]'
    );
    await expect(userAgent).not.toBeVisible();
    await expect(dialog.locator('.url-server-info > summary')).toBeVisible();
    await expect(dialog.locator('.cors-note')).not.toBeVisible();
    await dialog.locator('.url-server-info > summary').press('Enter');
    await expect(dialog.locator('.cors-note')).toBeVisible();
    await expect(dialog.locator('.cors-note')).toContainText(
        'Only use a backend you trust'
    );
    await dialog
        .locator('[data-test-id="url-advanced-settings"] > summary')
        .press('Space');
    await expect(userAgent).toBeVisible();
    await dialog
        .locator('[data-test-id="url-advanced-settings"] > summary')
        .press('Space');
    await expect(userAgent).not.toBeVisible();
    await dialog.locator('[formcontrolname="playlistUrl"]').fill(playlistUrl);
    await dialog
        .getByRole('button', { name: 'Set up Xtream', exact: true })
        .click();
    await expect(
        dialog.locator('app-xtream-code-import [formcontrolname="userAgent"]')
    ).not.toBeVisible();
    // 3R-ENLEVER-TESTER-HTTPS-HTTP-F4: no notice about a test over plain HTTP.
    await expect(dialog.locator('#xtream-http-test-notice')).toHaveCount(0);
    await dialog
        .locator('[data-test-id="xtream-advanced-settings"] > summary')
        .press('Enter');
    await expect(
        dialog.locator('app-xtream-code-import [formcontrolname="userAgent"]')
    ).toBeVisible();
});
