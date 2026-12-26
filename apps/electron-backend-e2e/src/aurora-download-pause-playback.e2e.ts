import { mkdirSync } from 'fs';
import { join } from 'path';
import type { Page } from '@playwright/test';
import { HOSTED_SERVER_PORT } from '@iptvnator/shared/interfaces';
import { HOSTED_SERVER_PORT_LOCK } from './e2e-locks';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { createThrottledRangeServer } from './downloads.e2e-support';
import { closeDesktopMini } from './playable-stream-fixture';
import { makeHeavyFilm } from './sound-film.fixture';
import { passTime } from './support/fake-time';
import { enterAccount } from './support/open-active-account';
import { startSlowXtreamPortal } from './support/slow-xtream-portal';
import { openBarTab, openDownloads } from './workspace-bar.helpers';
import {
    configureLiveFormat,
    liveChannels,
} from './xtream-live-format.fixture';

// The phone server's fixed port: never two such e2e at once (e2e-locks.ts).
test.describe.configure({ lock: HOSTED_SERVER_PORT_LOCK });

/**
 * C226 b (Hugo, 30 Nov 2026 at 15:24: « Sinon B »): on a one-place plan the
 * provider keeps the most recent connection, so a channel and a download of
 * the same account cut each other — the image froze ~34 s in, twice out of
 * twice in the exe at 15:50-15:53. A start on such an account now pauses the
 * account's download, says so, and resumes it once the player is gone.
 * The mock's `plein:plein` has one place (aurora-scenarios.ts).
 */
const ONE_PLACE = { name: 'Une place', username: 'plein', password: 'plein' };

/**
 * The mock's `pleindeux:pleindeux`: two places, both counted — one held by
 * another device, the other by the download this file starts.
 */
const TWO_PLACES = {
    name: 'Deux places',
    username: 'pleindeux',
    password: 'pleindeux',
};

type Account = typeof ONE_PLACE & { serverUrl?: string };

type ElectronApp = Awaited<ReturnType<typeof launchElectronApp>>;

async function downloadStatus(page: Page, id: number): Promise<string | null> {
    return page.evaluate(
        async (downloadId) =>
            ((await window.electron?.downloadsGetList?.()) ?? []).find(
                (item) => item.id === downloadId
            )?.status ?? null,
        id
    );
}

async function accountId(page: Page, name: string): Promise<string> {
    const playlistId = await page.evaluate(
        async (title) =>
            ((await window.electron?.dbGetAppPlaylistMetas?.()) ?? []).find(
                (entry) => entry.title === title
            )?._id ?? '',
        name
    );
    expect(playlistId).not.toBe('');
    return playlistId;
}

/** Starts a slow download in a folder already picked; returns its id. */
async function startDownload(
    page: Page,
    download: {
        playlistId: string;
        xtreamId: number;
        title: string;
        url: string;
        downloadFolder: string;
        posterUrl?: string;
    }
): Promise<number> {
    const started = await page.evaluate(
        async (request) =>
            window.electron?.downloadsStart?.({
                ...request,
                contentType: 'vod',
            }),
        download
    );
    expect(started?.error ?? null).toBeNull();
    const id = started?.id as number;
    expect(id).toEqual(expect.any(Number));
    await expect
        .poll(() => downloadStatus(page, id), { timeout: 20_000 })
        .toBe('downloading');
    return id;
}

/**
 * The one-place account (or `options.account`), then a slow download of it
 * in a folder picked by the UI (the main process only writes into a folder
 * its native dialog gave, as downloads.e2e.ts: the dialog is stubbed).
 * Returns the download's id.
 */
async function downloadFromOnePlace(
    app: ElectronApp,
    dataDir: string,
    url: string,
    folderName: string,
    options: { account?: Account; title?: string; posterUrl?: string } = {}
): Promise<number> {
    const page = app.mainWindow;
    const account = options.account ?? ONE_PLACE;
    await addXtreamPortal(page, account);
    await waitForXtreamWorkspaceReady(page);
    const playlistId = await accountId(page, account.name);
    const folder = join(dataDir, folderName);
    mkdirSync(folder, { recursive: true });
    await app.electronApp.evaluate(({ dialog }, picked) => {
        dialog.showOpenDialog = async () =>
            ({
                canceled: false,
                filePaths: [picked],
            }) as Awaited<ReturnType<typeof dialog.showOpenDialog>>;
    }, folder);
    await openDownloads(page);
    await page.getByRole('button', { name: 'Change Folder' }).click();
    await expect(page.getByTestId('downloads-folder')).toContainText(
        folderName
    );
    return startDownload(page, {
        playlistId,
        xtreamId: 7474,
        title: options.title ?? 'E2E Film en cours',
        url,
        downloadFolder: folder,
        ...(options.posterUrl ? { posterUrl: options.posterUrl } : {}),
    });
}

