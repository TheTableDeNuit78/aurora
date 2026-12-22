import { createServer, type ServerResponse } from 'node:http';
import type { Page } from '@playwright/test';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    showStalkerPortals,
    stalkerMockServer,
    test,
    untilNewAccountOpens,
} from './electron-test-fixtures';
import { openAddPlaylist, openBarTab } from './workspace-bar.helpers';

async function faultSource() {
    const pending: (() => void)[] = [];
    const state = {
        m3u: 'missing',
        holdDiscovery: false,
        failCategory: false,
        waiting: 0,
    };
    const hold = () =>
        new Promise<void>((resolve) => {
            state.waiting++;
            pending.push(resolve);
        });
    const server = createServer(async (req, res: ServerResponse) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        if (url.pathname === '/list.m3u') {
            if (state.m3u === 'missing') {
                res.writeHead(404);
                res.end();
                return;
            }
            if (state.m3u === 'pending') await hold();
            res.end(
                '#EXTM3U\n#EXTINF:-1,Audit channel\nhttp://fixture.invalid/stream.m3u8\n'
            );
            return;
        }
        if (
            state.holdDiscovery &&
            url.searchParams.get('action') === 'get_genres'
        )
            await hold();
        if (
            state.failCategory &&
            url.searchParams.get('action') === 'get_ordered_list'
        ) {
            res.writeHead(503);
            res.end('Synthetic unavailable source');
            return;
        }
        const response = await fetch(stalkerMockServer + req.url, {
            headers: {
                ...Object.fromEntries(
                    Object.entries(req.headers).flatMap(([key, value]) =>
                        typeof value === 'string' ? [[key, value]] : []
                    )
                ),
                host: new URL(stalkerMockServer).host,
            },
        });
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const address = server.address();
    if (!address || typeof address === 'string')
        throw new Error('Missing fixture port');
    return {
        state,
        origin: `http://localhost:${address.port}`,
        release: () => {
            pending.splice(0).forEach((resolve) => resolve());
        },
        close: async () => {
            server.closeAllConnections();
            await new Promise<void>((resolve) => server.close(() => resolve()));
        },
    };
}

async function openForm(page: Page, method: RegExp) {
    await openAddPlaylist(page);
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: method }).click();
    return dialog;
}

