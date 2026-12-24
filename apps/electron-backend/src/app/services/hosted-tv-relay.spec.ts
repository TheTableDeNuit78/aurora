import {
    AURORA_TV_REQUESTS_PATH,
    AURORA_TV_STATUS_PATH,
    HOSTED_MIRROR_HEADER,
    type CastPlaybackStatus,
    type PhoneAppFilm,
} from '@iptvnator/shared/interfaces';
import {
    createHostedTv,
    createTvRelay,
    doTvRequest,
    type TvRelayCast,
    type TvRelaySession,
} from './hosted-tv-relay';

const API = 'http://127.0.0.1:3000';
const film = { url: 'http://provider.test/movie/u/p/42.mkv', title: 'Le film' };
const freebox = { id: 'tv-1', name: 'Freebox Player POP', model: 'POP' };
const playing = { state: 'playing', deviceName: 'Salon' } as CastPlaybackStatus;

interface Call {
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: unknown;
}

function setUp(waiting: unknown[] = []) {
    const calls: Call[] = [];
    const log: string[] = [];
    const done: string[] = [];
    let queue = [...waiting];
    let session: TvRelaySession | undefined = {
        apiUrl: API,
        code: 'secret',
        instanceId: 'pc-1',
    };
    const cast: TvRelayCast & { status: CastPlaybackStatus | null } = {
        status: null,
        discover: jest.fn(async () => {
            done.push('discover');
            return [freebox];
        }),
        start: jest.fn(async () => {
            done.push('start');
            return { ok: true as const };
        }),
        control: jest.fn(async (command) => {
            done.push(`control:${command.type}`);
        }),
    };
    const takeFilm = jest.fn(async (): Promise<PhoneAppFilm | null> => null);
    let gate: Promise<void> | null = null;
    const fetchFake = jest.fn(async (url: string, init: RequestInit = {}) => {
        calls.push({
            url,
            method: init.method ?? 'GET',
            headers: init.headers as Record<string, string>,
            body: init.body ? JSON.parse(String(init.body)) : undefined,
        });
        if (gate) await gate;
        if (url === `${API}${AURORA_TV_REQUESTS_PATH}` && !init.method) {
            const requests = queue;
            queue = [];
            return new Response(JSON.stringify({ requests }), { status: 200 });
        }
        return new Response('{}', { status: 200 });
    });
    const relay = createTvRelay({
        session: () => session,
        cast: () => cast,
        takeFilm,
        log: (message) => log.push(message),
        fetch: fetchFake as unknown as typeof fetch,
    });
    return {
        relay,
        cast,
        takeFilm,
        calls,
        log,
        done,
        fetchFake,
        add: (...requests: unknown[]) => queue.push(...requests),
        setSession: (next: TvRelaySession | undefined) => (session = next),
        hold: () => {
            let release!: () => void;
            gate = new Promise<void>((resolve) => (release = resolve));
            return () => {
                gate = null;
                release();
            };
        },
    };
}

