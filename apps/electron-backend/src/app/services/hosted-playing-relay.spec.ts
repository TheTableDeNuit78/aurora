import {
    AURORA_ELSEWHERE_LOST_GLOBAL,
    AURORA_ELSEWHERE_PLAYING_EVENT,
    AURORA_ELSEWHERE_PLAYING_GLOBAL,
    AURORA_ELSEWHERE_SEEN_GLOBAL,
    AURORA_ELSEWHERE_STOPPED_GLOBAL,
    HOSTED_MIRROR_HEADER,
    type AuroraElsewhereStop,
    type AuroraOthersSeen,
    type AuroraOthersSeenAgo,
    type AuroraPlayingStop,
} from '@iptvnator/shared/interfaces';
import {
    AURORA_PHONE_FILM_GLOBAL,
    type AuroraPhoneFilm,
} from '@iptvnator/shared/interfaces/aurora-playing-film';
import {
    createPlayingRelay,
    elsewherePlayingScript,
    NOTHING_ELSEWHERE,
    PLAYING_RELAY_RETRY_MS,
    type Elsewhere,
    type PlayingRelayDeps,
} from './hosted-playing-relay';
import { streamsReading } from './streams-let-go';

const TV = 'http://provider.test/live/u/p/1.ts';
const FILM = 'http://provider.test/movie/u/p/2.mp4';
const ACCOUNT = { username: 'u', password: 'p' };

/** Runs a script the relay sets in the page, on a page-like object. */
function fakePage() {
    const shown: string[][] = [];
    const stops: AuroraElsewhereStop[][] = [];
    const lost: string[][] = [];
    const films: (AuroraPhoneFilm | null)[] = [];
    const seen: AuroraOthersSeen[][] = [];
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
            stops.push(
                window[AURORA_ELSEWHERE_STOPPED_GLOBAL] as AuroraElsewhereStop[]
            );
            lost.push(window[AURORA_ELSEWHERE_LOST_GLOBAL] as string[]);
            seen.push(
                window[AURORA_ELSEWHERE_SEEN_GLOBAL] as AuroraOthersSeen[]
            );
            films.push(
                window[AURORA_PHONE_FILM_GLOBAL] as AuroraPhoneFilm | null
            );
        }),
    };
    return { page, shown, stops, lost, films, seen, scripts };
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
    const { page, shown, stops, lost, films, seen } = fakePage();
    let session: ReturnType<PlayingRelayDeps['session']> = {
        apiUrl: 'http://127.0.0.1:4333/api',
        code: 'secret-code',
        instanceId: 'pc-1',
    };
    let hasPage = true;
    let beside = NOTHING_ELSEWHERE;
    const log = jest.fn();
    const relay = createPlayingRelay({
        session: () => session,
        page: () => (hasPage ? page : null),
        beside: () => beside,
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
        stops,
        lost,
        films,
        seen,
        page,
        log,
        timers,
        advance,
        answers,
        endSession: () => (session = undefined),
        losePage: () => (hasPage = false),
        findPage: () => (hasPage = true),
        /** His backup says something else, and the relay is told. */
        hears: (next: Partial<Elsewhere>) => {
            beside = { ...NOTHING_ELSEWHERE, ...next };
            return relay.refresh();
        },
    };
}

const state =
    (
        urls: string[],
        expiresInMs: number | null,
        stopped?: AuroraPlayingStop[],
        lost?: string[],
        phoneFilm?: unknown,
        othersSeen?: AuroraOthersSeenAgo[]
    ) =>
    () =>
        new Response(
            JSON.stringify({
                urls,
                expiresInMs,
                stopped,
                lost,
                phoneFilm,
                othersSeen,
            }),
            { headers: { 'Content-Type': 'application/json' } }
        );
const START = 1_000_000; // the fake clock's start

