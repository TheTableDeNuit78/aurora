/**
 * C228 d — a film or an episode sent to the TV (Chromecast).
 *
 * Hugo, 30 Nov 2026 at 17:13: « Ce que moi je veux, c'est Chromecast. Sur
 * l'application, on ouvre le film pour le mettre direct sur la télé »; at
 * 18:24: « pour les series faudrait faire en mode jenvoie un episode et ca
 * enchaine et si je quitte le chrome cast ca enregistre ou je suis et quelles
 * serie ou episode j'ai vu , pareil pour film ».
 *
 * Only ever against a fake Cast TV on 127.0.0.1 (Hugo, 18:28: « il faut rien
 * envoye a la tele »): the app is handed that one device by
 * AURORA_CAST_TEST_DEVICES and searches no network. The fake TV speaks the
 * Cast protocol over TLS, reads the start of every stream it is given, and
 * lets the test move its clock, end the film or stop it from the remote.
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import {
    AURORA_TV_REQUESTS_PATH,
    AURORA_TV_STATUS_PATH,
    HOSTED_SERVER_PORT,
    type AuroraTvAnswer,
    type AuroraTvStatusState,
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
    workspaceRoot,
    xtreamMockServer,
} from './electron-test-fixtures';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

// The phone server's fixed port: never two such e2e at once (e2e-locks.ts).
test.describe.configure({ lock: HOSTED_SERVER_PORT_LOCK });

/** 30 s of 320×240 H.264 with AAC sound, in MP4. */
function makeFilm(): Buffer {
    const ffmpeg = require('ffmpeg-static') as string;
    const dir = mkdtempSync(join(tmpdir(), 'aurora-cast-'));
    const file = join(dir, 'film.mp4');
    try {
        execFileSync(
            ffmpeg,
            [
                '-hide_banner',
                '-loglevel',
                'error',
                '-f',
                'lavfi',
                '-i',
                'testsrc=size=320x240:rate=25',
                '-f',
                'lavfi',
                '-i',
                'sine=frequency=440:sample_rate=48000',
                '-t',
                '30',
                '-c:v',
                'libx264',
                '-preset',
                'ultrafast',
                '-pix_fmt',
                'yuv420p',
                '-g',
                '25',
                '-c:a',
                'aac',
                '-b:a',
                '128k',
                '-movflags',
                '+faststart',
                file,
            ],
            { windowsHide: true, stdio: 'ignore' }
        );
        return readFileSync(file);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

/** The mock portal's catalog, with every film and episode served as `film`. */
async function createFilmPortal(film: Buffer) {
    const server = createServer(async (request, response) => {
        const incoming = new URL(request.url ?? '/', xtreamMockServer);
        if (/^\/(movie|series)\//.test(incoming.pathname)) {
            const range = /^bytes=(\d+)-(\d*)$/.exec(
                request.headers.range ?? ''
            );
            const start = range ? Number(range[1]) : 0;
            const end = range?.[2]
                ? Math.min(Number(range[2]), film.length - 1)
                : film.length - 1;
            response
                .writeHead(range ? 206 : 200, {
                    'content-type': 'video/mp4',
                    'cache-control': 'no-store',
                    'accept-ranges': 'bytes',
                    'content-length': end - start + 1,
                    ...(range
                        ? {
                              'content-range': `bytes ${start}-${end}/${film.length}`,
                          }
                        : {}),
                })
                .end(film.subarray(start, end + 1));
            return;
        }
        try {
            const upstream = new URL(xtreamMockServer);
            upstream.pathname = incoming.pathname;
            upstream.search = incoming.search;
            const result = await fetch(upstream, {
                signal: AbortSignal.timeout(10_000),
            });
            response
                .writeHead(result.status, {
                    'content-type': 'application/json',
                })
                .end(await result.text());
        } catch {
            response.writeHead(502).end();
        }
    });
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
        throw new Error('Missing port');
    }
    return {
        origin: `http://127.0.0.1:${address.port}`,
        close: () =>
            new Promise<void>((resolve, reject) => {
                server.close((error) => (error ? reject(error) : resolve()));
                server.closeAllConnections();
            }),
    };
}

interface FakeTvLoad {
    contentId: string;
    contentType: string;
    /** Where the LOAD asked the TV to start. */
    currentTime: number;
    title?: string;
    subtitle?: string;
    head: string | null;
    /** An HLS list's whole length, as the TV read it in the list. */
    listSeconds: number | null;
    error: string | null;
}

interface FakeTvState {
    connected: boolean;
    connections: number;
    playerState: string;
    time: number;
    loads: FakeTvLoad[];
}

/** The fake TV of `fake-cast-tv-server.ts`, on free ports of 127.0.0.1. */
async function startFakeTv() {
    const child = spawn(
        process.execPath,
        [
            '--import',
            'tsx',
            'apps/electron-backend/src/app/services/cast/testing/fake-cast-tv-server.ts',
        ],
        {
            cwd: workspaceRoot,
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
            env: {
                ...process.env,
                FAKE_CAST_TV_PORT: '0',
                FAKE_CAST_TV_CONTROL_PORT: '0',
                TSX_TSCONFIG_PATH: 'tsconfig.base.json',
            },
        }
    );
    let output = '';
    child.stdout.on('data', (data) => {
        output += data.toString();
    });
    child.stderr.on('data', (data) => {
        output += data.toString();
    });
    let ports: { tls: number; control: number } | null = null;
    await expect
        .poll(
            () => {
                if (child.exitCode !== null) {
                    throw new Error(`The fake TV exited: ${output}`);
                }
                const ready = /fake-cast-tv ready tls=(\d+) control=(\d+)/.exec(
                    output
                );
                if (ready) {
                    ports = {
                        tls: Number(ready[1]),
                        control: Number(ready[2]),
                    };
                }
                return ports !== null;
            },
            { timeout: 30_000 }
        )
        .toBe(true);
    const { tls, control } = ports as unknown as {
        tls: number;
        control: number;
    };
    const door = `http://127.0.0.1:${control}`;
    return {
        tlsPort: tls,
        state: async (): Promise<FakeTvState> =>
            (await (await fetch(`${door}/state`)).json()) as FakeTvState,
        post: async (path: string): Promise<void> => {
            const answer = await fetch(`${door}${path}`, { method: 'POST' });
            if (!answer.ok) {
                throw new Error(`fake TV ${path}: ${answer.status}`);
            }
        },
        stop: async (): Promise<void> => {
            await fetch(`${door}/quit`, { method: 'POST' }).catch(
                () => undefined
            );
            await new Promise<void>((resolve) => {
                if (child.exitCode !== null) {
                    resolve();
                    return;
                }
                const timer = setTimeout(() => {
                    child.kill('SIGKILL');
                    resolve();
                }, 5_000);
                child.once('exit', () => {
                    clearTimeout(timer);
                    resolve();
                });
            });
        },
    };
}

type FakeTv = Awaited<ReturnType<typeof startFakeTv>>;

/** The app's own buttons carry `data-testid`; getByTestId here reads `data-test-id`. */
const testid = (scope: Page | Locator, id: string): Locator =>
    scope.locator(`[data-testid="${id}"]`);

/**
 * « Sur quelle télé ? » always comes, even with one TV on (Hugo, 1 Dec.
 * 2026 at 15:07): nothing leaves before the TV is picked in it.
 */
async function pickTv(page: Page, name = 'Fausse télé'): Promise<void> {
    const list = testid(page, 'tv-cast-choose');
    await expect(list).toBeVisible({ timeout: 20_000 });
    await testid(list, 'tv-cast-device').filter({ hasText: name }).click();
    await expect(list).toHaveCount(0);
}

interface SavedPosition {
    id: number;
    at: number;
    duration: number | null;
}

const savedPositions = (
    page: Page,
    playlistId: string,
    type: 'vod' | 'episode'
): Promise<SavedPosition[]> =>
    page.evaluate(
        async ({ id, kind }) =>
            (await window.electron.dbGetAllPlaybackPositions(id))
                .filter((row) => row.contentType === kind)
                .map((row) => ({
                    id: Number(row.contentXtreamId),
                    at: row.positionSeconds,
                    duration: row.durationSeconds ?? null,
                })),
        { id: playlistId, kind: type }
    );

/** The load the TV got last, once it has read the start of its stream. */
async function lastLoad(tv: FakeTv) {
    const state = await tv.state();
    const load = state.loads.at(-1);
    return {
        count: state.loads.length,
        relay: load?.contentId.includes('/audio-relay/') ?? false,
        // The whole film as an HLS list: its length, native seeks (C275 b).
        hls: load?.contentType === 'application/x-mpegURL',
        seconds:
            load?.listSeconds === null || load?.listSeconds === undefined
                ? null
                : Math.round(load.listSeconds),
        head: load?.head ?? null,
        playerState: state.playerState,
    };
}

test.describe('Aurora: a film or an episode on the TV (C228 d)', () => {
    let tv: FakeTv;
    let portal: Awaited<ReturnType<typeof createFilmPortal>>;

    test.beforeAll(async () => {
        portal = await createFilmPortal(makeFilm());
        tv = await startFakeTv();
    });

    test.afterAll(async () => {
        await tv?.stop();
        await portal?.close();
    });

    async function openApp(dataDir: string) {
        const app = await launchElectronApp(dataDir, {
            env: {
                AURORA_CAST_TEST_DEVICES: JSON.stringify([
                    {
                        name: 'Fausse télé',
                        host: '127.0.0.1',
                        port: tv.tlsPort,
                    },
                ]),
            },
        });
        const page = app.mainWindow;
        await page.setViewportSize({ width: 1600, height: 900 });
        await addXtreamPortal(page, {
            name: 'Cast portal',
            serverUrl: portal.origin,
            username: 'minimal',
            password: 'minimal',
        });
        await waitForXtreamWorkspaceReady(page);
        const playlistId = xtreamPlaylistIdFromUrl(page.url());
        if (!playlistId) throw new Error('Xtream playlist route is missing');
        return { app, page, playlistId };
    }

    test('a film goes to the TV, keeps its place when stopped, resumes there and counts as seen at its end', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const before = (await tv.state()).loads.length;
        const { app, page, playlistId } = await openApp(dataDir);
        try {
            await page.getByTestId('bar-tab-movies').click();
            await page
                .locator('app-workspace-context-panel .category-item:visible')
                .first()
                .click();
            const card = page
                .locator('.category-content-layout mat-card')
                .first();
            await expect(card).toBeVisible({ timeout: 20_000 });
            await card.click();
            const title = page.locator('.details__title');
            await expect(title).not.toBeEmpty({ timeout: 20_000 });
            const filmTitle = ((await title.textContent()) ?? '').trim();

            // One click: the TV gets the film through the relay, as an HLS list.
            const send = testid(page, 'vod-send-to-tv');
            await expect(send).toBeVisible({ timeout: 20_000 });
            await send.click();
            // The list of TVs, even with one on (Hugo, 1 Dec. 2026 at 15:07).
            await pickTv(page);
            await expect
                .poll(() => lastLoad(tv), { timeout: 60_000 })
                .toEqual({
                    count: before + 1,
                    relay: true,
                    hls: true,
                    seconds: 30,
                    head: 'ftyp',
                    playerState: 'PLAYING',
                });
            const bar = testid(page, 'tv-cast-bar');
            await expect(bar).toBeVisible({ timeout: 10_000 });
            await expect(testid(page, 'tv-cast-device-name')).toContainText(
                'Fausse télé'
            );
            // The bar names what the TV got, and that is this film (the
            // page's heading adds the year).
            const sentTitle = (await tv.state()).loads.at(-1)?.title ?? '';
            expect(sentTitle).not.toBe('');
            expect(filmTitle.startsWith(sentTitle)).toBe(true);
            await expect(testid(page, 'tv-cast-title')).toHaveText(sentTitle);

            // 12 s watched on the TV, then « Arrêter »: the place is written.
            await tv.post('/advance?seconds=12');
            await expect(testid(page, 'tv-cast-time')).toContainText('0:12', {
                timeout: 10_000,
            });
            await testid(page, 'tv-cast-stop').click();
            await expect(bar).toHaveCount(0, { timeout: 10_000 });
            await expect
                .poll(
                    async () =>
                        (await savedPositions(page, playlistId, 'vod')).map(
                            (row) => row.at
                        ),
                    { timeout: 15_000 }
                )
                .toEqual([12]);

            // Sent again: it starts where it was left.
            await send.click();
            await pickTv(page);
            await expect
                .poll(() => lastLoad(tv), { timeout: 60_000 })
                .toEqual({
                    count: before + 2,
                    relay: true,
                    hls: true,
                    seconds: 30,
                    head: 'ftyp',
                    playerState: 'PLAYING',
                });
            const second = (await tv.state()).loads.at(-1);
            // The list holds the whole film: the TV starts at 12 s itself.
            expect(second?.contentId).toMatch(/\/hls\/index\.m3u8$/);
            expect(second?.currentTime).toBe(12);

            // The film bar (Hugo, 1 Dec. 2026 at 19:17: « la barre du film et
            // le mettre où exactement où je veux »), in Chromium itself: → on
            // it is one jump of a step (12 s sits at 10: 20), a click at its
            // start another; each a SEEK, nothing loads again.
            const seek = testid(page, 'tv-cast-seek');
            await expect(seek).toBeVisible({ timeout: 10_000 });
            await seek.focus();
            await page.keyboard.press('ArrowRight');
            await expect
                .poll(async () => (await tv.state()).time, { timeout: 10_000 })
                .toBe(20);
            await expect(testid(page, 'tv-cast-time')).toContainText('0:20', {
                timeout: 10_000,
            });
            const track = await seek.boundingBox();
            if (!track) throw new Error('no film bar on screen');
            await page.mouse.click(track.x + 2, track.y + track.height / 2);
            await expect
                .poll(async () => (await tv.state()).time, { timeout: 10_000 })
                .toBe(0);
            await expect(testid(page, 'tv-cast-time')).toContainText('0:00', {
                timeout: 10_000,
            });
            expect((await tv.state()).loads.length).toBe(before + 2);

            // Played to its end: written at its whole length, so seen.
            await tv.post('/finish');
            await expect(bar).toHaveCount(0, { timeout: 15_000 });
            await expect
                .poll(
                    async () => {
                        const [row] = await savedPositions(
                            page,
                            playlistId,
                            'vod'
                        );
                        return row && row.duration !== null
                            ? row.at >= row.duration - 1
                            : false;
                    },
                    { timeout: 15_000 }
                )
                .toBe(true);
            expect((await tv.state()).loads.length).toBe(before + 2);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('an episode sent to the TV hands over to the next one, and each keeps its place', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const before = (await tv.state()).loads.length;
        const { app, page, playlistId } = await openApp(dataDir);
        try {
            await page.getByTestId('bar-tab-series').click();
            await page
                .locator('app-workspace-context-panel .category-item:visible')
                .first()
                .click();
            const card = page
                .locator('.category-content-layout mat-card')
                .first();
            await expect(card).toBeVisible({ timeout: 20_000 });
            await card.click();
            const firstEpisode = page.locator('.episode-item').first();
            await expect(firstEpisode).toBeVisible({ timeout: 20_000 });

            await testid(firstEpisode, 'episode-more-button').click();
            await testid(page, 'episode-send-to-tv').click();
            await pickTv(page);
            await expect
                .poll(() => lastLoad(tv), { timeout: 60_000 })
                .toEqual({
                    count: before + 1,
                    relay: true,
                    hls: true,
                    seconds: 30,
                    head: 'ftyp',
                    playerState: 'PLAYING',
                });
            const bar = testid(page, 'tv-cast-bar');
            await expect(bar).toBeVisible({ timeout: 10_000 });
            const next = testid(page, 'tv-cast-next');
            await expect(next).toBeVisible();

            // The 1st episode ends: the 2nd starts by itself, the 1st is seen.
            await tv.post('/finish');
            await expect
                .poll(() => lastLoad(tv), { timeout: 60_000 })
                .toEqual({
                    count: before + 2,
                    relay: true,
                    hls: true,
                    seconds: 30,
                    head: 'ftyp',
                    playerState: 'PLAYING',
                });
            await expect(bar).toBeVisible();
            await expect
                .poll(
                    async () =>
                        (
                            await savedPositions(page, playlistId, 'episode')
                        ).filter(
                            (row) =>
                                row.duration !== null &&
                                row.at >= row.duration - 1
                        ).length,
                    { timeout: 15_000 }
                )
                .toBe(1);

            // « Suivant » on the 2nd, 5 s in: the 3rd starts, the 2nd keeps 5 s.
            await tv.post('/advance?seconds=5');
            await expect(testid(page, 'tv-cast-time')).toContainText('0:05', {
                timeout: 10_000,
            });
            await next.click();
            await expect
                .poll(() => lastLoad(tv), { timeout: 60_000 })
                .toEqual({
                    count: before + 3,
                    relay: true,
                    hls: true,
                    seconds: 30,
                    head: 'ftyp',
                    playerState: 'PLAYING',
                });
            const loads = (await tv.state()).loads.slice(before);
            expect(
                new Set(loads.map((load) => `${load.title}|${load.subtitle}`))
                    .size
            ).toBe(3);

            // Stopped from the TV's remote, 7 s into the 3rd: the bar goes,
            // the 3rd keeps 7 s.
            await tv.post('/advance?seconds=7');
            await expect(testid(page, 'tv-cast-time')).toContainText('0:07', {
                timeout: 10_000,
            });
            await tv.post('/remote-stop');
            await expect(bar).toHaveCount(0, { timeout: 15_000 });
            await expect
                .poll(
                    async () =>
                        (await savedPositions(page, playlistId, 'episode'))
                            .map((row) => row.at)
                            .filter((at) => at === 5 || at === 7)
                            .sort((a, b) => a - b),
                    { timeout: 15_000 }
                )
                .toEqual([5, 7]);
        } finally {
            await closeElectronApp(app);
        }
    });

    /**
     * C249 b — Hugo, 30 Nov 2026 at 22:06: « si on peut lancer la télé
     * depuis le téléphone, ouais pourquoi pas, je suis chaud ». The phone
     * here is its requests, sent exactly as `tv-cast-remote.ts` sends them,
     * to the PC's own server (on 127.0.0.1 only: « share on the network »
     * stays off); the PC takes them, sends to the fake TV, and answers.
     */
    test('the phone sends a film to the TV through the PC, sees what it plays, pauses and stops it', async ({
        dataDir,
    }) => {
        test.setTimeout(300_000);
        const before = (await tv.state()).loads.length;
        const app = await launchElectronApp(dataDir, {
            env: {
                AURORA_CAST_TEST_DEVICES: JSON.stringify([
                    {
                        name: 'Fausse télé',
                        host: '127.0.0.1',
                        port: tv.tlsPort,
                    },
                ]),
            },
        });
        const page = app.mainWindow;
        try {
            await openSettings(page);
            await openSettingsSection(page, 'server');
            await expect(
                page.getByTestId('hosted-server-share-lan').locator('input')
            ).not.toBeChecked();
            await page.getByTestId('hosted-server-start').click();
            await expect(page.getByTestId('hosted-server-status')).toHaveText(
                'Server running',
                { timeout: 30_000 }
            );
            const origin = `http://127.0.0.1:${HOSTED_SERVER_PORT}/api`;
            const code = await page.evaluate(() =>
                (
                    window as unknown as {
                        electron: { hostedServerAccessCode(): Promise<string> };
                    }
                ).electron.hostedServerAccessCode()
            );
            const { instanceId } = (await (
                await fetch(`${origin}/v1/instance`)
            ).json()) as { instanceId: string };
            const headers = {
                Authorization: `Bearer ${code}`,
                'x-iptvnator-instance-id': instanceId,
                'Content-Type': 'application/json',
            };
            let asked = 0;
            /** One request of the phone, and the PC's answer. */
            const phone = async (tvRequest: Record<string, unknown>) => {
                const id = `tel-e2e-${++asked}`;
                const sent = await fetch(
                    `${origin}${AURORA_TV_REQUESTS_PATH}`,
                    {
                        method: 'POST',
                        headers,
                        body: JSON.stringify({ id, ...tvRequest }),
                    }
                );
                expect(sent.status).toBe(202);
                let answer: AuroraTvAnswer | null = null;
                await expect
                    .poll(
                        async () => {
                            const read = await fetch(
                                `${origin}${AURORA_TV_REQUESTS_PATH}/${id}`,
                                { headers }
                            );
                            // 404: the PC did not take it within 10 s.
                            expect(read.status).toBe(200);
                            answer = (await read.json()) as AuroraTvAnswer;
                            return answer.state;
                        },
                        { timeout: 30_000, intervals: [400] }
                    )
                    .toBe('done');
                return (answer as AuroraTvAnswer | null)?.result;
            };
            const status = async () =>
                (
                    (await (
                        await fetch(`${origin}${AURORA_TV_STATUS_PATH}`, {
                            headers,
                        })
                    ).json()) as AuroraTvStatusState
                ).status;

            // A phone without the access code is refused; nothing reaches the TV.
            const stranger = await fetch(
                `${origin}${AURORA_TV_REQUESTS_PATH}`,
                {
                    method: 'POST',
                    headers: { ...headers, Authorization: 'Bearer wrong' },
                    body: JSON.stringify({
                        id: 'tel-stranger',
                        kind: 'discover',
                    }),
                }
            );
            expect(stranger.status).toBe(401);
            expect(await status()).toBeNull();

            // The phone asks which TVs there are: the PC finds the fake one.
            const found = await phone({ kind: 'discover' });
            expect(found?.kind).toBe('discover');
            const devices =
                found?.kind === 'discover' ? found.devices : ([] as never[]);
            expect(devices.map((device) => device.name)).toEqual([
                'Fausse télé',
            ]);

            // The phone sends a film: the TV gets it through the PC's relay.
            const film = `${portal.origin}/movie/minimal/minimal/1.mp4`;
            expect(
                await phone({
                    kind: 'start',
                    start: {
                        deviceId: devices[0].id,
                        queue: [
                            {
                                url: film,
                                title: 'Film du téléphone',
                                startSeconds: 0,
                            },
                        ],
                    },
                })
            ).toEqual({ kind: 'start', result: { ok: true } });
            await expect
                .poll(() => lastLoad(tv), { timeout: 60_000 })
                .toEqual({
                    count: before + 1,
                    relay: true,
                    hls: true,
                    seconds: 30,
                    head: 'ftyp',
                    playerState: 'PLAYING',
                });
            expect((await tv.state()).loads.at(-1)?.title).toBe(
                'Film du téléphone'
            );

            // The phone reads what the TV does (its bar); the PC shows it too.
            await expect
                .poll(async () => (await status())?.state, { timeout: 15_000 })
                .toBe('playing');
            expect((await status())?.deviceName).toBe('Fausse télé');
            await expect(testid(page, 'tv-cast-bar')).toBeVisible({
                timeout: 10_000,
            });
            await tv.post('/advance?seconds=9');
            await expect
                .poll(async () => (await status())?.positionSeconds, {
                    timeout: 15_000,
                })
                .toBe(9);

            // « Pause » on the phone pauses the TV.
            expect(
                await phone({ kind: 'control', control: { type: 'pause' } })
            ).toEqual({
                kind: 'control',
            });
            await expect
                .poll(async () => (await tv.state()).playerState, {
                    timeout: 15_000,
                })
                .toBe('PAUSED');
            await expect
                .poll(async () => (await status())?.state, { timeout: 15_000 })
                .toBe('paused');

            // « Arrêter » on the phone stops it: the bar goes, on both.
            expect(
                await phone({ kind: 'control', control: { type: 'stop' } })
            ).toEqual({
                kind: 'control',
            });
            await expect
                .poll(
                    async () => {
                        const now = await status();
                        return !now || now.state === 'stopped';
                    },
                    { timeout: 15_000 }
                )
                .toBe(true);
            await expect(testid(page, 'tv-cast-bar')).toHaveCount(0, {
                timeout: 15_000,
            });
            // One film sent, once: nothing reached the TV without a request.
            expect((await tv.state()).loads.length).toBe(before + 1);
        } finally {
            await closeElectronApp(app);
        }
    });
});
