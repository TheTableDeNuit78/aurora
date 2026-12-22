import type { Page, Route } from '@playwright/test';
import { expect as baseExpect, test } from './fixtures';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * 4-2 (C119 3; Hugo, 24 Nov 2026: « 3 oui »; 9 Dec 2026 at 20:17: « le truc
 * reessaye juste a ecrire dans le md comme tache a faire »): the home page
 * says, as Films does, that an Xtream account's provider does not answer —
 * « Portal unavailable », the saved catalogue shown — with « Retry », and that
 * a subscription is over. Before, it never asked the providers: nothing said.
 *
 * The provider is cut by its account requests alone (the three Films asks in
 * turn: get_account_info, none, get_profile), answered as the backend answers
 * a provider that lets nobody in (aurora-telephone-portail-indisponible.e2e.ts).
 */
const expect = baseExpect.configure({ timeout: 20_000 });
test.describe.configure({ timeout: 90_000 });
test.use({ serviceWorkers: 'block' });

const DOWN = {
    message: 'Bad Gateway (ECONNREFUSED)',
    status: 502,
    code: 'ECONNREFUSED',
};
/**
 * An Xtream answer for a subscription over since 1 Jan 2020. The backend's
 * proxy hands it on in its envelope, `{ payload, action }`
 * (xtream-mock-server server.ts, `response.json({ payload, action })`):
 * given bare, the app reads no payload and takes the provider for down.
 */
const EXPIRED = {
    user_info: {
        username: 'user1',
        auth: 1,
        status: 'Expired',
        exp_date: '1577836800',
    },
    server_info: { url: 'localhost', port: '80' },
};
/** The same answer for a subscription in its last week. */
const ENDING = {
    ...EXPIRED,
    user_info: {
        ...EXPIRED.user_info,
        status: 'Active',
        // Two days and a half: « 3 days left », whatever the hour.
        exp_date: String(Math.floor(Date.now() / 1000 + 2.5 * 86_400)),
    },
};
const ACCOUNT_ACTIONS = new Set(['get_account_info', '', 'get_profile']);
const XTREAM = '**/localhost:3000/xtream**';

test.beforeEach(async ({ page, request }) => {
    await request.post(`${MOCK_SERVER}/reset?username=user1&password=pass1`);
    await page.route('**/assets/app-config.js', (route) =>
        route.fulfill({
            contentType: 'application/javascript',
            body: 'window.__IPTVNATOR_CONFIG__ = { BACKEND_URL: "http://localhost:3000" };',
        })
    );
    await page.route('http://localhost:3000/v1/instance', (route) =>
        route.fulfill({
            json: {
                service: 'iptvnator',
                apiVersion: 1,
                storage: 'none',
                capabilities: [],
            },
        })
    );
    await page.goto('/');
    await interceptXtreamRequests(page);
});

/**
 * The account requests answered with `body` — or with `body(action)`, for an
 * answer in the proxy's envelope; the others go on to the mock.
 */
function accountAnswer(
    body: object | ((action: string) => object),
    asked: string[]
) {
    return (route: Route) => {
        const action =
            new URL(route.request().url()).searchParams.get('action') ?? '';
        if (!ACCOUNT_ACTIONS.has(action)) return route.fallback();
        asked.push(action);
        return route.fulfill({
            json: typeof body === 'function' ? body(action) : body,
        });
    };
}

/** The case's picture, when a run asks (before: the old code; after). */
async function captureCase(page: Page, name: string): Promise<void> {
    const dir = process.env['CAPTURE_DIR'];
    if (!dir) return;
    const tag = process.env['CAPTURE_TAG'] ?? 'apres';
    await page
        .screenshot({ path: `${dir}/4-2-ACCUEIL-${name}-${tag}.png` })
        .catch(() => undefined);
}

const notices = (page: Page) =>
    page.locator('[data-test-id=dashboard-provider-notice]');