test('@downloads @electron on a one-place plan, a channel, then the phone reading, pause the account’s download, which resumes once the player is gone (C226 b, 3R-T3)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(240_000);
    await resetMockServers(request, ['xtream']);
    // 96 KiB at 2 KiB a second after the first 16: the transfer stays alive
    // ~40 s unless it is paused; a Range resume finishes at once.
    const rangeServer = await createThrottledRangeServer(1000);
    const phoneRangeServer = await createThrottledRangeServer(1000);
    const app = await launchElectronApp(dataDir, {
        args: ['--autoplay-policy=no-user-gesture-required'],
    });
    const origin = `http://127.0.0.1:${HOSTED_SERVER_PORT}`;
    try {
        const page = app.mainWindow;
        await configureLiveFormat(page, 'html5');
        const id = await downloadFromOnePlace(
            app,
            dataDir,
            rangeServer.url,
            'e2e-c226'
        );

        // A channel of the same account: the download is this app's own
        // place, so no sheet — unless the plan reads full, then « Lancer
        // quand même ». Either way, the start goes ahead.
        await enterAccount(page, { title: ONE_PLACE.name, tab: 'live' });
        await page.locator('.context-panel .category-item').first().click();
        await liveChannels(page).first().click();
        const sheet = page.locator('[data-test-id="account-full-sheet"]');
        const player = page.locator('app-web-player-view');
        await expect(sheet.or(player).first()).toBeVisible({
            timeout: 15_000,
        });
        if (await sheet.isVisible()) {
            await sheet.locator('[data-test-id="account-full-start"]').click();
        }
        await expect(player).toBeVisible({ timeout: 15_000 });

        // The download pauses, with one small word on the screen.
        await expect(
            page.getByText('Download paused while you watch')
        ).toBeVisible({ timeout: 10_000 });
        await expect
            .poll(() => downloadStatus(page, id), { timeout: 15_000 })
            .toBe('paused');
        // It stays paused while the channel plays, past the 20 s after which
        // a start that never reached the player gives the place back
        // (PLAYBACK_PAUSE_ARM_TIMEOUT_MS): the player's stream is seen.
        await page.waitForTimeout(21_000);
        expect(await downloadStatus(page, id)).toBe('paused');
        await expect(player).toBeVisible();

        // Leaving Direct keeps the channel in the mini (4b-1): it still
        // takes the account's one place, so the download stays paused.
        await openDownloads(page);
        await page.waitForTimeout(3_000);
        await expect(player).toBeVisible();
        expect(await downloadStatus(page, id)).toBe('paused');
        // The mini closed, the download resumes by itself and finishes from
        // its partial file, by a Range request.
        await closeDesktopMini(page);
        await expect(player).toHaveCount(0);
        await expect
            .poll(() => downloadStatus(page, id), { timeout: 30_000 })
            .toBe('completed');
        expect(rangeServer.requests.some((entry) => entry.range)).toBe(true);

        // 3R-T3-tel-pendant-telechargement: Hugo's phone, served by this PC
        // (T3), is a player of the account too. Its page tells the PC's
        // server what it reads (`aurora-playing-report.ts`, PUT
        // /api/v1/aurora/playing, renewed every 15 s); the PC pauses the
        // account's download — another one, from its own server — the same
        // way, and resumes it once the phone has stopped.
        const phoneId = await startDownload(page, {
            playlistId: await accountId(page, ONE_PLACE.name),
            xtreamId: 7475,
            title: 'E2E Film du téléphone',
            url: phoneRangeServer.url,
            downloadFolder: join(dataDir, 'e2e-c226'),
        });

        await openSettings(page);
        await openSettingsSection(page, 'server');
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
        const tell = (urls: string[]) =>
            fetch(origin + '/api/v1/aurora/playing', {
                method: 'PUT',
                headers: {
                    Authorization: `Bearer ${code}`,
                    'x-iptvnator-instance-id': instanceId,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ device: 'phone-e2e', urls }),
            });
        // A channel of the one-place account, read on the phone.
        const phoneStream = 'http://provider.test/live/plein/plein/1.ts';

        // The PC still downloads: nothing reads from the account yet.
        await expect
            .poll(() => downloadStatus(page, phoneId))
            .toBe('downloading');
        expect((await tell([phoneStream])).status).toBe(200);
        await expect(
            page.getByText('Download paused while you watch')
        ).toBeVisible({ timeout: 10_000 });
        await expect
            .poll(() => downloadStatus(page, phoneId), { timeout: 15_000 })
            .toBe('paused');
        // The phone renews its word while it reads: the download stays
        // paused past the 20 s of a start that never reached a player.
        await page.waitForTimeout(12_000);
        expect((await tell([phoneStream])).status).toBe(200);
        await page.waitForTimeout(10_000);
        // read once: the 22 s are over, it must not have resumed by now
        expect(await downloadStatus(page, phoneId)).toBe('paused');

        // The phone stops: the download resumes by itself and finishes from
        // its partial file, by a Range request.
        expect((await tell([])).status).toBe(200);
        await expect
            .poll(() => downloadStatus(page, phoneId), { timeout: 30_000 })
            .toBe('completed');
        expect(phoneRangeServer.requests.some((entry) => entry.range)).toBe(
            true
        );
    } finally {
        await closeElectronApp(app);
        await rangeServer.close();
        await phoneRangeServer.close();
    }
});