describe('the PC does what the phone asked of the TV (C249 b — hosted-tv-relay)', () => {
    it('takes the waiting requests, does each with the PC’s own TV service, and answers each — as the PC, with its code', async () => {
        const t = setUp([
            { id: 'a', kind: 'discover' },
            {
                id: 'b',
                kind: 'start',
                start: { deviceId: 'tv-1', queue: [film] },
            },
            { id: 'c', kind: 'control', control: { type: 'pause' } },
        ]);
        await t.relay.refresh();
        expect(t.done).toEqual(['discover', 'start', 'control:pause']);
        expect(t.cast.start).toHaveBeenCalledWith({
            deviceId: 'tv-1',
            queue: [film],
        });
        expect(t.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
            `GET ${API}${AURORA_TV_REQUESTS_PATH}`,
            `PUT ${API}${AURORA_TV_REQUESTS_PATH}/a`,
            `PUT ${API}${AURORA_TV_REQUESTS_PATH}/b`,
            `PUT ${API}${AURORA_TV_REQUESTS_PATH}/c`,
        ]);
        expect(t.calls[1].body).toEqual({
            result: { kind: 'discover', devices: [freebox] },
        });
        expect(t.calls[2].body).toEqual({
            result: { kind: 'start', result: { ok: true } },
        });
        expect(t.calls[3].body).toEqual({ result: { kind: 'control' } });
        for (const call of t.calls)
            expect(call.headers).toEqual(
                expect.objectContaining({
                    Authorization: 'Bearer secret',
                    'x-iptvnator-instance-id': 'pc-1',
                    [HOSTED_MIRROR_HEADER]: '1',
                })
            );
        expect(t.log).toEqual([]);
    });

    it('a failure of the TV is an answer too: the phone hears it at once instead of waiting 30 s', async () => {
        const t = setUp([{ id: 'a', kind: 'discover' }]);
        (t.cast.discover as jest.Mock).mockRejectedValueOnce(new Error('mdns'));
        await t.relay.refresh();
        expect(t.calls[1].body).toEqual({ result: { kind: 'error' } });
    });

    it('skips what is not a request (nothing unknown reaches the TV)', async () => {
        const t = setUp([
            {
                id: 'bad',
                kind: 'start',
                start: {
                    deviceId: 'tv-1',
                    queue: [{ url: 'file:///C:/x', title: 'x' }],
                },
            },
            { kind: 'discover' },
            'stop',
            { id: 'ok', kind: 'control', control: { type: 'stop' } },
        ]);
        await t.relay.refresh();
        expect(t.done).toEqual(['control:stop']);
        expect(t.cast.start).not.toHaveBeenCalled();
        expect(
            t.calls.filter((c) => c.method === 'PUT').map((c) => c.url)
        ).toEqual([`${API}${AURORA_TV_REQUESTS_PATH}/ok`]);
    });

    it('asks nothing while the server has no verified identity', async () => {
        const t = setUp([{ id: 'a', kind: 'discover' }]);
        t.setSession({ apiUrl: API, code: 'secret' });
        await t.relay.refresh();
        t.setSession(undefined);
        await t.relay.refresh();
        await t.relay.publish(playing);
        expect(t.fetchFake).not.toHaveBeenCalled();
        expect(t.done).toEqual([]);
    });

    it('one pass at a time: a call during a pass runs one more pass after it, never two together', async () => {
        const t = setUp([{ id: 'a', kind: 'discover' }]);
        const release = t.hold();
        const first = t.relay.refresh();
        t.add({ id: 'b', kind: 'control', control: { type: 'play' } });
        const second = t.relay.refresh();
        const third = t.relay.refresh();
        expect(second).toBe(first);
        expect(third).toBe(first);
        release();
        await first;
        expect(t.done).toEqual(['discover', 'control:play']);
        expect(t.calls.filter((c) => c.method === 'GET')).toHaveLength(2);
    });

    it('once the server stops, nothing taken before is done nor answered', async () => {
        const t = setUp([
            {
                id: 'a',
                kind: 'start',
                start: { deviceId: 'tv-1', queue: [film] },
            },
        ]);
        const release = t.hold();
        const pass = t.relay.refresh();
        t.relay.stop();
        release();
        await pass;
        expect(t.done).toEqual([]);
        expect(t.calls.filter((c) => c.method === 'PUT')).toHaveLength(0);
    });

    it('a server that refuses is logged, never thrown', async () => {
        const t = setUp();
        t.fetchFake.mockResolvedValueOnce(new Response('{}', { status: 403 }));
        await expect(t.relay.refresh()).resolves.toBeUndefined();
        expect(t.log).toEqual(['[hosted-tv] tv requests: 403']);
    });

    it('tells the server what the TV does; when it changes fast, only the last goes after the one in flight', async () => {
        const t = setUp();
        const release = t.hold();
        const first = t.relay.publish(playing);
        void t.relay.publish({
            ...playing,
            positionSeconds: 1,
        } as CastPlaybackStatus);
        void t.relay.publish({
            ...playing,
            state: 'paused',
        } as CastPlaybackStatus);
        release();
        await first;
        const sent = t.calls.filter(
            (c) => c.url === `${API}${AURORA_TV_STATUS_PATH}`
        );
        expect(sent.map((c) => c.method)).toEqual(['PUT', 'PUT']);
        expect(
            sent.map(
                (c) => (c.body as { status: CastPlaybackStatus }).status.state
            )
        ).toEqual(['playing', 'paused']);
        await t.relay.publish(null);
        expect(t.calls.at(-1)?.body).toEqual({ status: null });
    });

    it('doTvRequest: a start without its film, or a control without its button, is an error', async () => {
        const t = setUp();
        const pc = { cast: () => t.cast, takeFilm: t.takeFilm };
        expect(await doTvRequest(pc, { id: 'a', kind: 'start' })).toEqual({
            kind: 'error',
        });
        expect(await doTvRequest(pc, { id: 'a', kind: 'control' })).toEqual({
            kind: 'error',
        });
        expect(t.done).toEqual([]);
    });

    it('« Continuer ici » (idea 174): the answer is the film the PC let go, a page that fails is an error, and the TV hears nothing', async () => {
        const taken: PhoneAppFilm = {
            playlistId: 'a',
            position: {
                contentXtreamId: 42,
                contentType: 'vod',
                positionSeconds: 641,
            },
            at: 1,
            url: '/workspace/xtream/a/vod/1/42',
            state: null,
        };
        const t = setUp([{ id: 'a', kind: 'take-film' }]);
        t.takeFilm.mockResolvedValueOnce(taken);
        await t.relay.refresh();
        expect(t.calls.at(-1)?.body).toEqual({
            result: { kind: 'take-film', film: taken },
        });
        t.takeFilm.mockRejectedValueOnce(new Error('page gone'));
        t.add({ id: 'b', kind: 'take-film' });
        await t.relay.refresh();
        expect(t.calls.at(-1)?.body).toEqual({ result: { kind: 'error' } });
        expect(t.done).toEqual([]);
    });
});

