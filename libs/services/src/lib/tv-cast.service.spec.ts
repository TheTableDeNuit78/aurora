import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import {
    AURORA_ELSEWHERE_PLAYING_EVENT,
    type CastDeviceInfo,
    type CastPlaybackStatus,
    type CastQueueItem,
    type CastStartPayload,
    type CastStartResult,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { AURORA_PHONE_FILM_GLOBAL } from '@iptvnator/shared/interfaces/aurora-playing-film';
import { LazySnackBar } from './lazy-snack-bar/lazy-snack-bar';
import { PcPlayingFilmService } from './pc-playing-film.service';
import { PhoneFilmService } from './phone-film.service';
import { requestSourceServer } from './source-sync/source-api';
import { sourceConnection } from './source-sync/source-connection';
import { TvBarGate } from './tv-bar-gate';
import { TV_ANSWER_POLL_MS } from './tv-cast-remote';
import { castQueueItem, TvCastService } from './tv-cast.service';

jest.mock('./source-sync/source-connection', () => ({
    ...jest.requireActual('./source-sync/source-connection'),
    sourceConnection: jest.fn(() => undefined),
}));
jest.mock('./source-sync/source-api', () => ({
    requestSourceServer: jest.fn(),
}));

const freebox: CastDeviceInfo = {
    id: 'tv-1',
    name: 'Freebox Player POP',
    model: 'Freebox Player POP',
};
const salon: CastDeviceInfo = {
    id: 'tv-2',
    name: 'Salon',
    model: 'Chromecast',
};

const film: CastQueueItem = {
    url: 'http://provider.test/movie/u/p/42.mkv',
    title: 'Le film',
    startSeconds: 641,
};
const episodes: CastQueueItem[] = [
    { url: 'http://provider.test/series/u/p/1.mkv', title: 'La série' },
    { url: 'http://provider.test/series/u/p/2.mkv', title: 'La série' },
];

function status(over: Partial<CastPlaybackStatus> = {}): CastPlaybackStatus {
    return {
        state: 'playing',
        deviceName: 'Freebox Player POP',
        title: 'Le film',
        subtitle: null,
        positionSeconds: 12,
        durationSeconds: 5400,
        index: 0,
        count: 1,
        streamUrl: film.url,
        ...over,
    };
}

/** Whether the page brought the TV's bar (its code waits for this). */
const barAsked = () => TestBed.inject(TvBarGate).asked();

describe('TvCastService (C228 d — rien ne part à la télé sans son clic)', () => {
    const original = window.electron;
    let devices: CastDeviceInfo[];
    let castStart: jest.Mock<Promise<CastStartResult>, [CastStartPayload]>;
    let castDiscover: jest.Mock<Promise<CastDeviceInfo[]>, []>;
    let castControl: jest.Mock;
    let castState: jest.Mock;
    let statusListener: ((status: CastPlaybackStatus) => void) | null;
    let off: jest.Mock;
    let said: string[];

    function setUp(
        withBridge = true,
        tvState: CastPlaybackStatus | null = null
    ): TvCastService {
        devices = [freebox];
        castDiscover = jest.fn(async () => devices);
        castStart = jest.fn<Promise<CastStartResult>, [CastStartPayload]>(
            async () => ({ ok: true })
        );
        castControl = jest.fn(async () => undefined);
        castState = jest.fn(async () => tvState);
        statusListener = null;
        off = jest.fn();
        said = [];
        window.electron = (
            withBridge
                ? {
                      ...original,
                      castDiscover,
                      castStart,
                      castControl,
                      castState,
                      onCastStatus: (
                          callback: (status: CastPlaybackStatus) => void
                      ) => {
                          statusListener = callback;
                          return off;
                      },
                  }
                : { ...original }
        ) as typeof window.electron;
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string, params?: { name?: string }) =>
                            params?.name ? `${key}|${params.name}` : key,
                    },
                },
                {
                    provide: LazySnackBar,
                    useValue: {
                        open: (text: string) => {
                            said.push(text);
                            return Promise.resolve();
                        },
                    },
                },
            ],
        });
        return TestBed.inject(TvCastService);
    }

    afterEach(() => {
        TestBed.resetTestingModule();
        window.electron = original;
    });

    it('is off in a build without the TV (the web page): nothing is looked for, nothing is sent', async () => {
        const tv = setUp(false);
        expect(tv.available).toBe(false);
        await expect(tv.sendToTv([film])).resolves.toBe(false);
        tv.control({ type: 'pause' });
        expect(castDiscover).not.toHaveBeenCalled();
        expect(castStart).not.toHaveBeenCalled();
        expect(castControl).not.toHaveBeenCalled();
        expect(barAsked()).toBe(false);
    });

    /** « Sur la télé », then the click on the TV in the list (always shown). */
    async function sendAndPick(
        tv: TvCastService,
        queue: readonly CastQueueItem[],
        options: Parameters<TvCastService['sendToTv']>[1] = {},
        device: CastDeviceInfo = freebox
    ): Promise<boolean> {
        await expect(tv.sendToTv(queue, options)).resolves.toBe(false);
        return tv.choose(device);
    }

    it('lists even the only TV found (Hugo, 1 Dec. 2026 at 15:07), and sends nothing before the pick', async () => {
        const tv = setUp();
        const beforeStart = jest.fn();
        await Promise.resolve();
        expect(barAsked()).toBe(false);
        const listed = tv.sendToTv([film], { beforeStart });
        // The bar that lists them comes while they are looked for.
        expect(barAsked()).toBe(true);
        await expect(listed).resolves.toBe(false);
        expect(tv.choices()?.devices).toEqual([freebox]);
        expect(castStart).not.toHaveBeenCalled();
        expect(beforeStart).not.toHaveBeenCalled();
        expect(said).toEqual([]);
        expect(tv.busy()).toBe(false);
    });

    it('sends to the TV picked, after the page made room, and says where', async () => {
        const tv = setUp();
        const order: string[] = [];
        castDiscover.mockImplementation(async () => {
            order.push('discover');
            return devices;
        });
        castStart.mockImplementation(async () => {
            order.push('start');
            return { ok: true };
        });
        const sent = await sendAndPick(tv, [film], {
            beforeStart: () => order.push('beforeStart'),
        });
        expect(sent).toBe(true);
        expect(tv.choices()).toBeNull();
        expect(order).toEqual(['discover', 'beforeStart', 'start']);
        expect(castStart).toHaveBeenCalledWith({
            deviceId: 'tv-1',
            queue: [film],
        });
        expect(said).toEqual(['CAST.SENT|Freebox Player POP']);
        expect(tv.busy()).toBe(false);
    });

    it('a whole series goes, starting at the episode asked (C272 a); index 0 adds nothing', async () => {
        const tv = setUp();
        const run = [film, { ...film, title: 'É2' }, { ...film, title: 'É3' }];
        await sendAndPick(tv, run, { index: 2 });
        expect(castStart).toHaveBeenLastCalledWith({
            deviceId: 'tv-1',
            queue: run,
            index: 2,
        });
        await sendAndPick(tv, run, { index: 0 });
        expect(castStart).toHaveBeenLastCalledWith({
            deviceId: 'tv-1',
            queue: run,
        });
    });

    it('sends nothing when no TV answers — and the PC keeps its player', async () => {
        const tv = setUp();
        devices = [];
        const beforeStart = jest.fn();
        await expect(tv.sendToTv([film], { beforeStart })).resolves.toBe(false);
        expect(beforeStart).not.toHaveBeenCalled();
        expect(castStart).not.toHaveBeenCalled();
        expect(said).toEqual(['CAST.NONE_FOUND']);
    });

    it('asks which TV when several answer, and sends only on the pick', async () => {
        const tv = setUp();
        devices = [freebox, salon];
        const beforeStart = jest.fn();
        await expect(tv.sendToTv(episodes, { beforeStart })).resolves.toBe(
            false
        );
        expect(tv.choices()?.devices).toEqual([freebox, salon]);
        expect(castStart).not.toHaveBeenCalled();
        expect(beforeStart).not.toHaveBeenCalled();

        await expect(tv.choose(salon)).resolves.toBe(true);
        expect(tv.choices()).toBeNull();
        expect(beforeStart).toHaveBeenCalledTimes(1);
        expect(castStart).toHaveBeenCalledWith({
            deviceId: 'tv-2',
            queue: episodes,
        });
    });

    it('closing the choice sends nothing', async () => {
        const tv = setUp();
        devices = [freebox, salon];
        await tv.sendToTv([film]);
        tv.cancelChoice();
        expect(tv.choices()).toBeNull();
        await expect(tv.choose(freebox)).resolves.toBe(false);
        expect(castStart).not.toHaveBeenCalled();
    });

    it('a second click while it looks for the TVs sends nothing more', async () => {
        const tv = setUp();
        let found!: (list: CastDeviceInfo[]) => void;
        castDiscover.mockImplementation(
            () => new Promise((resolve) => (found = resolve))
        );
        const first = tv.sendToTv([film]);
        expect(tv.busy()).toBe(true);
        await expect(tv.sendToTv([film])).resolves.toBe(false);
        found([freebox]);
        await expect(first).resolves.toBe(false);
        expect(tv.choices()?.devices).toEqual([freebox]);
        await expect(tv.choose(freebox)).resolves.toBe(true);
        expect(castStart).toHaveBeenCalledTimes(1);
    });

    it("a TV that refuses says why, and the TV's account place is not taken", async () => {
        const tv = setUp();
        castStart.mockResolvedValue({ ok: false, reason: 'unsupported-video' });
        await expect(sendAndPick(tv, [film])).resolves.toBe(false);
        expect(said).toEqual([
            'CAST.START_ERROR.unsupported-video|Freebox Player POP',
        ]);
        expect(tv.active()).toBe(false);
        expect(tv.playingUrl()).toBeNull();
    });

    it('a broken discovery is told, never thrown at the page', async () => {
        const tv = setUp();
        castDiscover.mockRejectedValue(new Error('mdns down'));
        await expect(tv.sendToTv([film])).resolves.toBe(false);
        expect(said).toEqual(['CAST.START_ERROR.no-device']);
        expect(tv.busy()).toBe(false);
    });

    it("follows the TV: the stream it plays now is one of the app's players, until it stops", async () => {
        const tv = setUp();
        await sendAndPick(tv, episodes);
        expect(tv.playingUrl()).toBeNull();
        const run = { count: 2, streamUrl: episodes[0].url };
        statusListener?.(status({ ...run, state: 'connecting' }));
        expect(tv.active()).toBe(true);
        expect(tv.playingUrl()).toBe(episodes[0].url);
        statusListener?.(
            status({ ...run, index: 1, streamUrl: episodes[1].url })
        );
        expect(tv.playingUrl()).toBe(episodes[1].url);
        statusListener?.(
            status({ ...run, state: 'stopped', streamUrl: episodes[1].url })
        );
        expect(tv.active()).toBe(false);
        expect(tv.playingUrl()).toBeNull();
    });

    it('says a TV error, with the TV, once', async () => {
        const tv = setUp();
        await sendAndPick(tv, [film]);
        said.length = 0;
        statusListener?.(status({ state: 'error', error: 'lost' }));
        expect(said).toEqual(['CAST.STATUS_ERROR.lost|Freebox Player POP']);
        expect(tv.playingUrl()).toBeNull();
    });

    it('picks up a film sent before the page was reloaded', async () => {
        const tvStatus = status({ state: 'paused' });
        const tv = setUp(true, tvStatus);
        await Promise.resolve();
        await Promise.resolve();
        expect(castState).toHaveBeenCalledTimes(1);
        expect(tv.status()).toEqual(tvStatus);
        expect(barAsked()).toBe(true);
        // Still one of the account's places, though this page sent nothing.
        expect(tv.playingUrl()).toBe(film.url);
        expect(castStart).not.toHaveBeenCalled();
    });

    it("passes the bar's clicks to the TV, and stops listening when the app goes", () => {
        const tv = setUp();
        statusListener?.(status({ state: 'stopped' }));
        expect(barAsked()).toBe(false);
        statusListener?.(status({ state: 'connecting' }));
        expect(barAsked()).toBe(true);
        tv.control({ type: 'seek-by', seconds: 30 });
        expect(castControl).toHaveBeenCalledWith({
            type: 'seek-by',
            seconds: 30,
        });
        TestBed.resetTestingModule();
        expect(off).toHaveBeenCalled();
    });
});

