import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util';
import { StreamProbeService } from '@iptvnator/services';
import type { ExternalPlayerSession } from '@iptvnator/shared/interfaces';
import { PlayingStreamsService } from './playing-streams.service';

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
