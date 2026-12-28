import { createServer } from 'node:http';
import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    restartElectronApp,
    test,
    waitForXtreamCatalog,
    xtreamMockServer,
} from './electron-test-fixtures';
import { enterAccountFirstSection } from './support/open-active-account';
import { expectTextContrast } from './theme-contrast';

async function expectSettledStrip(page: Page, strip: Locator) {
    // Contrast assertions can pass before the header's 150 ms
    // transition ends. Capture the settled colours, not an intermediate gray.
    await page.evaluate(async () => {
        await Promise.all(
            document
                .getAnimations()
                .filter((animation) => animation instanceof CSSTransition)
                .map((animation) => animation.finished.catch(() => undefined))
        );
    });
    await expect(
        page.getByRole('searchbox', { name: 'Search', exact: true })
    ).toBeEnabled();
    // The old Aurora's bar (17 Nov 2026, commit 189020f69) keeps its search
    // field out of the theme: it no longer paints `--app-search-bg`, and read
    // transparent there. The strip under test does follow the
    // theme: its rendered surface must be Aurora's settled one.
    const stripColors = await strip.evaluate((el) => {
        const probe = document.createElement('span');
        probe.style.backgroundColor = 'var(--notice-surface)';
        el.appendChild(probe);
        const expected = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return { expected, actual: getComputedStyle(el).backgroundColor };
    });
    expect(stripColors.actual).toBe(stripColors.expected);
}

/**
 * The title at the top of the grid (or the one of that key) and its distance
 * to the line the cards scroll under: where the sticky header stops, the
 * grid's own top while the header stands above it.
 */
async function titleAtTop(grid: Locator, key: string | null = null) {
    return grid.evaluate((el, wanted) => {
        const header = el.querySelector('.catalog-showcase-header');
        // Where it stops, not where it is: higher up the page, it goes down
        // with the cards.
        const stop = header
            ? Number.parseFloat(getComputedStyle(header).top) +
              header.getBoundingClientRect().height
            : 0;
        const line = el.getBoundingClientRect().top + stop;
        const keyOf = (card: Element) =>
            card.getAttribute('data-catalog-focus-key');
        const card = Array.from(
            el.querySelectorAll('mat-card[role="button"]')
        ).find((each) =>
            wanted
                ? keyOf(each) === wanted
                : each.getBoundingClientRect().bottom > line + 1
        );
        if (!card) throw new Error(`No card at the top (${wanted})`);
        return {
            key: keyOf(card) ?? '',
            fromLine: card.getBoundingClientRect().top - line,
        };
    }, key);
}

/**
 * How far, in px, the page is from the strip's foot, or the categories column
 * from the foot of what heads the page (`lead`): the worse of the two.
 */
async function offUnderStrip(page: Page, lead: string) {
    return page.evaluate((lead) => {
        const box = (selector: string) =>
            document.querySelector(selector)!.getBoundingClientRect();
        const strip = box('[data-test-id="xtream-offline-warning"]').bottom;
        return Math.max(
            Math.abs(box('.category-content-layout').top - strip),
            Math.abs(
                box('app-workspace-shell-context-sidebar').top -
                    box(lead).bottom
            )
        );
    }, lead);
}