/**
 * IDEE-160 (« Une longue pause rend ta place », his choice of 22 Dec 2026).
 * What jest cannot see: made small under a copy of its picture, the paused
 * film loses its connection to Chromium itself, in this player and its page;
 * and the request that follows his « Lecture » goes through Electron's gate.
 */
test('@downloads @electron @playback a film paused for fifteen minutes gives its place back to the download, its picture untouched, then plays on at « Lecture » (idea 160)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(240_000);
    await resetMockServers(request, ['xtream']);
    const rangeServer = await createThrottledRangeServer(1000);
    const portal = await startSlowXtreamPortal(
        {},
        // As heavy as a real one: its ten seconds ahead read, Chromium keeps
        // the connection open and waits. Only once asleep does it close it.
        { file: makeHeavyFilm(), type: 'video/x-matroska' }
    );
    const app = await launchElectronApp(dataDir, {
        args: ['--autoplay-policy=no-user-gesture-required'],
    });
    try {
        const page = app.mainWindow;
        const id = await downloadFromOnePlace(
            app,
            dataDir,
            rangeServer.url,
            'e2e-longue-pause',
            { account: { ...ONE_PLACE, serverUrl: portal.origin } }
        );
        await page.clock.install();
        await openBarTab(page, 'Movies');
        await expect(page).toHaveURL(/\/vod/);
        await page
            .locator('app-workspace-context-panel .category-item:visible')
            .first()
            .click();
        await page
            .locator('.category-content-layout mat-card')
            .first()
            .click({ timeout: 20_000 });
        const start = page.locator('[data-testid="vod-primary-action"]');
        await expect(start).toBeEnabled({ timeout: 20_000 });
        await start.click();

        const video = page.locator('video').first();
        const film = () =>
            video.evaluate((element) => {
                const player = element as HTMLVideoElement;
                const { x, y, width, height } = player.getBoundingClientRect();
                const { buffered } = player;
                return {
                    second: player.currentTime,
                    held: buffered.length
                        ? buffered.end(buffered.length - 1)
                        : 0,
                    box: { x, y, width, height },
                    // Never the screen: Chromium takes one pixel of height off
                    // a full-screen window while another app is in front
                    // (`OnBackgroundFullscreen`), as when two tests run.
                    window: {
                        x: 0,
                        y: 0,
                        width: window.innerWidth,
                        height: window.innerHeight,
                    },
                };
            });
        const second = async () => (await film()).second;
        /** The player shows them under his mouse. */
        const showButtons = async () => {
            const { x, y } = (await film()).box;
            await page.mouse.move(x + 40, y + 40);
            await page.mouse.move(x + 60, y + 60);
        };
        await expect.poll(second, { timeout: 60_000 }).toBeGreaterThan(2);
        await expect
            .poll(() => downloadStatus(page, id), { timeout: 15_000 })
            .toBe('paused');

        // Over the whole screen: smaller, in its page, a paused film loses its
        // connection to Chromium after 15 to 20 s, made small or not.
        await showButtons();
        await page.getByRole('button', { name: 'Enter fullscreen' }).click();
        await expect
            .poll(() =>
                video.evaluate(
                    (element) =>
                        document.fullscreenElement !== null &&
                        element.clientWidth === window.innerWidth
                )
            )
            .toBe(true);
        await video.evaluate((element) =>
            (element as HTMLVideoElement).pause()
        );
        await expect.poll(() => portal.filmsRead()).toBe(1);
        const paused = await film();
        expect(paused.box).toEqual(paused.window);
        await page.screenshot({
            path: test.info().outputPath('longue-pause-avant.png'),
        });
        // Nobody else on the account: its one place was the film's.
        portal.rewrite('get_account_info', ({ user_info }) => {
            user_info['active_cons'] = '0';
        });
        await passTime(page, 15 * 60_000, 5 * 60_000);

        // Small, under a copy that covers exactly what he was looking at.
        const copy = page.locator('.html-video-player-picture canvas');
        const covers = await copy.evaluate((element) => {
            const { x, y, width, height } = element.getBoundingClientRect();
            return { x, y, width, height };
        });
        await page.screenshot({
            path: test.info().outputPath('longue-pause-endormi.png'),
        });
        // To that pixel: the copy keeps the size the film had.
        for (const side of ['x', 'y', 'width', 'height'] as const)
            expect(
                Math.abs(covers[side] - paused.box[side]),
                side
            ).toBeLessThanOrEqual(1);

        // Chromium lets go of it; its size again, the copy gone.
        await expect
            .poll(() => portal.filmsRead(), { timeout: 30_000 })
            .toBe(0);
        await expect(copy).toHaveCount(0);
        const asleep = await film();
        expect(asleep.box).toEqual(asleep.window);
        // The download goes on by itself.
        await expect
            .poll(() => downloadStatus(page, id), { timeout: 45_000 })
            .toBe('completed');

        // « Lecture »: the account asked, the film on from the same second,
        // and past what it held — its next request was let through.
        const asked = portal.asked('get_account_info');
        await showButtons();
        await page.getByTestId('player-controls-play').click();
        await expect
            .poll(() => portal.asked('get_account_info'))
            .toBeGreaterThan(asked);
        await expect
            .poll(() => portal.filmsRead(), { timeout: 20_000 })
            .toBe(1);
        // read once: a film started over would get there too
        expect(await second()).toBeGreaterThanOrEqual(paused.second - 0.5);
        await expect
            .poll(second, { timeout: 60_000 })
            .toBeGreaterThan(asleep.held + 1);
        await expect(
            page.getByTestId('playback-diagnostic-banner')
        ).toHaveCount(0);
    } finally {
        await closeElectronApp(app);
        await rangeServer.close();
        await portal.close();
    }
});

