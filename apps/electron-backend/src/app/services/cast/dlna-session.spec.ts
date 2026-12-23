import type { CastPlaybackStatus } from '@iptvnator/shared/interfaces';
import type { CastItem } from './cast-run';
import type { DlnaMeta } from './dlna-control';
import { DlnaSession, dlnaMeta } from './dlna-session';

/**
 * The DLNA session (C273 a) — Hugo's Edenwood « TV Chambre », which has no
 * Cast — against a fake TV: an essay never sends anything to a real one
 * (Hugo, 30 Nov 2026 at 18:28: « il faut rien envoye a la tele »).
 *
 * What the real TV does (1 Dec. 2026, 14:45-14:50): it says nothing by
 * itself (asked every `pollMs`), its clock starts at 0 with each stream, it
 * never gives the length, and it stays STOPPED a while before playing a new
 * stream. Positions (30 Nov 2026 at 20:04): « au moment où je quitte la
 * série ou le film, ça doit bien enregistrer la dernière position ».
 */

async function until(check: () => boolean, label: string): Promise<void> {
    for (let i = 0; i < 1000; i++) {
        if (check()) return;
        await new Promise((resolve) => setTimeout(resolve, 2));
    }
    throw new Error(`never: ${label}`);
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function deferred<T>() {
    let resolve: (value: T) => void = () => undefined;
    const promise = new Promise<T>((done) => (resolve = done));
    return { promise, resolve };
}

interface FakeTv {
    /** What GetTransportInfo answers. */
    state: string;
    /** What GetPositionInfo answers (RelTime), read when it is asked. */
    at: number | null;
    /** The next questions about the transport fail while this is above 0. */
    failures: number;
    /** While set, a question about the transport waits for it. */
    holdTransport: Promise<void> | null;
    /** While set, a question about the position waits for it. */
    holdPosition: Promise<void> | null;
    loadFails: boolean;
    /** The TV takes a Seek (moves `at` to it) only while this is true. */
    takesSeek: boolean;
    readonly log: string[];
    readonly loads: Array<{ url: string; meta: DlnaMeta }>;
    readonly seeks: number[];
}

function fakeTv() {
    const tv: FakeTv = {
        state: 'STOPPED',
        at: 0,
        failures: 0,
        holdTransport: null,
        holdPosition: null,
        loadFails: false,
        takesSeek: true,
        log: [],
        loads: [],
        seeks: [],
    };
    const control = {
        load: jest.fn(async (url: string, meta: DlnaMeta) => {
            tv.log.push('load');
            if (tv.loadFails) throw new Error('UPnP error 500');
            tv.loads.push({ url, meta });
        }),
        play: jest.fn(async () => {
            tv.log.push('play');
        }),
        pause: jest.fn(async () => {
            tv.log.push('pause');
        }),
        stop: jest.fn(async () => {
            tv.log.push('stop');
        }),
        seek: jest.fn(async (seconds: number) => {
            tv.log.push(`seek ${seconds}`);
            tv.seeks.push(seconds);
            if (tv.takesSeek) tv.at = seconds;
        }),
        transportState: jest.fn(async () => {
            if (tv.holdTransport) await tv.holdTransport;
            if (tv.failures > 0) {
                tv.failures -= 1;
                throw new Error('timeout');
            }
            return tv.state;
        }),
        position: jest.fn(async () => {
            // The answer is about the stream played when it was asked.
            const at = tv.at;
            if (tv.holdPosition) await tv.holdPosition;
            return at;
        }),
    };
    return { tv, control };
}

function source(url: string): CastItem['source'] {
    return { url } as CastItem['source'];
}

const label = (item: CastItem) => item.subtitle ?? item.title;

const film: CastItem = {
    source: source('http://provider.example/movie/u/p/42.mkv'),
    title: 'Stardust',
    poster: 'http://provider.example/stardust.jpg',
    startSeconds: 600.6,
    contentInfo: {
        playlistId: 'pl-1',
        contentXtreamId: 42,
        contentType: 'vod',
    },
};

function episode(n: number, startSeconds = 0): CastItem {
    return {
        source: source(`http://provider.example/series/u/p/${n}.mkv`),
        title: 'Malfaisante',
        subtitle: `S1 E${n}`,
        startSeconds,
        durationSeconds: 1500,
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

interface Saved {
    label: string;
    position: number;
    duration: number | null;
    final: boolean;
}

const sessions: DlnaSession[] = [];
afterEach(async () => {
    // A session left running keeps its poll alive, and jest with it.
    for (const session of sessions.splice(0)) await session.abandon();
});

function setup(
    options: {
        /** The length the relay gives for each stream (null: none). */
        streamSeconds?: number | null;
        positionEveryMs?: number;
        startTimeoutMs?: number;
        /** The relay also gives the film as MPEG-TS with this size. */
        tsBytes?: number;
    } = {}
) {
    const { tv, control } = fakeTv();
    const clock = { now: 1_000_000 };
    const statuses: CastPlaybackStatus[] = [];
    const saved: Saved[] = [];
    const opened: Array<{ label: string; start: number }> = [];
    const relay = {
        closed: 0,
        fails: false,
        hold: null as Promise<void> | null,
    };
    const session = new DlnaSession({
        control,
        deviceName: 'TV Chambre',
        openStream: async (item, startSeconds) => {
            tv.log.push('open');
            if (relay.hold) await relay.hold;
            if (relay.fails) throw new Error('unsupported-video');
            opened.push({ label: label(item), start: startSeconds });
            return {
                url: `http://pc/relay/t${opened.length}?start=${startSeconds}`,
                durationSeconds: options.streamSeconds ?? null,
                ...(options.tsBytes
                    ? {
                          transportStream: {
                              url: `http://pc/relay/t${opened.length}/film.ts`,
                              sizeBytes: options.tsBytes,
                          },
                      }
                    : {}),
            };
        },
        closeStream: () => {
            relay.closed += 1;
        },
        onStatus: (status) => statuses.push(status),
        onPosition: (item, position, duration, final) => {
            saved.push({ label: label(item), position, duration, final });
            if (final) tv.log.push(`final ${position}`);
        },
        pollMs: 5,
        positionEveryMs: options.positionEveryMs ?? 0,
        startTimeoutMs: options.startTimeoutMs ?? 60_000,
        now: () => clock.now,
    });
    sessions.push(session);
    const asked = () => control.transportState.mock.calls.length;
    return {
        session,
        tv,
        control,
        clock,
        statuses,
        saved,
        finals: () => saved.filter((entry) => entry.final),
        opened,
        relay,
        last: () => session.status,
        asked,
        /** Waits until the TV was asked `n` more times what it does. */
        polls: async (n: number) => {
            const from = asked();
            await until(() => asked() >= from + n, `${n} more questions`);
        },
    };
}

describe('DlnaSession (C273 a) — against a fake TV, never the real one', () => {
    it('start: the relay stream opens at the start second, then the TV loads it; « playing » only once the TV plays', async () => {
        const t = setup({ streamSeconds: 6000 });
        await t.session.start([film]);
        expect(t.opened).toEqual([{ label: 'Stardust', start: 600 }]);
        expect(t.tv.log).toEqual(['open', 'load']);
        expect(t.tv.loads).toEqual([
            {
                url: 'http://pc/relay/t1?start=600',
                meta: {
                    title: 'Stardust',
                    subtitle: null,
                    poster: 'http://provider.example/stardust.jpg',
                    episode: false,
                    // What this stream lasts: the length less its start.
                    durationSeconds: 5400,
                },
            },
        ]);
        expect(t.last().state).toBe('loading');

        // STOPPED, then TRANSITIONING, while the TV opens the stream.
        await t.polls(3);
        expect(t.last().state).toBe('loading');
        t.tv.state = 'TRANSITIONING';
        await t.polls(3);
        expect(t.last().state).toBe('loading');

        t.tv.state = 'PLAYING';
        await until(() => t.last().state === 'playing', 'playing');
        const states = t.statuses.map((status) => status.state);
        expect(states[0]).toBe('connecting');
        expect(states.indexOf('loading')).toBeGreaterThan(0);
        expect(states.indexOf('loading')).toBeLessThan(
            states.indexOf('playing')
        );
        expect(t.last()).toMatchObject({
            deviceName: 'TV Chambre',
            title: 'Stardust',
            positionSeconds: 600,
            durationSeconds: 6000,
            index: 0,
            count: 1,
            streamUrl: 'http://provider.example/movie/u/p/42.mkv',
        });
        // One film: no « Épisodes » list.
        expect(t.last().queue).toBeUndefined();
    });

    it('an episode is told to the TV as one, with its line; a film is not', async () => {
        const t = setup();
        await t.session.start([episode(1), episode(2)]);
        expect(t.tv.loads[0].meta).toEqual({
            title: 'Malfaisante',
            subtitle: 'S1 E1',
            poster: null,
            episode: true,
            durationSeconds: 1500,
        });
        expect(dlnaMeta(film)).toEqual({
            title: 'Stardust',
            subtitle: null,
            poster: 'http://provider.example/stardust.jpg',
            episode: false,
            durationSeconds: null,
        });
        expect(dlnaMeta(film, 0).durationSeconds).toBeNull();
        expect(dlnaMeta(film, 5400).durationSeconds).toBe(5400);
    });

    it('the position is the stream start plus the TV clock; PAUSED_PLAYBACK is « paused », TRANSITIONING once played is « buffering »', async () => {
        const t = setup({ streamSeconds: 6000 });
        t.tv.state = 'PLAYING';
        t.tv.at = 65;
        await t.session.start([film]);
        await until(() => t.last().state === 'playing', 'playing');
        expect(t.last().positionSeconds).toBe(665);

        t.tv.state = 'PAUSED_PLAYBACK';
        t.tv.at = 70;
        await until(() => t.last().state === 'paused', 'paused');
        await t.polls(1);
        expect(t.last().positionSeconds).toBe(670);
        // Said again at each question, unchanged too: a page opened again
        // gets the TV's bar back from it alone (tv-bar-watch.ts).
        const said = t.statuses.length;
        await until(() => t.statuses.length >= said + 2, 'paused, again');
        expect(t.statuses[said + 1]).toEqual(t.statuses[said]);

        t.tv.state = 'TRANSITIONING';
        await until(() => t.last().state === 'buffering', 'buffering');
        expect(t.last().positionSeconds).toBe(670);
    });

    it('positions go out every positionEveryMs while it plays — never before the TV played, nor while paused', async () => {
        const t = setup({ streamSeconds: 6000, positionEveryMs: 5000 });
        t.tv.state = 'TRANSITIONING';
        await t.session.start([film]);
        await t.polls(3);
        t.tv.state = 'STOPPED';
        await t.polls(3);
        expect(t.saved).toEqual([]);

        t.tv.state = 'PLAYING';
        t.tv.at = 10;
        await until(() => t.saved.length === 1, 'a first position');
        expect(t.saved[0]).toEqual({
            label: 'Stardust',
            position: 610,
            duration: 6000,
            final: false,
        });
        t.tv.at = 12;
        await t.polls(3);
        // The same clock: 5 s have not gone by.
        expect(t.saved).toHaveLength(1);
        t.clock.now += 5000;
        await until(() => t.saved.length === 2, 'a second position');
        expect(t.saved[1]).toEqual({
            label: 'Stardust',
            position: 612,
            duration: 6000,
            final: false,
        });

        t.tv.state = 'PAUSED_PLAYBACK';
        await until(() => t.last().state === 'paused', 'paused');
        t.clock.now += 5000;
        await t.polls(3);
        expect(t.saved).toHaveLength(2);
    });

    it('STOPPED before the TV played is it opening the stream: nothing ends before startTimeoutMs, then « load-failed »', async () => {
        const t = setup({ streamSeconds: 6000, startTimeoutMs: 20_000 });
        await t.session.start([film]);
        await t.polls(3);
        t.clock.now += 19_999;
        t.tv.state = 'NO_MEDIA_PRESENT';
        await t.polls(3);
        expect(t.last().state).toBe('loading');
        expect(t.relay.closed).toBe(0);

        t.clock.now += 1;
        await until(() => t.last().state === 'error', 'error');
        expect(t.last().error).toBe('load-failed');
        expect(t.relay.closed).toBe(1);
        // Nothing was played: no position saved.
        expect(t.saved).toEqual([]);
        const asked = t.asked();
        await sleep(30);
        expect(t.asked()).toBe(asked);
    });

    it('STOPPED after it played, far from the end (its remote): the last position saved, « stopped »', async () => {
        const t = setup({ streamSeconds: 6000 });
        t.tv.state = 'PLAYING';
        t.tv.at = 65;
        await t.session.start([film]);
        await until(() => t.last().positionSeconds === 665, 'at 665');
        // Its clock is back at 0: the second saved is the one heard last.
        t.tv.state = 'STOPPED';
        t.tv.at = 0;
        await until(() => t.last().state === 'stopped', 'stopped');
        expect(t.finals()).toEqual([
            { label: 'Stardust', position: 665, duration: 6000, final: true },
        ]);
        expect(t.last().error).toBeUndefined();
        expect(t.relay.closed).toBe(1);
        expect(t.opened).toHaveLength(1);
    });

    it('STOPPED 121 s before the end of an episode: stopped there, the next episode is not started', async () => {
        const t = setup();
        t.tv.state = 'PLAYING';
        t.tv.at = 1379;
        await t.session.start([episode(1), episode(2)]);
        await until(() => t.last().positionSeconds === 1379, 'E1 at 1379');
        t.tv.state = 'STOPPED';
        t.tv.at = 0;
        await until(() => t.last().state === 'stopped', 'stopped');
        expect(t.finals()).toEqual([
            { label: 'S1 E1', position: 1379, duration: 1500, final: true },
        ]);
        await sleep(30);
        expect(t.opened).toEqual([{ label: 'S1 E1', start: 0 }]);
        expect(t.tv.loads).toHaveLength(1);
        expect(t.relay.closed).toBe(1);
    });

    it('STOPPED 2 min or less before the end: the episode saved at its end, the next one at its resume point; the last one stops', async () => {
        const t = setup();
        t.tv.state = 'PLAYING';
        t.tv.at = 1380;
        await t.session.start([episode(1), episode(2, 200)]);
        await until(() => t.last().positionSeconds === 1380, 'E1 at 1380');
        t.tv.state = 'STOPPED';
        t.tv.at = 0;
        await until(() => t.tv.loads.length === 2, 'E2 loaded');
        expect(t.finals()).toEqual([
            { label: 'S1 E1', position: 1500, duration: 1500, final: true },
        ]);
        expect(t.opened).toEqual([
            { label: 'S1 E1', start: 0 },
            { label: 'S1 E2', start: 200 },
        ]);
        expect(t.tv.loads[1].url).toBe('http://pc/relay/t2?start=200');
        expect(t.tv.loads[1].meta).toMatchObject({
            subtitle: 'S1 E2',
            durationSeconds: 1300,
        });

        // STOPPED again while the TV opens E2: not an end.
        await t.polls(3);
        expect(t.last()).toMatchObject({ index: 1, state: 'loading' });
        expect(t.relay.closed).toBe(0);

        t.tv.state = 'PLAYING';
        t.tv.at = 1200;
        await until(() => t.last().positionSeconds === 1400, 'E2 at 1400');
        expect(t.last().queue?.[0]).toMatchObject({
            label: 'S1 E1',
            seen: true,
            progress: 1,
        });
        t.tv.state = 'STOPPED';
        t.tv.at = 0;
        await until(
            () => t.last().state === 'stopped',
            'stopped after the last one'
        );
        expect(
            t.finals().map((entry) => [entry.label, entry.position])
        ).toEqual([
            ['S1 E1', 1500],
            ['S1 E2', 1500],
        ]);
        expect(t.opened).toHaveLength(2);
        expect(t.relay.closed).toBe(1);
    });

    it('seekTo: a new relay stream at that second, bounded to the length less 5 s; an answer about the old stream, come after the jump, is dropped', async () => {
        const t = setup({ streamSeconds: 6000 });
        t.tv.state = 'PLAYING';
        t.tv.at = 65;
        await t.session.start([film]);
        await until(() => t.last().positionSeconds === 665, 'at 665');

        // An answer about the old stream (its clock at 300) is on its way.
        const late = deferred<void>();
        const before = t.control.position.mock.calls.length;
        t.tv.at = 300;
        t.tv.holdPosition = late.promise;
        await until(
            () => t.control.position.mock.calls.length > before,
            'a question held'
        );
        t.tv.holdPosition = null;
        t.tv.state = 'TRANSITIONING';

        await t.session.seekTo(1200);
        expect(t.opened[1]).toEqual({ label: 'Stardust', start: 1200 });
        expect(t.tv.loads[1]).toEqual({
            url: 'http://pc/relay/t2?start=1200',
            meta: expect.objectContaining({ durationSeconds: 4800 }),
        });
        expect(t.last()).toMatchObject({
            state: 'loading',
            positionSeconds: 1200,
        });

        late.resolve();
        await t.polls(3);
        // Not 1500 (the new start plus the old clock), and not « playing ».
        expect(t.last()).toMatchObject({
            state: 'loading',
            positionSeconds: 1200,
        });

        t.tv.state = 'PLAYING';
        t.tv.at = 4;
        await until(() => t.last().positionSeconds === 1204, 'at 1204');

        await t.session.seekBy(30);
        expect(t.opened[2]).toEqual({ label: 'Stardust', start: 1234 });
        await t.session.seekTo(99_999);
        expect(t.opened[3]).toEqual({ label: 'Stardust', start: 5995 });
        await t.session.seekTo(-30);
        expect(t.opened[4]).toEqual({ label: 'Stardust', start: 0 });
        expect(t.tv.loads[4].url).toBe('http://pc/relay/t5?start=0');
    });

    it('pause and play: nothing before the TV played, nor during a load; then Pause and Play, and the bar follows', async () => {
        const t = setup({ streamSeconds: 6000 });
        await t.session.start([film]);
        // STOPPED: the TV still opens the stream.
        t.session.pause();
        t.session.play();
        await t.polls(2);
        expect(t.control.pause).not.toHaveBeenCalled();
        expect(t.control.play).not.toHaveBeenCalled();

        t.tv.state = 'PLAYING';
        t.tv.at = 5;
        await until(() => t.last().state === 'playing', 'playing');
        // The questions held: the bar's state comes from the command alone.
        const held = deferred<void>();
        const before = t.asked();
        t.tv.holdTransport = held.promise;
        await until(() => t.asked() > before, 'a question held');
        t.session.pause();
        expect(t.control.pause).toHaveBeenCalledTimes(1);
        await until(() => t.last().state === 'paused', 'paused');
        t.session.play();
        expect(t.control.play).toHaveBeenCalledTimes(1);
        await until(() => t.last().state === 'playing', 'playing again');
        t.tv.holdTransport = null;
        held.resolve();

        // During a jump's load: nothing goes.
        const gate = deferred<void>();
        t.relay.hold = gate.promise;
        const jump = t.session.seekTo(1000);
        t.session.pause();
        t.session.play();
        expect(t.control.pause).toHaveBeenCalledTimes(1);
        expect(t.control.play).toHaveBeenCalledTimes(1);
        t.relay.hold = null;
        gate.resolve();
        await jump;
        expect(t.opened[1]).toEqual({ label: 'Stardust', start: 1000 });
    });

    it('playEpisode: the episode left saved where it was, the one chosen at its resume point; « Épisodes » shows how far the one left went', async () => {
        const t = setup();
        t.tv.state = 'PLAYING';
        t.tv.at = 400;
        await t.session.start([episode(1), episode(2), episode(3, 90)]);
        await until(() => t.last().positionSeconds === 400, 'E1 at 400');

        t.tv.state = 'STOPPED';
        t.tv.at = 0;
        await t.session.playEpisode(2);
        expect(t.finals()).toEqual([
            { label: 'S1 E1', position: 400, duration: 1500, final: true },
        ]);
        expect(t.opened[1]).toEqual({ label: 'S1 E3', start: 90 });
        expect(t.last().index).toBe(2);
        const queue = t.last().queue ?? [];
        expect(queue.map((entry) => entry.label)).toEqual([
            'S1 E1',
            'S1 E2',
            'S1 E3',
        ]);
        expect(queue[0].seen).toBe(false);
        expect(queue[0].progress).toBeCloseTo(400 / 1500, 6);
        expect(queue[1].progress).toBeNull();

        t.tv.state = 'PLAYING';
        t.tv.at = 10;
        await until(
            () =>
                t.last().state === 'playing' &&
                t.last().positionSeconds === 100,
            'E3 at 100'
        );
        t.tv.state = 'STOPPED';
        t.tv.at = 0;
        await t.session.playEpisode(0);
        // E1 again: where it was left in this session.
        expect(t.opened[2]).toEqual({ label: 'S1 E1', start: 400 });
        expect(
            t.finals().map((entry) => [entry.label, entry.position])
        ).toEqual([
            ['S1 E1', 400],
            ['S1 E3', 100],
        ]);

        // The same one, or one out of the run: nothing.
        await t.session.playEpisode(0);
        await t.session.playEpisode(7);
        await t.session.playEpisode(-1);
        await t.session.playEpisode(1.5);
        expect(t.opened).toHaveLength(3);

        // E1 not played again yet: « next » saves nothing for it.
        await t.session.next();
        expect(t.opened[3]).toEqual({ label: 'S1 E2', start: 0 });
        expect(t.finals()).toHaveLength(2);
    });

    it('stop: the position asked once more and saved as the last, then Stop, then « stopped »', async () => {
        const t = setup({ streamSeconds: 6000 });
        t.tv.state = 'PLAYING';
        t.tv.at = 65;
        await t.session.start([film]);
        await until(() => t.last().positionSeconds === 665, 'at 665');
        // The polls held: only stop's own question can hear the TV moved on.
        const held = deferred<void>();
        const before = t.asked();
        t.tv.holdTransport = held.promise;
        await until(() => t.asked() > before, 'a question held');
        t.tv.at = 71.5;

        await t.session.stop();
        expect(t.finals()).toEqual([
            { label: 'Stardust', position: 671.5, duration: 6000, final: true },
        ]);
        expect(t.tv.log.slice(-2)).toEqual(['final 671.5', 'stop']);
        expect(t.last().state).toBe('stopped');
        expect(t.relay.closed).toBe(1);

        await t.session.stop();
        expect(t.control.stop).toHaveBeenCalledTimes(1);
        expect(t.finals()).toHaveLength(1);
        held.resolve();
    });

    it('stop on a TV that does not answer: the last position heard is saved, and stop ends within its wait', async () => {
        const t = setup({ streamSeconds: 6000 });
        t.tv.state = 'PLAYING';
        t.tv.at = 65;
        await t.session.start([film]);
        await until(() => t.last().positionSeconds === 665, 'at 665');
        t.tv.holdPosition = new Promise<void>(() => undefined);
        t.tv.at = 90;

        const began = Date.now();
        await t.session.stop(40);
        expect(Date.now() - began).toBeLessThan(1000);
        expect(t.finals()).toEqual([
            { label: 'Stardust', position: 665, duration: 6000, final: true },
        ]);
        expect(t.control.stop).toHaveBeenCalledTimes(1);
        expect(t.last().state).toBe('stopped');
    });

    it('stop just after a jump, before the TV plays the new stream: the second jumped to is saved, not nothing', async () => {
        const t = setup({ streamSeconds: 6000 });
        t.tv.state = 'PLAYING';
        t.tv.at = 65;
        await t.session.start([film]);
        await until(() => t.last().positionSeconds === 665, 'at 665');
        // The TV opens the new stream: it does not play it yet.
        t.tv.state = 'TRANSITIONING';
        await t.session.seekTo(1200);
        await t.polls(2);
        expect(t.last()).toMatchObject({
            state: 'loading',
            positionSeconds: 1200,
        });

        await t.session.stop();
        expect(t.finals()).toEqual([
            { label: 'Stardust', position: 1200, duration: 6000, final: true },
        ]);
        expect(t.control.stop).toHaveBeenCalledTimes(1);
        expect(t.last().state).toBe('stopped');
    });

    it('stop while the TV is told to play: once that ends, it is told to stop again — nothing saved, never played', async () => {
        const t = setup({ streamSeconds: 6000 });
        const gate = deferred<void>();
        t.control.load.mockImplementationOnce(
            async (url: string, meta: DlnaMeta) => {
                t.tv.log.push('load');
                await gate.promise;
                t.tv.loads.push({ url, meta });
            }
        );
        const started = t.session.start([film]);
        await until(() => t.tv.log.includes('load'), 'the load sent');

        await t.session.stop();
        expect(t.tv.log).toEqual(['open', 'load', 'stop']);
        gate.resolve();
        await started;
        // Its first Stop may have reached the TV before the Play.
        expect(t.tv.log).toEqual(['open', 'load', 'stop', 'stop']);
        expect(t.finals()).toEqual([]);
        expect(t.last().state).toBe('stopped');
        expect(t.relay.closed).toBe(1);
        expect(t.asked()).toBe(0);
    });

    it('5 failed questions in a row: the TV is gone — the last position saved, « lost »; 4 then an answer: nothing ends', async () => {
        const t = setup({ streamSeconds: 6000 });
        t.tv.state = 'PLAYING';
        t.tv.at = 65;
        await t.session.start([film]);
        await until(() => t.last().positionSeconds === 665, 'at 665');

        t.tv.failures = 4;
        let from = t.asked();
        await until(() => t.asked() >= from + 5, '4 failures, then an answer');
        t.tv.failures = 4;
        from = t.asked();
        await until(() => t.asked() >= from + 5, '4 more, then an answer');
        expect(t.last().state).toBe('playing');
        expect(t.finals()).toEqual([]);
        expect(t.relay.closed).toBe(0);

        t.tv.failures = Infinity;
        await until(() => t.last().state === 'error', 'lost');
        expect(t.last().error).toBe('lost');
        expect(t.finals()).toEqual([
            { label: 'Stardust', position: 665, duration: 6000, final: true },
        ]);
        expect(t.relay.closed).toBe(1);
        const asked = t.asked();
        await sleep(30);
        expect(t.asked()).toBe(asked);
    });

    it('a stream the relay cannot open, or a load the TV refuses: « load-failed », the stream closed, no more questions', async () => {
        for (const fault of ['relay', 'tv'] as const) {
            const broken = setup({ streamSeconds: 6000 });
            if (fault === 'relay') broken.relay.fails = true;
            else broken.tv.loadFails = true;
            await broken.session.start([film]);
            expect(broken.last()).toMatchObject({
                state: 'error',
                error: 'load-failed',
            });
            expect(broken.relay.closed).toBe(1);
            expect(broken.control.load).toHaveBeenCalledTimes(
                fault === 'relay' ? 0 : 1
            );
            await sleep(30);
            expect(broken.asked()).toBe(0);
        }

        // The same during a jump, once it played.
        const t = setup({ streamSeconds: 6000 });
        t.tv.state = 'PLAYING';
        await t.session.start([film]);
        await until(() => t.last().state === 'playing', 'playing');
        t.relay.fails = true;
        await t.session.seekTo(1200);
        expect(t.last()).toMatchObject({
            state: 'error',
            error: 'load-failed',
        });
        expect(t.relay.closed).toBe(1);
        const asked = t.asked();
        await sleep(30);
        expect(t.asked()).toBe(asked);
    });

    it('abandon: « stopped », nothing sent to the TV; prepare is ready at once', async () => {
        const t = setup();
        await expect(t.session.prepare()).resolves.toBeUndefined();
        await t.session.abandon();
        expect(t.last().state).toBe('stopped');
        await t.session.abandon();
        expect(t.relay.closed).toBe(1);
        for (const call of [
            t.control.load,
            t.control.play,
            t.control.pause,
            t.control.stop,
            t.control.seek,
            t.control.transportState,
            t.control.position,
        ]) {
            expect(call).not.toHaveBeenCalled();
        }
        expect(t.opened).toEqual([]);
    });

    it('an empty run cannot start: « load-failed », nothing sent to the TV', async () => {
        const t = setup();
        await t.session.start([]);
        expect(t.last()).toMatchObject({
            state: 'error',
            error: 'load-failed',
            count: 0,
        });
        expect(t.opened).toEqual([]);
        expect(t.control.load).not.toHaveBeenCalled();
        await sleep(20);
        expect(t.asked()).toBe(0);
    });
});

/**
 * The relay's MPEG-TS with a length (`audio-relay-ts.ts`): the Edenwood jumps
 * in it by itself, and its clock is the film's own (1 Dec. 2026, 16:01 and
 * 16:19). Hugo, 15:47: « Le bouton de la télécommande pour skipper […] ne
 * marche pas » ; « quand je fais 30 secondes, plus loin […] il repart de
 * zéro, mais le film est avancé de 30 secondes ».
 */
describe('DlnaSession in MPEG-TS — the TV jumps in the film by itself', () => {
    it('the whole film from its first byte, told with its size and whole length; the resume is ONE Seek, once the clock moves (a Seek at 0:00 was not taken, 16:17)', async () => {
        const t = setup({ streamSeconds: 6000, tsBytes: 123_456_789 });
        await t.session.start([film]);
        expect(t.opened).toEqual([{ label: 'Stardust', start: 600 }]);
        expect(t.tv.loads).toEqual([
            {
                url: 'http://pc/relay/t1/film.ts',
                meta: {
                    title: 'Stardust',
                    subtitle: null,
                    poster: 'http://provider.example/stardust.jpg',
                    episode: false,
                    // The whole film: the TV reads it from its first second.
                    durationSeconds: 6000,
                    transportStream: { sizeBytes: 123_456_789 },
                },
            },
        ]);
        expect(t.last().positionSeconds).toBe(600);

        t.tv.state = 'PLAYING';
        t.tv.at = 0;
        await until(() => t.last().state === 'playing', 'playing');
        await t.polls(3);
        expect(t.tv.seeks).toEqual([]);
        // The bar stays on the resume point, not on the TV's 0:00.
        expect(t.last().positionSeconds).toBe(600);

        t.tv.at = 1;
        await until(() => t.tv.seeks.length === 1, 'the resume Seek');
        expect(t.tv.seeks).toEqual([600]);
        t.tv.at = 604;
        await until(() => t.last().positionSeconds === 604, 'the TV clock');
        t.clock.now += 60_000;
        await t.polls(3);
        expect(t.tv.seeks).toEqual([600]);
        expect(t.opened).toHaveLength(1);
    });

    it('a Seek the TV does not take is given again every 4 s, 3 times at most; then its own clock is believed', async () => {
        const t = setup({ streamSeconds: 6000, tsBytes: 100_000_000 });
        t.tv.takesSeek = false;
        t.tv.state = 'PLAYING';
        t.tv.at = 2;
        await t.session.start([film]);
        await until(() => t.tv.seeks.length === 1, 'a first Seek');
        await t.polls(3);
        expect(t.tv.seeks).toEqual([600]);
        expect(t.last().positionSeconds).toBe(600);
        t.clock.now += 3999;
        await t.polls(3);
        expect(t.tv.seeks).toHaveLength(1);
        t.clock.now += 1;
        await until(() => t.tv.seeks.length === 2, 'a second Seek');
        t.clock.now += 4000;
        await until(() => t.tv.seeks.length === 3, 'a third Seek');
        expect(t.last().positionSeconds).toBe(600);
        t.clock.now += 4000;
        t.tv.at = 9;
        await until(() => t.last().positionSeconds === 9, 'its own clock');
        t.clock.now += 4000;
        await t.polls(3);
        expect(t.tv.seeks).toEqual([600, 600, 600]);
    });

    it('+30 s from the phone: a Seek in the same stream, never a new one; the bar holds the target until the TV is there; its remote jumps are followed', async () => {
        const t = setup({ streamSeconds: 6000, tsBytes: 100_000_000 });
        t.tv.state = 'PLAYING';
        t.tv.at = 100;
        await t.session.start([{ ...film, startSeconds: 0 }]);
        await until(() => t.last().positionSeconds === 100, 'at 100');
        expect(t.tv.seeks).toEqual([]);

        t.tv.takesSeek = false;
        await t.session.seekBy(30);
        expect(t.tv.seeks).toEqual([130]);
        expect(t.last().positionSeconds).toBe(130);
        t.tv.at = 101;
        await t.polls(3);
        expect(t.last().positionSeconds).toBe(130);
        t.tv.at = 133;
        await until(() => t.last().positionSeconds === 133, 'there');
        expect(t.control.load).toHaveBeenCalledTimes(1);
        expect(t.opened).toHaveLength(1);

        // Its remote's jump: the TV's clock, as it is.
        t.tv.at = 1900;
        await until(() => t.last().positionSeconds === 1900, 'the remote jump');
        // Past the end: held 5 s before it.
        t.tv.takesSeek = true;
        await t.session.seekTo(9000);
        expect(t.tv.seeks).toEqual([130, 5995]);
        expect(t.control.load).toHaveBeenCalledTimes(1);
    });

    it('a stop before the TV took the resume saves the resume point, never its 0:00', async () => {
        const t = setup({ streamSeconds: 6000, tsBytes: 100_000_000 });
        t.tv.takesSeek = false;
        t.tv.state = 'PLAYING';
        t.tv.at = 3;
        await t.session.start([film]);
        await until(() => t.tv.seeks.length === 1, 'the resume Seek');
        await t.session.stop(50);
        expect(t.finals()).toEqual([
            { label: 'Stardust', position: 600, duration: 6000, final: true },
        ]);
    });

    it('the end of an episode (STOPPED near it): the next one, from its first byte, then its resume point by a Seek', async () => {
        const t = setup({ streamSeconds: 1500, tsBytes: 50_000_000 });
        t.tv.state = 'PLAYING';
        t.tv.at = 1;
        await t.session.start([episode(1), episode(2, 300)]);
        t.tv.at = 1450;
        await until(() => t.last().positionSeconds === 1450, 'near the end');
        t.tv.state = 'STOPPED';
        await until(() => t.opened.length === 2, 'the next episode');
        expect(t.finals()[0]).toEqual({
            label: 'S1 E1',
            position: 1500,
            duration: 1500,
            final: true,
        });
        expect(t.tv.loads[1].url).toBe('http://pc/relay/t2/film.ts');
        expect(t.tv.seeks).toEqual([]);
        t.tv.at = 0;
        t.tv.state = 'PLAYING';
        await t.polls(3);
        expect(t.tv.seeks).toEqual([]);
        t.tv.at = 2;
        await until(() => t.tv.seeks.length === 1, 'its resume');
        expect(t.tv.seeks).toEqual([300]);
        expect(t.last()).toMatchObject({ index: 1, positionSeconds: 300 });
    });
});
