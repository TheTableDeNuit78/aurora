import { effect, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util';
import { StreamProbeService, TvCastService } from '@iptvnator/services';
import {
    AURORA_ELSEWHERE_PLAYING_EVENT,
    AURORA_ELSEWHERE_PLAYING_GLOBAL,
    type ExternalPlayerSession,
} from '@iptvnator/shared/interfaces';
import {
    PlayingAnywhereService,
    PlayingStreamsService,
} from './playing-streams.service';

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