test('@xtream the home page says the provider does not answer, and « Retry » asks again', async ({
    page,
}) => {
    await addXtreamPortal(page, { name: 'Home Provider' });
    const asked: string[] = [];
    const down = accountAnswer(DOWN, asked);
    await page.route(XTREAM, down);
    const resets: string[] = [];
    await page.route('**/connectivity-guard/reset**', (route) => {
        resets.push(route.request().postData() ?? '');
        return route.fulfill({ json: { reset: true } });
    });

    try {
        await page.goto('/workspace/dashboard');

        const notice = notices(page);
        await expect(notice).toHaveCount(1, { timeout: 30_000 });
        await expect(notice).toHaveAttribute('data-status', 'unavailable');
        await expect(notice).toContainText('Portal unavailable');
        await expect(notice).toContainText('Showing your saved catalog');
        // One account: its name is not said.
        await expect(notice).not.toContainText('Home Provider');
        expect(asked).toContain('get_account_info');

        // Under the showcase, above the first row: one child of the page,
        // after the showcase when there is one, before every row and row
        // placeholder — true with rows or without (a browser with one fresh
        // account may have none). The rows' fade beat, one child further
        // down, is read by the spec of the rows (dashboard-rail-showcase).
        const child = '.rails-page > ';
        await expect(
            page.locator(`${child}lib-dashboard-provider-notice`)
        ).toHaveCount(1);
        for (const before of [
            'lib-dashboard-rail',
            'lib-dashboard-rail-skeleton',
        ]) {
            await expect(
                page.locator(
                    `${child}${before} ~ lib-dashboard-provider-notice`
                )
            ).toHaveCount(0);
        }
        await expect(
            page.locator(
                `${child}lib-dashboard-provider-notice ~ lib-dashboard-hero`
            )
        ).toHaveCount(0);
        await captureCase(page, 'INDISPONIBLE');

        // The provider is back: « Retry » forgets the host's failures and
        // asks again for real; the strip leaves.
        await page.unroute(XTREAM, down);
        await notice.getByRole('button', { name: 'Retry' }).click();
        await expect(notices(page)).toHaveCount(0);
        // The provider's own host, the one its failures were recorded for.
        expect(resets.join(' ')).toContain(MOCK_SERVER);
    } finally {
        await captureCase(page, 'INDISPONIBLE-FIN');
    }
});

test('@xtream the home page warns in the last week of a subscription, until « Hide »', async ({
    page,
}) => {
    await addXtreamPortal(page, { name: 'Ending Provider' });
    const asked: string[] = [];
    await page.route(
        XTREAM,
        accountAnswer((action) => ({ payload: ENDING, action }), asked)
    );

    try {
        await page.goto('/workspace/dashboard');

        const end = page.locator('[data-test-id=dashboard-account-end]');
        await expect(end).toHaveCount(1, { timeout: 30_000 });
        await expect(end).toContainText('Your subscription ends on');
        await expect(end).toContainText('3 days left');
        // The account serves: no strip says otherwise.
        await expect(notices(page)).toHaveCount(0);
        await captureCase(page, 'BIENTOT-FINI');

        // The way out and back keeps it away: Films, then the home page.
        await end.getByRole('button', { name: 'Hide' }).click();
        await expect(end).toHaveCount(0);
        const atHome = asked.length;
        await page.locator('a[href*="/vod"]').first().click();
        await expect(page).toHaveURL(/\/vod/);
        // Films asks the account itself, after its address has changed: that
        // one is not the home page's.
        await expect.poll(() => asked.length).toBeGreaterThan(atHome);
        const before = asked.length;
        await page.locator('a[href$="/workspace/dashboard"]').first().click();
        await expect(
            page.locator('[data-test-id=dashboard-page]')
        ).toBeVisible();
        await expect(end).toHaveCount(0);
        // Within 30 s the page asks nothing more than before the warning.
        expect(asked.length).toBe(before);
    } finally {
        await captureCase(page, 'BIENTOT-FINI-FIN');
    }
});

test('@xtream the home page says the subscription is over', async ({
    page,
}) => {
    await addXtreamPortal(page, { name: 'Over Provider' });
    const asked: string[] = [];
    await page.route(
        XTREAM,
        accountAnswer((action) => ({ payload: EXPIRED, action }), asked)
    );

    try {
        await page.goto('/workspace/dashboard');

        const notice = notices(page);
        await expect(notice).toHaveCount(1, { timeout: 30_000 });
        expect(asked).toContain('get_account_info');
        await expect(notice).toHaveAttribute('data-status', 'expired');
        await expect(notice).toContainText('Account expired');
        await expect(notice).toHaveClass(/dashboard-provider-notice--error/);
    } finally {
        await captureCase(page, 'EXPIRE');
    }
});
