import { effect, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { PlaybackDiagnostic } from '@iptvnator/playback/util';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util';
import { StreamProbeService, TvCastService } from '@iptvnator/services';
import {
    AURORA_ELSEWHERE_PLAYING_EVENT,
    AURORA_ELSEWHERE_PLAYING_GLOBAL,
    type ExternalPlayerSession,
} from '@iptvnator/shared/interfaces';
import {
    notePlayingStream,
    PlayingAnywhereService,
    PlayingStreamsService,
} from './playing-streams.service';

// C319 b: the service keeps its stops on disk; each test starts and ends
// with an empty store, or one would read another's stops.
beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe('PlayingStreamsService (compte plein)', () => {
    it('lists the streams read now, and keeps each stop for the given time', () => {
        const streams = TestBed.inject(PlayingStreamsService);
        let now = 1_000;
        const stopA = streams.begin('http://x/movie/u/p/1.mp4', () => now);
        const stopB = streams.begin('http://x/live/u/p/2.ts', () => now);
        expect(streams.playingUrls()).toEqual([
            'http://x/movie/u/p/1.mp4',
            'http://x/live/u/p/2.ts',
        ]);
        expect(streams.stoppedWithin(60_000, now)).toEqual([]);

        stopA();
        stopA(); // twice: one stop
        expect(streams.playingUrls()).toEqual(['http://x/live/u/p/2.ts']);
        expect(streams.stoppedWithin(60_000, now)).toEqual([
            'http://x/movie/u/p/1.mp4',
        ]);

        now = 30_000;
        stopB();
        expect(streams.stoppedWithin(60_000, 60_999)).toEqual([
            'http://x/movie/u/p/1.mp4',
            'http://x/live/u/p/2.ts',
        ]);
        // A minute after the first stop, only the second is left.
        expect(streams.stoppedWithin(60_000, 61_000)).toEqual([
            'http://x/live/u/p/2.ts',
        ]);
        expect(streams.stoppedWithin(60_000, 90_000)).toEqual([]);
    });

    it('follows the external player from its launch to its close, and a switch in place', () => {
        const activeSession = signal<ExternalPlayerSession | null>(null);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: { activeSession },
                },
            ],
        });
        const streams = TestBed.inject(PlayingStreamsService);
        const session = (
            id: string,
            streamUrl: string,
            status: ExternalPlayerSession['status']
        ) => ({ id, streamUrl, status }) as ExternalPlayerSession;

        activeSession.set(
            session('s1', 'http://x/movie/u/p/1.mp4', 'launching')
        );
        TestBed.tick();
        expect(streams.playingUrls()).toEqual(['http://x/movie/u/p/1.mp4']);

        activeSession.set(session('s1', 'http://x/movie/u/p/1.mp4', 'playing'));
        TestBed.tick();
        expect(streams.stoppedWithin(60_000, Date.now())).toEqual([]);

        // The native player switches media in place: the old stream is given back.
        activeSession.set(session('s1', 'http://x/movie/u/p/2.mp4', 'playing'));
        TestBed.tick();
        expect(streams.playingUrls()).toEqual(['http://x/movie/u/p/2.mp4']);
        expect(streams.stoppedWithin(60_000, Date.now())).toEqual([
            'http://x/movie/u/p/1.mp4',
        ]);

        activeSession.set(session('s1', 'http://x/movie/u/p/2.mp4', 'closed'));
        TestBed.tick();
        expect(streams.playingUrls()).toEqual([]);
        expect(streams.stoppedWithin(60_000, Date.now())).toEqual([
            'http://x/movie/u/p/1.mp4',
            'http://x/movie/u/p/2.mp4',
        ]);

        // A launch that fails reads nothing.
        activeSession.set(session('s2', 'http://x/live/u/p/3.ts', 'error'));
        TestBed.tick();
        expect(streams.playingUrls()).toEqual([]);
        TestBed.resetTestingModule();
    });

    // C228 d: a film or an episode on the TV goes through this PC's relay —
    // one of the account's places, as « Compte plein » and the downloads'
    // pause must see; the next episode gives the previous one back.
    it("counts what the TV reads as one of the app's players", () => {
        const tvUrl = signal<string | null>(null);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: TvCastService,
                    useValue: { available: true, playingUrl: tvUrl },
                },
            ],
        });
        const streams = TestBed.inject(PlayingStreamsService);
        TestBed.tick();
        expect(streams.playingUrls()).toEqual([]);

        tvUrl.set('http://x/series/u/p/1.mkv');
        TestBed.tick();
        expect(streams.playingUrls()).toEqual(['http://x/series/u/p/1.mkv']);

        tvUrl.set('http://x/series/u/p/2.mkv');
        TestBed.tick();
        expect(streams.playingUrls()).toEqual(['http://x/series/u/p/2.mkv']);
        expect(streams.stoppedWithin(60_000, Date.now())).toEqual([
            'http://x/series/u/p/1.mkv',
        ]);

        tvUrl.set(null);
        TestBed.tick();
        expect(streams.playingUrls()).toEqual([]);
        TestBed.resetTestingModule();
    });

    it('follows no TV where the app cannot reach one', () => {
        const playingUrl = jest.fn(() => 'http://x/movie/u/p/9.mkv');
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: TvCastService,
                    useValue: { available: false, playingUrl },
                },
            ],
        });
        const streams = TestBed.inject(PlayingStreamsService);
        TestBed.tick();
        expect(streams.playingUrls()).toEqual([]);
        expect(playingUrl).not.toHaveBeenCalled();
        TestBed.resetTestingModule();
    });

    it('adds the streams the probes opened to the stops (R4-compte-plein-faux)', () => {
        const openedWithin = jest.fn(() => ['http://x/live/u/p/7.ts']);
        TestBed.configureTestingModule({
            providers: [
                { provide: StreamProbeService, useValue: { openedWithin } },
            ],
        });
        const streams = TestBed.inject(PlayingStreamsService);
        streams.begin('http://x/movie/u/p/1.mp4', () => 5_000)();
        expect(streams.stoppedWithin(60_000, 6_000)).toEqual([
            'http://x/movie/u/p/1.mp4',
            'http://x/live/u/p/7.ts',
        ]);
        expect(openedWithin).toHaveBeenCalledWith(60_000, 6_000);
        TestBed.resetTestingModule();
    });

    it('counts the same address once per view and once per stop', () => {
        const streams = TestBed.inject(PlayingStreamsService);
        const first = streams.begin('http://x/live/u/p/2.ts', () => 0);
        const second = streams.begin('http://x/live/u/p/2.ts', () => 0);
        expect(streams.playingUrls()).toHaveLength(2);
        first();
        second();
        expect(streams.stoppedWithin(1_000, 0)).toHaveLength(2);
    });

    // 3R-C361A-EXE-SANS-WARN (the 5th window, 5 Dec 2026): a player that
    // failed after its server answered held a place of the account, which the
    // provider still counts — a 407 to the player opened nothing (C179).
    it('keeps the addresses a failed player had been answered on, for the given time', () => {
        const streams = TestBed.inject(PlayingStreamsService);
        streams.answered('http://x/live/u/p/2.ts', 1_000);
        streams.answered('http://x/live/u/p/3.ts', 20_000);
        expect(streams.answeredWithin(60_000, 60_999)).toEqual([
            'http://x/live/u/p/2.ts',
            'http://x/live/u/p/3.ts',
        ]);
        expect(streams.answeredWithin(60_000, 61_000)).toEqual([
            'http://x/live/u/p/3.ts',
        ]);
        // Failed again: counted from that last failure.
        streams.answered('http://x/live/u/p/3.ts', 70_000);
        expect(streams.answeredWithin(60_000, 100_000)).toEqual([
            'http://x/live/u/p/3.ts',
        ]);
        expect(streams.answeredWithin(60_000, 130_000)).toEqual([]);
    });

    it('notes a failure answered with a 2xx, or once the picture came — never a 407 nor a failure with no answer', () => {
        const streams = TestBed.inject(PlayingStreamsService);
        const url = signal('http://x/live/u/p/2.ts');
        const diagnostic = signal<PlaybackDiagnostic | null>(null);
        const started = signal(false);
        TestBed.runInInjectionContext(() =>
            notePlayingStream(url, diagnostic, started)
        );
        const fail = (httpStatus?: number) => {
            diagnostic.set({
                code: 'network-error',
                source: 'native',
                sourceUrl: url(),
                container: 'ts',
                audioCodecs: [],
                videoCodecs: [],
                ...(httpStatus === undefined ? {} : { httpStatus }),
            });
            TestBed.tick();
        };
        const noted = () => streams.answeredWithin(60_000, Date.now());
        TestBed.tick();
        expect(noted()).toEqual([]);

        fail(407);
        expect(noted()).toEqual([]);
        fail();
        expect(noted()).toEqual([]);
        fail(200);
        expect(noted()).toEqual(['http://x/live/u/p/2.ts']);

        url.set('http://x/live/u/p/3.ts');
        started.set(true);
        fail();
        expect(noted()).toEqual([
            'http://x/live/u/p/2.ts',
            'http://x/live/u/p/3.ts',
        ]);
    });

    // 3R-WARN-DES-ECHEC: the view tells its failure in the same turn as it
    // sets it; the page that hears it reads the answer before any effect.
    it('gives back the note, which writes a 2xx failure at once — and never a 407', () => {
        const streams = TestBed.inject(PlayingStreamsService);
        const url = signal('http://x/live/u/p/2.ts');
        const diagnostic = signal<PlaybackDiagnostic | null>(null);
        const note = TestBed.runInInjectionContext(() =>
            notePlayingStream(url, diagnostic, () => false)
        );
        const failed = (httpStatus: number) =>
            diagnostic.set({
                code: 'network-error',
                source: 'native',
                sourceUrl: url(),
                container: 'ts',
                audioCodecs: [],
                videoCodecs: [],
                httpStatus,
            });

        failed(407);
        note();
        expect(streams.answeredAt('http://x/live/u/p/2.ts')).toBeUndefined();
        failed(200);
        note();
        expect(streams.answeredAt('http://x/live/u/p/2.ts')).toBeGreaterThan(0);
        // answeredAt forgets nothing: another reader's window stays whole.
        expect(streams.answeredWithin(60_000, Date.now())).toEqual([
            'http://x/live/u/p/2.ts',
        ]);
    });
});