/** The app in French, as Hugo sees it — the suite runs in English. */
async function speakFrench(page: Page): Promise<void> {
    await openSettings(page);
    await openSettingsSection(page, 'general');
    await page.getByTestId('select-language').click();
    await page.getByTestId('fr').click();
    await saveSettings(page);
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
}

/** The download's small image, drawn here: no request leaves the machine. */
const DOWNLOAD_POSTER =
    'data:image/svg+xml,' +
    encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="180">' +
            '<defs><linearGradient id="d" x1="0" y1="0" x2="1" y2="1">' +
            '<stop offset="0" stop-color="#1d2a3a"/>' +
            '<stop offset="1" stop-color="#0e1118"/></linearGradient>' +
            '<radialGradient id="l" cx="0.72" cy="0.28" r="0.7">' +
            '<stop offset="0" stop-color="#4678aa" stop-opacity="0.65"/>' +
            '<stop offset="1" stop-color="#4678aa" stop-opacity="0"/>' +
            '</radialGradient></defs>' +
            '<rect width="120" height="180" fill="url(#d)"/>' +
            '<rect width="120" height="180" fill="url(#l)"/></svg>'
    );

/**
 * 3R-COMPTE-PLEIN-TELECHARGEMENT-JAMAIS-CAPTURE-F1 (Hugo #2251, 8 Dec 2026
 * at 08:24: « La maquette du PC, faudrait voir si toute la maquette est bien
 * ce qui correspond aux écrans. »): frame 1 of the « Compte plein » mock-up
 * (notes/maquettes-validees/compte-plein.html) — « Ton téléchargement occupe
 * une place », the download's title and small image — had never been seen in
 * the app: on `plein:plein` the download is the only connection counted, so
 * nobody else holds a part and the sheet never comes (the « unless the plan
 * reads full » above). On two places, one held elsewhere and one by the
 * download, « Lecture » on a film of the account asks first, and the sheet
 * names the download. « Annuler » starts nothing and leaves the download
 * running; « Lancer quand même » starts the film and pauses the download
 * (C226 b).
 */
