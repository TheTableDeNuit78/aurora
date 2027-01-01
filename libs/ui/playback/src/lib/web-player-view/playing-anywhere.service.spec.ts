import { provideHttpClient } from '@angular/common/http';
import {
    HttpTestingController,
    provideHttpClientTesting,
} from '@angular/common/http/testing';
import { effect } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { LIVE_ELSEWHERE, type LiveElsewhere } from '@iptvnator/services';
import {
    CONNECTION_KEY,
    prepareSourceConnection,
} from '@iptvnator/services/source-sync/connection';
import {
    AURORA_ELSEWHERE_LOST_GLOBAL,
    AURORA_ELSEWHERE_PLAYING_EVENT,
    AURORA_ELSEWHERE_PLAYING_GLOBAL,
    AURORA_ELSEWHERE_SEEN_GLOBAL,
    AURORA_ELSEWHERE_STOPPED_GLOBAL,
    AURORA_PLAYING_DEVICE_KEY,
} from '@iptvnator/shared/interfaces';
import { SeenThisEveningService } from './seen-this-evening.service';
import { PlayingStreamsService } from './playing-streams.service';
import {
    PC_STOPS_READ_TIMEOUT_MS,
    PlayingAnywhereService,
} from './playing-anywhere.service';

// C319 b: the service keeps its stops on disk; each test starts and ends
// with an empty store, or one would read another's stops.
beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe('PlayingAnywhereService (T3, step 5: « le téléphone lit »)', () => {
    const PHONE = 'http://x/live/u/p/7.ts';
    const tell = (urls: unknown, lost?: unknown) => {
        const page = window as unknown as Record<string, unknown>;
        page[AURORA_ELSEWHERE_PLAYING_GLOBAL] = urls;
        page[AURORA_ELSEWHERE_LOST_GLOBAL] = lost;
        window.dispatchEvent(new CustomEvent(AURORA_ELSEWHERE_PLAYING_EVENT));
    };
    afterEach(() => {
        delete (window as unknown as Record<string, unknown>)[
            AURORA_ELSEWHERE_LOST_GLOBAL
        ];
        delete (window as unknown as Record<string, unknown>)[
            AURORA_ELSEWHERE_PLAYING_GLOBAL
        ];
        delete (window as unknown as Record<string, unknown>)[
            AURORA_ELSEWHERE_STOPPED_GLOBAL
        ];
        delete (window as unknown as Record<string, unknown>)[
            AURORA_ELSEWHERE_SEEN_GLOBAL
        ];
    });

    // DEFAUT-PARENT-COUPE-SIX-MINUTES (24 Dec 2026).
    it('learns whom the phone saw on an account, and never says it again as its own', () => {
        const seen = TestBed.inject(SeenThisEveningService);
        TestBed.inject(PlayingAnywhereService);
        expect(seen.lately({ username: 'u' })).toBe(false);
        (window as unknown as Record<string, unknown>)[
            AURORA_ELSEWHERE_SEEN_GLOBAL
        ] = [{ username: 'u', at: Date.now() - 60_000 }];
        tell([]);
        expect(seen.lately({ username: 'u' })).toBe(true);
        expect(seen.lately({ username: 'v' })).toBe(false);
        expect(seen.seenHere()).toEqual([]);
        // Said again every few seconds, some milliseconds off: written once.
        const written = jest.spyOn(Storage.prototype, 'setItem');
        (window as unknown as Record<string, unknown>)[
            AURORA_ELSEWHERE_SEEN_GLOBAL
        ] = [{ username: 'u', at: Date.now() - 59_990 }];
        tell([]);
        expect(written).not.toHaveBeenCalled();
        written.mockRestore();
    });

    it('adds what the phone reads to what this app reads, for the downloads’ pause', () => {
        const streams = TestBed.inject(PlayingStreamsService);
        const anywhere = TestBed.inject(PlayingAnywhereService);
        expect(anywhere.playingNow()).toEqual([]);
        const stop = streams.begin('http://x/movie/u/p/1.mp4');
        tell([PHONE]);
        expect(anywhere.playingNow()).toEqual([
            'http://x/movie/u/p/1.mp4',
            PHONE,
        ]);
        // « Compte plein » still sees this app alone.
        expect(streams.playingUrls()).toEqual(['http://x/movie/u/p/1.mp4']);
        expect(streams.playingNow()).toEqual(['http://x/movie/u/p/1.mp4']);
        // IDEE-160: asleep, his film keeps no connection; the phone does.
        expect(anywhere.connectedNow()).toEqual(anywhere.playingNow());
        streams.placeRested('http://x/movie/u/p/1.mp4', Date.now());
        expect(anywhere.connectedNow()).toEqual([PHONE]);
        expect(anywhere.playingNow()).toHaveLength(2);
        expect(anywhere.openNow()).toEqual(anywhere.playingNow());
        stop();
        tell([]);
        expect(anywhere.playingNow()).toEqual([]);

        // DEFAUT-PC-VLC-PERD-LA-PLACE-F5: and what VLC reads on his PC.
        const [film, over] = ['http://x/movie/u/p/2.mkv', 'http://x/o.mkv'];
        anywhere.otherPlayer.set({ playing: [film], resting: [over] });
        expect(anywhere.playingNow()).toEqual([film]);
        expect(anywhere.connectedNow()).toEqual([film]);
        expect(anywhere.openNow()).toEqual([film, over]);
        expect(streams.playingUrls()).toEqual([]);
    });

    it('tells apart what holds no place on the phone, and still counts it for the pause (3R-TEL-PLACE-PERDUE-DITE-AU-PC-F1)', () => {
        const anywhere = TestBed.inject(PlayingAnywhereService);
        const film = 'http://x/movie/u/p/42.mkv';
        tell([PHONE, film], [film]);
        expect(anywhere.elsewhereHeldNow()).toEqual([PHONE]);
        expect(anywhere.elsewhereNow()).toEqual([PHONE, film]);
        expect(anywhere.playingNow()).toEqual([PHONE, film]);
        tell([PHONE, film]);
        expect(anywhere.elsewhereHeldNow()).toEqual([PHONE, film]);
    });

    // 3R-PLACE-PERDUE-ARRETS-D-AVANT-F1.
    it('a place lost on either device takes both devices’ stops from before away, once', () => {
        const T = 10_000_000;
        jest.useFakeTimers({ now: T });
        try {
            const here = 'http://x/movie/u/p/1.mp4';
            const there = 'http://x/movie/u/p/2.mp4';
            const film = 'http://x/movie/u/p/42.mkv';
            const streams = TestBed.inject(PlayingStreamsService);
            streams.begin(here, () => T - 2_000)();
            (window as unknown as Record<string, unknown>)[
                AURORA_ELSEWHERE_STOPPED_GLOBAL
            ] = [
                { url: there, at: T - 2_000 },
                { url: there, at: T + 2_000 },
            ];
            // Cut on the phone before this service was made.
            tell([film], [film]);
            const anywhere = TestBed.inject(PlayingAnywhereService);
            expect(streams.stoppedWithin(60_000, T)).toEqual([]);
            expect(anywhere.elsewhereStoppedWithin(60_000, T)).toEqual([there]);

            // Said again while its message stays up: the same loss.
            streams.begin(here, () => T + 1_000)();
            jest.setSystemTime(T + 5_000);
            tell([film], [film]);
            expect(streams.stoppedWithin(60_000, T + 5_000)).toEqual([here]);

            // Another one cut there.
            tell([PHONE], [PHONE]);
            expect(streams.stoppedWithin(60_000, T + 5_000)).toEqual([]);
            expect(anywhere.elsewhereStoppedWithin(60_000, T + 5_000)).toEqual(
                []
            );
        } finally {
            jest.useRealTimers();
        }
    });

    it("keeps this app's stops only: the phone's are someone else's for a 407", () => {
        const streams = TestBed.inject(PlayingStreamsService);
        const anywhere = TestBed.inject(PlayingAnywhereService);
        tell([PHONE]);
        tell([]);
        expect(anywhere.playingNow()).toEqual([]);
        expect(streams.stoppedWithin(60_000, Date.now())).toEqual([]);
        streams.begin('http://x/movie/u/p/1.mp4')();
        expect(streams.stoppedWithin(60_000, Date.now())).toEqual([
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

    describe('what the phone said it stopped (C407 D)', () => {
        const FILM = 'http://x/movie/u/p/2.mp4';
        const tellStops = (stops: unknown) => {
            (window as unknown as Record<string, unknown>)[
                AURORA_ELSEWHERE_STOPPED_GLOBAL
            ] = stops;
            window.dispatchEvent(
                new CustomEvent(AURORA_ELSEWHERE_PLAYING_EVENT)
            );
        };

        it('gives each stop younger than the window, apart from this app’s', () => {
            const streams = TestBed.inject(PlayingStreamsService);
            const anywhere = TestBed.inject(PlayingAnywhereService);
            const now = 10_000_000;
            tellStops([
                { url: FILM, at: now - 60_000 },
                { url: FILM, at: now - 1_000 },
                { url: PHONE, at: now - 60_001 },
            ]);
            // One per stop: the same film let go twice held two places.
            expect(anywhere.elsewhereStoppedWithin(60_001, now)).toEqual([
                FILM,
                FILM,
            ]);
            expect(anywhere.elsewhereStoppedWithin(60_000, now)).toEqual([
                FILM,
            ]);
            // Read again on the phone: its stop stays, as this app's do.
            tell([FILM]);
            expect(anywhere.elsewhereStoppedWithin(60_000, now)).toEqual([
                FILM,
            ]);
            // Never in this app's stops: a 407 does not see them.
            expect(streams.stoppedWithin(600_000, now)).toEqual([]);
            tellStops([]);
            expect(anywhere.elsewhereStoppedWithin(600_000, now)).toEqual([]);
        });

        it('takes what the main process set before it was made, and nothing else', () => {
            (window as unknown as Record<string, unknown>)[
                AURORA_ELSEWHERE_STOPPED_GLOBAL
            ] = [
                { url: FILM, at: 5 },
                { url: 'file:///C:/x.mkv', at: 5 },
                { url: FILM, at: -1 },
                FILM,
            ];
            const anywhere = TestBed.inject(PlayingAnywhereService);
            expect(anywhere.elsewhereStoppedWithin(10, 6)).toEqual([FILM]);
            tellStops('not a list');
            expect(anywhere.elsewhereStoppedWithin(10, 6)).toEqual([]);
        });
    });

    // C407 D, the other way: the phone served by the PC asks it, right
    // before « Compte plein » would show, for the stops it keeps.
    describe('what the PC said it stopped, read by the phone (C407 D)', () => {
        const API = 'http://192.168.1.20:4334/api';
        const ROUTE = `${API}/v1/aurora/playing`;
        const FILM = 'http://x/movie/u/p/2.mp4';
        const NOTHING = { urls: [], expiresInMs: 45_000 };
        let http: HttpTestingController | undefined;
        const phone = async () => {
            localStorage.setItem(
                CONNECTION_KEY,
                JSON.stringify({ apiUrl: API, instanceId: 'pc-1' })
            );
            await prepareSourceConnection();
            TestBed.configureTestingModule({
                providers: [provideHttpClient(), provideHttpClientTesting()],
            });
            http = TestBed.inject(HttpTestingController);
            return TestBed.inject(PlayingAnywhereService);
        };
        afterEach(async () => {
            http?.verify();
            http = undefined;
            TestBed.resetTestingModule();
            localStorage.clear();
            await prepareSourceConnection();
        });

        it('asks its PC for the others’ stops, its own left out, and ages them from the answer', async () => {
            localStorage.setItem(AURORA_PLAYING_DEVICE_KEY, 'tel-1');
            const anywhere = await phone();
            const read = anywhere.refreshElsewhereStops(() => 100_000);
            const request = http!.expectOne(`${ROUTE}?except=tel-1`);
            expect(request.request.method).toBe('GET');
            request.flush({
                ...NOTHING,
                stopped: [
                    { url: FILM, agoMs: 60_000 },
                    { url: FILM, agoMs: 1_000 },
                    { url: 'file:///C:/x.mkv', agoMs: 5 },
                ],
                othersSeen: [{ username: 'u', agoMs: 40_000 }],
            });
            await read;
            // Whom the PC saw, on this phone's clock; not this phone's own.
            const seen = TestBed.inject(SeenThisEveningService);
            expect(seen.lately({ username: 'u' }, 100_000)).toBe(true);
            expect(
                seen.lately({ username: 'u' }, 60_000 + 3 * 60 * 60_000)
            ).toBe(false);
            expect(seen.seenHere()).toEqual([]);
            // One per stop, as this app counts its own.
            expect(anywhere.elsewhereStoppedWithin(60_001, 100_000)).toEqual([
                FILM,
                FILM,
            ]);
            expect(anywhere.elsewhereStoppedWithin(60_000, 100_000)).toEqual([
                FILM,
            ]);
            // For « Compte plein » alone: never a 407's.
            expect(
                TestBed.inject(PlayingStreamsService).stoppedWithin(
                    600_000,
                    100_000
                )
            ).toEqual([]);

            // An answer with none: none left.
            const again = anywhere.refreshElsewhereStops(() => 100_000);
            http!.expectOne(`${ROUTE}?except=tel-1`).flush(null);
            await again;
            expect(anywhere.elsewhereStoppedWithin(600_000, 100_000)).toEqual(
                []
            );
        });

        // A film closed on the phone, one opened on the PC, cut by a parent.
        it('lets go its own stops from before a place its PC lost, on that account alone (3R-TEL-IGNORE-PLACE-PERDUE-DU-PC-F1)', async () => {
            const anywhere = await phone();
            const streams = TestBed.inject(PlayingStreamsService);
            const others = 'http://x/movie/a/b/2.mp4';
            streams.begin(FILM, () => 40_000)();
            streams.begin(others, () => 40_000)();
            streams.begin(FILM, () => 60_000)();
            const read = anywhere.refreshElsewhereStops(() => 100_000);
            http!.expectOne(ROUTE).flush({
                ...NOTHING,
                stopped: [{ url: FILM, agoMs: 55_000 }],
                pcLost: [{ url: 'http://x/movie/u/p/9.mkv', agoMs: 50_000 }],
            });
            await read;
            expect(streams.stoppedWithin(600_000, 100_000)).toEqual([
                others,
                FILM,
            ]);
            expect(anywhere.elsewhereStoppedWithin(600_000, 100_000)).toEqual(
                []
            );
        });

        it('asks without a name when the phone has none, a wrong one, or no storage', async () => {
            const anywhere = await phone();
            const ask = async () => {
                const read = anywhere.refreshElsewhereStops();
                http!.expectOne(ROUTE).flush(NOTHING);
                await read;
            };
            await ask();
            localStorage.setItem(AURORA_PLAYING_DEVICE_KEY, 'tel 1&except=pc');
            await ask();
            localStorage.setItem(AURORA_PLAYING_DEVICE_KEY, 'tel-1');
            const getItem = jest
                .spyOn(Storage.prototype, 'getItem')
                .mockImplementation(() => {
                    throw new Error('refused');
                });
            try {
                await ask();
            } finally {
                getItem.mockRestore();
            }
        });

        it('asks nothing on the PC, nor with no PC’s server', async () => {
            const anywhere = await phone();
            const host = window as unknown as { electron?: unknown };
            // Seen at once: a request would be open right after the call.
            const asks = async () => {
                const read = anywhere.refreshElsewhereStops();
                expect(http!.match(() => true)).toEqual([]);
                await read;
            };
            host.electron = {};
            try {
                await asks();
            } finally {
                delete host.electron;
            }
            localStorage.clear();
            await prepareSourceConnection();
            await asks();
        });

        it('keeps what it read when its PC fails or answers too late', async () => {
            const anywhere = await phone();
            const first = anywhere.refreshElsewhereStops(() => 100_000);
            http!
                .expectOne(ROUTE)
                .flush({ ...NOTHING, stopped: [{ url: FILM, agoMs: 0 }] });
            await first;

            const failed = anywhere.refreshElsewhereStops();
            http!
                .expectOne(ROUTE)
                .flush('down', { status: 500, statusText: 'Server Error' });
            await failed;
            expect(anywhere.elsewhereStoppedWithin(60_000, 100_000)).toEqual([
                FILM,
            ]);

            jest.useFakeTimers();
            try {
                let done = false;
                void anywhere.refreshElsewhereStops().then(() => (done = true));
                const late = http!.expectOne(ROUTE);
                jest.advanceTimersByTime(PC_STOPS_READ_TIMEOUT_MS - 1);
                for (let i = 0; i < 5; i++) await Promise.resolve();
                expect(done).toBe(false);
                expect(late.cancelled).toBe(false);
                jest.advanceTimersByTime(1);
                for (let i = 0; i < 5; i++) await Promise.resolve();
                expect(done).toBe(true);
                expect(late.cancelled).toBe(true);
            } finally {
                jest.useRealTimers();
            }
            expect(anywhere.elsewhereStoppedWithin(60_000, 100_000)).toEqual([
                FILM,
            ]);
        });

        it('reads what its PC reads in the same answer — and names nothing when its PC is not heard (4-IDEE-13 2/2)', async () => {
            localStorage.setItem(AURORA_PLAYING_DEVICE_KEY, 'tel-1');
            const anywhere = await phone();
            const server = http as HttpTestingController;
            expect(anywhere.pcReadingNow()).toEqual([]);
            const read = anywhere.refreshElsewhereStops();
            server
                .expectOne(`${ROUTE}?except=tel-1`)
                .flush({ ...NOTHING, pc: [FILM, FILM, 'file:///C:/x.mkv'] });
            await read;
            expect(anywhere.pcReadingNow()).toEqual([FILM]);
            // Never mixed with what the phone itself reads, nor its stops.
            expect(anywhere.playingNow()).toEqual([]);
            expect(
                anywhere.elsewhereStoppedWithin(600_000, Date.now())
            ).toEqual([]);

            // The PC reads nothing more: an answer without it.
            const again = anywhere.refreshElsewhereStops();
            server.expectOne(`${ROUTE}?except=tel-1`).flush(NOTHING);
            await again;
            expect(anywhere.pcReadingNow()).toEqual([]);

            // A PC that fails: its reading is never guessed from before.
            const first = anywhere.refreshElsewhereStops();
            server.expectOne(`${ROUTE}?except=tel-1`).flush({ pc: [FILM] });
            await first;
            const failed = anywhere.refreshElsewhereStops();
            server
                .expectOne(`${ROUTE}?except=tel-1`)
                .flush('down', { status: 500, statusText: 'Server Error' });
            await failed;
            expect(anywhere.pcReadingNow()).toEqual([]);
        });

        it('asks his backup in the phone’s app, which goes by no PC’s server (the mobile app, 5.1)', async () => {
            const ask = jest.fn<Promise<LiveElsewhere | null>, []>();
            TestBed.configureTestingModule({
                providers: [
                    provideHttpClient(),
                    provideHttpClientTesting(),
                    { provide: LIVE_ELSEWHERE, useValue: ask },
                ],
            });
            http = TestBed.inject(HttpTestingController);
            const anywhere = TestBed.inject(PlayingAnywhereService);
            const streams = TestBed.inject(PlayingStreamsService);
            const seen = TestBed.inject(SeenThisEveningService);
            const lost = 'http://x/movie/a/b/3.mp4';
            streams.begin(lost, () => 40_000)();
            const said: LiveElsewhere = {
                pcPlaying: [FILM],
                pcLost: [{ url: 'http://x/movie/a/b/9.mkv', at: 50_000 }],
                stopped: [{ url: FILM, at: 90_000 }],
                seen: [{ username: 'u', at: 95_000 }],
            };
            const now = () => 100_000;
            const stopped = () =>
                anywhere.elsewhereStoppedWithin(60_000, now());
            ask.mockResolvedValueOnce(said);
            await anywhere.refreshElsewhereStops(now);
            // Its times are this phone's already: never aged again.
            expect(stopped()).toEqual([FILM]);
            expect(anywhere.elsewhereStoppedWithin(10_000, now())).toEqual([]);
            expect(anywhere.pcReadingNow()).toEqual([FILM]);
            expect(streams.stoppedWithin(600_000, now())).toEqual([]);
            expect(seen.lately({ username: 'u' }, now())).toBe(true);
            expect(seen.seenHere()).toEqual([]);

            // Unheard: what it said stays, its PC is not guessed.
            ask.mockRejectedValueOnce(new Error('offline'));
            await anywhere.refreshElsewhereStops(now);
            expect(stopped()).toEqual([FILM]);
            expect(anywhere.pcReadingNow()).toEqual([]);

            // Too late is unheard too.
            jest.useFakeTimers();
            try {
                ask.mockReturnValueOnce(new Promise(() => undefined));
                let done = false;
                void anywhere
                    .refreshElsewhereStops(now)
                    .then(() => (done = true));
                await jest.advanceTimersByTimeAsync(
                    PC_STOPS_READ_TIMEOUT_MS - 1
                );
                expect(done).toBe(false);
                await jest.advanceTimersByTimeAsync(1);
                expect(done).toBe(true);
            } finally {
                jest.useRealTimers();
            }
            expect(stopped()).toEqual([FILM]);

            // He left his backup: nothing of it is believed any more.
            ask.mockResolvedValueOnce(null);
            await anywhere.refreshElsewhereStops(now);
            expect(stopped()).toEqual([]);
            expect(ask).toHaveBeenCalledTimes(4);
        });
    });
});