// C319 b (3R-COMPTE-PLEIN-RELANCE): the provider counts a stopped stream
// about 5 min; an Aurora closed, killed or reloaded and opened again within
// them still knows the streams it let go for its own.
describe('PlayingStreamsService after a restart (C319 b)', () => {
    const GRACE = 6 * 60_000;
    const restart = () => {
        TestBed.resetTestingModule();
        return TestBed.inject(PlayingStreamsService);
    };

    it('remembers the streams it stopped after the app restarts (C319 b)', () => {
        const first = TestBed.inject(PlayingStreamsService);
        first.begin('http://x/movie/u/p/1.mp4')();
        const second = restart();
        expect(second.stoppedWithin(GRACE, Date.now())).toEqual([
            'http://x/movie/u/p/1.mp4',
        ]);
        expect(second.playingUrls()).toEqual([]);
    });

    it('a stream still playing when the page goes away counts as stopped then', () => {
        const first = TestBed.inject(PlayingStreamsService);
        first.begin('http://x/movie/u/p/2.mp4');
        window.dispatchEvent(new Event('pagehide'));
        const second = restart();
        expect(second.stoppedWithin(GRACE, Date.now())).toEqual([
            'http://x/movie/u/p/2.mp4',
        ]);
        expect(second.playingUrls()).toEqual([]);
    });

    it('a stream playing when the app is killed counts as stopped at its last write', () => {
        jest.useFakeTimers({ now: 10_000_000 });
        try {
            const first = TestBed.inject(PlayingStreamsService);
            first.begin('http://x/movie/u/p/3.mp4');
            jest.advanceTimersByTime(4 * 60_000); // still playing, then killed: no pagehide, no stop
            const second = restart();
            // last write at 10_000_000 + 240_000 at the latest 30 s before: still within the grace 5 min later
            expect(
                second.stoppedWithin(
                    GRACE,
                    10_000_000 + 4 * 60_000 + 5 * 60_000
                )
            ).toEqual(['http://x/movie/u/p/3.mp4']);
            expect(
                second.stoppedWithin(
                    GRACE,
                    10_000_000 + 4 * 60_000 + 7 * 60_000
                )
            ).toEqual([]);
        } finally {
            jest.useRealTimers();
        }
    });

    it('forgets what it let go too long ago, and reads an unreadable store as empty', () => {
        localStorage.setItem('aurora-stopped-streams', '{not json');
        expect(
            TestBed.inject(PlayingStreamsService).stoppedWithin(
                GRACE,
                Date.now()
            )
        ).toEqual([]);
        const first = restart();
        first.begin(
            'http://x/movie/u/p/4.mp4',
            () => Date.now() - 20 * 60_000
        )();
        expect(restart().stoppedWithin(GRACE, Date.now())).toEqual([]);
    });

    it('writes a stream still playing at the very time the page goes away', () => {
        const T = 10_000_000;
        jest.useFakeTimers({ now: T });
        try {
            TestBed.inject(PlayingStreamsService).begin(
                'http://x/movie/u/p/5.mp4'
            );
            // 20 s later, before the next 30 s write: only the page's
            // leaving can date it T + 20 s.
            jest.setSystemTime(T + 20_000);
            window.dispatchEvent(new Event('pagehide'));
            expect(
                restart().stoppedWithin(GRACE, T + 20_000 + GRACE - 1)
            ).toEqual(['http://x/movie/u/p/5.mp4']);
        } finally {
            jest.useRealTimers();
        }
    });

    it('counts a stop dated in the future (the clock went back) from the launch, no longer', () => {
        const T = 10_000_000;
        jest.useFakeTimers({ now: T });
        try {
            localStorage.setItem(
                'aurora-stopped-streams',
                JSON.stringify([
                    { url: 'http://x/movie/u/p/6.mp4', at: T + 86_400_000 },
                ])
            );
            expect(
                TestBed.inject(PlayingStreamsService).stoppedWithin(GRACE, T)
            ).toEqual(['http://x/movie/u/p/6.mp4']);
            jest.setSystemTime(T + GRACE);
            expect(restart().stoppedWithin(GRACE, T + GRACE)).toEqual([]);
        } finally {
            jest.useRealTimers();
        }
    });

    it('writes again every 30 s only while a stream plays, and nothing once the app is gone', () => {
        jest.useFakeTimers({ now: 10_000_000 });
        const setItem = jest.spyOn(Storage.prototype, 'setItem');
        try {
            const streams = TestBed.inject(PlayingStreamsService);
            const stop = streams.begin('http://x/movie/u/p/7.mp4');
            setItem.mockClear();
            jest.advanceTimersByTime(90_000);
            expect(setItem).toHaveBeenCalledTimes(3);

            stop();
            setItem.mockClear();
            jest.advanceTimersByTime(10 * 60_000);
            expect(setItem).not.toHaveBeenCalled();

            streams.begin('http://x/movie/u/p/8.mp4');
            TestBed.resetTestingModule();
            setItem.mockClear();
            jest.advanceTimersByTime(10 * 60_000);
            window.dispatchEvent(new Event('pagehide'));
            expect(setItem).not.toHaveBeenCalled();
        } finally {
            setItem.mockRestore();
            jest.useRealTimers();
        }
    });

    it("remembers the TV's and the external player's streams too: both go through begin", () => {
        const tv = 'http://x/series/u/p/9.mkv';
        const external = 'http://x/movie/u/p/10.mp4';
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: TvCastService,
                    useValue: { available: true, playingUrl: signal(tv) },
                },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: {
                        activeSession: signal({
                            id: 's1',
                            streamUrl: external,
                            status: 'playing',
                        } as ExternalPlayerSession),
                    },
                },
            ],
        });
        const first = TestBed.inject(PlayingStreamsService);
        TestBed.tick();
        expect([...first.playingUrls()].sort()).toEqual([external, tv]);
        const second = restart();
        expect(second.stoppedWithin(GRACE, Date.now()).sort()).toEqual([
            external,
            tv,
        ]);
        expect(second.playingUrls()).toEqual([]);
    });
});

