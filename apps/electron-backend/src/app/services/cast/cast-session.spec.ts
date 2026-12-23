import { CastChannel, type CastSocket } from './cast-channel';
import { type CastItem, CastSession, type CastStatus } from './cast-session';
import { FakeCastReceiver } from './testing/fake-cast-receiver';

/**
 * Every channel an essay opens is closed after it: a channel keeps its
 * heartbeat, and a session that was not stopped keeps asking the TV for its
 * status — left open, they keep jest alive.
 */
const openChannels: CastChannel[] = [];

afterEach(() => {
    for (const channel of openChannels.splice(0)) channel.close();
});

/** A TV in memory, wired to a channel by a pair of fake sockets. */
async function connectTv() {
    const listeners: Record<string, Array<(arg?: unknown) => void>> = {
        data: [],
        close: [],
        error: [],
    };
    const tv = new FakeCastReceiver((data) =>
        setImmediate(() => listeners['data'].forEach((l) => l(data)))
    );
    const socket: CastSocket = {
        write: (data: Buffer) => setImmediate(() => tv.receive(data)),
        on: (event: string, listener: (arg?: unknown) => void) =>
            listeners[event].push(listener),
        destroy: () => undefined,
    } as CastSocket;
    const channel = await CastChannel.open('tv', 8009, {
        connect: async () => socket,
        heartbeatMs: 60_000,
    });
    openChannels.push(channel);
    return {
        tv,
        channel,
        dropTv: () => listeners['close'].forEach((l) => l()),
    };
}

async function until(check: () => boolean, label: string): Promise<void> {
    for (let i = 0; i < 500; i++) {
        if (check()) return;
        await new Promise((resolve) => setTimeout(resolve, 2));
    }
    throw new Error(`never: ${label}`);
}

const film: CastItem = {
    source: { url: 'http://provider.example/movie/u/p/42.mkv' },
    title: 'Stardust',
    startSeconds: 600,
    durationSeconds: 7600,
    contentInfo: {
        playlistId: 'pl-1',
        contentXtreamId: 42,
        contentType: 'vod',
    },
};

function episode(n: number, durationSeconds: number | null): CastItem {
    return {
        source: { url: `http://provider.example/series/u/p/${n}.mkv` },
        title: 'Malfaisante',
        subtitle: `S1 E${n}`,
        durationSeconds,
        contentInfo: {
            playlistId: 'pl-1',
            contentXtreamId: 100 + n,
            contentType: 'episode',
            seriesXtreamId: 9,
            seasonNumber: 1,
            episodeNumber: n,
        },
    };
}

/** The relay's progressive stream, from that second. */
const relay = (start: number) =>
    `http://192.168.1.20:5000/audio-relay/t?start=${start}`;
/** The relay's HLS list of the whole film (C275 b). */
const HLS_LIST = 'http://192.168.1.20:5000/audio-relay/t/index.m3u8';
const HLS_TYPE = 'application/x-mpegURL';

interface SessionOptions {
    /** The relay gives the film's HLS list too. */
    readonly hls?: boolean;
    readonly hlsFallbackMs?: number;
    /** Sets the TV up before the session starts. */
    readonly tv?: (tv: FakeCastReceiver) => void;
}

