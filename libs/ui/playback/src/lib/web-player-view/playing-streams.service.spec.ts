import { signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { PlaybackDiagnostic } from '@iptvnator/playback/util';
import {
    DownloadsService,
    StreamProbeService,
    TvCastService,
} from '@iptvnator/services';
import {
    AURORA_PLAYING_MAX_STOPPED,
    AURORA_PLAYING_STOPPED_MS,
} from '@iptvnator/shared/interfaces';
import { DownloadsJustEndedService } from './downloads-just-ended.service';
import {
    PC_STOPS_SEND_MS,
    PlayingStreamsService,
} from './playing-streams.service';
import { notePlayingStream } from './note-playing-stream';
import { STOPPED_STREAMS_KEY } from './stopped-streams-storage';

// C319 b: the service keeps its stops on disk; each test starts and ends
// with an empty store, or one would read another's stops.
const forget = () => {
    localStorage.clear();
    sessionStorage.clear();
};
beforeEach(forget);
afterEach(forget);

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

    // 5-ACCUEIL-LIRE-UN-FILM-DE-LA-VITRINE-129MS-F4
    it('counts a film asked before its player once, and one stop: its player’s, or its own with none', () => {
        const streams = TestBed.inject(PlayingStreamsService);
        const [film, other] = ['http://x/movie/u/p/1.mp4', 'http://x/2.mp4'];
        const letGo = streams.beginAhead(film);
        expect(streams.playingUrls()).toEqual([film]);
        // Another title's player is not its own.
        streams.begin(other)();
        const stop = streams.begin(film);
        expect(streams.playingUrls()).toEqual([film]);
        // Taken up: its player's alone from here on.
        letGo();
        expect(streams.playingUrls()).toEqual([film]);
        stop();
        expect(streams.playingUrls()).toEqual([]);
        expect(streams.stoppedWithin(60_000, Date.now())).toEqual([
            other,
            film,
        ]);

        const unused = streams.beginAhead(film);
        unused();
        unused();
        expect(streams.playingUrls()).toEqual([]);
        expect(streams.stoppedWithin(60_000, Date.now())).toHaveLength(3);
        // Refused: it opened no place.
        const refused = streams.beginAhead(film);
        streams.refused(film);
        refused();
        expect(streams.stoppedWithin(60_000, Date.now())).toHaveLength(3);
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
        const openedSince = jest.fn(() => [
            { url: 'http://x/live/u/p/7.ts', at: 5_500 },
        ]);
        TestBed.configureTestingModule({
            providers: [
                { provide: StreamProbeService, useValue: { openedSince } },
            ],
        });
        const streams = TestBed.inject(PlayingStreamsService);
        streams.begin('http://x/movie/u/p/1.mp4', () => 5_000)();
        expect(streams.stoppedWithin(60_000, 6_000)).toEqual([
            'http://x/movie/u/p/1.mp4',
            'http://x/live/u/p/7.ts',
        ]);
        expect(openedSince).toHaveBeenCalledWith(60_000, 6_000);
        TestBed.resetTestingModule();
    });

    // C407 D, the other way: what the PC tells its server, for the phone.
    it('gives each stop with its time, the probes’ included, oldest first, forgetting none', () => {
        const probed = { url: 'http://x/live/u/p/7.ts', at: 5_000 };
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: StreamProbeService,
                    useValue: {
                        openedSince: (withinMs: number, nowMs: number) =>
                            [probed].filter(
                                (stream) => nowMs - stream.at < withinMs
                            ),
                    },
                },
            ],
        });
        const streams = TestBed.inject(PlayingStreamsService);
        streams.begin('http://x/movie/u/p/1.mp4', () => 6_000)();
        streams.begin('http://x/live/u/p/2.ts', () => 2_000)();
        const all = [
            { url: 'http://x/live/u/p/2.ts', at: 2_000 },
            probed,
            { url: 'http://x/movie/u/p/1.mp4', at: 6_000 },
        ];
        const given = streams.stopsWithin(60_000, 7_000);
        expect(given).toEqual(all);
        // A stop exactly the window's age is out, as in stoppedWithin.
        expect(streams.stopsWithin(5_000, 7_000)).toEqual(all.slice(1));
        expect(streams.stopsWithin(1_000, 7_000)).toEqual([]);
        // Copies: what the caller does changes nothing, and none was forgotten.
        given[0].at = 0;
        expect(streams.stopsWithin(60_000, 7_000)).toEqual(all);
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
        const fail = (
            httpStatus?: number,
            extra: Partial<PlaybackDiagnostic> = {}
        ) => {
            diagnostic.set({
                code: 'network-error',
                source: 'native',
                sourceUrl: url(),
                container: 'ts',
                audioCodecs: [],
                videoCodecs: [],
                ...(httpStatus === undefined ? {} : { httpStatus }),
                ...extra,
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

        // 3R-VERSIONS-CHAINE-VIDE-TS-F4: closed without a picture, its 2xx
        // unknown to the page.
        url.set('http://x/live/u/p/4.ts');
        started.set(false);
        fail();
        expect(noted()).not.toContain('http://x/live/u/p/4.ts');
        fail(undefined, { sourceAnsweredEmpty: true });
        expect(noted()).toContain('http://x/live/u/p/4.ts');
    });

    // 3R-C179-M3U8-F4 (the 4th window, 10 Dec 2026): a player refused by its
    // server opened no place — counted neither while open nor after its stop.
    it('counts no place for a player its server refused, open or stopped, and a new player on the address afresh', () => {
        const streams = TestBed.inject(PlayingStreamsService);
        const refusedUrl = 'http://x/live/u/p/2.m3u8';
        const stopFirst = streams.begin(refusedUrl, () => 1_000);
        const stopOther = streams.begin('http://x/live/u/p/3.ts', () => 1_000);
        streams.refused(refusedUrl);
        expect(streams.refusedUrls()).toEqual([refusedUrl]);
        // Refused without a code; the other one refused nothing.
        expect(streams.refusalStatus(refusedUrl)).toBeNull();
        expect(streams.refusalStatus('http://x/live/u/p/3.ts')).toBeUndefined();
        // Still open: the failure stays on screen.
        expect(streams.playingUrls()).toContain(refusedUrl);
        // Not kept for the next run either (C319 b).
        expect(
            JSON.stringify(Object.values({ ...localStorage }))
        ).not.toContain('2.m3u8');
        // Nothing new to note (an address no player reads, one already
        // noted): nothing written (Stryker, 10 Dec 2026).
        const setItem = jest.spyOn(Storage.prototype, 'setItem');
        streams.refused('http://x/live/u/p/none.ts');
        streams.refused(refusedUrl);
        expect(setItem).not.toHaveBeenCalled();
        setItem.mockRestore();

        stopFirst();
        expect(streams.refusedUrls()).toEqual([]);
        expect(streams.refusalStatus(refusedUrl)).toBeUndefined();
        expect(streams.stoppedWithin(60_000, 2_000)).toEqual([]);

        // Another player on it, which plays: its stop counts.
        const stopAgain = streams.begin(refusedUrl, () => 3_000);
        expect(streams.refusedUrls()).toEqual([]);
        stopAgain();
        stopOther();
        expect(streams.stoppedWithin(60_000, 4_000)).toEqual([
            refusedUrl,
            'http://x/live/u/p/3.ts',
        ]);
    });

    // 3R-COMPTE-PLEIN-MUET-APRES-COUPURE-F1 (Hugo, 22 Dec 2026 at 21:35): the
    // film a parent cut was counted as his for six minutes, and hid them.
    it('counts no place for a film its provider cut, open or stopped, until it opens again', () => {
        const streams = TestBed.inject(PlayingStreamsService);
        const film = 'http://x/movie/u/p/42.mkv';
        const kept = () => JSON.stringify(Object.values({ ...localStorage }));
        const stopFilm = streams.begin(film, () => 1_000);
        streams.begin('http://x/live/u/p/3.ts', () => 1_000);
        streams.answered(film, 1_000);
        expect(kept()).toContain('42.mkv');

        expect(streams.withoutPlaceNow()).toEqual([]);

        streams.placeLost(film);
        expect(streams.lostUrls()).toEqual([film]);
        expect(streams.placesHeld()).toEqual(['http://x/live/u/p/3.ts']);
        // What the phone tells its PC (3R-TEL-PLACE-PERDUE-DITE-AU-PC-F1).
        expect(streams.withoutPlaceNow()).toEqual([film]);
        // Still on screen, with its message.
        expect(streams.playingUrls()).toContain(film);
        // Neither for the next run (C319 b), nor as an answered failure.
        expect(kept()).not.toContain('42.mkv');
        expect(streams.answeredWithin(60_000, 2_000)).toEqual([]);

        // Another player holds a place with the same address.
        const stopOther = streams.begin(film, () => 1_500);
        expect(streams.withoutPlaceNow()).toEqual([]);
        streams.refused(film);
        expect(streams.withoutPlaceNow()).toEqual([film]);
        stopOther();
        expect(streams.withoutPlaceNow()).toEqual([film]);

        stopFilm();
        expect(streams.lostUrls()).toEqual([]);
        expect(streams.withoutPlaceNow()).toEqual([]);
        expect(streams.stoppedWithin(60_000, 2_000)).toEqual([]);

        // Opened again after a cut: his place, and his stop.
        const stopAgain = streams.begin(film, () => 3_000);
        streams.placeLost(film);
        streams.placeBack(film);
        expect(streams.lostUrls()).toEqual([]);
        expect(streams.withoutPlaceNow()).toEqual([]);
        expect(streams.placesHeld()).toContain(film);
        expect(kept()).toContain('42.mkv');
        stopAgain();
        expect(streams.stoppedWithin(60_000, 4_000)).toEqual([film]);
    });

    // IDEE-160: a film asleep in a long pause closed its connection itself.
    it('takes a film asleep for a place lost when it closed, until he plays it', () => {
        jest.useFakeTimers({ now: 100_000 });
        try {
            const streams = TestBed.inject(PlayingStreamsService);
            const film = 'http://x/movie/u/p/42.mkv';
            const channel = 'http://x/live/a/b/3.ts';
            const after = 'http://x/movie/u/p/2.mp4';
            streams.begin('http://x/movie/u/p/1.mp4', () => 50_000)();
            streams.begin(after, () => 90_000)();
            const close = streams.begin(film);
            streams.begin(channel);
            expect(streams.connectedNow()).toEqual([film, channel]);

            streams.placeRested(film, 80_000);
            // Still on screen, without a connection nor a place.
            expect(streams.playingNow()).toEqual([film, channel]);
            expect(streams.connectedNow()).toEqual([channel]);
            expect(streams.placesHeld()).toEqual([channel]);
            expect(streams.withoutPlaceNow()).toEqual([film]);
            // Never a stop of ours: somebody may have come in his pause.
            expect(streams.stoppedWithin(600_000, 100_000)).toEqual([after]);

            streams.placeBack(film);
            expect(streams.connectedNow()).toEqual([film, channel]);
            expect(streams.placesHeld()).toEqual([film, channel]);

            // A film cut keeps its line in both: it opens again by itself.
            streams.placeLost(film);
            expect(streams.connectedNow()).toEqual([film, channel]);

            streams.placeRested(film, 100_000);
            close();
            expect(streams.connectedNow()).toEqual([channel]);
            expect(streams.stoppedWithin(600_000, 100_000)).toEqual([]);
        } finally {
            jest.useRealTimers();
        }
    });

    // 3R-PLACE-PERDUE-ARRETS-D-AVANT-F1: the provider keeps the newest
    // connection, so what it counts after a cut is whoever took the place.
    it('forgets what an account let go before a place was lost there, and nothing else', () => {
        jest.useFakeTimers({ now: 100_000 });
        const probed = 'http://x/live/u/p/7.ts';
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: StreamProbeService,
                    useValue: {
                        openedSince: () => [
                            { url: probed, at: 60_000 },
                            { url: probed, at: 100_001 },
                        ],
                    },
                },
            ],
        });
        try {
            const streams = TestBed.inject(PlayingStreamsService);
            const closed = 'http://x/movie/u/p/1.mp4';
            const elsewhere = 'http://x/live/a/b/2.ts';
            streams.begin(closed, () => 50_000)();
            streams.begin(elsewhere, () => 50_000)();
            // The same account, from another of its servers.
            const film = 'http://y/movie/u/p/42.mkv';
            const close = streams.begin(film, () => 100_001);
            expect(streams.stoppedWithin(600_000, 100_001)).toEqual([
                closed,
                elsewhere,
                probed,
                probed,
            ]);

            streams.placeLost(film);
            expect(streams.stoppedWithin(600_000, 100_001)).toEqual([
                elsewhere,
                probed,
            ]);
            expect(streams.stopsWithin(600_000, 100_001)).toEqual([
                { url: elsewhere, at: 50_000 },
                { url: probed, at: 100_001 },
            ]);
            // Nor for the next run (C319 b).
            expect(JSON.stringify({ ...localStorage })).not.toContain('1.mp4');

            // His again, then closed: that stop counts.
            streams.placeBack(film);
            close();
            expect(streams.stoppedWithin(600_000, 100_001)).toContain(film);
        } finally {
            TestBed.resetTestingModule();
            jest.useRealTimers();
        }
    });

    // APK-MOBILE.md, 3.19: the phone app, hidden, closes the channel it shows.
    it('counts the stop of a channel let go once, its player still there', () => {
        const streams = TestBed.inject(PlayingStreamsService);
        const channel = 'http://x/live/u/p/3.ts';
        const stop = streams.begin(channel, () => 5_000);
        streams.letGo(channel, 2_000);
        streams.letGo(channel, 3_000);
        expect(streams.placesHeld()).toEqual([]);
        expect(streams.withoutPlaceNow()).toEqual([channel]);
        expect(streams.playingUrls()).toEqual([channel]);
        expect(streams.stoppedWithin(60_000, 4_000)).toEqual([channel]);

        // Closed before it came back: the same stop.
        stop();
        expect(streams.stoppedWithin(60_000, 6_000)).toEqual([channel]);
        expect(streams.stoppedWithin(60_000, 62_000)).toEqual([]);

        // Opened again: his place, then its own stop.
        const stopAgain = streams.begin(channel, () => 80_000);
        streams.letGo(channel, 70_000);
        streams.placeBack(channel);
        expect(streams.placesHeld()).toEqual([channel]);
        stopAgain();
        expect(streams.stoppedWithin(60_000, 90_000)).toEqual([
            channel,
            channel,
        ]);
    });

    // DEFAUT-CHAINE-QUI-JOUAIT-FIGEE-SANS-RELANCE: closed and opened again at
    // each silence, a channel counts as one stop, not one per try.
    it('keeps the last stop only of a channel closed at each silence, and every other stop', () => {
        jest.useFakeTimers({ now: 100_000 });
        try {
            const streams = TestBed.inject(PlayingStreamsService);
            const channel = 'http://x/live/u/p/3.ts';
            const other = 'http://x/live/u/p/4.ts';
            const silence = (url: string, at: number) => {
                streams.letGo(url, at, true);
                streams.placeBack(url);
            };
            // Closed by him, then by the phone hidden, both before.
            streams.begin(channel, () => 10_000)();
            streams.begin(channel);
            streams.begin(other);
            streams.letGo(channel, 20_000);
            streams.placeBack(channel);

            silence(channel, 30_000);
            silence(other, 40_000);
            silence(channel, 50_000);
            streams.letGo(channel, 70_000, true);
            const kept = [
                { url: channel, at: 10_000 },
                { url: channel, at: 20_000 },
                { url: other, at: 40_000 },
                { url: channel, at: 70_000 },
            ];
            // What the checks take off, what the PC tells its server…
            expect(streams.stoppedWithin(600_000, 100_000)).toEqual(
                kept.map(({ url }) => url)
            );
            expect(streams.stopsWithin(600_000, 100_000)).toEqual(kept);
            // … and what the next run reads: the other one still plays.
            expect(
                JSON.parse(localStorage.getItem(STOPPED_STREAMS_KEY) ?? '')
            ).toEqual([...kept, { url: other, at: 100_000 }]);
        } finally {
            TestBed.resetTestingModule();
            jest.useRealTimers();
        }
    });

    it('notes a refusal at the first request only — a 4xx or 5xx on the address or its own playlist, or no answer at all, nothing shown', () => {
        const streams = TestBed.inject(PlayingStreamsService);
        const url = signal('http://x/live/u/p/2.m3u8');
        const diagnostic = signal<PlaybackDiagnostic | null>(null);
        const started = signal(false);
        TestBed.runInInjectionContext(() =>
            notePlayingStream(url, diagnostic, started)
        );
        TestBed.tick();
        const fail = (
            httpStatus: number | undefined,
            extra: Partial<PlaybackDiagnostic> = {}
        ) => {
            diagnostic.set({
                code: 'network-error',
                source: 'native',
                sourceUrl: url(),
                container: 'm3u8',
                audioCodecs: [],
                videoCodecs: [],
                ...(httpStatus === undefined ? {} : { httpStatus }),
                ...extra,
            });
            TestBed.tick();
        };
        const hls = (
            stage: 'manifest' | 'segment',
            engineDetails = 'manifestLoadError'
        ) => ({
            hls: {
                engineType: 'networkError',
                engineDetails,
                disposition: 'fatal',
                stage,
                failure: 'http',
            } as unknown as PlaybackDiagnostic['hls'],
        });
        const shaka = (stage: 'manifest' | 'segment') => ({
            shaka: {
                engineType: 'NETWORK',
                engineDetails: 'BAD_HTTP_STATUS',
                disposition: 'terminal',
                stage,
                failure: 'network',
            } as unknown as PlaybackDiagnostic['shaka'],
        });
        const mpegTs = (engineDetails: string) => ({
            mpegTs: {
                engineType: 'NetworkError',
                engineDetails,
                disposition: 'terminal',
                stage: 'loader',
                failure: 'network',
            } as unknown as PlaybackDiagnostic['mpegTs'],
        });
        // No answer the native player can tell, a segment after its
        // playlist, a source read before, a playlist that came too late or
        // unreadable, a ts stream cut or come too late: the provider may
        // count a place.
        fail(undefined);
        fail(404, hls('segment'));
        fail(407, { sourceReadBefore: true });
        fail(undefined, { sourceReadBefore: true, ...hls('manifest') });
        fail(undefined, hls('manifest', 'manifestLoadTimeOut'));
        fail(undefined, hls('manifest', 'manifestParsingError'));
        fail(undefined, hls('segment', 'fragLoadError'));
        fail(undefined, mpegTs('ConnectingTimeout'));
        fail(undefined, mpegTs('UnrecoverableEarlyEof'));
        // An answer that is no refusal (a 3xx the player could not follow —
        // a 2xx is an answer, noted before —, a status past the HTTP range),
        // a DASH segment after its manifest (Stryker, 10 Dec 2026: none of
        // them was tried).
        fail(302);
        fail(399);
        fail(600);
        fail(404, shaka('segment'));
        expect(streams.refusedUrls()).toEqual([]);

        fail(407, hls('manifest'));
        expect(streams.refusedUrls()).toEqual(['http://x/live/u/p/2.m3u8']);
        // With what its server answered, null once it answered nothing.
        expect(streams.refusalStatus(url())).toBe(407);

        // The first refusal status, and a DASH stream refused at its own
        // manifest.
        url.set('http://x/live/u/p/7.ts');
        TestBed.tick();
        fail(400);
        expect(streams.refusedUrls()).toEqual(['http://x/live/u/p/7.ts']);
        url.set('http://x/live/u/p/8.mpd');
        TestBed.tick();
        fail(403, shaka('manifest'));
        expect(streams.refusedUrls()).toEqual(['http://x/live/u/p/8.mpd']);

        // A ts address refused, then one whose picture came.
        url.set('http://x/live/u/p/3.ts');
        TestBed.tick();
        fail(512);
        expect(streams.refusedUrls()).toEqual(['http://x/live/u/p/3.ts']);
        // A 407 met without a proxy: Chromium gives the page no answer at
        // all (`net::ERR_UNEXPECTED_PROXY_AUTH`) — the playlist not loaded,
        // the ts request failed, with no status.
        url.set('http://x/live/u/p/5.m3u8');
        TestBed.tick();
        fail(undefined, hls('manifest'));
        expect(streams.refusedUrls()).toEqual(['http://x/live/u/p/5.m3u8']);
        expect(streams.refusalStatus(url())).toBeNull();
        url.set('http://x/live/u/p/6.ts');
        TestBed.tick();
        fail(undefined, mpegTs('Exception'));
        expect(streams.refusedUrls()).toEqual(['http://x/live/u/p/6.ts']);
        url.set('http://x/live/u/p/4.ts');
        TestBed.tick();
        started.set(true);
        fail(407);
        expect(streams.refusedUrls()).toEqual([]);
        expect(streams.answeredWithin(60_000, Date.now())).toEqual([
            'http://x/live/u/p/4.ts',
        ]);
    });

    // 3R-WARN-DES-ECHEC: the view tells its failure in the same turn as it
    // sets it; the page that hears it reads the answer before any effect.
    it('gives back the note, which writes a 2xx failure or a wait given up at once — and never a 407', () => {
        const streams = TestBed.inject(PlayingStreamsService);
        const url = signal('http://x/live/u/p/2.ts');
        const diagnostic = signal<PlaybackDiagnostic | null>(null);
        let started = false;
        const note = TestBed.runInInjectionContext(() =>
            notePlayingStream(url, diagnostic, () => started)
        );
        const failed = (
            httpStatus?: number,
            extra: Partial<PlaybackDiagnostic> = {}
        ) =>
            diagnostic.set({
                code: 'network-error',
                source: 'native',
                sourceUrl: url(),
                container: 'ts',
                audioCodecs: [],
                videoCodecs: [],
                ...(httpStatus === undefined ? {} : { httpStatus }),
                ...extra,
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

        // DEFAUT-CHAINE-MUETTE-SANS-RELEVE: a stream that sent nothing until
        // its engine gave up — neither an answer nor a refusal.
        const late = (engine: 'hls' | 'mpegTs') =>
            ({
                [engine]: { failure: 'timeout', stage: 'loader' },
            }) as unknown as Partial<PlaybackDiagnostic>;
        for (const engine of ['hls', 'mpegTs'] as const) {
            url.set(`http://x/live/u/p/${engine}`);
            failed(undefined, { [engine]: { failure: 'network' } });
            note();
            expect(streams.silences.at(url())).toBeUndefined();
            failed(undefined, late(engine));
            note();
            expect(streams.silences.at(url())).toBeGreaterThan(0);
            expect(streams.answeredAt(url())).toBeUndefined();
        }
        // Only the last one: it is read as the failure is told.
        expect(streams.silences.at('http://x/live/u/p/hls')).toBeUndefined();
        // Refused, or cut once its picture came: not silent.
        url.set('http://x/live/u/p/9.ts');
        failed(407, late('mpegTs'));
        note();
        started = true;
        failed(undefined, late('mpegTs'));
        note();
        expect(streams.silences.at(url())).toBeUndefined();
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

    it("remembers the TV's streams too: they go through begin", () => {
        const tv = 'http://x/series/u/p/9.mkv';
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: TvCastService,
                    useValue: { available: true, playingUrl: signal(tv) },
                },
            ],
        });
        const first = TestBed.inject(PlayingStreamsService);
        TestBed.tick();
        expect(first.playingUrls()).toEqual([tv]);
        const second = restart();
        expect(second.stoppedWithin(GRACE, Date.now())).toEqual([tv]);
        expect(second.playingUrls()).toEqual([]);
    });
});

