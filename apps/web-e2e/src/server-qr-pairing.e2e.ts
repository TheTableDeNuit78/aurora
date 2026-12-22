import { expect, test } from './fixtures';
import {
    STORAGE_BACKEND_URL,
    newServerPage,
} from './server-storage-pwa.helpers';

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
            await request.get(`${STORAGE_BACKEND_URL}/v1/instance`)
        ).json();
        const page = await newServerPage(browser);
        try {
            const sent: Array<string | undefined> = [];
            await page.route(`${STORAGE_BACKEND_URL}/v1/sources*`, (route) => {
                sent.push(route.request().headers()['authorization']);
                return route.continue();
            });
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
                { apiUrl: STORAGE_BACKEND_URL, id: instanceId }
            );
            expect(kept.token).toBe(code);
            expect(kept.connection).toEqual({
                apiUrl: STORAGE_BACKEND_URL,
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
                        { apiUrl: STORAGE_BACKEND_URL, id: instanceId }
                    )
                )
                .toBe(code);
        } finally {
            await page.context().close();
        }
    });

    test('a refused code still leaves the address bar and turns nothing on', async ({
        browser,
        request,
    }) => {
        const { instanceId } = await (
            await request.get(`${STORAGE_BACKEND_URL}/v1/instance`)
        ).json();
        const page = await newServerPage(browser);
        try {
            await page.route(`${STORAGE_BACKEND_URL}/v1/sources*`, (route) =>
                route.fulfill({
                    status: 401,
                    headers: {
                        'Access-Control-Allow-Origin':
                            route.request().headers()['origin'] ?? '*',
                    },
                    json: { code: 'unauthorized' },
                })
            );
            await page.goto('/#c=wrong-code');
            await expect.poll(() => new URL(page.url()).hash).toBe('');
            // Give the app the time it took above to turn the syncs on.
            await page.waitForLoadState('networkidle');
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
                { apiUrl: STORAGE_BACKEND_URL, id: instanceId, syncs: [...SYNCS] }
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
