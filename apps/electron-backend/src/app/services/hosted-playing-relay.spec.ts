import {
    AURORA_ELSEWHERE_PLAYING_EVENT,
    AURORA_ELSEWHERE_PLAYING_GLOBAL,
    HOSTED_MIRROR_HEADER,
} from '@iptvnator/shared/interfaces';
import {
    createPlayingRelay,
    elsewherePlayingScript,
    PLAYING_RELAY_RETRY_MS,
    type PlayingRelayDeps,
} from './hosted-playing-relay';

const TV = 'http://provider.test/live/u/p/1.ts';
const FILM = 'http://provider.test/movie/u/p/2.mp4';

/** Runs a script the relay sets in the page, on a page-like object. */
function fakePage() {
    const shown: string[][] = [];
    const scripts: string[] = [];
    const page = {
        executeJavaScript: jest.fn(async (code: string) => {
            scripts.push(code);
            const window: Record<string, unknown> & {
                dispatchEvent?: (event: { type: string }) => void;
            } = {};
            let fired = '';
            window.dispatchEvent = (event) => (fired = event.type);
            new Function('window', 'CustomEvent', code)(
                window,
                class {
                    constructor(readonly type: string) {}
                }
            );
            expect(fired).toBe(AURORA_ELSEWHERE_PLAYING_EVENT);
            shown.push(window[AURORA_ELSEWHERE_PLAYING_GLOBAL] as string[]);
        }),
    };
    return { page, shown, scripts };
}

function setup(answers: (() => Response | Promise<Response>)[]) {
    let clock = 1_000_000;
    const timers: { run: () => void; at: number; id: number }[] = [];
    let nextId = 1;
    const calls: { url: string; init: RequestInit }[] = [];
    const fetch = jest.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        const answer = answers.shift();
        if (!answer) throw new Error('no answer left');
        return answer();
    });
    const { page, shown } = fakePage();
    let session: ReturnType<PlayingRelayDeps['session']> = {
        apiUrl: 'http://127.0.0.1:4333/api',
        code: 'secret-code',
        instanceId: 'pc-1',
    };
    let hasPage = true;
    const log = jest.fn();
    const relay = createPlayingRelay({
        session: () => session,
        page: () => (hasPage ? page : null),
        log,
        fetch: fetch as unknown as typeof globalThis.fetch,
        now: () => clock,
        setTimer: (run, ms) => {
            const id = nextId++;
            timers.push({ run, at: clock + ms, id });
            return id;
        },
        clearTimer: (id) => {
            const index = timers.findIndex((timer) => timer.id === id);
            if (index >= 0) timers.splice(index, 1);
        },
    });
    /** Moves the clock and runs the timers due, then lets them finish. */
    const advance = async (ms: number) => {
        clock += ms;
        for (const timer of timers.filter((t) => t.at <= clock)) {
            timers.splice(timers.indexOf(timer), 1);
            timer.run();
        }
        for (let i = 0; i < 10; i++) await Promise.resolve();
    };
    return {
        relay,
        calls,
        shown,
        page,
        log,
        timers,
        advance,
        answers,
        endSession: () => (session = undefined),
        losePage: () => (hasPage = false),
        findPage: () => (hasPage = true),
    };
}

const state = (urls: string[], expiresInMs: number | null) => () =>
    new Response(JSON.stringify({ urls, expiresInMs }), {
        headers: { 'Content-Type': 'application/json' },
    });

