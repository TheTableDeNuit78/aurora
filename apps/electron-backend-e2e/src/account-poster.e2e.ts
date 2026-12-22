import type { Page } from '@playwright/test';
import {
    closeElectronApp,
    defaultXtreamPassword,
    defaultXtreamUsername,
    expect,
    launchElectronApp,
    openSources,
    resetMockServers,
    restartElectronApp,
    sourceRowByTitle,
    test,
    xtreamMockServer,
} from './electron-test-fixtures';
import {
    openActiveAccount,
    openM3uPlaylists,
} from './support/open-active-account';

// T19 « Comptes », the mock-up Hugo validated on 17 Nov 2026 at 13:22
// (`notes/maquettes-validees/comptes.html`): on the Sources page, the open
// account as a poster, the other accounts as cards — and, since S2-6, nothing
// below: IPTVnator's list stays on « Playlists M3U ».

function card(page: Page, title: string) {
    return page
        .getByTestId('account-card')
        .filter({ has: page.locator('.card__name', { hasText: title }) });
}

/** From the foot of the timeline to the top of the boxes, in pixels. */
async function gapAboveBoxes(page: Page): Promise<number> {
    const timeline = await page.getByTestId('account-timeline').boundingBox();
    const boxes = await page.getByTestId('account-connections').boundingBox();
    if (!timeline || !boxes) {
        throw new Error('The timeline or the boxes are not laid out.');
    }
    return boxes.y - (timeline.y + timeline.height);
}

