import type { PlaybackDiagnostic } from '@iptvnator/playback/util';
import {
    CUT_ARMED_MS,
    CUT_DECIDED_MS,
    NETWORK_SETTLED_MS,
    REDEMAND_MS,
} from './html-video-cut-watch';
import { HtmlVideoElementSession } from './html-video-element-session';
import { forgetReadSources } from './html-video-read-sources';

/**
 * 3R-LECTEUR-REPREND-LA-PLACE-SEUL-F1, on the phone (Hugo, 22 Dec 2026 at
 * 21:35, #2628): a film cut while it plays is let go of before Chromium asks
 * for the rest by itself, which cuts his parents. What the account answers
 * then: `web-player-view.component.cut-restart.spec.ts`. The real player:
 * `aurora-telephone-compte-plein.e2e.ts`.
 */
const FILM = 'http://provider.test/movie/u/p/1.mkv';
/** Where his provider sends it (302). */
const MOVED = 'http://cdn.provider.test/live/token/1.mkv';

type Ranges = Array<[start: number, end: number]>;
type Relay = { offsetSeconds: number; durationSeconds: number };

let observe: ((entries: object[]) => void) | null = null;
let network: EventTarget & { type?: string };
const sessions: HtmlVideoElementSession[] = [];

class FakeObserver {
    constructor(heard: PerformanceObserverCallback) {
        observe = (entries) =>
            heard(
                {
                    getEntries: () => entries,
                } as unknown as PerformanceObserverEntryList,
                this as unknown as PerformanceObserver
            );
    }
    observe(): void {
        // The test says each entry itself.
    }
    disconnect(): void {
        observe = null;
    }
}

function setGlobal(target: object, name: string, value: unknown): void {
    Object.defineProperty(target, name, { configurable: true, value });
}

function player() {
    const video = document.createElement('video');
    const load = jest.spyOn(video, 'load').mockImplementation(() => undefined);
    const issues: Array<PlaybackDiagnostic | null> = [];
    const times: number[] = [];
    const state = {
        buffered: [[0, 14]] as Ranges,
        paused: false,
        ended: false,
        currentSrc: FILM,
        duration: 3600,
        readyState: 4,
        film: true,
        relay: null as Relay | null,
    };
    for (const name of [
        'paused',
        'ended',
        'currentSrc',
        'duration',
        'readyState',
    ] as const) {
        Object.defineProperty(video, name, { get: () => state[name] });
    }
    Object.defineProperty(video, 'buffered', {
        get: () => ({
            length: state.buffered.length,
            start: (i: number) => state.buffered[i][0],
            end: (i: number) => state.buffered[i][1],
        }),
    });
    const source = document.createElement('source');
    source.src = FILM;
    video.appendChild(source);
    const session = new HtmlVideoElementSession({
        video,
        getChannelUrl: () => FILM,
        getStartTime: () => 0,
        emitPlaybackIssue: (issue) => issues.push(issue),
        emitTimeUpdate: ({ currentTime }) => times.push(currentTime),
        emitPlaybackEnded: jest.fn(),
        timeline: () => state.relay,
        isFilm: () => state.film,
    });
    sessions.push(session);
    session.attach();
    const fire = (event: string) => video.dispatchEvent(new Event(event));
    const plays = (atSecond: number, buffered: Ranges, ms = CUT_ARMED_MS) => {
        jest.advanceTimersByTime(ms);
        video.currentTime = atSecond;
        state.buffered = buffered;
    };
    return {
        video,
        session,
        state,
        times,
        fire,
        plays,
        /** Ten seconds of it seen, the download further on. */
        watched: () => {
            fire('playing');
            plays(10, [[0, 24]]);
        },
        jump: (to: number) => {
            video.currentTime = to;
            fire('seeking');
        },
        letGo: () => {
            const said = issues.some((issue) => issue !== null);
            expect(load).toHaveBeenCalledTimes(said ? 1 : 0);
            expect(video.childElementCount).toBe(said ? 0 : 1);
            return said;
        },
        issues,
    };
}

/** A request of the page is over; `ago`: heard that late. */
function requestEnded(entry: object = {}, ago = 1): void {
    observe?.([
        {
            name: MOVED,
            initiatorType: 'video',
            responseEnd: performance.now() - ago,
            ...entry,
        },
    ]);
}

const decide = () => jest.advanceTimersByTime(CUT_DECIDED_MS);

/** The phone goes to `type`, or guesses another speed for the same one. */
function networkSays(type = network.type): void {
    network.type = type;
    network.dispatchEvent(new Event('change'));
}

