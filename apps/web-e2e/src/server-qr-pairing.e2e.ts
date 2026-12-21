import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
    AURORA_STORAGE_BACKEND_URL,
    newAuroraServerPage,
} from './aurora-storage-backend.helpers';

/**
 * T3 (Hugo, 30 Nov 2026 — C237 a, C238 a): the phone scans the QR in the
 * PC's Settings → Server, which opens `<address>#c=<code>`.
 */
const SYNCS = ['favorites', 'history', 'activity'] as const;

test.describe('phone joins the PC by its QR @self-hosted', () => {
    test.describe.configure({ mode: 'serial' });
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'One shared server database'
    );

    test('the QR address joins with its code, keeps it, leaves the address bar and turns on the three syncs', async ({
        browser,
        request,
    }) => {
        const code = 'qr secret/+';
        const { instanceId } = await (
            await request.get(`${AURORA_STORAGE_BACKEND_URL}/v1/instance`)
        ).json();
        const page = await newAuroraServerPage(browser);
        try {
            const sent: Array<string | undefined> = [];
            await page.route(
                `${AURORA_STORAGE_BACKEND_URL}/v1/sources*`,
                (route) => {
                    sent.push(route.request().headers()['authorization']);
                    return route.continue();
                }
            );
            await page.goto(`/#c=${encodeURIComponent(code)}`);
            await expect.poll(() => new URL(page.url()).hash).toBe('');
            await expect
                .poll(
                    () =>
                        page.evaluate(
                            ({ id, syncs }) =>
                                syncs.map(
                                    (sync) =>
                                        JSON.parse(
                                            localStorage.getItem(
                                                `iptvnator-server:${id}:${sync}-consent-v1`
                                            ) ?? 'null'
                                        )?.enabled
                                ),
                            { id: instanceId, syncs: [...SYNCS] }
                        ),
                    { timeout: 20_000 }
                )
                .toEqual([true, true, true]);
            // The mark goes once all three syncs are on: enableSyncAfterQr
            // removes it after its loop, so the third consent lands first.
            await expect
                .poll(
                    () =>
                        page.evaluate(() =>
                            localStorage.getItem('aurora:qr-sync-pending')
                        ),
                    { timeout: 20_000 }
                )
                .toBeNull();
            const kept = await page.evaluate(
                ({ apiUrl, id }) => ({
                    token: localStorage.getItem(
                        `iptvnator:server-token:${JSON.stringify([apiUrl, id])}`
                    ),
                    connection: JSON.parse(
                        localStorage.getItem('iptvnator:source-server') ??
                            'null'
                    ),
                    pending: localStorage.getItem('aurora:qr-sync-pending'),
                    history: history.length,
                }),
                { apiUrl: AURORA_STORAGE_BACKEND_URL, id: instanceId }
            );
            expect(kept.token).toBe(code);
            expect(kept.connection).toEqual({
                apiUrl: AURORA_STORAGE_BACKEND_URL,
                instanceId,
            });
            expect(kept.pending).toBeNull();
            expect(sent.length).toBeGreaterThan(0);
            expect(sent.every((value) => value === `Bearer ${code}`)).toBe(
                true
            );

            // Closed and reopened later, without the QR: still joined.
            await page.goto('/');
            await expect
                .poll(() =>
                    page.evaluate(
                        ({ apiUrl, id }) =>
                            localStorage.getItem(
                                `iptvnator:server-token:${JSON.stringify([apiUrl, id])}`
                            ),
                        { apiUrl: AURORA_STORAGE_BACKEND_URL, id: instanceId }
                    )
                )
                .toBe(code);
        } finally {
            await page.context().close();
        }
    });

    // 3R-TEL-ADRESSE-CODE (Hugo, 3 Dec. 2026 at 19:10: « quand j'ai du taper
    // l'adresse il m'a dit de mettre le jeton »): the address typed by hand,
    // with the code read off the PC's screen, joins as the QR does.
    test.describe('the address typed by hand', () => {
        const CODE = '746918';
        const CODE_FIELD = '/workspace/settings/server';

        /** A server that takes only the PC's code, as the PC's does. */
        async function onlyThePcCode(page: Page): Promise<string[]> {
            const sent: string[] = [];
            await page.route(`${AURORA_STORAGE_BACKEND_URL}/v1/**`, (route) => {
                const request = route.request();
                if (
                    new URL(request.url()).pathname === '/v1/instance' ||
                    request.method() === 'OPTIONS'
                )
                    return route.continue();
                const authorization = request.headers()['authorization'];
                if (authorization) sent.push(authorization);
                if (authorization === `Bearer ${CODE}`) return route.continue();
                return route.fulfill({
                    status: 401,
                    headers: {
                        'Access-Control-Allow-Origin':
                            request.headers()['origin'] ?? '*',
                    },
                    json: { code: 'unauthorized' },
                });
            });
            return sent;
        }

        // The page loads again on the code (`reloadOnQrCode`): a read cut
        // by that reload is « not yet ».
        const keptToken = (page: Page, instanceId: string) =>
            page
                .evaluate(
                    ({ apiUrl, id }) =>
                        localStorage.getItem(
                            `iptvnator:server-token:${JSON.stringify([apiUrl, id])}`
                        ),
                    { apiUrl: AURORA_STORAGE_BACKEND_URL, id: instanceId }
                )
                .catch(() => null);

        test('on the code field it was sent to, « #c=746 918 » added to its address joins and leaves the field for the films', async ({
            browser,
            request,
        }) => {
            const { instanceId } = await (
                await request.get(`${AURORA_STORAGE_BACKEND_URL}/v1/instance`)
            ).json();
            const page = await newAuroraServerPage(browser);
            try {
                const sent = await onlyThePcCode(page);
                await page.goto('/');
                await expect
                    .poll(() => new URL(page.url()).pathname, {
                        timeout: 20_000,
                    })
                    .toBe(CODE_FIELD);
                await expect(
                    page.locator('[data-test-id="source-server-token"]')
                ).toBeVisible();
                // The code as the PC shows it, « 746 918 », typed after the
                // field's own address.
                await page.goto(`${CODE_FIELD}#c=746 918`);
                await expect
                    .poll(() => new URL(page.url()).pathname, {
                        timeout: 20_000,
                    })
                    .toMatch(/^\/workspace\/(?!settings)/);
                await expect
                    .poll(() => keptToken(page, instanceId), {
                        timeout: 20_000,
                    })
                    .toBe(CODE);
                expect(new URL(page.url()).hash).toBe('');
                await expect(
                    page.locator('[data-test-id="source-server-token"]')
                ).toHaveCount(0);
                expect(sent).toContain(`Bearer ${CODE}`);
            } finally {
                await page.context().close();
            }
        });

        test('a new tab on « /#C=746918/ » joins too', async ({
            browser,
            request,
        }) => {
            const { instanceId } = await (
                await request.get(`${AURORA_STORAGE_BACKEND_URL}/v1/instance`)
            ).json();
            const page = await newAuroraServerPage(browser);
            try {
                await onlyThePcCode(page);
                await page.goto(`/#C=${CODE}/`);
                await expect
                    .poll(() => new URL(page.url()).pathname, {
                        timeout: 20_000,
                    })
                    .toMatch(/^\/workspace\/(?!settings)/);
                await expect
                    .poll(() => keptToken(page, instanceId), {
                        timeout: 20_000,
                    })
                    .toBe(CODE);
                expect(new URL(page.url()).hash).toBe('');
            } finally {
                await page.context().close();
            }
        });
    });

    test('a refused code still leaves the address bar and turns nothing on', async ({
        browser,
        request,
    }) => {
        const { instanceId } = await (
            await request.get(`${AURORA_STORAGE_BACKEND_URL}/v1/instance`)
        ).json();
        const page = await newAuroraServerPage(browser);
        try {
            // Only the code's own asks count: the app asks this list without
            // a code too (a skipped join still made one, 5 Dec. 2026).
            let refused = 0;
            await page.route(
                `${AURORA_STORAGE_BACKEND_URL}/v1/sources*`,
                (route) => {
                    if (
                        route.request().headers()['authorization'] ===
                        'Bearer wrong-code'
                    )
                        refused += 1;
                    return route.fulfill({
                        status: 401,
                        headers: {
                            'Access-Control-Allow-Origin':
                                route.request().headers()['origin'] ?? '*',
                        },
                        json: { code: 'unauthorized' },
                    });
                }
            );
            await page.goto('/#c=wrong-code');
            await expect.poll(() => new URL(page.url()).hash).toBe('');
            // The code was tried and refused, then the app started: it starts
            // only once the join is over (`main.ts` waits for `pairFromQr`),
            // and only a code taken leaves the mark that turns the syncs on.
            await expect
                .poll(() => refused, { timeout: 20_000 })
                .toBeGreaterThan(0);
            await expect
                .poll(() => new URL(page.url()).pathname, { timeout: 20_000 })
                .toMatch(/^\/workspace\//);
            const state = await page.evaluate(
                ({ apiUrl, id, syncs }) => ({
                    token: localStorage.getItem(
                        `iptvnator:server-token:${JSON.stringify([apiUrl, id])}`
                    ),
                    pending: localStorage.getItem('aurora:qr-sync-pending'),
                    consents: syncs.map((sync) =>
                        localStorage.getItem(
                            `iptvnator-server:${id}:${sync}-consent-v1`
                        )
                    ),
                }),
                {
                    apiUrl: AURORA_STORAGE_BACKEND_URL,
                    id: instanceId,
                    syncs: [...SYNCS],
                }
            );
            expect(state).toEqual({
                token: null,
                pending: null,
                consents: [null, null, null],
            });
        } finally {
            await page.context().close();
        }
    });
});
