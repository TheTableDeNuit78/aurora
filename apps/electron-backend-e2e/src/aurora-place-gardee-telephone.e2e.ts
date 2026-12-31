import type { Page } from '@playwright/test';
import {
    AURORA_ELSEWHERE_PLAYING_GLOBAL,
    AURORA_ELSEWHERE_SEEN_GLOBAL,
    AURORA_ELSEWHERE_STOPPED_GLOBAL,
    HOSTED_SERVER_PORT,
    type AuroraOthersSeenAgo,
} from '@iptvnator/shared/interfaces';
import { HOSTED_SERVER_PORT_LOCK } from './e2e-locks';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { reloadFromMainProcess } from './renderer-reload.support';
import { enterAccount } from './support/open-active-account';
import {
    configureLiveFormat,
    liveChannels,
} from './xtream-live-format.fixture';

// The phone server's fixed port: never two such e2e at once (e2e-locks.ts).
test.describe.configure({ lock: HOSTED_SERVER_PORT_LOCK });

/**
 * C407 D (Hugo, 8 Dec 2026 at 13:04: « Pour le faux compte, tu fais le D »):
 * Hugo closes a film on his phone, starts one on the PC within the provider's
 * ~5 min — the sheet « Ce compte est déjà utilisé sur un autre appareil » came,
 * though the other device was the place the provider keeps for his phone. The
 * phone, served by this PC (T3), says what it reads to the PC's server; what
 * it SAYS it stopped now counts for « Compte plein » as this app's own stops.
 * And the other way: what the PC stops reaches its server for the phone.
 * The mock's `plein:plein` has one place, taken (aurora-scenarios.ts).
 */
const ONE_PLACE = { name: 'Une place', username: 'plein', password: 'plein' };
/** A channel of the one-place account, read on the phone. */
const PHONE_STREAM = 'http://provider.test/live/plein/plein/1.ts';

/** How many entries the PC's main process set in the page's global. */
const inPage = (page: Page, name: string) =>
    page.evaluate(
        (key) =>
            (window as unknown as Record<string, unknown[] | undefined>)[key]
                ?.length ?? 0,
        name
    );