test('M3U URL without an optional title keeps its URL-derived name; an M3U error keeps input, pending submit is single-flight, Cancel retires late IPC; Stalker Cancel retires discovery, category Retry preserves the selection', async ({
    dataDir,
}, testInfo) => {
    test.setTimeout(120_000);
    const source = await faultSource();
    source.state.m3u = 'ok';
    const launched = await launchElectronApp(dataDir);
    const page = launched.mainWindow;
    try {
        let dialog = await openForm(page, /M3U URL/);
        await dialog
            .getByRole('textbox', { name: /Playlist URL/ })
            .fill(source.origin + '/list.m3u');
        await untilNewAccountOpens(page, () =>
            dialog
                .getByRole('button', { name: 'Add playlist', exact: true })
                .click()
        );
        await expect(dialog).toBeHidden();
        await openBarTab(page, 'Sources');
        await expect(page.locator('app-source-row')).toHaveCount(1);
        // Its name alone: the row also shows the address, which says it too.
        await expect(
            page.locator('app-source-row .source-row__name')
        ).toHaveText('list.m3u');

        // The list missing, then slow and cancelled, then there.
        source.state.m3u = 'missing';
        dialog = await openForm(page, /M3U URL/);
        await dialog
            .getByRole('textbox', { name: /Playlist URL/ })
            .fill(source.origin + '/list.m3u?again');
        await dialog
            .getByRole('textbox', { name: 'Playlist title' })
            .fill('Preserved draft');
        await dialog
            .getByRole('button', { name: 'Add playlist', exact: true })
            .click();
        await expect(dialog.getByRole('alert')).toContainText('404');
        await expect(
            dialog.getByRole('textbox', { name: 'Playlist title' })
        ).toHaveValue('Preserved draft');
        await page.screenshot({
            animations: 'disabled',
            path: testInfo.outputPath('m3u-error.png'),
        });
        source.state.m3u = 'pending';
        await dialog
            .getByRole('button', { name: 'Add playlist', exact: true })
            .click();
        await expect(dialog.getByRole('status')).toContainText(
            'Fetching playlist'
        );
        await expect(
            dialog.getByRole('button', { name: 'Add playlist', exact: true })
        ).toBeDisabled();
        await expect.poll(() => source.state.waiting).toBe(1);
        await page.screenshot({
            animations: 'disabled',
            path: testInfo.outputPath('m3u-pending-light.png'),
        });
        await dialog
            .getByRole('button', { name: 'Cancel', exact: true })
            .click();
        await expect(dialog).toBeHidden();
        source.state.m3u = 'ok';
        source.release();
        dialog = await openForm(page, /M3U URL/);
        await expect(
            dialog.getByRole('textbox', { name: 'Playlist title' })
        ).toHaveValue('');
        await dialog
            .getByRole('textbox', { name: /Playlist URL/ })
            .fill(source.origin + '/list.m3u?again');
        await dialog
            .getByRole('textbox', { name: 'Playlist title' })
            .fill('Committed once');
        await untilNewAccountOpens(page, () =>
            dialog
                .getByRole('button', { name: 'Add playlist', exact: true })
                .click()
        );
        await expect(dialog).toBeHidden();
        await openBarTab(page, 'Sources');
        // The first list and this one: the cancelled submit added nothing.
        const rows = page.locator('app-source-row');
        await expect(rows).toHaveCount(2);
        await expect(rows.filter({ hasText: 'Committed once' })).toHaveCount(1);
        await expect(rows.filter({ hasText: 'Preserved draft' })).toHaveCount(
            0
        );

        source.state.waiting = 0;
        source.state.holdDiscovery = true;
        // « Stalker portals » first: off by default (C546 D).
        await showStalkerPortals(page);
        dialog = await openForm(page, /Stalker portal/);
        const fill = async (title: string) => {
            await dialog.locator('#title').fill(title);
            await dialog
                .locator('#portalUrl')
                .fill(source.origin + '/portal.php');
            await dialog.locator('#macAddress').fill('00:1A:79:5E:40:31');
            await dialog
                .getByRole('button', { name: 'Add playlist', exact: true })
                .click();
        };
        await fill('Cancelled source');
        await expect.poll(() => source.state.waiting).toBe(1);
        await dialog
            .getByRole('button', { name: 'Cancel', exact: true })
            .click();
        await expect(dialog).toBeHidden();
        source.state.holdDiscovery = false;
        source.release();
        dialog = await openForm(page, /Stalker portal/);
        await fill('Recovery portal');
        await expect(dialog).toBeHidden();
        await expect(page.locator('.category-item').nth(2)).toBeVisible();
        source.state.failCategory = true;
        await page.locator('.category-item').nth(2).click();
        const error = page.locator('.catalog-load-error');
        await expect(error).toContainText('Could not load this category');
        // The error can show before the router has written the category
        // into the address (seen on 18 Dec 2026, the address still /vod):
        // the selection to keep is the category's address, so wait for it.
        await expect(page).toHaveURL(/\/vod\/[^/?#]+$/);
        const categoryUrl = page.url();
        await expect(page.getByText('No content in this category')).toHaveCount(
            0
        );
        await error.getByRole('button', { name: 'Retry', exact: true }).focus();
        await page.screenshot({
            animations: 'disabled',
            path: testInfo.outputPath('category-error.png'),
        });
        source.state.failCategory = false;
        await error
            .getByRole('button', { name: 'Retry', exact: true })
            .press('Enter');
        await expect(error).toBeHidden();
        await expect(
            page.locator('app-grid-list mat-card').first()
        ).toBeVisible();
        await expect(page).toHaveURL(categoryUrl);
        await openBarTab(page, 'Sources');
        // S2-6: an account is the poster, the other accounts its cards — so
        // the cancelled portal is neither, and only the recovered one stays.
        await expect(
            page.getByTestId('account-poster').locator('.poster__name')
        ).toContainText('Recovery portal');
        await expect(page.getByTestId('account-card')).toHaveCount(0);
    } finally {
        await closeElectronApp(launched);
        source.release();
        await source.close();
    }
});