describe('createPlayingRelay (T3, step 5: « le téléphone lit »)', () => {
    it('reads what the phone reads from its own server and sets it in the page', async () => {
        const pc = setup([state([TV], 45_000)]);
        await pc.relay.refresh();
        expect(pc.calls).toHaveLength(1);
        expect(pc.calls[0].url).toBe(
            'http://127.0.0.1:4333/api/v1/aurora/playing'
        );
        const headers = pc.calls[0].init.headers as Record<string, string>;
        expect(headers.Authorization).toBe('Bearer secret-code');
        expect(headers['x-iptvnator-instance-id']).toBe('pc-1');
        // The PC's own read: never a « changed » back.
        expect(headers[HOSTED_MIRROR_HEADER]).toBe('1');
        expect(pc.shown).toEqual([[TV]]);
    });

    it('reads again just after the report expires, and the page forgets the phone', async () => {
        const pc = setup([state([TV], 45_000), state([], null)]);
        await pc.relay.refresh();
        await pc.advance(45_000);
        expect(pc.calls).toHaveLength(1);
        await pc.advance(250);
        expect(pc.calls).toHaveLength(2);
        expect(pc.shown).toEqual([[TV], []]);
        expect(pc.timers).toHaveLength(0);
    });

    it('sets it again at each renewal, for a page loaded since; quiet when nothing plays', async () => {
        const pc = setup([
            state([], null),
            state([TV], 45_000),
            state([TV], 45_000),
            state([TV, FILM], 45_000),
            state([], null),
            state([], null),
        ]);
        for (let i = 0; i < 6; i++) await pc.relay.refresh();
        expect(pc.shown).toEqual([[TV], [TV], [TV, FILM], []]);
    });

    it('one read at a time: a change during a read reads once more, after it', async () => {
        let release: (() => void) | null = null;
        const pc = setup([
            () =>
                new Promise<Response>((resolve) => {
                    release = () => resolve(state([TV], 45_000)());
                }),
            state([], null),
        ]);
        const first = pc.relay.refresh();
        const second = pc.relay.refresh();
        const third = pc.relay.refresh();
        expect(pc.calls).toHaveLength(1);
        (release as unknown as () => void)();
        await Promise.all([first, second, third]);
        expect(pc.calls).toHaveLength(2);
        expect(pc.shown).toEqual([[TV], []]);
    });

    it('keeps what it read through a failed read until it expires, and tries again in 5 s', async () => {
        const pc = setup([
            state([TV], 45_000),
            () => new Response('', { status: 500 }),
            () => {
                throw new Error('server gone');
            },
            state([TV], 45_000),
        ]);
        await pc.relay.refresh();
        await pc.advance(10_000);
        await pc.relay.refresh(); // 500: kept, the report is still fresh
        expect(pc.shown).toEqual([[TV]]);
        expect(pc.log).toHaveBeenCalledWith(
            '[hosted-playing] phone playing: 500'
        );
        await pc.advance(PLAYING_RELAY_RETRY_MS); // thrown: still kept
        expect(pc.calls).toHaveLength(3);
        expect(pc.shown).toEqual([[TV]]);
        await pc.advance(PLAYING_RELAY_RETRY_MS);
        expect(pc.calls).toHaveLength(4);
        expect(pc.shown).toEqual([[TV], [TV]]);
    });

    it('forgets the phone when a failed read comes after the report expired', async () => {
        const pc = setup([
            state([TV], 45_000),
            () => new Response('', { status: 503 }),
        ]);
        await pc.relay.refresh();
        await pc.advance(44_000);
        pc.timers.length = 0; // the read after expiry is tested above
        await pc.advance(2_000);
        await pc.relay.refresh();
        expect(pc.shown).toEqual([[TV], []]);
    });

    it('clears the page when the server stops, and an old read does not come back after', async () => {
        let release: (() => void) | null = null;
        const pc = setup([
            state([TV], 45_000),
            () =>
                new Promise<Response>((resolve) => {
                    release = () => resolve(state([FILM], 45_000)());
                }),
        ]);
        await pc.relay.refresh();
        const late = pc.relay.refresh();
        await pc.relay.stop();
        expect(pc.shown).toEqual([[TV], []]);
        expect(pc.timers).toHaveLength(0);
        (release as unknown as () => void)();
        await late;
        expect(pc.shown).toEqual([[TV], []]);
        expect(pc.timers).toHaveLength(0);
    });

    it('without a server session or a page, reads or sets nothing; the next read sets it', async () => {
        const pc = setup([state([TV], 45_000), state([TV], 45_000)]);
        pc.endSession();
        await pc.relay.refresh();
        expect(pc.calls).toHaveLength(0);

        const later = setup([state([TV], 45_000), state([TV], 45_000)]);
        later.losePage();
        await later.relay.refresh();
        expect(later.shown).toEqual([]);
        later.findPage();
        await later.relay.refresh();
        expect(later.shown).toEqual([[TV]]);
    });

    it('writes a script that carries the addresses as data only', () => {
        const script = elsewherePlayingScript([`${TV}?a="b"&c=</script>`]);
        expect(script).toContain(JSON.stringify(`${TV}?a="b"&c=</script>`));
        expect(script).toContain(
            JSON.stringify(AURORA_ELSEWHERE_PLAYING_GLOBAL)
        );
    });
});