async function startSession(
    queue: CastItem[],
    index = 0,
    options: SessionOptions = {}
) {
    const { tv, channel, dropTv } = await connectTv();
    options.tv?.(tv);
    const opened: Array<{
        title: string;
        subtitle?: string | null;
        start: number;
    }> = [];
    const positions: Array<{
        id: number;
        at: number;
        duration: number | null;
        final: boolean;
    }> = [];
    const statuses: CastStatus[] = [];
    let streamsClosed = 0;
    const session = new CastSession({
        channel,
        deviceName: 'Salon',
        pollMs: 10,
        positionEveryMs: 0,
        ...(options.hlsFallbackMs
            ? { hlsFallbackMs: options.hlsFallbackMs }
            : {}),
        openStream: async (item, start) => {
            opened.push({ title: item.title, subtitle: item.subtitle, start });
            return {
                url: relay(start),
                ...(options.hls ? { hlsUrl: HLS_LIST } : {}),
                durationSeconds: null,
            };
        },
        closeStream: () => {
            streamsClosed += 1;
        },
        onStatus: (status) => statuses.push(status),
        onPosition: (item, at, duration, final) =>
            positions.push({
                id: item.contentInfo?.contentXtreamId ?? 0,
                at,
                duration,
                final,
            }),
    });
    await session.start(queue, index);
    const last = () => statuses[statuses.length - 1];
    return {
        tv,
        session,
        opened,
        positions,
        statuses,
        last,
        dropTv,
        closed: () => streamsClosed,
    };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('CastSession (C228 d) — against a fake TV, never the real one', () => {
    it('plays a film from its resume point, follows it, and saves the exact last second at stop', async () => {
        const { tv, session, opened, positions, statuses, last, closed } =
            await startSession([film]);
        expect(tv.received.slice(0, 3)).toEqual([
            'receiver-0 CONNECT',
            'receiver-0 LAUNCH',
            'web-7 CONNECT',
        ]);
        expect(opened).toEqual([
            { title: 'Stardust', subtitle: undefined, start: 600 },
        ]);
        expect(tv.loads[0]).toMatchObject({
            contentId: 'http://192.168.1.20:5000/audio-relay/t?start=600',
            contentType: 'video/mp4',
            streamType: 'LIVE',
            title: 'Stardust',
            metadataType: 1,
        });
        await until(() => last().state === 'playing', 'playing');

        tv.advance(37.4);
        await until(
            () => last().positionSeconds === 637.4,
            'position followed'
        );
        expect(positions.some((p) => !p.final && p.at === 637.4)).toBe(true);
        // Said again at each question, unchanged too: a page opened again
        // gets the TV's bar back from it alone (tv-bar-watch.ts).
        const said = statuses.length;
        await until(() => statuses.length >= said + 2, 'the same state again');
        expect(statuses[said + 1]).toEqual(statuses[said]);

        await session.stop();
        expect(positions.filter((p) => p.final)).toEqual([
            { id: 42, at: 637.4, duration: 7600, final: true },
        ]);
        // The film and the receiver are stopped: the TV goes back to its home.
        await until(
            () =>
                tv.received.includes('web-7 STOP') &&
                tv.received.includes('receiver-0 STOP'),
            'both STOP reached the TV'
        );
        expect(last().state).toBe('stopped');
        expect(closed()).toBe(1);
    });

    it('a TV that answers the LOAD « IDLE / LOADING » (Freebox Player POP) keeps the session until it plays', async () => {
        // Seen on Hugo's TV on 1 Dec. 2026 at 13:32: the answer to LOAD is
        // IDLE with extendedStatus LOADING, then BUFFERING, then PLAYING.
        // Read as an end, it closed the bar and the relay: the film never came.
        const { tv, channel } = await connectTv();
        tv.loadsSlowly = true;
        const statuses: CastStatus[] = [];
        let closed = 0;
        const session = new CastSession({
            channel,
            deviceName: 'Salon',
            pollMs: 10,
            positionEveryMs: 0,
            openStream: async () => ({
                url: 'http://192.168.1.20:5000/audio-relay/t',
                durationSeconds: null,
            }),
            closeStream: () => (closed += 1),
            onStatus: (s) => statuses.push(s),
            onPosition: () => undefined,
        });
        await session.start([film]);
        await new Promise((resolve) => setTimeout(resolve, 60)); // several polls answered « IDLE / LOADING »
        expect(statuses[statuses.length - 1].state).toBe('loading');
        expect(
            statuses.some((s) => s.state === 'stopped' || s.state === 'error')
        ).toBe(false);
        expect(closed).toBe(0);
        expect(tv.received).not.toContain('web-7 STOP');

        tv.startPlaying();
        await until(
            () => statuses[statuses.length - 1].state === 'playing',
            'playing once the TV is ready'
        );
        await session.stop();
        expect(closed).toBe(1);
    });

    it('a jump reloads the relay at that second, and the clock counts from there', async () => {
        const { tv, session, opened, last } = await startSession([film]);
        await until(() => last().state === 'playing', 'playing');
        tv.advance(10);
        await until(() => last().positionSeconds === 610, 'at 610');
        await session.seekBy(30);
        expect(opened[1].start).toBe(640);
        tv.advance(5);
        await until(
            () => last().positionSeconds === 645,
            'at 645 after the jump'
        );
        await session.stop();
    });

    it('a run of episodes: the end of one saves it as seen and starts the next', async () => {
        const { tv, opened, positions, last } = await startSession([
            episode(1, 1500),
            episode(2, null),
        ]);
        await until(() => last().state === 'playing', 'E1 playing');
        // The page learns what the TV reads: the provider's address, never the relay's.
        expect(last().streamUrl).toBe(
            'http://provider.example/series/u/p/1.mkv'
        );
        tv.advance(1460);
        await until(() => last().positionSeconds === 1460, 'E1 near its end');
        tv.finish();
        await until(() => opened.length === 2, 'E2 opened');
        expect(positions.filter((p) => p.final)).toEqual([
            { id: 101, at: 1500, duration: 1500, final: true },
        ]);
        expect(opened[1]).toEqual({
            title: 'Malfaisante',
            subtitle: 'S1 E2',
            start: 0,
        });
        // An episode goes as GENERIC (0) with its subtitle: as TV_SHOW (2) the
        // Freebox showed the series name only (Hugo, 1 Dec. 2026 at 13:51).
        expect(tv.loads[0]).toMatchObject({
            title: 'Malfaisante',
            subtitle: 'S1 E1',
            metadataType: 0,
        });
        await until(
            () => last().state === 'playing' && last().index === 1,
            'E2 playing'
        );
        expect(last().streamUrl).toBe(
            'http://provider.example/series/u/p/2.mkv'
        );

        tv.advance(1310);
        await until(() => last().positionSeconds === 1310, 'E2 at its end');
        tv.finish();
        await until(() => last().state === 'stopped', 'the run is over');
        // No duration known for E2: its last second counts as its length (seen).
        expect(positions.filter((p) => p.final)[1]).toEqual({
            id: 102,
            at: 1310,
            duration: 1310,
            final: true,
        });
    });

    it('« Épisodes » (C272 a): the run starts on the episode sent, the list says what is seen and how far', async () => {
        const seenOne: CastItem = { ...episode(1, 1500), seen: true };
        const startedOne: CastItem = { ...episode(2, 1500), startSeconds: 750 };
        const { tv, opened, last } = await startSession(
            [seenOne, startedOne, episode(3, 1500)],
            2
        );
        await until(() => last().state === 'playing', 'E3 playing');
        expect(opened[0]).toEqual({
            title: 'Malfaisante',
            subtitle: 'S1 E3',
            start: 0,
        });
        expect(last().index).toBe(2);
        tv.advance(300);
        await until(() => last().positionSeconds === 300, 'E3 at 5 min');
        expect(last().queue).toEqual([
            { label: 'S1 E1', season: 1, seen: true, progress: 1 },
            { label: 'S1 E2', season: 1, seen: false, progress: 0.5 },
            { label: 'S1 E3', season: 1, seen: false, progress: 0.2 },
        ]);
        // No percentage anywhere: the list draws a bar, never a number (C90 A).
        expect(JSON.stringify(last().queue)).not.toContain('%');
    });

    it('« Épisodes »: a chosen episode resumes where it was left, the one left keeps its place', async () => {
        const { tv, opened, positions, last, session } = await startSession([
            { ...episode(1, 1500), startSeconds: 750 },
            episode(2, 1500),
            { ...episode(3, 1500), seen: true },
        ]);
        await until(() => last().state === 'playing', 'E1 playing');
        tv.advance(100);
        await until(() => last().positionSeconds === 850, 'E1 at 850');

        await session.playEpisode(1);
        await until(
            () => last().state === 'playing' && last().index === 1,
            'E2 playing'
        );
        // E1 saved where it was left, E2 from its start.
        expect(positions.filter((p) => p.final)).toEqual([
            { id: 101, at: 850, duration: 1500, final: true },
        ]);
        expect(opened[1]).toEqual({
            title: 'Malfaisante',
            subtitle: 'S1 E2',
            start: 0,
        });

        tv.advance(60);
        await until(() => last().positionSeconds === 60, 'E2 at 1 min');
        await session.playEpisode(0);
        await until(
            () => last().state === 'playing' && last().index === 0,
            'E1 again'
        );
        // Back to E1: where it was left in this session, not where it was sent from.
        expect(opened[2]).toEqual({
            title: 'Malfaisante',
            subtitle: 'S1 E1',
            start: 850,
        });
        expect(last().queue?.[1]).toEqual({
            label: 'S1 E2',
            season: 1,
            seen: false,
            progress: 0.04,
        });

        // A seen episode starts over; the one playing, or one out of the run, does nothing.
        await session.playEpisode(2);
        await until(
            () => last().state === 'playing' && last().index === 2,
            'E3 playing'
        );
        expect(opened[3].start).toBe(0);
        const loads = tv.loads.length;
        await session.playEpisode(2);
        await session.playEpisode(7);
        await session.playEpisode(-1);
        expect(tv.loads.length).toBe(loads);
        expect(last().queue?.[2]).toMatchObject({ seen: true, progress: 1 });
    });

    it('a film alone sends no « Épisodes » list', async () => {
        const { last } = await startSession([film]);
        await until(() => last().state === 'playing', 'film playing');
        expect(last().queue).toBeUndefined();
    });

    it('a stream cut long before the end resumes where it stopped', async () => {
        const { tv, opened, positions, last } = await startSession([film]);
        await until(() => last().state === 'playing', 'playing');
        tv.advance(900);
        await until(() => last().positionSeconds === 1500, 'at 1500');
        tv.finish(); // the provider dropped it at 25 min of a 2 h film
        await until(() => opened.length === 2, 'reopened');
        expect(opened[1].start).toBe(1500);
        expect(positions.filter((p) => p.final)).toEqual([]);
        await until(() => last().state === 'playing', 'playing again');
    });

    it('« stop » on the TV remote saves the position and ends the session', async () => {
        const { tv, positions, last, closed } = await startSession([film]);
        await until(() => last().state === 'playing', 'playing');
        tv.advance(42);
        await until(() => last().positionSeconds === 642, 'at 642');
        tv.stopFromRemote();
        await until(() => last().state === 'stopped', 'stopped');
        expect(positions.filter((p) => p.final)).toEqual([
            { id: 42, at: 642, duration: 7600, final: true },
        ]);
        expect(closed()).toBe(1);
    });

    it('a TV that no longer answers: « stop » saves the last position heard, without waiting long', async () => {
        const { tv, session, positions, last } = await startSession([film]);
        await until(() => last().state === 'playing', 'playing');
        tv.advance(42);
        await until(() => last().positionSeconds === 642, 'at 642');
        tv.silent = true;
        const before = Date.now();
        await session.stop(50);
        expect(Date.now() - before).toBeLessThan(1000);
        expect(positions.filter((p) => p.final)).toEqual([
            { id: 42, at: 642, duration: 7600, final: true },
        ]);
        expect(last().state).toBe('stopped');
    });

    it('a TV switched off: the last position heard is saved, the error says so', async () => {
        const { tv, positions, last, dropTv } = await startSession([film]);
        await until(() => last().state === 'playing', 'playing');
        tv.advance(5);
        await until(() => last().positionSeconds === 605, 'at 605');
        dropTv();
        expect(last()).toMatchObject({ state: 'error', error: 'lost' });
        expect(positions.filter((p) => p.final)).toEqual([
            { id: 42, at: 605, duration: 7600, final: true },
        ]);
    });

    it('a film the TV refuses ends in « load-failed », the relay closed, nothing left running', async () => {
        // Every interval started from here on must be cleared by the end: a
        // poll left behind would ask a closed TV for its status forever.
        const realSet = global.setInterval;
        const realClear = global.clearInterval;
        const started: unknown[] = [];
        const cleared = new Set<unknown>();
        const setSpy = jest.spyOn(global, 'setInterval').mockImplementation(((
            handler: () => void,
            ms?: number
        ) => {
            const id = realSet(handler, ms);
            started.push(id);
            return id;
        }) as unknown as typeof setInterval);
        const clearSpy = jest
            .spyOn(global, 'clearInterval')
            .mockImplementation(((id: Parameters<typeof clearInterval>[0]) => {
                cleared.add(id);
                realClear(id);
            }) as unknown as typeof clearInterval);
        try {
            const { tv, channel } = await connectTv();
            tv.failNextLoad = true;
            const statuses: CastStatus[] = [];
            let closed = 0;
            const session = new CastSession({
                channel,
                deviceName: 'Salon',
                openStream: async () => ({
                    url: 'http://192.168.1.20:5000/x',
                    durationSeconds: null,
                }),
                closeStream: () => (closed += 1),
                onStatus: (s) => statuses.push(s),
                onPosition: () => undefined,
            });
            await session.start([film]);
            expect(statuses[statuses.length - 1]).toMatchObject({
                state: 'error',
                error: 'load-failed',
            });
            expect(closed).toBe(1);
            expect(channel.isClosed).toBe(true);
            expect(started.length).toBeGreaterThan(0); // the channel's heartbeat
            expect(started.filter((id) => !cleared.has(id)).length).toBe(0);
        } finally {
            setSpy.mockRestore();
            clearSpy.mockRestore();
        }
    });
});

/**
 * C275 b — Hugo, 1 Dec. 2026 at 15:47: « Le bouton de la télécommande pour
 * skipper un peu plus loin ne marche pas […] je pouvais pas voir combien
 * dure le film. C'était comme si un peu une chaîne TV. » ; 15:52: « Pour le
 * choix 275B ». The film goes as an HLS VOD list; his Freebox cannot be
 * tried (15:57: « Je lance rien sur la télé Freebox »), so every refusal
 * falls back to the stream of today.
 */
describe('CastSession in HLS (C275 b) — against a fake TV, never the real one', () => {
    const contentTypes = (tv: FakeCastReceiver) =>
        tv.loads.map((load) => load.contentType);
    const ended = (statuses: CastStatus[]) =>
        statuses.some((s) => s.state === 'error' || s.state === 'stopped');

    it('a film with a list goes whole, from its resume point, and the TV’s clock is the film’s', async () => {
        const { tv, session, opened, positions, last } = await startSession(
            [film],
            0,
            { hls: true }
        );
        expect(opened).toEqual([
            { title: 'Stardust', subtitle: undefined, start: 600 },
        ]);
        expect(tv.loads).toHaveLength(1);
        expect(tv.loads[0]).toMatchObject({
            contentId: HLS_LIST,
            contentType: HLS_TYPE,
            streamType: 'BUFFERED',
            hlsSegmentFormat: 'fmp4',
            hlsVideoSegmentFormat: 'fmp4',
            currentTime: 600,
            duration: 7600,
            title: 'Stardust',
            metadataType: 1,
        });
        await until(() => last().state === 'playing', 'playing');
        // The TV says 600 s: the film is at 600 s, not 600 + 600.
        expect(last().positionSeconds).toBe(600);
        tv.advance(37);
        await until(
            () => last().positionSeconds === 637,
            'the TV clock, as is'
        );
        expect(last().durationSeconds).toBe(7600);
        await session.stop();
        expect(positions.filter((p) => p.final)).toEqual([
            { id: 42, at: 637, duration: 7600, final: true },
        ]);
    });

    it('the length the TV reads in the list fills an unknown one, the resume point not added', async () => {
        const { tv, session, last } = await startSession(
            [{ ...film, durationSeconds: null }],
            0,
            {
                hls: true,
                tv: (t) => {
                    t.listDuration = 7600;
                },
            }
        );
        // Nothing to tell the TV: it reads the length in the list.
        expect(tv.loads[0].duration).toBeNull();
        await until(() => last().state === 'playing', 'playing');
        expect(last().durationSeconds).toBe(7600);
        expect(last().positionSeconds).toBe(600);
        await session.stop();
    });

    it('a jump is one SEEK in the list: no new LOAD, no new stream, the bar there at once', async () => {
        const { tv, session, opened, last } = await startSession([film], 0, {
            hls: true,
        });
        await until(() => last().state === 'playing', 'playing');
        tv.advance(100);
        await until(() => last().positionSeconds === 700, 'at 700');
        const jumped = session.seekTo(400);
        // Before the TV has even heard it.
        expect(last().positionSeconds).toBe(400);
        await jumped;
        await until(() => tv.seeks.length === 1, 'the SEEK reached the TV');
        expect(tv.seeks).toEqual([
            {
                mediaSessionId: 1,
                currentTime: 400,
                resumeState: 'PLAYBACK_START',
            },
        ]);
        tv.advance(5);
        await until(
            () => last().positionSeconds === 405,
            'the clock counts from 400'
        );
        expect(tv.loads).toHaveLength(1);
        expect(opened).toHaveLength(1);
        await session.stop();
    });

    it('a status the TV sent before it acted on the SEEK does not move the bar back', async () => {
        const { tv, session, statuses, last } = await startSession([film], 0, {
            hls: true,
        });
        await until(() => last().state === 'playing', 'playing');
        tv.advance(100);
        await until(() => last().positionSeconds === 700, 'at 700');
        tv.silent = true; // it hears the SEEK, and has not acted on it yet
        void session.seekTo(400);
        await until(() => tv.received.includes('web-7 SEEK'), 'the SEEK heard');
        tv.silent = false;
        const from = statuses.length;
        tv.broadcast(); // still at 700, and the polls say 700 too
        await sleep(60);
        const after = statuses.slice(from);
        expect(tv.time).toBe(700);
        expect(after.length).toBeGreaterThan(0);
        expect(after.every((s) => s.positionSeconds === 400)).toBe(true);
        await session.stop(50);
    });

    it('two quick jumps (« 30 secondes, plus loin »): two SEEKs, the second counted from the first', async () => {
        const { tv, session, last } = await startSession([film], 0, {
            hls: true,
        });
        await until(() => last().state === 'playing', 'playing');
        void session.seekTo(400);
        void session.seekBy(30);
        expect(last().positionSeconds).toBe(430);
        await until(() => tv.seeks.length === 2, 'both SEEKs reached the TV');
        expect(tv.seeks.map((s) => s.currentTime)).toEqual([400, 430]);
        expect(tv.seeks[0]).not.toBe(tv.seeks[1]);
        tv.advance(3);
        await until(() => last().positionSeconds === 433, 'from the last jump');
        expect(tv.loads).toHaveLength(1);
        await session.stop();
    });

    it('without a list: the LOAD of before, and a jump is a new LOAD, never a SEEK', async () => {
        const { tv, session, opened, last } = await startSession([film]);
        await until(() => last().state === 'playing', 'playing');
        expect(tv.loads[0]).toMatchObject({
            contentId: relay(600),
            contentType: 'video/mp4',
            streamType: 'LIVE',
            currentTime: 0,
            duration: null,
            hlsSegmentFormat: null,
            hlsVideoSegmentFormat: null,
        });
        await session.seekTo(400);
        expect(opened.map((o) => o.start)).toEqual([600, 400]);
        expect(tv.loads[1]).toMatchObject({
            contentId: relay(400),
            contentType: 'video/mp4',
            streamType: 'LIVE',
            currentTime: 0,
        });
        expect(tv.seeks).toEqual([]);
        await session.stop();
    });

    it('the TV refuses the list: the stream of today at the same second, no error, nothing saved as final', async () => {
        const { tv, session, opened, positions, statuses, last, closed } =
            await startSession([film], 0, {
                hls: true,
                tv: (t) => {
                    t.refusesHls = true;
                },
            });
        await until(
            () => last().state === 'playing',
            'playing the stream of today'
        );
        expect(contentTypes(tv)).toEqual([HLS_TYPE, 'video/mp4']);
        expect(tv.loads[1]).toMatchObject({
            contentId: relay(600),
            streamType: 'LIVE',
            currentTime: 0,
        });
        expect(opened.map((o) => o.start)).toEqual([600, 600]);
        expect(ended(statuses)).toBe(false);
        expect(positions.filter((p) => p.final)).toEqual([]);
        expect(closed()).toBe(0);
        // The relay starts at 600: the clock counts from there again.
        tv.advance(10);
        await until(() => last().positionSeconds === 610, 'at 610');
        // A jump is a LOAD again.
        await session.seekTo(1000);
        expect(tv.seeks).toEqual([]);
        expect(tv.loads[2]).toMatchObject({
            contentId: relay(1000),
            contentType: 'video/mp4',
        });
        await session.stop();
    });

    it.each([
        { how: 'fail' as const, what: 'fails' },
        { how: 'finish' as const, what: 'ends at once' },
    ])(
        'the TV opens the list, then its player $what before playing it: the stream of today goes',
        async ({ how }) => {
            const { tv, session, opened, positions, statuses, last } =
                await startSession([film], 0, {
                    hls: true,
                    tv: (t) => {
                        t.loadsSlowly = true;
                    },
                });
            expect(last().state).toBe('loading');
            tv.loadsSlowly = false;
            tv[how]();
            await until(
                () => last().state === 'playing',
                'playing the stream of today'
            );
            expect(contentTypes(tv)).toEqual([HLS_TYPE, 'video/mp4']);
            expect(opened.map((o) => o.start)).toEqual([600, 600]);
            expect(ended(statuses)).toBe(false);
            expect(positions.filter((p) => p.final)).toEqual([]);
            await session.stop();
        }
    );

    it('the TV opens the list but does not play it in time: the stream of today goes', async () => {
        const { tv, session, opened, positions, statuses, last } =
            await startSession([film], 0, {
                hls: true,
                hlsFallbackMs: 50,
                tv: (t) => {
                    t.loadsSlowly = true;
                },
            });
        await until(
            () => tv.loads.length === 2,
            'the stream of today after the wait'
        );
        expect(tv.loads[1]).toMatchObject({
            contentId: relay(600),
            contentType: 'video/mp4',
            streamType: 'LIVE',
        });
        expect(opened.map((o) => o.start)).toEqual([600, 600]);
        tv.startPlaying();
        await until(() => last().state === 'playing', 'playing');
        expect(ended(statuses)).toBe(false);
        expect(positions.filter((p) => p.final)).toEqual([]);
        await session.stop();
    });

    it('with no wait given, a slow TV keeps the list long past a moment (15 s)', async () => {
        const { tv, session, last } = await startSession([film], 0, {
            hls: true,
            tv: (t) => {
                t.loadsSlowly = true;
            },
        });
        await sleep(200);
        expect(tv.loads).toHaveLength(1);
        expect(last().state).toBe('loading');
        tv.startPlaying();
        await until(() => last().state === 'playing', 'playing the list');
        expect(last().positionSeconds).toBe(600);
        await session.stop();
    });

    it('played, then an error: an error, as with the stream of today — no fallback', async () => {
        const { tv, opened, positions, last } = await startSession([film], 0, {
            hls: true,
        });
        await until(() => last().state === 'playing', 'playing');
        tv.advance(30);
        await until(() => last().positionSeconds === 630, 'at 630');
        tv.fail();
        await until(() => last().state === 'error', 'error');
        expect(last().error).toBe('playback-failed');
        expect(tv.loads).toHaveLength(1);
        expect(opened).toHaveLength(1);
        expect(positions.filter((p) => p.final)).toEqual([
            { id: 42, at: 630, duration: 7600, final: true },
        ]);
    });

    it('after a fallback, the next episode goes straight as the stream of today', async () => {
        const { tv, session, last } = await startSession(
            [episode(1, 1500), episode(2, 1500)],
            0,
            {
                hls: true,
                tv: (t) => {
                    t.refusesHls = true;
                },
            }
        );
        await until(() => last().state === 'playing', 'E1 playing');
        tv.advance(1460);
        await until(() => last().positionSeconds === 1460, 'E1 near its end');
        tv.finish();
        await until(
            () => last().state === 'playing' && last().index === 1,
            'E2 playing'
        );
        // No list tried again: the TV refused one in this session.
        expect(contentTypes(tv)).toEqual([HLS_TYPE, 'video/mp4', 'video/mp4']);
        await session.stop();
    });

    it('« stop » before the TV played the list: the wait is cancelled, nothing loads after', async () => {
        const { tv, session, opened, last } = await startSession([film], 0, {
            hls: true,
            hlsFallbackMs: 100,
            tv: (t) => {
                t.loadsSlowly = true;
            },
        });
        tv.silent = true; // `stop` waits for its answer, past the 100 ms
        await session.stop(300);
        expect(last().state).toBe('stopped');
        await sleep(150);
        expect(opened).toHaveLength(1);
        expect(tv.loads).toHaveLength(1);
    });

    it('the TV stopped before it played the list: nothing loads after the end', async () => {
        const { tv, opened, last } = await startSession([film], 0, {
            hls: true,
            hlsFallbackMs: 100,
            tv: (t) => {
                t.loadsSlowly = true;
            },
        });
        tv.stopFromRemote();
        await until(() => last().state === 'stopped', 'stopped');
        await sleep(200);
        expect(opened).toHaveLength(1);
        expect(tv.loads).toHaveLength(1);
    });

    it('« stop » while a LOAD is on its way: stopped it stays, the relay closed once', async () => {
        const { tv, session, statuses, last, closed } = await startSession([
            film,
        ]);
        await until(() => last().state === 'playing', 'playing');
        tv.answersLoadAfterMs = 100;
        void session.seekTo(1000);
        await until(() => tv.loads.length === 2, 'the jump’s LOAD on its way');
        await session.stop(50);
        expect(last().state).toBe('stopped');
        // Closing the channel fails the LOAD still waiting: not an error.
        await sleep(150);
        expect(last().state).toBe('stopped');
        expect(statuses.some((s) => s.state === 'error')).toBe(false);
        expect(closed()).toBe(1);
    });

    it('a slow TV that refuses the list after the wait: one fallback, and its late refusal ends nothing', async () => {
        const { tv, session, opened, statuses, last } = await startSession(
            [film],
            0,
            {
                hls: true,
                hlsFallbackMs: 30,
                tv: (t) => {
                    t.refusesHls = true;
                    t.answersLoadAfterMs = 150;
                },
            }
        );
        await until(
            () => last().state === 'playing',
            'playing the stream of today'
        );
        expect(contentTypes(tv)).toEqual([HLS_TYPE, 'video/mp4']);
        expect(opened).toHaveLength(2);
        expect(ended(statuses)).toBe(false);
        await session.stop();
    });

    it('the stream of today refused too: « load-failed », as before', async () => {
        const { tv, last, closed } = await startSession([film], 0, {
            hls: true,
            tv: (t) => {
                t.refusesHls = true;
                t.failNextLoad = true;
            },
        });
        await until(() => last().state === 'error', 'error');
        expect(last().error).toBe('load-failed');
        expect(contentTypes(tv)).toEqual([HLS_TYPE, 'video/mp4']);
        expect(closed()).toBe(1);
    });

    it('a list cut long before the end loads the list again from there, not a SEEK', async () => {
        const { tv, session, opened, positions, last } = await startSession(
            [film],
            0,
            { hls: true }
        );
        await until(() => last().state === 'playing', 'playing');
        tv.advance(900);
        await until(() => last().positionSeconds === 1500, 'at 1500');
        tv.finish(); // the provider dropped it at 25 min of a 2 h film
        await until(() => tv.loads.length === 2, 'loaded again');
        expect(tv.loads[1]).toMatchObject({
            contentId: HLS_LIST,
            contentType: HLS_TYPE,
            currentTime: 1500,
        });
        expect(opened[1].start).toBe(1500);
        expect(tv.seeks).toEqual([]);
        expect(positions.filter((p) => p.final)).toEqual([]);
        await until(() => last().state === 'playing', 'playing again');
        expect(last().positionSeconds).toBe(1500);
        await session.stop();
    });

    it('a run of episodes as lists: the next one goes as a list too, its clock its own', async () => {
        const { tv, session, positions, last } = await startSession(
            [episode(1, 1500), episode(2, 1500)],
            0,
            { hls: true }
        );
        await until(() => last().state === 'playing', 'E1 playing');
        tv.advance(1460);
        await until(() => last().positionSeconds === 1460, 'E1 near its end');
        tv.finish();
        await until(
            () => last().state === 'playing' && last().index === 1,
            'E2 playing'
        );
        expect(contentTypes(tv)).toEqual([HLS_TYPE, HLS_TYPE]);
        expect(tv.loads[1]).toMatchObject({
            subtitle: 'S1 E2',
            currentTime: 0,
            duration: 1500,
        });
        expect(positions.filter((p) => p.final)).toEqual([
            { id: 101, at: 1500, duration: 1500, final: true },
        ]);
        tv.advance(60);
        await until(() => last().positionSeconds === 60, 'E2 at 1 min');
        await session.stop();
    });

    it('a jump while the fallback loads: the stream of today goes from the jump, with no error', async () => {
        const { tv, session, opened, statuses, last } = await startSession(
            [film],
            0,
            {
                hls: true,
                tv: (t) => {
                    t.refusesHls = true;
                    t.answersLoadAfterMs = 80;
                },
            }
        );
        await until(
            () => tv.loads.length === 2,
            'the fallback LOAD on its way'
        );
        await session.seekTo(1000);
        await until(() => last().state === 'playing', 'playing');
        expect(last().positionSeconds).toBe(1000);
        expect(opened.map((o) => o.start)).toEqual([600, 600, 1000]);
        expect(tv.loads.map((l) => l.contentId)).toEqual([
            HLS_LIST,
            relay(600),
            relay(1000),
        ]);
        expect(tv.seeks).toEqual([]);
        // The answer to the replaced LOAD has come back meanwhile: nothing moved.
        await sleep(120);
        expect(last().positionSeconds).toBe(1000);
        expect(ended(statuses)).toBe(false);
        await session.stop();
    });

    it('a jump before the TV played the list loads the list again from there, never a SEEK', async () => {
        const { tv, session, opened, last } = await startSession([film], 0, {
            hls: true,
            tv: (t) => {
                t.loadsSlowly = true;
            },
        });
        expect(last().state).toBe('loading');
        await session.seekTo(1000);
        expect(tv.seeks).toEqual([]);
        expect(tv.loads).toHaveLength(2);
        expect(tv.loads[1]).toMatchObject({
            contentId: HLS_LIST,
            contentType: HLS_TYPE,
            currentTime: 1000,
        });
        expect(opened.map((o) => o.start)).toEqual([600, 1000]);
        tv.startPlaying();
        await until(() => last().state === 'playing', 'playing');
        expect(last().positionSeconds).toBe(1000);
        await session.stop();
    });
});
