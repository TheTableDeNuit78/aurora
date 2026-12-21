import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import {
    StalkerStore,
    type StalkerSelectedVodItem,
} from '@iptvnator/portal/stalker/data-access';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { StalkerCatalogFacadeService } from '../stalker-catalog-facade.service';
import { StalkerSeriesPositionsService } from './stalker-series-positions.service';
import { StalkerSeriesWatchToggleService } from './stalker-series-watch-toggle.service';

// 4.4, point 11 (Hugo, 24 Nov 2026 at 20:23: « commence par la série 1 »):
// the old sheet said « Épisode marqué comme vu » / « … comme non vu » once
// one episode's mark was written (SeriesDetailPage.tsx:607-627) — never
// before, never when the write failed, and here only while the same series
// is still on screen, as the season's batch (`stillCurrent`, :128-134).

const position = {
    contentXtreamId: 101,
    contentType: 'episode',
    seriesXtreamId: 7,
    playlistId: 'portal-1',
    positionSeconds: 2700,
    durationSeconds: 2700,
} as unknown as PlaybackPositionData;

describe('StalkerSeriesWatchToggleService — one episode', () => {
    let service: StalkerSeriesWatchToggleService;
    const order: string[] = [];
    const playlist = signal<{ _id: string } | null>({ _id: 'portal-1' });
    const shown = signal<StalkerSelectedVodItem | null>({
        id: '7:7',
    } as unknown as StalkerSelectedVodItem);
    const persistSeriesPosition = jest.fn(async () => {
        order.push('persist');
    });
    const clearSeriesPosition = jest.fn(async () => {
        order.push('clear');
    });
    const refreshPositions = jest.fn(async () => {
        order.push('refresh');
    });
    const snackBarOpen = jest.fn((message: string) => {
        order.push(`toast:${message}`);
    });

    beforeEach(() => {
        order.length = 0;
        jest.clearAllMocks();
        playlist.set({ _id: 'portal-1' });
        shown.set({ id: '7:7' } as unknown as StalkerSelectedVodItem);
        TestBed.configureTestingModule({
            providers: [
                StalkerSeriesWatchToggleService,
                {
                    provide: StalkerStore,
                    useValue: { currentPlaylist: playlist },
                },
                {
                    provide: StalkerSeriesPositionsService,
                    useValue: { persistSeriesPosition, clearSeriesPosition },
                },
                {
                    provide: StalkerCatalogFacadeService,
                    useValue: { refreshPositions },
                },
                { provide: MatSnackBar, useValue: { open: snackBarOpen } },
                {
                    provide: TranslateService,
                    useValue: { instant: (key: string) => key },
                },
            ],
        });
        service = TestBed.inject(StalkerSeriesWatchToggleService);
        service.bind({
            displayItem: shown,
            currentSeriesKey: signal('portal-1:7'),
            isVodSeries: signal(false),
            vodSeriesSeasons: signal([]),
            mappedSeasons: signal({}),
            excludedEpisodeIds: () => new Set<number>(),
            loadEpisodesForSeason: async () => true,
        });
    });

    it('says « marked as watched » once the position is saved', async () => {
        await service.handlePlaybackToggleRequested({
            contentXtreamId: 101,
            nextPosition: position,
        });

        expect(snackBarOpen).toHaveBeenCalledTimes(1);
        expect(snackBarOpen).toHaveBeenCalledWith(
            'PORTALS.DETAIL.EPISODE_MARKED_WATCHED',
            undefined,
            { duration: 5000 }
        );
        expect(order).toEqual([
            'persist',
            'toast:PORTALS.DETAIL.EPISODE_MARKED_WATCHED',
            'refresh',
        ]);
    });

    it('says « marked as unwatched » once the position is cleared', async () => {
        await service.handlePlaybackToggleRequested({
            contentXtreamId: 101,
            nextPosition: null,
        });

        expect(order).toEqual([
            'clear',
            'toast:PORTALS.DETAIL.EPISODE_MARKED_UNWATCHED',
            'refresh',
        ]);
    });

    it('says nothing when the write fails, and still rejects', async () => {
        persistSeriesPosition.mockRejectedValueOnce(new Error('disk full'));

        await expect(
            service.handlePlaybackToggleRequested({
                contentXtreamId: 101,
                nextPosition: position,
            })
        ).rejects.toThrow('disk full');
        expect(snackBarOpen).not.toHaveBeenCalled();
    });

    it('says nothing once another series is on screen', async () => {
        persistSeriesPosition.mockImplementationOnce(async () => {
            shown.set({ id: '8:8' } as unknown as StalkerSelectedVodItem);
        });

        await service.handlePlaybackToggleRequested({
            contentXtreamId: 101,
            nextPosition: position,
        });

        expect(snackBarOpen).not.toHaveBeenCalled();
    });

    it('writes nothing and says nothing without a portal', async () => {
        playlist.set(null);

        await service.handlePlaybackToggleRequested({
            contentXtreamId: 101,
            nextPosition: position,
        });

        expect(persistSeriesPosition).not.toHaveBeenCalled();
        expect(snackBarOpen).not.toHaveBeenCalled();
    });
});