test('@downloads @electron on a full plan, a film’s « Lecture » names the account’s download that holds a place — the mock-up’s frame 1, captured', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['xtream']);
    // 2 KiB every 2 s after the first 16: the transfer stays alive ~80 s,
    // « downloading » all along the sheet's two openings.
    const rangeServer = await createThrottledRangeServer(2000);
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        // 1280 × 800: the mock-up's frame, to set the capture beside it.
        await page.setViewportSize({ width: 1280, height: 800 });
        const id = await downloadFromOnePlace(
            app,
            dataDir,
            rangeServer.url,
            'e2e-compte-plein',
            {
                account: TWO_PLACES,
                title: 'L’Hiver à Ouessant',
                posterUrl: DOWNLOAD_POSTER,
            }
        );
        await speakFrench(page);

        // A film of the same account (the only one, so the active one), its
        // sheet, « Lecture » — the bar now says « Films » (enterAccount
        // looks for « Movies »).
        await openBarTab(page, 'Films');
        await expect(page).toHaveURL(/\/vod/);
        await page
            .locator('app-workspace-context-panel .category-item:visible')
            .first()
            .click();
        const card = page.locator('.category-content-layout mat-card').first();
        await expect(card).toBeVisible({ timeout: 20_000 });
        await card.click();
        const play = page.locator('[data-testid="vod-primary-action"]');
        await expect(play).toBeEnabled({ timeout: 20_000 });
        await play.click();

        const sheet = page.locator('[data-test-id="account-full-sheet"]');
        const anyPlayer = page.locator('app-web-player-view');
        await expect(sheet).toBeVisible({ timeout: 15_000 });
        await expect(sheet.locator('.account-full-sheet__label')).toHaveText(
            'Compte plein'
        );
        await expect(sheet.locator('.account-full-sheet__phrase')).toHaveText(
            'Ton téléchargement occupe une place :'
        );
        await expect(
            sheet.locator('[data-test-id="account-full-title"]')
        ).toHaveText('L’Hiver à Ouessant');
        // Its small image, drawn — not the empty square of a download
        // without one.
        await expect
            .poll(() =>
                sheet
                    .locator('img.account-full-sheet__image')
                    .evaluate(
                        (image: HTMLImageElement) =>
                            image.complete && image.naturalWidth > 0
                    )
            )
            .toBe(true);
        // The frame Hugo retouched on 27 Nov 2026 (aurora-compte-plein.e2e.ts,
        // web): it stops at its content, the label has air under it,
        // « Lancer quand même » has the app's violet.
        const look = await sheet.evaluate((frame) => {
            const right = (element: Element | null) =>
                element ? element.getBoundingClientRect().right : 0;
            const phrase = frame.querySelector('.account-full-sheet__phrase');
            const text = document.createRange();
            if (phrase) text.selectNodeContents(phrase);
            const contentRight = Math.max(
                0,
                ...[...text.getClientRects()].map((rect) => rect.right),
                ...[
                    ...frame.querySelectorAll(
                        'button, .account-full-sheet__image, .account-full-sheet__who b'
                    ),
                ].map((element) => right(element))
            );
            const label = frame
                .querySelector('.account-full-sheet__label')
                ?.getBoundingClientRect();
            const start = frame.querySelector(
                '[data-test-id="account-full-start"]'
            );
            return {
                emptyRight: frame.getBoundingClientRect().right - contentRight,
                airUnderLabel:
                    (phrase?.getBoundingClientRect().top ?? 0) -
                    (label?.bottom ?? 0),
                startBackground: start
                    ? getComputedStyle(start).backgroundImage
                    : '',
            };
        });
        expect(look.emptyRight).toBeLessThanOrEqual(42);
        expect(look.airUnderLabel).toBeGreaterThanOrEqual(12);
        expect(look.startBackground).toContain('rgb(106, 92, 255)');
        await page.screenshot({
            animations: 'disabled',
            path: test.info().outputPath('compte-plein-telechargement.png'),
        });

        // « Annuler »: nothing starts, the download goes on.
        await sheet.locator('[data-test-id="account-full-cancel"]').click();
        await expect(sheet).toHaveCount(0);
        await expect(anyPlayer).toHaveCount(0);
        expect(await downloadStatus(page, id)).toBe('downloading');

        // « Lancer quand même »: the film starts, the download pauses.
        await play.click();
        await expect(sheet).toBeVisible({ timeout: 15_000 });
        await sheet.locator('[data-test-id="account-full-start"]').click();
        await expect(
            page.locator('app-portal-inline-player app-web-player-view')
        ).toBeVisible({ timeout: 15_000 });
        await expect
            .poll(() => downloadStatus(page, id), { timeout: 15_000 })
            .toBe('paused');
    } finally {
        await closeElectronApp(app);
        await rangeServer.close();
    }
});