describe('castQueueItem', () => {
    it("carries the PC's playback to the TV: its resume point, its saving place and its headers", () => {
        const playback: ResolvedPortalPlayback = {
            streamUrl: 'http://provider.test/movie/u/p/42.mkv',
            title: 'Le film',
            thumbnail: 'http://provider.test/poster.jpg',
            startTime: 641,
            contentInfo: {
                playlistId: 'pl-1',
                contentXtreamId: 42,
                contentType: 'vod',
            },
            userAgent: 'UA',
            referer: 'http://provider.test/',
            origin: 'http://provider.test',
        };
        expect(castQueueItem(playback, { durationSeconds: 5400 })).toEqual({
            url: playback.streamUrl,
            title: 'Le film',
            subtitle: null,
            poster: 'http://provider.test/poster.jpg',
            startSeconds: 641,
            durationSeconds: 5400,
            contentInfo: playback.contentInfo,
            userAgent: 'UA',
            referer: 'http://provider.test/',
            origin: 'http://provider.test',
        });
    });

    it('starts from 0 a film without a position', () => {
        const item = castQueueItem({
            streamUrl: 'http://provider.test/movie/u/p/43.mkv',
            title: 'Autre',
        });
        expect(item.startSeconds).toBe(0);
        expect(item.contentInfo).toBeNull();
    });
});