// C407 D, the other way (Hugo, 8 Dec 2026 at 13:04: « tu fais le D »): the
// PC's stops go to its server, for the phone's « Compte plein ».
describe('PlayingStreamsService tells the PC’s server its stops (C407 D)', () => {
    const T = 10_000_000;
    const FILM = 'http://x/movie/u/p/1.mp4';
    const PROBED = 'http://x/live/u/p/7.ts';
    const host = window as unknown as { electron?: unknown };
    let send: jest.Mock;
    let opened: { url: string; at: number }[];
    let streamsOpened: WritableSignal<number>;
    let downloads: WritableSignal<
        { id: number; url: string; status: string; progress?: number }[]
    >;
    let firstList: ReturnType<typeof downloads> | null;
    const start = () => {
        TestBed.configureTestingModule({
            providers: [
                { provide: TvCastService, useValue: { available: false } },
                {
                    provide: StreamProbeService,
                    useValue: {
                        streamsOpened,
                        openedSince: (withinMs: number, nowMs: number) =>
                            opened.filter(
                                (stream) => nowMs - stream.at < withinMs
                            ),
                    },
                },
                {
                    provide: DownloadsService,
                    useValue: { downloads, firstList },
                },
            ],
        });
        const streams = TestBed.inject(PlayingStreamsService);
        TestBed.tick();
        return streams;
    };
    const probe = (url: string) => {
        opened.push({ url, at: Date.now() });
        streamsOpened.update((count) => count + 1);
    };
    beforeEach(() => {
        jest.useFakeTimers({ now: T });
        send = jest.fn(() => Promise.resolve());
        host.electron = { hostedServerPcStops: send };
        opened = [];
        streamsOpened = signal(0);
        downloads = signal([]);
        firstList = null;
    });
    afterEach(() => {
        TestBed.resetTestingModule();
        delete host.electron;
        jest.useRealTimers();
    });

    it('gives the last run’s stops a second after it starts, then the changes of each second at once', () => {
        localStorage.setItem(
            'aurora-stopped-streams',
            JSON.stringify([{ url: FILM, at: T - 60_000 }])
        );
        const streams = start();
        jest.advanceTimersByTime(PC_STOPS_SEND_MS - 1);
        expect(send).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        expect(send).toHaveBeenCalledTimes(1);
        expect(send).toHaveBeenLastCalledWith([{ url: FILM, at: T - 60_000 }]);

        // A stop and a probe sweep in the same second: one send, all of them.
        const channel = 'http://x/live/u/p/2.ts';
        streams.begin(channel)();
        TestBed.tick();
        probe(PROBED);
        probe(PROBED);
        TestBed.tick();
        jest.advanceTimersByTime(PC_STOPS_SEND_MS - 1);
        expect(send).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(1);
        expect(send).toHaveBeenCalledTimes(2);
        const at = T + PC_STOPS_SEND_MS;
        expect(send).toHaveBeenLastCalledWith([
            { url: FILM, at: T - 60_000 },
            { url: channel, at },
            { url: PROBED, at },
            { url: PROBED, at },
        ]);

        // Nothing new: nothing sent, however long.
        jest.advanceTimersByTime(10 * 60_000);
        expect(send).toHaveBeenCalledTimes(2);
    });

    // 3R-PLACE-PERDUE-ARRETS-D-AVANT-F1.
    it('hears back the downloads the provider cut: its stops from before go, said again once', async () => {
        const other = { url: 'http://x/live/a/b/2.ts', at: T - 2_000 };
        const after = { url: FILM, at: T - 500 };
        send.mockResolvedValue([
            { url: 'http://x/movie/u/p/9.mkv', at: T - 1_000 },
        ]);
        const streams = start();
        streams.begin(FILM, () => T - 2_000)();
        streams.begin(other.url, () => other.at)();
        streams.begin(after.url, () => after.at)();
        TestBed.tick();
        await jest.advanceTimersByTimeAsync(PC_STOPS_SEND_MS);
        expect(send.mock.calls[0][0]).toHaveLength(3);
        expect(streams.stoppedWithin(60_000, T)).toEqual([other.url, FILM]);

        // The phone's « Compte plein » and the next download hear it too,
        // the loss with it (3R-TEL-IGNORE-PLACE-PERDUE-DU-PC-F1).
        for (let second = 0; second < 5; second++) {
            TestBed.tick();
            await jest.advanceTimersByTimeAsync(PC_STOPS_SEND_MS);
        }
        expect(send).toHaveBeenCalledTimes(2);
        const cut = { url: 'http://x/movie/u/p/9.mkv', at: T - 1_000 };
        expect(send).toHaveBeenLastCalledWith([other, after], [], [cut]);

        // What is lost for six minutes is said no more; a film cut here is.
        const film = 'http://x/movie/u/p/5.mkv';
        jest.setSystemTime(cut.at + AURORA_PLAYING_STOPPED_MS);
        streams.begin(film);
        TestBed.tick();
        await jest.advanceTimersByTimeAsync(PC_STOPS_SEND_MS);
        expect(send).toHaveBeenLastCalledWith([], [film]);
        const lost = { url: film, at: Date.now() };
        streams.placeLost(film);
        TestBed.tick();
        await jest.advanceTimersByTimeAsync(PC_STOPS_SEND_MS);
        expect(send).toHaveBeenLastCalledWith([], [], [lost]);
    });

    it('gives them at once for its phone to go on with the film, never twice; nothing on a phone (idea 174)', async () => {
        const streams = start();
        jest.advanceTimersByTime(PC_STOPS_SEND_MS);
        streams.begin(FILM)();
        TestBed.tick();
        await streams.tellStopsNow();
        expect(send).toHaveBeenCalledTimes(2);
        expect(send).toHaveBeenLastCalledWith([
            { url: FILM, at: T + PC_STOPS_SEND_MS },
        ]);
        jest.advanceTimersByTime(5 * PC_STOPS_SEND_MS);
        expect(send).toHaveBeenCalledTimes(2);

        TestBed.resetTestingModule();
        delete host.electron;
        await start().tellStopsNow();
        expect(send).toHaveBeenCalledTimes(2);
    });

    it('sends the stops of the last six minutes, the 64 most recent', () => {
        const streams = start();
        const edge = T + PC_STOPS_SEND_MS - AURORA_PLAYING_STOPPED_MS;
        streams.begin('http://x/movie/u/p/0.mp4', () => edge)();
        streams.begin('http://x/movie/u/p/9.mp4', () => edge + 1)();
        streams.begin(FILM, () => T)();
        TestBed.tick();
        jest.advanceTimersByTime(PC_STOPS_SEND_MS);
        expect(send).toHaveBeenCalledTimes(1);
        // Exactly six minutes old at the send: gone, as the server would.
        expect(send).toHaveBeenLastCalledWith([
            { url: 'http://x/movie/u/p/9.mp4', at: edge + 1 },
            { url: FILM, at: T },
        ]);

        const recent = Array.from(
            { length: AURORA_PLAYING_MAX_STOPPED },
            (_, i) => `http://x/live/u/p/${i}.ts`
        );
        recent.forEach((url, i) => streams.begin(url, () => T + 1 + i)());
        TestBed.tick();
        jest.advanceTimersByTime(PC_STOPS_SEND_MS);
        expect(send).toHaveBeenCalledTimes(2);
        // 65 within the six minutes: the oldest, the film, left out.
        expect(send).toHaveBeenLastCalledWith(
            recent.map((url, i) => ({ url, at: T + 1 + i }))
        );
    });

    it('wakes for no stop of a refused player, and sends nothing once the app is gone', async () => {
        send.mockImplementation(() => Promise.reject(new Error('gone')));
        const streams = start();
        jest.advanceTimersByTime(PC_STOPS_SEND_MS);
        expect(send).toHaveBeenCalledTimes(1);
        expect(send).toHaveBeenLastCalledWith([]);
        await Promise.resolve();

        const refused = 'http://x/live/u/p/2.m3u8';
        const stop = streams.begin(refused);
        streams.refused(refused);
        stop();
        TestBed.tick();
        jest.advanceTimersByTime(5 * PC_STOPS_SEND_MS);
        expect(send).toHaveBeenCalledTimes(1);

        streams.begin(FILM)();
        TestBed.tick();
        TestBed.resetTestingModule();
        jest.advanceTimersByTime(5 * PC_STOPS_SEND_MS);
        expect(send).toHaveBeenCalledTimes(1);
    });

    it('gives what its players read with the stops, a refused one left out — the stops alone once they read nothing (4-IDEE-13 2/2)', () => {
        const streams = start();
        jest.advanceTimersByTime(PC_STOPS_SEND_MS);
        // Nothing read: the one argument it always had.
        expect(send.mock.calls).toEqual([[[]]]);

        const channel = 'http://x/live/u/p/2.ts';
        const refused = 'http://x/live/u/p/3.m3u8';
        const stop = streams.begin(channel);
        const stopRefused = streams.begin(refused);
        streams.refused(refused);
        TestBed.tick();
        jest.advanceTimersByTime(PC_STOPS_SEND_MS - 1);
        expect(send).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(1);
        // A start alone wakes it now: the phone hears « ton PC ».
        expect(send.mock.calls[1]).toEqual([[], [channel]]);

        stopRefused();
        stop();
        TestBed.tick();
        jest.advanceTimersByTime(PC_STOPS_SEND_MS);
        expect(send.mock.calls[2]).toEqual([
            [{ url: channel, at: T + 2 * PC_STOPS_SEND_MS }],
        ]);
        expect(send).toHaveBeenCalledTimes(3);

        // Refused, lost or taken back once it was said: said again, or a
        // download would wait behind a film without a place (idea 146).
        // A place lost is said with the rest, and stays known.
        const lost = [{ url: FILM, at: T + 6 * PC_STOPS_SEND_MS }];
        for (const [happens, said] of [
            [() => streams.begin(channel), [[channel]]],
            [() => streams.refused(channel), []],
            [() => streams.begin(FILM), [[FILM]]],
            [() => streams.placeLost(FILM), [[], lost]],
            [() => streams.placeBack(FILM), [[FILM], lost]],
        ] as const) {
            happens();
            TestBed.tick();
            jest.advanceTimersByTime(PC_STOPS_SEND_MS);
            expect(send.mock.lastCall?.slice(1)).toEqual(said);
        }
        // Whom this app saw on the account, for its phone: said at once, its
        // players apart only while a download runs.
        streams.othersSeen.note({ username: 'u' });
        const seen = [{ username: 'u', at: Date.now() }];
        TestBed.tick();
        jest.advanceTimersByTime(PC_STOPS_SEND_MS);
        expect(send.mock.lastCall?.slice(1)).toEqual([
            [FILM],
            lost,
            undefined,
            seen,
        ]);
        const pulled = 'http://x/movie/u/p/5.mkv';
        downloads.set([{ id: 5, url: pulled, status: 'downloading' }]);
        TestBed.tick();
        jest.advanceTimersByTime(PC_STOPS_SEND_MS);
        expect(send.mock.lastCall?.slice(1)).toEqual([
            [FILM, pulled],
            lost,
            [FILM],
            seen,
        ]);
    });

    it('gives its downloads running with what its players read, each address once — none queued, paused or done, their progress waking nothing (4-IDEE-13 téléchargements)', () => {
        const streams = start();
        jest.advanceTimersByTime(PC_STOPS_SEND_MS);
        expect(send.mock.calls).toEqual([[[]]]);

        const pulled = 'http://x/movie/u/p/5.mkv';
        const others = [
            { id: 6, url: 'http://x/movie/u/p/6.mkv', status: 'queued' },
            { id: 7, url: 'http://x/movie/u/p/7.mkv', status: 'paused' },
            { id: 8, url: 'http://x/movie/u/p/8.mkv', status: 'completed' },
            { id: 9, url: 'http://x/movie/u/p/9.mkv', status: 'failed' },
        ];
        downloads.set([
            { id: 5, url: pulled, status: 'downloading', progress: 1 },
            ...others,
        ]);
        TestBed.tick();
        jest.advanceTimersByTime(PC_STOPS_SEND_MS);
        // A download alone wakes it: the phone hears « ton PC » for it too.
        // Its players apart, none here (idea 146).
        expect(send.mock.calls[1]).toEqual([[], [pulled], [], []]);

        // Its progress: a new list, the same addresses — nothing sent.
        downloads.set([
            { id: 5, url: pulled, status: 'downloading', progress: 2 },
            ...others,
        ]);
        TestBed.tick();
        jest.advanceTimersByTime(5 * PC_STOPS_SEND_MS);
        expect(send).toHaveBeenCalledTimes(2);

        // A player on its address and another: each address once.
        const stopPulled = streams.begin(pulled);
        const stopFilm = streams.begin(FILM);
        TestBed.tick();
        jest.advanceTimersByTime(PC_STOPS_SEND_MS);
        const both = [pulled, FILM];
        expect(send.mock.calls[2]).toEqual([[], both, [], both]);

        // The players stopped, the download done: the stops alone.
        stopPulled();
        stopFilm();
        downloads.set([{ id: 5, url: pulled, status: 'completed' }, ...others]);
        TestBed.tick();
        jest.advanceTimersByTime(PC_STOPS_SEND_MS);
        const at = T + 8 * PC_STOPS_SEND_MS;
        expect(send.mock.calls[3]).toEqual([
            [
                { url: pulled, at },
                { url: FILM, at },
            ],
        ]);
        expect(send).toHaveBeenCalledTimes(4);
        // Its end known since, though nothing had asked for it yet
        // (DEFAUT-COMPTE-PLEIN-APRES-TELECHARGEMENT).
        expect(
            TestBed.inject(DownloadsJustEndedService).within(
                AURORA_PLAYING_STOPPED_MS,
                Date.now()
            )
        ).toEqual([{ url: pulled, at }]);
    });

    // DEFAUT-COMPTE-PLEIN-TELECHARGEMENT-PUIS-REOUVERT: a film downloaded,
    // Aurora closed and opened again within the provider's five minutes: his
    // own download was « un autre appareil ».
    describe('its downloads, on disk for the next run', () => {
        const DONE = 'http://x/movie/u/p/5.mkv';
        const PULLED = 'http://x/movie/u/p/6.mkv';
        const CUT = 'http://x/movie/u/p/7.mkv';
        const kept = () =>
            JSON.parse(localStorage.getItem('aurora-stopped-streams') ?? '[]');
        const rows = (...statuses: string[]) =>
            [DONE, PULLED, CUT].map((url, id) => ({
                id,
                url,
                status: statuses[id],
            }));
        const become = (...statuses: string[]) => {
            downloads.set(rows(...statuses));
            TestBed.tick();
        };
        const endsKnown = () =>
            TestBed.inject(DownloadsJustEndedService).within(
                AURORA_PLAYING_STOPPED_MS,
                Date.now()
            );
        /** Its page gone with no goodbye (killed), the next one starts. */
        const next = () => {
            TestBed.resetTestingModule();
            downloads.set([]);
            send.mockClear();
            jest.advanceTimersByTime(60_000);
            const streams = start();
            jest.advanceTimersByTime(PC_STOPS_SEND_MS);
            return streams;
        };

        it('keeps each end, and those still running every 30 s — none the provider cut, nothing once none runs', () => {
            const streams = start();
            become('downloading', 'downloading', 'downloading');
            expect(kept()).toEqual(
                [DONE, PULLED, CUT].map((url) => ({
                    url,
                    at: T,
                    download: 'running',
                }))
            );

            jest.advanceTimersByTime(1_000);
            become('completed', 'downloading', 'queued');
            const done = { url: DONE, at: T + 1_000, download: 'ended' };
            expect(kept()).toEqual([
                done,
                { url: PULLED, at: T + 1_000, download: 'running' },
            ]);
            jest.advanceTimersByTime(60_000);
            expect(kept()).toEqual([
                done,
                { url: PULLED, at: T + 60_000, download: 'running' },
            ]);

            // A film closed meanwhile: the download still runs, and is
            // still written.
            streams.begin(FILM)();
            jest.advanceTimersByTime(30_000);
            expect(kept()).toContainEqual({
                url: PULLED,
                at: T + 90_000,
                download: 'running',
            });

            const setItem = jest.spyOn(Storage.prototype, 'setItem');
            try {
                become('completed', 'paused', 'queued');
                const paused = { url: PULLED, at: Date.now() };
                expect(kept()).toContainEqual({ ...paused, download: 'ended' });
                setItem.mockClear();
                jest.advanceTimersByTime(10 * 60_000);
                expect(setItem).not.toHaveBeenCalled();
            } finally {
                setItem.mockRestore();
            }
        });

        it('forgets those from before a place was lost there', () => {
            const streams = start();
            become('completed', 'downloading', 'downloading');
            become('completed', 'paused', 'completed');
            expect(kept()).toHaveLength(2);
            streams.noteLoss(FILM);
            expect(kept()).toEqual([]);
        });

        it('counts one that ended before the first fiche, never one done before the launch', () => {
            firstList = rows('queued', 'completed', 'queued');
            downloads.set(rows('completed', 'completed', 'queued'));
            start();
            const done = { url: DONE, at: T };
            expect(endsKnown()).toEqual([done]);
            expect(kept()).toEqual([{ ...done, download: 'ended' }]);
        });

        it('Aurora opened again: they are its stops, said to its server and to the phone', () => {
            start();
            become('downloading', 'downloading');
            become('completed', 'downloading');
            sessionStorage.clear();
            const streams = next();
            const stops = [DONE, PULLED].map((url) => ({ url, at: T }));
            expect(send.mock.calls).toEqual([[stops]]);
            expect(
                streams.stoppedWithin(AURORA_PLAYING_STOPPED_MS, Date.now())
            ).toEqual([DONE, PULLED]);
            expect(endsKnown()).toEqual([]);
            expect(kept()).toEqual(stops);
        });

        it('its page loaded again: those ended still count, not said twice; those running run', () => {
            start();
            become('downloading', 'downloading');
            become('completed', 'downloading');
            const streams = next();
            const done = { url: DONE, at: T };
            expect(send.mock.calls).toEqual([[[]]]);
            expect(
                streams.stoppedWithin(AURORA_PLAYING_STOPPED_MS, Date.now())
            ).toEqual([]);
            expect(endsKnown()).toEqual([done]);

            become('completed', 'downloading');
            become('completed', 'completed');
            const pulled = { url: PULLED, at: Date.now() };
            expect(endsKnown()).toEqual([done, pulled]);
            // Aurora closed, then: the next run takes both.
            expect(kept()).toEqual(
                [done, pulled].map((end) => ({ ...end, download: 'ended' }))
            );
        });
    });

    it('sends nothing, and waits on no probe, on the phone or without the bridge', () => {
        downloads.set([{ id: 1, url: PROBED, status: 'downloading' }]);
        for (const electron of [undefined, {}]) {
            localStorage.clear();
            if (electron) host.electron = electron;
            else delete host.electron;
            const streamsOpenedRead = jest.fn(() => 0);
            TestBed.configureTestingModule({
                providers: [
                    { provide: TvCastService, useValue: { available: false } },
                    {
                        provide: StreamProbeService,
                        useValue: { streamsOpened: streamsOpenedRead },
                    },
                    { provide: DownloadsService, useValue: { downloads } },
                ],
            });
            const streams = TestBed.inject(PlayingStreamsService);
            // As in the app: the list is followed before he opens a film.
            TestBed.tick();
            streams.begin(FILM)();
            TestBed.tick();
            expect(jest.getTimerCount()).toBe(0);
            // The downloads it lists are its PC's: not its own to keep.
            expect(
                JSON.parse(
                    localStorage.getItem('aurora-stopped-streams') ?? '[]'
                )
            ).toEqual([{ url: FILM, at: T }]);
            expect(streamsOpenedRead).not.toHaveBeenCalled();
            TestBed.resetTestingModule();
        }
    });
});
