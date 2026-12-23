import type { PlaybackDiagnostic } from '@iptvnator/playback/util';
import { AURORA_PLAYING_STOPPED_MS } from '@iptvnator/shared/interfaces';
import { FILM_WANTED, type FilmWanted } from '../player-controls/film-wanted';
import {
    applyVideoCurrentTime,
    toggleVideoPlay,
} from '../player-controls/web-video-controls.media-helpers';
import {
    CUT_ARMED_MS,
    CUT_DECIDED_MS,
    NETWORK_SETTLED_MS,
    REDEMAND_MS,
} from './html-video-cut-watch';
import { HtmlVideoElementSession } from './html-video-element-session';
import { forgetReadSources } from './html-video-read-sources';
import {
    FILM_RESTED,
    REST_AFTER_MS,
    REST_CLOSING_MS,
    type FilmRested,
} from './html-video-rest';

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
        /** Two minutes of pause, `halfway` in the middle, then « Lecture ». */
        pauses: (halfway: () => void = () => undefined) => {
            state.paused = true;
            jest.advanceTimersByTime(60_000);
            halfway();
            jest.advanceTimersByTime(60_000);
            state.paused = false;
            fire('play');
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
            [document, 'pictureInPictureElement'],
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

    // Its reserve full, Chromium says nothing of it before « Lecture ».
    it('lets go of a film cut in a pause, heard of as it plays on', () => {
        const p = player();
        p.watched();
        p.pauses();
        requestEnded({}, 90_000);
        decide();
        expect(p.letGo()).toBe(true);
    });

    it('is told on the PC that its place is taken: lets go; a film he has paused says it, and keeps its picture', () => {
        setGlobal(window, 'electron', {});
        const p = player();
        p.watched();
        p.state.paused = true;
        p.session.letGoOfCutFilm();
        const cut = expect.objectContaining({ nativeErrorCode: 2 });
        expect(p.issues.filter(Boolean)).toEqual([cut]);
        expect(p.video.childElementCount).toBe(1);
        // His « Lecture »: Chromium plays the two seconds it had read.
        const said = p.issues.length;
        p.state.paused = false;
        p.fire('playing');
        expect(p.issues).toHaveLength(said);

        // Opened again, it plays; cut then, it is let go of.
        p.session.newPlayback();
        p.fire('playing');
        expect(p.issues.at(-1)).toBeNull();
        p.session.letGoOfCutFilm();
        expect(p.issues.filter(Boolean)).toEqual([cut, cut]);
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
            'a network that changed in the pause where it ended',
            (p) => {
                p.pauses(() => networkSays('cellular'));
                requestEnded({}, 90_000);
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

    // 3R-LECTURE-APRES-PAUSE-PREND-LA-PLACE-F1: hidden or small, a paused
    // film is put to sleep; what the view does then: cut-restart.spec.ts.
    describe('a film whose connection closed in a pause', () => {
        const LONG = AURORA_PLAYING_STOPPED_MS;

        /** A film seen, what its buttons say, and the view that holds them. */
        function seen() {
            const p = player();
            const play = jest
                .spyOn(p.video, 'play')
                .mockResolvedValue(undefined);
            const said: Array<PlaybackDiagnostic | undefined> = [];
            p.video.addEventListener(FILM_WANTED, (event) => {
                const { closed } = (event as CustomEvent<FilmWanted>).detail;
                said.push(closed);
                if (closed) event.preventDefault();
            });
            p.watched();
            return { ...p, play, said };
        }

        /** Paused, its connection closed `ms` ago. */
        function asleep(ms = LONG) {
            const p = seen();
            p.state.paused = true;
            requestEnded({}, 40);
            jest.advanceTimersByTime(ms - 40);
            return p;
        }

        it('holds « Lecture » and a jump, and says where the film is', () => {
            const p = asleep();
            toggleVideoPlay(p.video);
            applyVideoCurrentTime(p.video, 900, () => 3600);
            expect(p.said).toEqual(
                Array(2).fill(
                    expect.objectContaining({
                        code: 'network-error',
                        sourceUrl: FILM,
                        moment: expect.objectContaining({
                            positionSeconds: 10,
                            paused: true,
                        }),
                    })
                )
            );
            expect(p.play).not.toHaveBeenCalled();
            expect(p.video.currentTime).toBe(10);
            // Nothing is let go of: its picture stays.
            expect(p.letGo()).toBe(false);
        });

        type Asleep = ReturnType<typeof asleep>;
        it.each<[string, (p: Asleep) => void]>([
            ['it read again', (p) => p.fire('play')],
            ['he jumped in it', (p) => p.fire('seeking')],
            [
                'he jumped in it, the end of the request before heard after',
                (p) => {
                    p.fire('seeking');
                    requestEnded();
                    jest.advanceTimersByTime(LONG);
                },
            ],
            [
                'Electron holds its request, on the PC',
                () => setGlobal(window, 'electron', {}),
            ],
            ['another film came', (p) => p.session.newPlayback()],
            [
                'the audio relay reads it',
                (p) =>
                    (p.state.relay = {
                        offsetSeconds: 0,
                        durationSeconds: 3600,
                    }),
            ],
        ])('leaves it once %s', (_why, since) => {
            const p = asleep();
            since(p);
            toggleVideoPlay(p.video);
            expect(p.said).toEqual([undefined]);
            expect(p.play).toHaveBeenCalledTimes(1);
        });

        it('leaves it sooner: the provider still counts his own place', () => {
            const p = asleep(LONG - 1);
            toggleVideoPlay(p.video);
            expect(p.play).toHaveBeenCalledTimes(1);
        });

        it('leaves it while on screen: its connection stays open', () => {
            const p = seen();
            // A request that ended while it played says nothing of the next.
            requestEnded({}, REDEMAND_MS);
            p.state.paused = true;
            jest.advanceTimersByTime(LONG);
            toggleVideoPlay(p.video);
            expect(p.said).toEqual([undefined]);
            expect(p.play).toHaveBeenCalledTimes(1);
        });
    });

    it('leaves a cut on the PC to Electron, which holds the request', () => {
        setGlobal(window, 'electron', {});
        const p = player();
        p.watched();
        requestEnded();
        decide();
        expect(p.letGo()).toBe(false);
    });

    // IDEE-160 (« Une longue pause rend ta place », his choice of 22 Dec
    // 2026). What the view does then: cut-restart.spec.ts.
    describe('a film in a long pause on the PC', () => {
        const drawImage = jest.fn();

        beforeEach(() => {
            setGlobal(window, 'electron', {});
            // A computer says no network.
            setGlobal(navigator, 'connection', undefined);
            drawImage.mockClear();
            jest.spyOn(
                HTMLCanvasElement.prototype,
                'getContext'
            ).mockReturnValue({ drawImage } as never);
        });
        afterEach(() => jest.restoreAllMocks());

        /** A film seen, then paused `ms` ago; a download waits for it. */
        function paused(ms = 0, awaited = true) {
            const p = player();
            const stage = document.createElement('div');
            stage.append(p.video);
            setGlobal(p.video, 'videoWidth', 1920);
            setGlobal(p.video, 'videoHeight', 800);
            const rested: number[] = [];
            stage.addEventListener(FILM_RESTED, (event) =>
                rested.push((event as CustomEvent<FilmRested>).detail.closedAt)
            );
            p.watched();
            p.session.placeAwaited(awaited);
            p.state.paused = true;
            p.fire('pause');
            jest.advanceTimersByTime(ms);
            return {
                ...p,
                rested,
                /** Small, under a copy of its picture. */
                small: () =>
                    p.video.style.scale === '0.05' &&
                    p.video.nextSibling instanceof HTMLCanvasElement,
                /** Its size again, the copy gone two pictures later. */
                asBefore: () => {
                    expect(p.video.style.scale ?? '').toBe('');
                    jest.advanceTimersByTime(40);
                    expect(stage.childElementCount).toBe(1);
                },
            };
        }

        it('gives its place back after fifteen minutes, its picture untouched', () => {
            const p = paused(REST_AFTER_MS - 1);
            expect(p.small()).toBe(false);
            jest.advanceTimersByTime(1);
            expect(p.small()).toBe(true);
            expect(drawImage).toHaveBeenCalledWith(p.video, 0, 0);
            expect(p.rested).toEqual([]);

            jest.advanceTimersByTime(4_000);
            requestEnded();
            expect(p.rested).toEqual([expect.closeTo(Date.now() - 1, 1)]);
            p.asBefore();
            expect(p.letGo()).toBe(false);

            // Said once.
            requestEnded();
            jest.advanceTimersByTime(REST_AFTER_MS);
            expect(p.rested).toHaveLength(1);
            expect(p.small()).toBe(false);
        });

        it('that had closed by itself is said when a download waits, nothing touched', () => {
            const p = paused(20_000, false);
            requestEnded();
            const closedAt = Date.now() - 1;
            jest.advanceTimersByTime(REST_AFTER_MS);
            expect(p.rested).toEqual([]);
            p.session.placeAwaited(true);
            expect(p.rested).toEqual([expect.closeTo(closedAt, 1)]);
            expect(drawImage).not.toHaveBeenCalled();
        });

        it('falls asleep as soon as a download waits, once the pause is long', () => {
            const p = paused(REST_AFTER_MS, false);
            expect(p.small()).toBe(false);
            p.session.placeAwaited(true);
            expect(p.small()).toBe(true);
        });

        it('waits fifteen more minutes after a jump', () => {
            const p = paused(REST_AFTER_MS - 1);
            p.fire('seeking');
            jest.advanceTimersByTime(REST_AFTER_MS - 1);
            expect(p.small()).toBe(false);
            jest.advanceTimersByTime(1);
            expect(p.small()).toBe(true);
        });

        type Paused = ReturnType<typeof paused>;
        it.each<[string, (p: Paused) => void]>([
            ['no download waits', (p) => p.session.placeAwaited(false)],
            [
                'it is on the phone',
                () => Reflect.deleteProperty(window, 'electron'),
            ],
            ['it is a channel', (p) => (p.state.film = false)],
            [
                'the audio relay reads it',
                (p) =>
                    (p.state.relay = {
                        offsetSeconds: 0,
                        durationSeconds: 3600,
                    }),
            ],
            ['it was cut meanwhile', (p) => p.session.letGoOfCutFilm()],
            [
                'it is in its small window',
                (p) => setGlobal(document, 'pictureInPictureElement', p.video),
            ],
        ])('is left as it is when %s', (_why, given) => {
            const p = paused();
            given(p);
            jest.advanceTimersByTime(REST_AFTER_MS);
            expect(p.small()).toBe(false);
            requestEnded();
            expect(p.rested).toEqual([]);
        });

        it.each<[string, (p: Paused) => void]>([
            [
                'his « Lecture »',
                (p) => {
                    p.state.paused = false;
                    p.fire('play');
                },
            ],
            ['a jump', (p) => p.fire('seeking')],
            ['another film', (p) => p.session.newPlayback()],
            ['the player closed', (p) => p.session.destroy()],
            [
                'forty seconds with its connection open',
                () => jest.advanceTimersByTime(REST_CLOSING_MS),
            ],
        ])('is back as it was at once: %s', (_what, happens) => {
            const p = paused(REST_AFTER_MS);
            expect(p.small()).toBe(true);
            happens(p);
            p.asBefore();
            requestEnded();
            expect(p.rested).toEqual([]);
        });
    });

    it.each([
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