describe('a film cut on the phone (3R-LECTEUR-REPREND-LA-PLACE-SEUL-F1)', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        network = Object.assign(new EventTarget(), { type: 'wifi' });
        setGlobal(globalThis, 'PerformanceObserver', FakeObserver);
        setGlobal(navigator, 'connection', network);
    });

    afterEach(() => {
        for (const session of sessions.splice(0)) session.destroy();
        for (const [target, name] of [
            [globalThis, 'PerformanceObserver'],
            [navigator, 'connection'],
            [navigator, 'onLine'],
            [window, 'electron'],
        ] as const)
            Reflect.deleteProperty(target, name);
        jest.useRealTimers();
        forgetReadSources();
    });

    it('lets go of the film before Chromium asks for the rest, and says it as Chromium does', () => {
        const p = player();
        p.watched();
        requestEnded();
        jest.advanceTimersByTime(CUT_DECIDED_MS - 1);
        expect(p.letGo()).toBe(false);
        jest.advanceTimersByTime(1);
        expect(p.letGo()).toBe(true);
        expect(p.issues.filter(Boolean)).toEqual([
            expect.objectContaining({
                code: 'network-error',
                nativeErrorCode: 2,
                sourceReadBefore: true,
                sourceUrl: FILM,
                player: 'html5',
            }),
        ]);

        // The emptied element says 0: kept, the film would start over.
        p.video.currentTime = 0;
        p.fire('timeupdate');
        expect(p.times).toEqual([]);
        // Started again, it is heard again.
        p.session.newPlayback();
        p.video.currentTime = 11;
        p.fire('timeupdate');
        expect(p.times).toEqual([11]);
    });

    it('knows the film by its own address too', () => {
        const p = player();
        p.watched();
        requestEnded({ name: FILM, initiatorType: 'other' });
        decide();
        expect(p.letGo()).toBe(true);
    });

    it('takes a speed guessed again for no other network: a film that downloads makes it so', () => {
        const p = player();
        p.watched();
        networkSays();
        requestEnded();
        networkSays();
        decide();
        expect(p.letGo()).toBe(true);
    });

    it('is told on the PC that its place is taken: lets go, never of a film he has paused', () => {
        setGlobal(window, 'electron', {});
        const p = player();
        p.watched();
        p.state.paused = true;
        p.session.letGoOfCutFilm();
        expect(p.letGo()).toBe(false);
        p.state.paused = false;
        p.session.letGoOfCutFilm();
        expect(p.letGo()).toBe(true);
    });

    type Player = ReturnType<typeof player>;
    const notACut: Array<[why: string, happens: (p: Player) => void]> = [
        [
            'another request of the page',
            () => requestEnded({ name: 'http://pc.test/1', initiatorType: '' }),
        ],
        [
            'a jump right after',
            (p) => {
                requestEnded();
                p.jump(900);
            },
        ],
        [
            'a jump under way',
            (p) => {
                p.jump(900);
                p.plays(900, [
                    [0, 24],
                    [900, 930],
                ]);
                requestEnded();
            },
        ],
        [
            'a pause',
            (p) => {
                p.state.paused = true;
                requestEnded();
            },
        ],
        [
            'a pause right after',
            (p) => {
                requestEnded();
                p.state.paused = true;
            },
        ],
        [
            'the film downloaded to its end',
            (p) => {
                p.state.buffered = [[0, 3600]];
                requestEnded();
            },
        ],
        [
            'a request that ended a moment before (its sound far from its picture)',
            (p) => {
                p.session.newPlayback();
                p.fire('playing');
                p.plays(5, [[0, 14]], 5_000);
                requestEnded();
                p.plays(15, [[0, 40]], CUT_ARMED_MS - 1);
                requestEnded();
            },
        ],
        [
            'no network',
            () => {
                setGlobal(navigator, 'onLine', false);
                requestEnded();
            },
        ],
        [
            'a network that has just changed',
            () => {
                networkSays('cellular');
                jest.advanceTimersByTime(
                    NETWORK_SETTLED_MS - CUT_DECIDED_MS - 1
                );
                requestEnded();
            },
        ],
        [
            'a network that changes right after',
            () => {
                requestEnded();
                networkSays('cellular');
            },
        ],
        [
            'an end heard too late: the request has left',
            () => requestEnded({}, REDEMAND_MS - CUT_DECIDED_MS),
        ],
        [
            'the audio relay',
            (p) => {
                p.state.relay = { offsetSeconds: 0, durationSeconds: 3600 };
                requestEnded();
            },
        ],
        [
            'an engine of its own (blob:)',
            (p) => {
                p.state.currentSrc = 'blob:http://pc.test/1';
                requestEnded();
            },
        ],
        [
            'a channel',
            (p) => {
                p.state.film = false;
                requestEnded();
            },
        ],
        [
            'a film replaced meanwhile',
            (p) => {
                requestEnded();
                p.session.newPlayback();
            },
        ],
        [
            'a player closed meanwhile',
            (p) => {
                requestEnded();
                p.session.destroy();
            },
        ],
    ];
    it.each(notACut)('leaves it to Chromium: %s', (_why, happens) => {
        const p = player();
        p.watched();
        happens(p);
        decide();
        expect(p.letGo()).toBe(false);
    });

    // As measured on 23 Dec 2026 (`sonde2-retour`).
    it('after a jump back, leaves it until the download is past what was held', () => {
        const p = player();
        p.watched();
        p.jump(900);
        p.fire('seeked');
        p.plays(910, [
            [0, 24],
            [900, 930],
        ]);

        // Back to 0:12. The request of 15:00 goes on to 15:50, until what is
        // held at 0:12 runs short: closed, the download goes on from 0:24.
        p.jump(12);
        p.fire('seeked');
        const both: Ranges = [
            [0, 24],
            [900, 950],
        ];
        p.plays(22, both);
        requestEnded();
        decide();
        expect(p.letGo()).toBe(false);

        // It reaches 15:00, where Chromium closes it: the rest is there.
        p.plays(400, [[0, 950]]);
        requestEnded();
        decide();
        expect(p.letGo()).toBe(false);

        // Further on, a cut is a cut again.
        p.plays(925, [[0, 970]]);
        requestEnded();
        decide();
        expect(p.letGo()).toBe(true);
    });

    it.each([
        ['on the PC, where Electron holds the request', window, 'electron', {}],
        ['in a browser not Chromium', navigator, 'connection', undefined],
        [
            'on a computer, which says no network but its speed',
            navigator,
            'connection',
            new EventTarget(),
        ],
        [
            'without the timing of its requests',
            globalThis,
            'PerformanceObserver',
            undefined,
        ],
    ])('hears nothing %s', (_where, target, name, value) => {
        setGlobal(target, name, value);
        const p = player();
        p.watched();
        expect(observe).toBeNull();
    });
});