test('Sources: the open account as a poster, the others as cards, a click opening one (T19)', async ({
    dataDir,
    request,
}, testInfo) => {
    test.setTimeout(180000);
    await resetMockServers(request, ['xtream']);
    let app = await launchElectronApp(dataDir);
    try {
        await app.mainWindow.evaluate(
            async ({ serverUrl, username, password }) => {
                const common = {
                    count: 0,
                    importDate: '2026-01-01',
                    lastUsage: '2026-01-01',
                    autoRefresh: false,
                };
                const accounts = [
                    ['mine', 'Mon abonnement', username, password],
                    ['chalet', 'Chalet', 'expired', 'expired'],
                    ['salon', 'Salon', 'inactive', 'inactive'],
                ];
                for (const [id, title, user, pass] of accounts) {
                    await window.electron.dbUpsertAppPlaylist({
                        ...common,
                        _id: id,
                        title,
                        serverUrl,
                        username: user,
                        password: pass,
                    });
                }
                await window.electron.dbUpsertAppPlaylist({
                    ...common,
                    _id: 'list',
                    title: 'Liste M3U',
                    url: 'http://127.0.0.1:9/liste.m3u',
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
        await openSources(page);

        // The first account opens: what the mock server says of it, read once.
        const poster = page.getByTestId('account-poster');
        await expect(poster).toBeVisible();
        await expect(poster.locator('.poster__name')).toHaveText(
            'Mon abonnement'
        );
        await expect(page.getByTestId('account-state')).toHaveText('Active', {
            timeout: 20000,
        });
        await expect(page.getByTestId('account-big')).toHaveText(
            /^\d+ months\.$/u
        );
        await expect(page.getByTestId('account-sentence')).toHaveText(
            'Your subscription is active until December 31, 2099.'
        );
        await expect(page.getByTestId('account-timeline')).toContainText(
            'Aurora warns you · 7 days before'
        );
        await expect(page.getByTestId('account-connections')).toContainText(
            '1 / 2'
        );
        await expect(page.getByTestId('account-connections')).toContainText(
            '1 still free'
        );
        await expect(page.getByTestId('account-server')).toContainText(
            /\d+ ms/u
        );
        await expect(page.getByTestId('account-server')).toContainText(
            'the server answers'
        );
        await expect(page.getByTestId('account-prepare')).toBeVisible();

        // S2-5 (Hugo, 28 Nov 2026 at 20:35: « un énorme trou »; 21:09: « le
        // réduire fortement […] pas trop le coller non plus, mais un petit
        // espace »): even in a tall window, the boxes come a small space
        // under the time left, not at the foot of the screen.
        await page.setViewportSize({ width: 1600, height: 1200 });
        await expect.poll(() => gapAboveBoxes(page)).toBeLessThanOrEqual(48);
        expect(await gapAboveBoxes(page)).toBeGreaterThanOrEqual(32);
        const bigSize = () =>
            page
                .getByTestId('account-big')
                .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        // A tall window keeps the mock-up's 150 px.
        expect(await bigSize()).toBe(150);

        // C227 b (Hugo, 30 Nov 2026 at 15:24: « Le choix 227B. »): in his
        // 1280×720 window (1264×681 inside) the time left follows the height
        // too (it stayed at 150 px, and his one-account page scrolled 9 px).
        // Here the other accounts' cards follow the poster, so the page
        // scrolls for them: the poster's boxes stay in the first screen.
        await page.setViewportSize({ width: 1264, height: 681 });
        await expect.poll(bigSize).toBeLessThanOrEqual(0.2 * 681 + 0.5);
        const boxesOverflow = () =>
            page.evaluate(() => {
                const scroller = document.querySelector(
                    '.sources-page--poster'
                );
                const box = document.querySelector(
                    '[data-test-id="account-catalogue"]'
                );
                if (!scroller || !box) return Number.NaN;
                scroller.scrollTop = 0;
                return (
                    box.getBoundingClientRect().bottom -
                    scroller.getBoundingClientRect().bottom
                );
            });
        await expect.poll(boxesOverflow).toBeLessThanOrEqual(0);
        await page.setViewportSize({ width: 1600, height: 1200 });

        // T19d: nothing imported yet, the box says so; Préparer imports the
        // mock server's catalogue, and the box counts it from the app's
        // database. 3B-C220B (1 Dec 2026): a type whose import never ran
        // imports on its own, without IPTVnator's question — no dialog.
        const catalogue = page.getByTestId('account-catalogue');
        await expect(catalogue.locator('.box__value')).toHaveText('—');
        await expect(catalogue).toContainText('nothing yet — click “Prepare”');
        await page.getByTestId('account-prepare').click();
        await expect(page.locator('mat-dialog-container')).toHaveCount(0);
        // IPTVnator's refresh opens the account's films once imported; back on
        // the Sources, the box counts what the import wrote.
        await expect(page).toHaveURL(/\/workspace\/xtreams\/mine\//u, {
            timeout: 60000,
        });
        await openSources(page);
        await expect(catalogue.locator('.box__value')).toHaveText(
            /^\d[\d,]* movies?$/u,
            { timeout: 60000 }
        );
        await expect(catalogue).toContainText(
            /\d[\d,]* series · \d[\d,]* channels?/u
        );
        await expect(page.getByTestId('account-prepare')).toBeEnabled();

        // The two others, both over: grey, their state in red, « — ».
        await expect(page.getByTestId('account-card')).toHaveCount(2);
        await expect(card(page, 'Chalet')).toContainText('Expired');
        await expect(card(page, 'Chalet')).toContainText('since January 1');
        await expect(card(page, 'Salon')).toContainText('Disabled');
        for (const title of ['Chalet', 'Salon']) {
            await expect(
                card(page, title).locator('.card__avatar')
            ).toHaveClass(/card__avatar--grey/u);
            // The first big figure is the state (the second, the connections).
            await expect(
                card(page, title).locator('.card__big').first()
            ).toHaveClass(/card__big--urgent/u);
            await expect(card(page, title)).toContainText('—');
        }
        await expect(page.getByTestId('account-add')).toHaveText(
            'Add an account'
        );

        // S2-6 (C167 b, Hugo, 28 Nov 2026 at 21:26: « c'était iptvnator ça je
        // le veux pas, je veux vraiment comme la maquette »): the poster
        // alone — no column on its left, and no list under it.
        await expect(
            page.locator('app-workspace-shell-context-sidebar')
        ).toHaveCount(0);
        await expect(
            page.locator('app-workspace-sources app-source-row')
        ).toHaveCount(0);

        await poster.screenshot({ path: testInfo.outputPath('comptes.png') });

        // C531 (Hugo, 16 Dec 2026 at 16:38: « infos du compte oui tout est
        // dans compte »): from inside an account, « Comptes » comes back to
        // its poster — IPTVnator's dialog is gone, and the palette's
        // « Account info » with it (3R-PALETTE-CTRL-K-SUPPRIMER-F1). Entered
        // from « Playlists M3U », whose filter would leave the poster out.
        await openM3uPlaylists(page);
        await openActiveAccount(page);
        await openSources(page);
        await expect(page).toHaveURL(/\/workspace\/sources$/u);
        await expect(poster.locator('.poster__name')).toHaveText(
            'Mon abonnement'
        );
        await expect(page.locator('mat-dialog-container')).toHaveCount(0);
        await expect(
            page.locator('app-workspace-sources app-source-row')
        ).toHaveCount(0);
        await expect(page.getByTestId('account-card')).toHaveCount(2);

        // A click on a card makes it the open account.
        await card(page, 'Salon').click();
        await expect(poster.locator('.poster__name')).toHaveText('Salon');
        await expect(page.getByTestId('account-big')).toHaveText('Disabled.');
        await expect(page.getByTestId('account-sentence')).toHaveText(
            'Your provider has disabled this account.'
        );
        await expect(page.getByTestId('account-timeline')).toHaveCount(0);
        await expect(
            page.getByTestId('account-connections').locator('.box__value')
        ).toHaveText('—');
        await expect(
            card(page, 'Mon abonnement').locator('.card__avatar')
        ).toHaveClass(/card__avatar--blue/u);
        await expect(card(page, 'Mon abonnement')).toContainText('1 / 2');

        // « Playlists M3U » (the bar's tab: no filter is left on the poster)
        // keeps IPTVnator's page, without a poster: the M3U list is there,
        // and no account in it.
        await openM3uPlaylists(page);
        await expect(sourceRowByTitle(page, 'Liste M3U').first()).toBeVisible();
        await expect(
            page.locator('app-workspace-sources app-source-row')
        ).toHaveCount(1);
    } finally {
        await closeElectronApp(app);
    }
});