describe('the relay as the PC’s server holds it (C249 b — createHostedTv)', () => {
    function hosted(waiting: unknown[] = []) {
        const calls: Call[] = [];
        let queue = [...waiting];
        let running = false;
        const fetchFake = jest.fn(
            async (url: string, init: RequestInit = {}) => {
                calls.push({
                    url,
                    method: init.method ?? 'GET',
                    headers: init.headers as Record<string, string>,
                    body: init.body ? JSON.parse(String(init.body)) : undefined,
                });
                if (
                    url === `${API}${AURORA_TV_REQUESTS_PATH}` &&
                    !init.method
                ) {
                    const requests = queue;
                    queue = [];
                    return new Response(JSON.stringify({ requests }), {
                        status: 200,
                    });
                }
                return new Response('{}', { status: 200 });
            }
        );
        const tv = createHostedTv({
            session: () => ({
                apiUrl: API,
                code: 'secret',
                instanceId: 'pc-1',
            }),
            takeFilm: async () => null,
            running: () => running,
            log: () => undefined,
            fetch: fetchFake as unknown as typeof fetch,
        });
        const statuses = () =>
            calls
                .filter((c) => c.url === `${API}${AURORA_TV_STATUS_PATH}`)
                .map(
                    (c) =>
                        (c.body as { status: CastPlaybackStatus | null }).status
                );
        return {
            tv,
            calls,
            statuses,
            setRunning: (on: boolean) => (running = on),
        };
    }
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

    it('before the PC gives its TV service, a phone that asks gets « no TV » and an error, never a start', async () => {
        const h = hosted([
            { id: 'a', kind: 'discover' },
            {
                id: 'b',
                kind: 'start',
                start: { deviceId: 'tv-1', queue: [film] },
            },
        ]);
        await h.tv.relay.refresh();
        const answers = h.calls
            .filter((c) => c.method === 'PUT')
            .map((c) => c.body);
        expect(answers).toEqual([
            { result: { kind: 'discover', devices: [] } },
            {
                result: {
                    kind: 'start',
                    result: { ok: false, reason: 'unavailable' },
                },
            },
        ]);
    });

    it('the TV’s state goes to the server only while it runs; a server that starts hears only a TV at work', async () => {
        const h = hosted();
        const cast = {
            status: null as CastPlaybackStatus | null,
            discover: jest.fn(async () => [freebox]),
            start: jest.fn(async () => ({ ok: true as const })),
            control: jest.fn(async () => undefined),
        };
        h.tv.statusChanged(playing);
        h.tv.connect(cast);
        h.tv.started();
        await flush();
        expect(h.statuses()).toEqual([]);

        cast.status = playing;
        h.setRunning(true);
        h.tv.started();
        await flush();
        expect(h.statuses()).toEqual([playing]);

        h.tv.statusChanged(null);
        await flush();
        expect(h.statuses()).toEqual([playing, null]);

        h.setRunning(false);
        h.tv.statusChanged(playing);
        h.tv.connect(cast);
        await flush();
        expect(h.statuses()).toEqual([playing, null]);

        h.setRunning(true);
        h.tv.connect(cast);
        await flush();
        expect(h.statuses()).toEqual([playing, null, playing]);
    });
});
