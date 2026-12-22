import { CastChannel, type CastSocket } from './cast-channel';
import {
    type CastItem,
    CastSession,
    type CastStatus,
} from './cast-session';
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
    return { tv, channel, dropTv: () => listeners['close'].forEach((l) => l()) };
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
    contentInfo: { playlistId: 'pl-1', contentXtreamId: 42, contentType: 'vod' },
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

async function startSession(queue: CastItem[]) {
    const { tv, channel, dropTv } = await connectTv();
    const opened: Array<{ title: string; subtitle?: string | null; start: number }> = [];
    const positions: Array<{ id: number; at: number; duration: number | null; final: boolean }> = [];
    const statuses: CastStatus[] = [];
    let streamsClosed = 0;
    const session = new CastSession({
        channel,
        deviceName: 'Salon',
        pollMs: 10,
        positionEveryMs: 0,
        openStream: async (item, start) => {
            opened.push({ title: item.title, subtitle: item.subtitle, start });
            return { url: `http://192.168.1.20:5000/audio-relay/t?start=${start}`, durationSeconds: null };
        },
        closeStream: () => {
            streamsClosed += 1;
        },
        onStatus: (status) => statuses.push(status),
        onPosition: (item, at, duration, final) =>
            positions.push({ id: item.contentInfo?.contentXtreamId ?? 0, at, duration, final }),
    });
    await session.start(queue);
    const last = () => statuses[statuses.length - 1];
    return { tv, session, opened, positions, last, dropTv, closed: () => streamsClosed };
}

describe('CastSession (C228 d) — against a fake TV, never the real one', () => {
    it('plays a film from its resume point, follows it, and saves the exact last second at stop', async () => {
        const { tv, session, opened, positions, last, closed } = await startSession([film]);
        expect(tv.received.slice(0, 3)).toEqual([
            'receiver-0 CONNECT',
            'receiver-0 LAUNCH',
            'web-7 CONNECT',
        ]);
        expect(opened).toEqual([{ title: 'Stardust', subtitle: undefined, start: 600 }]);
        expect(tv.loads[0]).toMatchObject({
            contentId: 'http://192.168.1.20:5000/audio-relay/t?start=600',
            contentType: 'video/mp4',
            streamType: 'LIVE',
            title: 'Stardust',
        });
        await until(() => last().state === 'playing', 'playing');

        tv.advance(37.4);
        await until(() => last().positionSeconds === 637.4, 'position followed');
        expect(positions.some((p) => !p.final && p.at === 637.4)).toBe(true);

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

    it('a jump reloads the relay at that second, and the clock counts from there', async () => {
        const { tv, session, opened, last } = await startSession([film]);
        await until(() => last().state === 'playing', 'playing');
        tv.advance(10);
        await until(() => last().positionSeconds === 610, 'at 610');
        await session.seekBy(30);
        expect(opened[1].start).toBe(640);
        tv.advance(5);
        await until(() => last().positionSeconds === 645, 'at 645 after the jump');
        await session.stop();
    });

    it('a run of episodes: the end of one saves it as seen and starts the next', async () => {
        const { tv, opened, positions, last } = await startSession([
            episode(1, 1500),
            episode(2, null),
        ]);
        await until(() => last().state === 'playing', 'E1 playing');
        // The page learns what the TV reads: the provider's address, never the relay's.
        expect(last().streamUrl).toBe('http://provider.example/series/u/p/1.mkv');
        tv.advance(1460);
        await until(() => last().positionSeconds === 1460, 'E1 near its end');
        tv.finish();
        await until(() => opened.length === 2, 'E2 opened');
        expect(positions.filter((p) => p.final)).toEqual([
            { id: 101, at: 1500, duration: 1500, final: true },
        ]);
        expect(opened[1]).toEqual({ title: 'Malfaisante', subtitle: 'S1 E2', start: 0 });
        await until(() => last().state === 'playing' && last().index === 1, 'E2 playing');
        expect(last().streamUrl).toBe('http://provider.example/series/u/p/2.mkv');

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
        const clearSpy = jest.spyOn(global, 'clearInterval').mockImplementation(((
            id: Parameters<typeof clearInterval>[0]
        ) => {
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
                openStream: async () => ({ url: 'http://192.168.1.20:5000/x', durationSeconds: null }),
                closeStream: () => (closed += 1),
                onStatus: (s) => statuses.push(s),
                onPosition: () => undefined,
            });
            await session.start([film]);
            expect(statuses[statuses.length - 1]).toMatchObject({ state: 'error', error: 'load-failed' });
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