describe('PlayingAnywhereService (T3, step 5: « le téléphone lit »)', () => {
    const PHONE = 'http://x/live/u/p/7.ts';
    const tell = (urls: unknown) => {
        (window as unknown as Record<string, unknown>)[
            AURORA_ELSEWHERE_PLAYING_GLOBAL
        ] = urls;
        window.dispatchEvent(new CustomEvent(AURORA_ELSEWHERE_PLAYING_EVENT));
    };
    afterEach(() => {
        delete (window as unknown as Record<string, unknown>)[
            AURORA_ELSEWHERE_PLAYING_GLOBAL
        ];
    });

    it('adds what the phone reads to what this app reads, for the checker', () => {
        const streams = TestBed.inject(PlayingStreamsService);
        const anywhere = TestBed.inject(PlayingAnywhereService);
        expect(anywhere.playingNow()).toEqual([]);
        const stop = streams.begin('http://x/movie/u/p/1.mp4');
        tell([PHONE]);
        expect(anywhere.playingNow()).toEqual([
            'http://x/movie/u/p/1.mp4',
            PHONE,
        ]);
        expect(anywhere.playingUrls()).toEqual([
            'http://x/movie/u/p/1.mp4',
            PHONE,
        ]);
        // « Compte plein » and the downloads' pause still see this app alone.
        expect(streams.playingUrls()).toEqual(['http://x/movie/u/p/1.mp4']);
        expect(streams.playingNow()).toEqual(['http://x/movie/u/p/1.mp4']);
        stop();
        tell([]);
        expect(anywhere.playingNow()).toEqual([]);
    });

    it("keeps this app's stops only: the phone's are someone else's for a 407", () => {
        const streams = TestBed.inject(PlayingStreamsService);
        const anywhere = TestBed.inject(PlayingAnywhereService);
        tell([PHONE]);
        tell([]);
        expect(anywhere.stoppedWithin(60_000, Date.now())).toEqual([]);
        streams.begin('http://x/movie/u/p/1.mp4')();
        expect(anywhere.stoppedWithin(60_000, Date.now())).toEqual([
            'http://x/movie/u/p/1.mp4',
        ]);
    });

    it('takes what the main process set before it was made, and nothing else', () => {
        (window as unknown as Record<string, unknown>)[
            AURORA_ELSEWHERE_PLAYING_GLOBAL
        ] = [
            PHONE,
            PHONE,
            'file:///C:/x.mkv',
            3,
            `http://x/${'a'.repeat(2048)}`,
        ];
        const anywhere = TestBed.inject(PlayingAnywhereService);
        expect(anywhere.playingNow()).toEqual([PHONE]);
        tell('not a list');
        expect(anywhere.playingNow()).toEqual([]);
    });

    it('wakes what follows its signal when the phone starts and stops', () => {
        const anywhere = TestBed.inject(PlayingAnywhereService);
        const seen: number[] = [];
        TestBed.runInInjectionContext(() =>
            effect(() => {
                seen.push(anywhere.playingNow().length);
            })
        );
        TestBed.tick();
        tell([PHONE]);
        TestBed.tick();
        tell([]);
        TestBed.tick();
        expect(seen).toEqual([0, 1, 0]);
    });
});
