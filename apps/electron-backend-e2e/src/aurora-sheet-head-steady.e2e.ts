import { createServer, request as forwardRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// S1-11, seen in the exe on 25 Nov 2026 at 20:26, on Hugo's provider: a film
// never opened drew « Malfaisante » ★ 5.8 from its card (C141 a), then, once
// the provider's detail came, « Other Mommy » with no rating at all — that
// detail names the film by another title and gives its rating as `rating`
// alone, no `rating_imdb` — and « Malfaisante » again with TMDB. The head
// drawn from the list keeps the card's name and its rating when the detail
// lands. Here a relay in front of the mock rewrites the detail the same way,
// and holds it long enough to see the head before it.
// ---------------------------------------------------------------------------

const DETAIL_DELAY_MS = 3_000;
const OTHER_TITLE = 'Other Mommy';

interface DetailRewritingPortal {
    readonly origin: string;
    close(): Promise<void>;
}

/** Forwards to the Xtream mock; `get_vod_info` comes late, renamed, `rating` alone. */
async function startDetailRewritingPortal(): Promise<DetailRewritingPortal> {
    const upstream = new URL(xtreamMockServer);
    const server = createServer((request, response) => {
        const url = new URL(request.url ?? '/', 'http://proxy.invalid');
        const rewrite = url.searchParams.get('action') === 'get_vod_info';
        const headers = { ...request.headers, host: upstream.host };
        if (rewrite) delete headers['accept-encoding'];
        const forwarded = forwardRequest(
            {
                headers,
                hostname: upstream.hostname,
                method: request.method,
                path: request.url,
                port: upstream.port,
            },
            (answer) => {
                if (!rewrite) {
                    response.writeHead(
                        answer.statusCode ?? 502,
                        answer.headers
                    );
                    answer.pipe(response);
                    return;
                }
                const chunks: Buffer[] = [];
                answer.on('data', (chunk: Buffer) => chunks.push(chunk));
                answer.on('end', () => {
                    const body = JSON.parse(
                        Buffer.concat(chunks).toString('utf8')
                    );
                    body.info.name = OTHER_TITLE;
                    body.info.o_name = OTHER_TITLE;
                    delete body.info.rating_imdb;
                    delete body.info.rating_kinopoisk;
                    setTimeout(() => {
                        response.writeHead(200, {
                            'content-type': 'application/json',
                        });
                        response.end(JSON.stringify(body));
                    }, DETAIL_DELAY_MS);
                });
            }
        );
        forwarded.on('error', () => response.destroy());
        forwarded.end();
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const { port } = server.address() as AddressInfo;
    return {
        origin: `http://127.0.0.1:${port}`,
        close: () =>
            new Promise<void>((resolve) => {
                server.closeAllConnections();
                server.close(() => resolve());
            }),
    };
}

test.describe('Aurora: a film sheet keeps the head its card drew (S1-11)', () => {
    test("the detail's other title and its lone `rating` change neither the name nor the rating", async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const portal = await startDetailRewritingPortal();
        try {
            const app = await launchElectronApp(dataDir);
            const page = app.mainWindow;
            try {
                await page.setViewportSize({ width: 1600, height: 900 });
                await addXtreamPortal(page, {
                    serverUrl: portal.origin,
                    username: 'marketing',
                    password: 'marketing',
                });
                await waitForXtreamWorkspaceReady(page);

                await page.getByTestId('bar-tab-movies').click();
                await page
                    .locator(
                        'app-workspace-context-panel .category-item:visible'
                    )
                    .first()
                    .click();
                const card = page
                    .locator('.category-content-layout mat-card')
                    .first();
                await expect(card).toBeVisible({ timeout: 30_000 });
                await card.click();

                const title = page.locator('.details__title');
                const rating = page.locator(
                    'app-content-hero app-meta-chip[variant="rating"]'
                );
                const pending = page.locator(
                    '[data-test-id="hero-pending-description"]'
                );
                // From the list, before the detail.
                await expect(title).toContainText('Black Harbor', {
                    timeout: DETAIL_DELAY_MS - 500,
                });
                await expect(pending).toBeVisible();
                await expect(rating).toBeVisible();
                const listRating = (await rating.innerText()).trim();
                expect(listRating).toMatch(/^★ \d+\.\d$/);

                // The detail lands: the summary fills, the head stays.
                await expect(pending).toHaveCount(0, {
                    timeout: DETAIL_DELAY_MS + 30_000,
                });
                await expect(
                    page.locator('app-content-hero .details__description')
                ).toBeVisible();
                await expect(title).toContainText('Black Harbor');
                await expect(title).not.toContainText(OTHER_TITLE);
                await expect(rating).toHaveText(listRating);
                console.log(
                    `[S1-11] head kept: « Black Harbor » ${listRating} after the detail`
                );
            } finally {
                await closeElectronApp(app);
            }
        } finally {
            await portal.close();
        }
    });
});
