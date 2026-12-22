import type { Locator } from '@playwright/test';
import { expect, test } from './pwa-mock.fixture';
import {
    addStalkerPortal,
    addXtreamPortal,
    interceptPwaProviderRequests,
    STALKER_PORTAL_URL,
} from './sources-pwa.helpers';
import {
    expectStalkerPortalAdded,
    openAddPlaylistWithStalker,
} from './stalker-portals.helpers';
import { openActiveSourceDetails } from './workspace-bar.helpers';

async function expectSecondary(
    button: Locator,
    radius = '10px',
    border = 'none'
) {
    await expect(button).toHaveCSS('border-top-left-radius', radius);
    await expect(button).toHaveCSS('border-top-style', border);
}

test('@ui @stalker @xtream Stalker additional fields survive import and editing; hidden channel lists come back; failed searches and catalogs are retried', async ({
    page,
    pwaMocks,
}, testInfo) => {
    test.setTimeout(120_000);
    await interceptPwaProviderRequests(page);
    await page.goto('/');

    await test.step('Stalker additional fields survive folding, import and editing', async () => {
        // « Stalker portals » switched on first when the dialog lacks it (C546 D).
        const dialog = await openAddPlaylistWithStalker(page);
        await dialog.getByRole('radio', { name: /^Stalker portal/ }).click();
        const form = dialog.locator('app-stalker-portal-import');
        const summary = form.locator('summary');
        await expect(form.locator('#serialNumber')).toBeHidden();
        await summary.press('Enter');
        await expect(form.locator('#serialNumber')).toBeVisible();
        await form.locator('#title').fill('UI identity fixture');
        await form.locator('#portalUrl').fill(STALKER_PORTAL_URL);
        await form.locator('#macAddress').fill('00:1A:79:5F:09:01');
        await form.locator('#serialNumber').fill('SN-UI');
        await form.locator('#deviceId1').fill('PINNED-UI-1');
        await form.locator('#deviceId2').fill('PINNED-UI-2');
        await form.locator('#signature1').fill('SIG-UI-1');
        await form.locator('#signature2').fill('SIG-UI-2');
        await form.locator('#username').fill('fixture-user');
        await form.locator('#password').fill('fixture-password');
        await summary.click();
        await expect(form.locator('#password')).toBeHidden();
        await dialog
            .getByRole('button', { name: 'Add playlist', exact: true })
            .click();
        await expectStalkerPortalAdded(dialog);

        // Its details, by « Edit » on its poster (« Sources »), since R3 took the
        // switcher (and its row menu) out of "More" and the command palette left
        // the app (3R-PALETTE-CTRL-K-SUPPRIMER-F1).
        await page.waitForURL(/\/workspace\/stalker\/[^/]+/);
        await openActiveSourceDetails(page);
        const edit = page.locator('app-playlist-info');
        await expect(edit.locator('details')).toHaveAttribute('open', '');
        await expect(
            edit.locator('[formControlName="stalkerSerialNumber"]')
        ).toHaveValue('SN-UI');
        await expect(
            edit.locator('[formControlName="stalkerDeviceId1"]')
        ).toHaveValue('PINNED-UI-1');
        await expect(
            edit.locator('[formControlName="stalkerDeviceId2"]')
        ).toHaveValue('PINNED-UI-2');
        await expect(
            edit.locator('[formControlName="stalkerSignature1"]')
        ).toHaveValue('SIG-UI-1');
        await expect(
            edit.locator('[formControlName="stalkerSignature2"]')
        ).toHaveValue('SIG-UI-2');
        await expect(edit.locator('[formControlName="username"]')).toHaveValue(
            'fixture-user'
        );
        await expect(edit.locator('[formControlName="password"]')).toHaveValue(
            'fixture-password'
        );
        await expect(
            edit.locator('[formControlName="password"]')
        ).toHaveAttribute('type', 'password');
        await edit.locator('summary').click();
        await edit
            .locator('[formControlName="title"]')
            .fill('UI identity renamed');
        await edit.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(edit).toBeHidden();
    });

    await addStalkerPortal(page, 'UI retries', pwaMocks);
    await test.step('Stalker hidden channel list offers a styled restore action', async () => {
        await page.getByRole('link', { name: 'Live TV', exact: true }).click();
        // The column turns to the live categories first: clicked before, the
        // second row was Movies' « Action » (20 Nov 2026, 1 run in 2).
        await expect(
            page.getByRole('heading', { name: 'Live Categories', exact: true })
        ).toBeVisible();
        // The first row is the overview; a category opens its channel list.
        await page
            .locator('app-workspace-context-panel .category-item')
            .nth(1)
            .click();
        await page
            .getByRole('button', { name: 'Hide channels list', exact: true })
            .click();
        const restore = page.locator('app-channel-list-hidden-state button');
        await expect(restore).toBeVisible();
        await page.screenshot({ path: testInfo.outputPath('hidden-list.png') });
        // The old app's « .btn »: a 1px line and 9px corners (C531 A).
        await expectSecondary(restore, '9px', 'solid');
        await restore.click();
        await expect(restore).toBeHidden();
    });

    await test.step('Stalker search and catalog retry actions keep recovery reachable', async () => {
        let failInitial = true;
        let failAppend = true;
        await page.route('**/localhost:3000/stalker**', async (route) => {
            const params = new URL(route.request().url()).searchParams;
            if (params.get('action') !== 'get_ordered_list')
                return route.fallback();
            const isSearch = params.get('search') === 'UI retries';
            const isCategory =
                params.get('category') !== '*' && !params.get('search');
            if (!isSearch && !isCategory) return route.fallback();
            const append = Number(params.get('p') ?? '1') > 1;
            if ((isSearch && failInitial) || (append && failAppend)) {
                return route.fulfill({
                    status: 503,
                    body: 'Fixture unavailable',
                });
            }
            return route.fulfill({
                json: {
                    payload: {
                        js: {
                            data: [
                                {
                                    id: append ? '99002' : '99001',
                                    name: append
                                        ? 'Recovered item'
                                        : 'UI result',
                                    category_id: '2001',
                                    cmd: '/fixture.mp4',
                                },
                            ],
                            total_items: 2,
                            max_page_items: 1,
                            cur_page: append ? 2 : 1,
                        },
                    },
                },
            });
        });
        // The portal's search, by its address: its door left « ⋯ » with R3
        // (Hugo, 29 Nov 2026 at 20:15), and C217 decides the next one.
        await expect(page).toHaveURL(/\/workspace\/stalker\/[^/?#]+/);
        const portal = /^(.*\/workspace\/stalker\/[^/?#]+)/.exec(
            page.url()
        )?.[1];
        await page.goto(`${portal}/search?q=UI%20retries`);
        const initialRetry = page.locator('.search-error button');
        await expect(initialRetry).toBeVisible();
        await page.screenshot({
            path: testInfo.outputPath('search-error.png'),
        });
        await expectSecondary(initialRetry);
        failInitial = false;
        await initialRetry.click();
        const appendRetry = page.locator('.search-append-error button');
        await expect(appendRetry).toBeVisible();
        await page.screenshot({
            path: testInfo.outputPath('search-append-error.png'),
        });
        await expectSecondary(appendRetry);
        failAppend = false;
        await appendRetry.click();
        await expect(
            page.getByText('Recovered item', { exact: true })
        ).toBeVisible();
        await expect(appendRetry).toBeHidden();

        failAppend = true;
        await page.getByRole('link', { name: 'Movies', exact: true }).click();
        await page
            .locator('app-workspace-context-panel .category-item')
            .nth(1)
            .click();
        const catalogRetry = page.locator('.grid-list__tail--error button');
        await expect(catalogRetry).toBeVisible();
        await page.screenshot({
            path: testInfo.outputPath('catalog-append-error.png'),
        });
        await expectSecondary(catalogRetry);
        failAppend = false;
        await catalogRetry.click();
        await expect(
            page.getByText('Recovered item', { exact: true })
        ).toBeVisible();
        await expect(catalogRetry).toBeHidden();
    });

    await test.step('Xtream hidden channel list offers a reachable restore action', async () => {
        await addXtreamPortal(page, 'UI hidden channels', pwaMocks);
        await page.getByRole('link', { name: 'Live TV', exact: true }).click();
        await expect(
            page.getByRole('heading', { name: 'Live Categories', exact: true })
        ).toBeVisible();
        await page
            .locator('app-workspace-context-panel .category-item')
            .first()
            .click();
        // C63 A: a category of Direct shows its tiles until a channel plays, so no
        // channel list (nor its hidden state) is there yet. The header's toggle
        // folds the panels, and Direct's floating handle brings them back; the
        // list's own hidden state and its style are tested on Stalker above.
        await expect(
            page.locator('#live-channel-tiles mat-card.grid-card--tile').first()
        ).toBeVisible();
        await page
            .getByRole('button', { name: 'Hide channels list', exact: true })
            .click();
        const restore = page.locator('.content-container > .sidebar-restore');
        await expect(restore).toBeVisible();
        await expect(restore).toHaveAccessibleName(
            'Show categories and channels'
        );
        // It takes its own clicks: nothing (the workspace bar) lies over it.
        expect(
            await restore.evaluate((element) => {
                const box = element.getBoundingClientRect();
                const hit = element.ownerDocument.elementFromPoint(
                    box.left + box.width / 2,
                    box.top + box.height / 2
                );
                return !!hit && element.contains(hit);
            })
        ).toBe(true);
        await page.screenshot({
            path: testInfo.outputPath('hidden-list-xtream.png'),
        });
        await restore.click();
        await expect(restore).toBeHidden();
        await expect(
            page.getByRole('button', {
                name: 'Hide channels list',
                exact: true,
            })
        ).toBeVisible();
    });
});