describe('createPlayingRelay (T3, step 5: « le téléphone lit »)', () => {
    it('reads what the phone reads from its own server and sets it in the page', async () => {
        const pc = setup([state([TV], 45_000)]);
        await pc.relay.refresh();
        expect(pc.calls).toHaveLength(1);
        // Without its own stops (C407 D): the PC counts them itself.
        expect(pc.calls[0].url).toBe(
            'http://127.0.0.1:4333/api/v1/aurora/playing?except=pc'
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

    it('sets apart what holds no place on the phone; an older server says none (3R-TEL-PLACE-PERDUE-DITE-AU-PC-F1)', async () => {
        const pc = setup([
            state([TV, FILM], 45_000, undefined, [FILM]),
            state([TV, FILM], 45_000),
        ]);
        await pc.relay.refresh();
        // Nor for a download that starts here (idea 146).
        expect(streamsReading(ACCOUNT)).toBe(1);
        await pc.relay.refresh();
        expect(streamsReading(ACCOUNT)).toBe(2);
        // Still among what the phone reads: the downloads' pause needs it.
        expect(pc.shown).toEqual([
            [TV, FILM],
            [TV, FILM],
        ]);
        expect(pc.lost).toEqual([[FILM], []]);
    });

    it('sets who the phone saw on an account, on the PC’s clock, though it plays nothing', async () => {
        const saw = [{ username: 'u', agoMs: 5_000 }];
        const pc = setup([
            state([], null, undefined, undefined, undefined, saw),
            state([TV], 45_000),
        ]);
        await pc.relay.refresh();
        await pc.relay.refresh();
        expect(pc.shown).toEqual([[], [TV]]);
        // An older server says nobody.
        expect(pc.seen).toEqual([[{ username: 'u', at: START - 5_000 }], []]);
    });

    it('sets the film it plays, alone too, until its report runs out unheard (idea 174)', async () => {
        const film = { title: 'Le film', device: 'tel-1' };
        const withFilm = (phoneFilm: unknown, stopped?: AuroraPlayingStop[]) =>
            state([], 45_000, stopped, undefined, phoneFilm);
        const pc = setup([
            withFilm(film),
            withFilm({ title: 'Sans son téléphone' }),
            withFilm(film, [{ url: FILM, agoMs: 0 }]),
            () => new Response('', { status: 503 }),
            () => new Response('', { status: 503 }),
        ]);
        await pc.relay.refresh();
        // Not one to ask a phone for: none, said once.
        await pc.relay.refresh();
        await pc.relay.refresh();
        expect(pc.films).toEqual([film, null, film]);
        pc.timers.length = 0;
        await pc.advance(45_000 - 1);
        await pc.relay.refresh();
        expect(pc.films).toHaveLength(3);
        pc.timers.length = 0;
        await pc.advance(1);
        await pc.relay.refresh();
        expect(pc.films).toEqual([film, null, film, null]);
        // Its stops stay, the page judges their age.
        expect(pc.stops.at(-1)).toEqual([{ url: FILM, at: START }]);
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
        const saw = [{ username: 'u', agoMs: 0 }];
        const pc = setup([
            state([TV], 45_000, undefined, undefined, undefined, saw),
            () => new Response('', { status: 503 }),
        ]);
        await pc.relay.refresh();
        await pc.advance(44_000);
        pc.timers.length = 0; // the read after expiry is tested above
        expect(streamsReading(ACCOUNT)).toBe(1);
        await pc.advance(2_000);
        await pc.relay.refresh();
        expect(pc.shown).toEqual([[TV], []]);
        expect(streamsReading(ACCOUNT)).toBe(0);
        // Whom it saw this evening does not go with what it reads.
        const seen = [{ username: 'u', at: START }];
        expect(pc.seen).toEqual([seen, seen]);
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
        expect(streamsReading(ACCOUNT)).toBe(1);
        await pc.relay.stop();
        expect(pc.shown).toEqual([[TV], []]);
        expect(streamsReading(ACCOUNT)).toBe(0);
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
        const script = elsewherePlayingScript([`${TV}?a="b"&c=</script>`], []);
        expect(script).toContain(JSON.stringify(`${TV}?a="b"&c=</script>`));
        expect(script).toContain(
            JSON.stringify(AURORA_ELSEWHERE_PLAYING_GLOBAL)
        );
        const stopped = elsewherePlayingScript(
            [],
            [{ url: `${FILM}?"</script>`, at: 7 }]
        );
        expect(stopped).toContain(
            JSON.stringify([{ url: `${FILM}?"</script>`, at: 7 }])
        );
    });

    describe('what the phone said it stopped (C407 D)', () => {
        it('sets it on the PC’s clock, with what it reads, in one event', async () => {
            const pc = setup([
                state([FILM], 45_000, [
                    { url: TV, agoMs: 20_000 },
                    { url: TV, agoMs: 5_000 },
                ]),
            ]);
            await pc.relay.refresh();
            expect(pc.shown).toEqual([[FILM]]);
            expect(pc.stops).toEqual([
                [
                    { url: TV, at: START - 20_000 },
                    { url: TV, at: START - 5_000 },
                ],
            ]);
        });

        it('an older server says none: none set', async () => {
            const pc = setup([state([TV], 45_000)]);
            await pc.relay.refresh();
            expect(pc.stops).toEqual([[]]);
        });

        it('sets a stop alone, keeps it through a failed read, and clears it once', async () => {
            const pc = setup([
                state([], null, [{ url: FILM, agoMs: 0 }]),
                () => new Response('', { status: 503 }),
                state([], null),
                state([], null),
            ]);
            await pc.relay.refresh();
            expect(pc.shown).toEqual([[]]);
            expect(pc.stops).toEqual([[{ url: FILM, at: START }]]);
            // The page judges its age: a failed read leaves it there.
            await pc.relay.refresh();
            expect(pc.stops).toHaveLength(1);
            await pc.advance(PLAYING_RELAY_RETRY_MS);
            expect(pc.stops).toEqual([[{ url: FILM, at: START }], []]);
            await pc.relay.refresh();
            expect(pc.stops).toHaveLength(2);
        });

        it('clears them with the rest when the server stops', async () => {
            const pc = setup([state([], null, [{ url: FILM, agoMs: 0 }])]);
            await pc.relay.refresh();
            await pc.relay.stop();
            expect(pc.stops).toEqual([[{ url: FILM, at: START }], []]);
        });

        it('clears both when the server session is gone', async () => {
            const pc = setup([state([TV], 45_000, [{ url: FILM, agoMs: 0 }])]);
            await pc.relay.refresh();
            expect(streamsReading(ACCOUNT)).toBe(1);
            pc.endSession();
            await pc.relay.refresh();
            expect(streamsReading(ACCOUNT)).toBe(0);
            expect(pc.shown).toEqual([[TV], []]);
            expect(pc.stops).toEqual([[{ url: FILM, at: START }], []]);
            expect(pc.timers).toHaveLength(0);
        });
    });

    describe('and what his devices say by his backup (the mobile app, 5.1)', () => {
        const STOP: AuroraElsewhereStop = { url: FILM, at: START - 1_000 };

        it('sets it in the page with no server running, and takes it back', async () => {
            const pc = setup([]);
            pc.endSession();
            const seen = [{ username: 'u', at: START }];
            await pc.hears({
                urls: [TV, FILM],
                lost: [FILM],
                stops: [STOP],
                seen,
            });
            expect(pc.calls).toHaveLength(0);
            expect(pc.shown).toEqual([[TV, FILM]]);
            expect(pc.lost).toEqual([[FILM]]);
            expect(pc.stops).toEqual([[STOP]]);
            expect(pc.seen).toEqual([seen]);
            // One of the two holds no place there: a download may take it.
            expect(streamsReading(ACCOUNT)).toBe(1);

            await pc.hears({});
            expect(pc.shown).toEqual([[TV, FILM], []]);
            expect(streamsReading(ACCOUNT)).toBe(0);
        });

        it('joins it to what the server says, and keeps it when the server does not answer, then stops', async () => {
            const down = () => new Response('', { status: 503 });
            const pc = setup([state([TV], 45_000), down, down]);
            await pc.hears({ urls: [FILM] });
            expect(pc.shown).toEqual([[TV, FILM]]);
            expect(streamsReading(ACCOUNT)).toBe(2);
            // Nothing new from either: nothing set again.
            await pc.relay.refresh();
            expect(pc.shown).toHaveLength(1);

            // The film ends on the phone while the server does not answer.
            await pc.hears({ stops: [STOP] });
            expect(pc.shown.at(-1)).toEqual([TV]);
            expect(pc.stops.at(-1)).toEqual([STOP]);

            await pc.relay.stop();
            expect(pc.shown.at(-1)).toEqual([]);
            expect(pc.stops.at(-1)).toEqual([STOP]);
            expect(streamsReading(ACCOUNT)).toBe(0);
        });
    });

    it('takes a body that is not the state for « nothing », without an error', async () => {
        const pc = setup([
            () =>
                new Response('null', {
                    headers: { 'Content-Type': 'application/json' },
                }),
        ]);
        await pc.relay.refresh();
        expect(pc.log).not.toHaveBeenCalled();
        expect(pc.shown).toEqual([]);
        // Nothing kept: no read to come, as for an empty state.
        expect(pc.timers).toHaveLength(0);
    });

    it('a failed read forgets the phone from the very moment its report runs out', async () => {
        const kept = setup([
            state([TV], 45_000),
            () => new Response('', { status: 503 }),
        ]);
        await kept.relay.refresh();
        kept.timers.length = 0;
        await kept.advance(45_000 - 1);
        await kept.relay.refresh();
        expect(kept.shown).toEqual([[TV]]);

        const gone = setup([
            state([TV], 45_000),
            () => new Response('', { status: 503 }),
        ]);
        await gone.relay.refresh();
        gone.timers.length = 0;
        await gone.advance(45_000);
        await gone.relay.refresh();
        expect(gone.shown).toEqual([[TV], []]);
    });
});