test('keeps cached portal statuses and scroll ownership consistent across all portal screens', async ({
    dataDir,
    request,
}, testInfo) => {
    test.setTimeout(180000);
    await resetMockServers(request, ['xtream']);
    let status: 'active' | 'unavailable' | 'expired' | 'inactive' = 'active';
    let catalogRequests = 0;
    const catalogActions: string[] = [];
    let pendingCheck: Promise<void> | null = null;
    const server = createServer(async (incoming, response) => {
        try {
            const url = new URL(incoming.url ?? '/', xtreamMockServer);
            const action = url.searchParams.get('action');
            const account =
                !action || ['get_account_info', 'get_profile'].includes(action);
            if (account) {
                await pendingCheck;
                if (status === 'unavailable') {
                    response.writeHead(503).end('{}');
                    return;
                }
            } else {
                catalogRequests++;
                // Named in the failure message: which request came late.
                catalogActions.push(action ?? '(none)');
            }
            // Incoming URLs supply query parameters only. Neither an absolute
            // URL nor a different path may choose the proxy's upstream target.
            const upstream = await request.get(
                `${xtreamMockServer}/player_api.php`,
                {
                    params: Object.fromEntries(url.searchParams),
                }
            );
            const payload = (await upstream.json()) as {
                user_info?: { status: string; exp_date: string; auth: number };
            };
            if (account && payload.user_info) {
                payload.user_info.status =
                    { inactive: 'Disabled', expired: 'Expired' }[
                        status as string
                    ] ?? 'Active';
                payload.user_info.exp_date =
                    status === 'expired' ? '1' : '4102444800';
                payload.user_info.auth = 1;
            }
            response.setHeader('Content-Type', 'application/json');
            response.end(JSON.stringify(payload));
        } catch {
            response.writeHead(502).end('{}');
        }
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const address = server.address();
    if (!address || typeof address === 'string')
        throw new Error('No mock address');
    let app = await launchElectronApp(dataDir);
    try {
        let page = app.mainWindow;
        await addXtreamPortal(page, {
            name: 'Cached status portal',
            serverUrl: `http://127.0.0.1:${address.port}`,
        });
        await waitForXtreamCatalog(page);
        status = 'unavailable';
        app = await restartElectronApp(app, dataDir);
        page = app.mainWindow;
        await enterAccountFirstSection(page, 'Cached status portal');
        await waitForXtreamCatalog(page);
        const strip = page.getByTestId('xtream-offline-warning');
        await expect(strip).toHaveAttribute('data-status', 'unavailable');
        await expect(strip).toContainText('Showing your saved catalog');

        // « Recently added » left with R3 (Hugo, 29 Nov 2026 at 20:15).
        for (const section of ['Movies', 'Series', 'Live TV']) {
            await openWorkspaceSection(page, section);
            await expect(strip).toBeVisible();
            await expect(
                page.getByRole('searchbox', { name: 'Search', exact: true })
            ).toBeEnabled();
            const pane = page.locator(
                'app-xtream-content-gate .xtream-route-content'
            );
            await expect(pane).toBeVisible();
            await expect
                .poll(() => pane.evaluate((el) => el.clientHeight))
                .toBeGreaterThan(100);
            for (const selector of [
                'main.workspace-content',
                'app-xtream-content-gate',
                '.xtream-route-content',
            ]) {
                await expect
                    .poll(
                        () =>
                            page
                                .locator(selector)
                                .first()
                                .evaluate(
                                    (el) => el.scrollHeight - el.clientHeight
                                ),
                        {
                            message: `${section}: ${selector} must not add an outer scroller`,
                        }
                    )
                    .toBeLessThanOrEqual(1);
            }
            // DEFAUT-FILMS-SANS-VITRINE-PORTAIL-MUET-F7: Aurora's page whole
            // under the strip, the showcase (Direct: the header), then the
            // categories column. IPTVnator's page took its place.
            const direct = section === 'Live TV';
            const lead = direct
                ? '.live-page-header'
                : '[data-test-id="catalog-showcase-lead"]';
            try {
                await expect(
                    page.locator('.catalog-showcase--noticed')
                ).toHaveCount(1);
                await expect(pane.locator(lead)).toBeVisible();
                await expect(pane.locator('lib-catalog-hero')).toHaveCount(
                    direct ? 0 : 1
                );
                await expect
                    .poll(() => offUnderStrip(page, lead), {
                        message: `${section}: the page and its column under the strip`,
                    })
                    .toBeLessThanOrEqual(1);
            } finally {
                await page.screenshot({
                    path: testInfo.outputPath(
                        `sous-la-bande-${section.replaceAll(' ', '-').toLowerCase()}.png`
                    ),
                });
            }
            // Exercise a real route-owned vertical scroller and prove the
            // status stays in place while its content moves.
            const scroller = pane.locator('*').filter({ visible: true });
            const scrollableIndex = await scroller.evaluateAll((elements) =>
                elements.findIndex(
                    (el) =>
                        ['auto', 'scroll'].includes(
                            getComputedStyle(el).overflowY
                        ) && el.scrollHeight > el.clientHeight + 10
                )
            );
            expect(
                scrollableIndex,
                `${section}: expected a scrollable content pane`
            ).toBeGreaterThanOrEqual(0);
            const content = scroller.nth(scrollableIndex);
            const before = (await strip.boundingBox())!.y;
            await content.hover();
            await page.mouse.wheel(0, 400);
            await expect
                .poll(() => content.evaluate((el) => el.scrollTop))
                .toBeGreaterThan(0);
            expect((await strip.boundingBox())!.y).toBe(before);
            await page.screenshot({
                path: testInfo.outputPath(
                    `status-${section.replaceAll(' ', '-').toLowerCase()}.png`
                ),
            });
        }

        await openWorkspaceSection(page, 'Movies');
        // A title's sheet runs under the bar: the strip above it hid there.
        await page
            .locator('app-category-content-view app-grid-list mat-card')
            .first()
            .click();
        const sheet = page.locator('app-portal-detail-shell');
        await expect(sheet.getByRole('heading', { level: 1 })).toBeVisible();
        // The head's parts glide to their place as it fills (`HeadGlide`): the
        // picture is taken with every one of them arrived.
        await page.screenshot({
            path: testInfo.outputPath('sous-la-bande-fiche.png'),
            animations: 'disabled',
        });
        await expect
            .poll(
                async () => {
                    const bar = (await page
                        .locator('.app-rail')
                        .boundingBox())!;
                    const { y } = (await strip.boundingBox())!;
                    return y - bar.y - bar.height;
                },
                { message: 'the strip below the bar on a sheet, in px' }
            )
            .toBeGreaterThanOrEqual(-1);
        await page.keyboard.press('Escape');
        await expect(sheet).toHaveCount(0);
        await page.setViewportSize({ width: 360, height: 740 });
        await expect(strip).toBeVisible();
        await expect
            .poll(() =>
                page
                    .locator('main.workspace-content')
                    .evaluate((el) =>
                        Math.max(
                            el.scrollHeight - el.clientHeight,
                            el.scrollWidth - el.clientWidth
                        )
                    )
            )
            .toBeLessThanOrEqual(1);
        const narrowStrip = (await strip.boundingBox())!;
        const narrowButton = (await strip.getByRole('button').boundingBox())!;
        expect(narrowButton.x + narrowButton.width).toBeLessThanOrEqual(
            narrowStrip.x + narrowStrip.width
        );
        await page.screenshot({
            path: testInfo.outputPath('status-narrow.png'),
        });
        await page.setViewportSize({ width: 1280, height: 720 });
        const requestsBeforeChecks = catalogRequests;
        for (const next of ['expired', 'inactive', 'unavailable'] as const) {
            status = next;
            await strip
                .getByRole('button', { name: 'Check again', exact: true })
                .click();
            await expect(strip).toHaveAttribute('data-status', next);
            await expect(strip.getByRole('button')).toBeEnabled();
            await expectSettledStrip(page, strip);
            await expectTextContrast(strip.locator('strong'));
            await expectTextContrast(
                strip.locator('.xtream-cached-offline-notice__copy > span')
            );
            await expectTextContrast(strip.getByRole('button'));
            const expectedToken =
                next === 'unavailable'
                    ? '--app-expiry-warn-text'
                    : '--app-danger-text';
            const colors = await strip.evaluate((el, token) => {
                const probe = document.createElement('span');
                probe.style.color = `var(${token})`;
                el.appendChild(probe);
                const expected = getComputedStyle(probe).color;
                probe.remove();
                return { expected, actual: getComputedStyle(el).color };
            }, expectedToken);
            expect(colors.actual).toBe(colors.expected);
            await page.screenshot({
                path: testInfo.outputPath(`status-${next}-aurora.png`),
            });
        }

        let finishCheck!: () => void;
        const grid = page.locator('app-category-content-view app-grid-list');
        const cards = grid.locator('mat-card[role="button"]');
        // The card's identity is its item's id: its name also says what it
        // writes, a « NEW » badge that arrives with the watch states included.
        await expect(cards.first()).toHaveAttribute(
            'data-catalog-focus-key',
            /\S/
        );
        const firstCardKey = await cards
            .first()
            .getAttribute('data-catalog-focus-key');
        // Recovery must keep the title at the top from a real nonzero offset;
        // a grid reset to the top must not accidentally pass. Past the
        // showcase: above it no title is at the top.
        const pastLead = await grid.evaluate((el) => {
            const lead = el.querySelector<HTMLElement>(
                '.catalog-showcase-lead'
            )!;
            el.scrollTop = lead.offsetHeight + 200;
            return lead.offsetHeight;
        });
        await expect
            .poll(() => grid.evaluate((el) => el.scrollTop))
            .toBeGreaterThan(pastLead + 100);
        await page.screenshot({
            path: testInfo.outputPath('recovery-list-before.png'),
        });
        pendingCheck = new Promise<void>((resolve) => {
            finishCheck = resolve;
        });
        await strip
            .getByRole('button', { name: 'Check again', exact: true })
            .click();
        await expect(strip).toHaveAttribute('data-status', 'checking');
        await expect(strip.getByRole('button')).toBeDisabled();
        await expect(strip).toHaveAttribute('aria-busy', 'true');
        await expectSettledStrip(page, strip);
        await expectTextContrast(strip.locator('strong'));
        await page.screenshot({
            path: testInfo.outputPath('status-checking-aurora.png'),
        });
        const titleBefore = await titleAtTop(grid);
        status = 'active';
        finishCheck();
        pendingCheck = null;
        await expect(strip).toHaveCount(0);
        await expect(cards.first()).toHaveAttribute(
            'data-catalog-focus-key',
            firstCardKey ?? ''
        );
        // C676 A (Hugo, 24 Dec 2026): the page goes up under the bar, and the
        // title at the top stays there, as far from the line. Its offset kept
        // instead, as before, it slid under the header.
        await expect(grid.locator('lib-catalog-hero')).toHaveCount(1);
        await page.screenshot({
            path: testInfo.outputPath('recovery-list-after.png'),
        });
        await expect
            .poll(
                async () =>
                    Math.abs(
                        (await titleAtTop(grid, titleBefore.key)).fromLine -
                            titleBefore.fromLine
                    ),
                { message: 'the title kept, in px from its place' }
            )
            .toBeLessThan(1);
        expect(
            catalogRequests,
            `catalog requests during the checks: ${catalogActions
                .slice(requestsBeforeChecks)
                .join(', ')}`
        ).toBe(requestsBeforeChecks);
        await expect(
            page.locator(
                '.workspace-loading-overlay, [data-test-id="aurora-loading-screen"]'
            )
        ).toHaveCount(0);
        await expect
            .poll(() =>
                page
                    .locator('main.workspace-content')
                    .evaluate((el) => el.scrollHeight - el.clientHeight)
            )
            .toBeLessThanOrEqual(1);

        // The shell's offline banner moves the page as the strip does: the
        // title at the top stays there too, both ways.
        const middle = await titleAtTop(grid);
        const slipped = async () =>
            Math.abs(
                (await titleAtTop(grid, middle.key)).fromLine - middle.fromLine
            );
        for (const offline of [true, false]) {
            await page.context().setOffline(offline);
            await expect(
                page.locator('.catalog-showcase--noticed')
            ).toHaveCount(offline ? 1 : 0);
            await page.screenshot({
                path: testInfo.outputPath(
                    `sans-internet-${offline ? 'milieu' : 'revenu'}.png`
                ),
            });
            await expect.poll(slipped).toBeLessThan(1);
        }

        // Opened with no network, the banner is there while the intro still
        // shrinks the app (`startup-intro.ts`): counted at that size, it left
        // the categories column over the platforms for good.
        const appRoot = page.locator('app-root');
        await appRoot.evaluate((el) => {
            el.style.transform = 'scale(0.16)';
        });
        await page.context().setOffline(true);
        const counted = () =>
            page
                .locator('app-workspace-shell-context-sidebar')
                .evaluate(
                    (el) =>
                        Number.parseFloat(
                            getComputedStyle(el).getPropertyValue(
                                '--catalog-notice-height'
                            )
                        ) || 0
                );
        await expect.poll(counted).toBeGreaterThan(0);
        await appRoot.evaluate((el) => {
            el.style.transform = '';
        });
        const banner = page.locator('app-workspace-shell-offline-banner');
        await expect
            .poll(
                async () =>
                    Math.abs(
                        (await counted()) - (await banner.boundingBox())!.height
                    ),
                { message: 'the banner counted whole by the column, in px' }
            )
            .toBeLessThan(1);
    } finally {
        await closeElectronApp(app);
        server.closeAllConnections();
        await new Promise<void>((resolve, reject) =>
            server.close((error) => (error ? reject(error) : resolve()))
        );
    }
});