describe('TvCastService on the phone joined to the PC (C249 b — the TV through the PC)', () => {
    const original = window.electron;
    const server = requestSourceServer as jest.Mock;
    const connection = sourceConnection as jest.Mock;
    let said: string[];
    let kinds: Map<string, string>;
    let answerFor: (kind: string) => unknown;
    let tvStatus: CastPlaybackStatus | null;

    function setUp(bridge: typeof window.electron | undefined): TvCastService {
        window.electron = bridge as typeof window.electron;
        connection.mockReturnValue({
            apiUrl: 'http://192.168.1.28:3000/api',
            instanceId: 'pc-1',
        });
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string, params?: { name?: string }) =>
                            params?.name ? `${key}|${params.name}` : key,
                    },
                },
                {
                    provide: LazySnackBar,
                    useValue: {
                        open: (text: string) => {
                            said.push(text);
                            return Promise.resolve();
                        },
                    },
                },
            ],
        });
        return TestBed.inject(TvCastService);
    }

    beforeEach(() => {
        jest.useFakeTimers();
        said = [];
        kinds = new Map();
        tvStatus = null;
        answerFor = (kind) =>
            kind === 'discover'
                ? { kind: 'discover', devices: [freebox] }
                : kind === 'start'
                  ? { kind: 'start', result: { ok: true } }
                  : { kind: 'control' };
        server.mockImplementation(async (request) => {
            if (request.operation === 'tv-request') {
                kinds.set(request.tv.id, request.tv.kind);
                return { status: 202, body: { state: 'pending' } };
            }
            if (request.operation === 'tv-answer') {
                const result = answerFor(kinds.get(request.id) ?? '');
                return result
                    ? { status: 200, body: { state: 'done', result } }
                    : { status: 404, body: { code: 'unknown_request' } };
            }
            return { status: 200, body: { status: tvStatus } };
        });
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        jest.useRealTimers();
        window.electron = original;
        connection.mockReturnValue(undefined);
        server.mockReset();
    });

    it('sends from the phone: the PC finds the TV, starts the film, the phone says where — after the page made room', async () => {
        const tv = setUp(undefined);
        expect(tv.available).toBe(true);
        const order: string[] = [];
        server.mockImplementationOnce(async () => ({
            status: 200,
            body: { status: null },
        }));
        const listed = tv.sendToTv([film], {
            beforeStart: () => order.push('beforeStart'),
        });
        await jest.advanceTimersByTimeAsync(2 * TV_ANSWER_POLL_MS);
        await expect(listed).resolves.toBe(false);
        // The phone lists the TVs too, even one (Hugo, 1 Dec. 2026 at 15:07).
        expect(tv.choices()?.devices).toEqual([freebox]);
        expect(order).toEqual([]);
        const watch = tv.choose(freebox).then((ok) => order.push(`done:${ok}`));
        await jest.advanceTimersByTimeAsync(2 * TV_ANSWER_POLL_MS);
        await watch;
        const requests = server.mock.calls
            .map(([request]) => request)
            .filter((request) => request.operation === 'tv-request');
        expect(requests.map((r) => r.tv.kind)).toEqual(['discover', 'start']);
        expect(requests[1].tv.start).toEqual({
            deviceId: 'tv-1',
            queue: [film],
        });
        expect(order).toEqual(['beforeStart', 'done:true']);
        expect(said).toEqual(['CAST.SENT|Freebox Player POP']);
        expect(tv.busy()).toBe(false);
    });

    it('says the PC does not answer when it never takes the request, and sends nothing', async () => {
        const tv = setUp(undefined);
        answerFor = () => undefined;
        const sent = tv.sendToTv([film]);
        await jest.advanceTimersByTimeAsync(TV_ANSWER_POLL_MS);
        await expect(sent).resolves.toBe(false);
        expect(said).toEqual(['CAST.PC_AWAY']);
        expect(
            server.mock.calls.filter(([r]) => r.tv?.kind === 'start')
        ).toHaveLength(0);
        expect(tv.busy()).toBe(false);
    });

    it("shows the TV's bar on the phone from what the PC publishes", async () => {
        tvStatus = status({ deviceName: 'Salon' });
        const tv = setUp(undefined);
        await jest.advanceTimersByTimeAsync(0);
        expect(tv.status()).toEqual(tvStatus);
        expect(tv.active()).toBe(true);
        expect(tv.playingUrl()).toBe(film.url);
    });

    it('a pause from the phone goes to the PC', async () => {
        const tv = setUp(undefined);
        tv.control({ type: 'pause' });
        await jest.advanceTimersByTimeAsync(TV_ANSWER_POLL_MS);
        expect(
            server.mock.calls.find(([r]) => r.operation === 'tv-request')?.[0]
                .tv
        ).toEqual(
            expect.objectContaining({
                kind: 'control',
                control: { type: 'pause' },
            })
        );
        expect(said).toEqual([]);
    });

    it('the PC itself never goes through its server, even joined to one; a build without the TV has none', () => {
        const pc = setUp({ ...original } as typeof window.electron);
        expect(pc.available).toBe(false);
        expect(TestBed.inject(PcPlayingFilmService).available).toBe(false);
        expect(server).not.toHaveBeenCalled();
    });

    it("« Sur ton PC » (idea 174): the film the PC plays is read, and gone when the PC is not heard; « Continuer ici » brings its film, none, or the PC's silence", async () => {
        // Alone: the TV's service reads its own state as it starts.
        window.electron = undefined as unknown as typeof window.electron;
        connection.mockReturnValue({
            apiUrl: 'http://192.168.1.28:3000/api',
            instanceId: 'pc-1',
        });
        const pc = TestBed.inject(PcPlayingFilmService);
        expect(pc.available).toBe(true);
        const heard = (body: unknown, status = 200) =>
            server.mockImplementationOnce(async () => ({ status, body }));
        heard({ urls: [], pcFilm: { title: 'Le film' } });
        expect(await pc.refresh()).toBe(true);
        expect(server).toHaveBeenLastCalledWith({ operation: 'playing-read' });
        expect(pc.film()).toEqual({ title: 'Le film' });
        heard({}, 503);
        expect(await pc.refresh()).toBe(false);
        expect(pc.film()).toBeNull();
        heard({ urls: [], pcFilm: { title: 'Le film' } });
        await pc.refresh();
        server.mockRejectedValueOnce(new Error('offline'));
        expect(await pc.refresh()).toBe(false);
        expect(pc.film()).toBeNull();

        const taken = {
            playlistId: 'a',
            position: {
                contentXtreamId: 42,
                contentType: 'vod' as const,
                positionSeconds: 641,
            },
            at: 1,
            url: '/workspace/xtream/a/vod/1/42',
            state: null,
        };
        const take = async (film: typeof taken | null) => {
            answerFor = () => ({ kind: 'take-film', film });
            const taking = pc.take();
            await jest.advanceTimersByTimeAsync(TV_ANSWER_POLL_MS);
            return taking;
        };
        heard({ urls: [], pcFilm: { title: 'Le film' } });
        await pc.refresh();
        expect(await take(taken)).toEqual(taken);
        // Its card stays until its sheet shows here.
        expect(pc.film()).toEqual({ title: 'Le film' });
        pc.gone();
        expect(pc.film()).toBeNull();
        heard({ urls: [], pcFilm: { title: 'Le film' } });
        await pc.refresh();
        expect(await take(null)).toBeNull();
        expect(pc.film()).toBeNull();

        answerFor = () => ({ kind: 'error' });
        const failed = expect(pc.take()).rejects.toThrow('TV_PC_AWAY');
        await jest.advanceTimersByTimeAsync(TV_ANSWER_POLL_MS);
        await failed;
    });

    it("« Sur ton téléphone » (idea 174, the other way): the PC's page hears the film; « Continuer ici » brings it, none, or the phone's silence; nothing on a phone", async () => {
        const page = window as unknown as Record<string, unknown>;
        const told = (film: unknown) => {
            page[AURORA_PHONE_FILM_GLOBAL] = film;
            window.dispatchEvent(new Event(AURORA_ELSEWHERE_PLAYING_EVENT));
        };
        const said = { title: 'Le film', device: 'tel-1' };
        const ask = jest.fn();
        try {
            // Told before the Home opened.
            told(said);
            window.electron = undefined as unknown as typeof window.electron;
            expect(TestBed.inject(PhoneFilmService).film()).toBeNull();
            TestBed.resetTestingModule();

            window.electron = {
                hostedServerTakePhoneFilm: ask,
            } as unknown as typeof window.electron;
            const phone = TestBed.inject(PhoneFilmService);
            expect(phone.film()).toEqual(said);
            told({ title: 'Un autre', device: 'tel-2' });
            expect(phone.film()?.title).toBe('Un autre');

            const film = {
                playlistId: 'a',
                position: {
                    contentXtreamId: 42,
                    contentType: 'vod' as const,
                    positionSeconds: 641,
                },
                at: 1,
                url: '/workspace/xtream/a/vod/1/42',
                state: null,
            };
            ask.mockResolvedValueOnce({ film });
            expect(await phone.take()).toEqual(film);
            expect(ask).toHaveBeenCalledWith('tel-2');
            // Its card stays until its sheet shows here.
            expect(phone.film()?.title).toBe('Un autre');
            phone.gone();
            expect(phone.film()).toBeNull();

            // Nothing to ask for.
            await expect(phone.take()).rejects.toThrow('PHONE_AWAY');
            expect(ask).toHaveBeenCalledTimes(1);
            told(said);
            ask.mockResolvedValueOnce(null);
            await expect(phone.take()).rejects.toThrow('PHONE_AWAY');
            expect(phone.film()).toEqual(said);
            ask.mockResolvedValueOnce({ film: null });
            expect(await phone.take()).toBeNull();
            expect(phone.film()).toBeNull();

            TestBed.resetTestingModule();
            told(said);
            expect(phone.film()).toBeNull();
            expect(server).not.toHaveBeenCalled();
        } finally {
            delete page[AURORA_PHONE_FILM_GLOBAL];
        }
    });
});