test('@compte-plein @electron the place Hugo’s phone just let go is his: no « Compte plein » sheet (C407 D)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir, {
        args: ['--autoplay-policy=no-user-gesture-required'],
    });
    const origin = `http://127.0.0.1:${HOSTED_SERVER_PORT}`;
    try {
        const page = app.mainWindow;
        await configureLiveFormat(page, 'html5');
        await addXtreamPortal(page, ONE_PLACE);
        await waitForXtreamWorkspaceReady(page);

        await openSettings(page);
        await openSettingsSection(page, 'server');
        // The section stays hidden while the state reads « unavailable »
        // (settings-hosted-server.component.html:1): wait for it to be read,
        // with the reason when it never is (3R-E2E-T3-CHARGE).
        await expect(
            page.getByTestId('hosted-server-status'),
            'the server state never read « Server stopped »: a slow section, or the server files missing (dist/apps/web-backend/main.cjs, dist/apps/hosted-pwa — hosted-server.service.ts:220-223)'
        ).toHaveText('Server stopped', { timeout: 30_000 });
        await page.getByTestId('hosted-server-start').click();
        await expect(page.getByTestId('hosted-server-status')).toHaveText(
            'Server running'
        );
        const code = await page.evaluate(() =>
            (
                window as unknown as {
                    electron: { hostedServerAccessCode(): Promise<string> };
                }
            ).electron.hostedServerAccessCode()
        );
        const { instanceId } = await (
            await fetch(origin + '/api/v1/instance')
        ).json();
        const tell = (urls: string[], seen?: AuroraOthersSeenAgo[]) =>
            fetch(origin + '/api/v1/aurora/playing', {
                method: 'PUT',
                headers: {
                    Authorization: `Bearer ${code}`,
                    'x-iptvnator-instance-id': instanceId,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ device: 'phone-e2e', urls, seen }),
            });

        const sheet = page.locator('[data-test-id="account-full-sheet"]');
        const player = page.locator('app-web-player-view');

        // The phone reads on the account: its place is someone else's, as
        // the provider sees it — the sheet, as before; it says whose:
        // 4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1 (C560 point 1 B, Hugo,
        // 16 Dec 2026 at 16:38: « 5 oui ») — « ton téléphone », no longer
        // « un autre appareil » (the e2e app speaks English).
        expect((await tell([PHONE_STREAM])).status).toBe(200);
        await expect
            .poll(() => inPage(page, AURORA_ELSEWHERE_PLAYING_GLOBAL))
            .toBe(1);
        await enterAccount(page, { title: ONE_PLACE.name, tab: 'live' });
        await page.locator('.context-panel .category-item').first().click();
        await liveChannels(page).nth(0).click();
        await expect(sheet).toBeVisible({ timeout: 15_000 });
        // The sheet as Hugo sees it, before its words are judged: its
        // capture before and after (notes/captures-cases/).
        await page.screenshot({
            path: test.info().outputPath('compte-plein-ton-telephone.png'),
        });
        await expect(sheet.locator('#account-full-phrase')).toHaveText(
            'This account is already in use on your phone.'
        );
        await sheet.locator('[data-test-id="account-full-cancel"]').click();
        await expect(sheet).toBeHidden();
        await expect(player).toHaveCount(0);

        // Hugo closes it on his phone: the provider keeps that place ~5 min,
        // his — the next channel starts at once.
        expect((await tell([])).status).toBe(200);
        await expect
            .poll(() => inPage(page, AURORA_ELSEWHERE_PLAYING_GLOBAL))
            .toBe(0);
        // Soft: without D the page never gets the stop — the run goes on to
        // show what Hugo saw, the sheet coming back.
        await expect
            .configure({ soft: true })
            .poll(() => inPage(page, AURORA_ELSEWHERE_STOPPED_GLOBAL), {
                message: 'the phone’s stop never reached the page',
                timeout: 5_000,
            })
            .toBe(1);
        await liveChannels(page).nth(1).click();
        await expect(sheet.or(player).first()).toBeVisible({
            timeout: 15_000,
        });
        await expect(sheet).toHaveCount(0);
        await expect(player).toBeVisible();

        // The other way: the PC lets that channel go (the next one plays on
        // its own place) — its server keeps the stop for the phone's
        // « Compte plein », never for the PC, which counts it itself.
        const stopsFor = async (except: string) => {
            const answer = await fetch(
                `${origin}/api/v1/aurora/playing?except=${except}`,
                {
                    headers: {
                        Authorization: `Bearer ${code}`,
                        'x-iptvnator-instance-id': instanceId,
                    },
                }
            );
            expect(answer.status).toBe(200);
            const body = (await answer.json()) as {
                stopped?: { url: string; agoMs: number }[];
            };
            return (body.stopped ?? []).map((stop) => stop.url);
        };
        await liveChannels(page).nth(2).click();
        await expect(sheet).toHaveCount(0);
        await expect(player).toBeVisible();
        await expect
            .poll(
                async () =>
                    (await stopsFor('phone-e2e')).some(
                        (url) =>
                            url.includes('/live/plein/plein/') &&
                            url !== PHONE_STREAM
                    ),
                {
                    message: 'the PC’s stop never reached its server',
                    timeout: 10_000,
                }
            )
            .toBe(true);
        // The PC reads its server without its own stops: the phone's alone.
        expect(await stopsFor('pc')).toEqual([PHONE_STREAM]);

        // 4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1 (2/2, C560 point 1 B):
        // what the PC reads now — the channel playing — reaches its server
        // too, for the phone's sheet to say « ton PC »; never for the PC.
        const pcFor = async (except: string) => {
            const answer = await fetch(
                `${origin}/api/v1/aurora/playing?except=${except}`,
                {
                    headers: {
                        Authorization: `Bearer ${code}`,
                        'x-iptvnator-instance-id': instanceId,
                    },
                }
            );
            expect(answer.status).toBe(200);
            const { pc = [] } = (await answer.json()) as { pc?: string[] };
            return pc;
        };
        await expect
            .poll(
                async () =>
                    (await pcFor('phone-e2e')).filter((url) =>
                        url.includes('/live/plein/plein/')
                    ).length,
                {
                    message: 'what the PC reads never reached its server',
                    timeout: 10_000,
                }
            )
            .toBe(1);
        expect(await pcFor('pc')).toEqual([]);

        // DEFAUT-PARENT-COUPE-SIX-MINUTES (24 Dec 2026): whom one of them saw
        // on an account this evening, the other knows too, or its next start
        // could cut them. The phone's:
        const seenFor = async (except: string) => {
            const answer = await fetch(
                `${origin}/api/v1/aurora/playing?except=${except}`,
                {
                    headers: {
                        Authorization: `Bearer ${code}`,
                        'x-iptvnator-instance-id': instanceId,
                    },
                }
            );
            const { othersSeen = [] } = (await answer.json()) as {
                othersSeen?: AuroraOthersSeenAgo[];
            };
            return othersSeen.map(({ username }) => username).sort();
        };
        await tell([], [{ username: 'by-the-phone', agoMs: 60_000 }]);
        await expect
            .poll(() => inPage(page, AURORA_ELSEWHERE_SEEN_GLOBAL), {
                message: 'whom the phone saw never reached the page',
                timeout: 10_000,
            })
            .toBe(1);
        // The PC's, known again when Aurora opens again the same evening. The
        // main process reloads the page: page.reload() finds no file there.
        await page.evaluate(
            (at) =>
                localStorage.setItem(
                    'aurora-others-seen',
                    JSON.stringify({ 'by-the-pc': at })
                ),
            Date.now() - 60_000
        );
        await reloadFromMainProcess(app);
        await expect
            .poll(() => seenFor('phone-e2e'), {
                message: 'whom the PC saw never reached its server',
                timeout: 20_000,
            })
            .toEqual(expect.arrayContaining(['by-the-pc', 'by-the-phone']));
        expect(await seenFor('pc')).toEqual(['by-the-phone']);
    } finally {
        await closeElectronApp(app);
    }
});
