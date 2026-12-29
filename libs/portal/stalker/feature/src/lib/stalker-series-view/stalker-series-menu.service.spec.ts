import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    SERIES_MENU_ACTION,
    type SeasonContainerComponent,
} from '@iptvnator/ui/components';
import { StalkerSeriesMenuService } from './stalker-series-menu.service';

describe('StalkerSeriesMenuService', () => {
    const seasonContainer = signal<SeasonContainerComponent | undefined>(
        undefined
    );
    const hasProgress = signal(false);
    const playbackActive = signal(false);
    const startPending = signal(false);
    let service: StalkerSeriesMenuService;

    beforeEach(() => {
        seasonContainer.set(undefined);
        hasProgress.set(false);
        playbackActive.set(false);
        startPending.set(false);
        TestBed.configureTestingModule({
            providers: [StalkerSeriesMenuService],
        });
        service = TestBed.inject(StalkerSeriesMenuService);
        service.bind({
            seasonContainer,
            hasProgress,
            playbackActive,
            startPending,
            resetProgress: jest.fn(),
        });
    });

    function externalRow() {
        return service
            .sections()
            .flatMap((section) => section.items)
            .find((item) => item.id === 'external-player');
    }

    it('moves the season download out of the « ⋯ » into « Télécharger ▾ »', async () => {
        expect(service.downloadSections()).toEqual([]);
        const enqueueSeason = jest.fn().mockResolvedValue(undefined);
        seasonContainer.set({
            seasonWatchBatchRunning: signal(false),
            downloadPresenter: {
                presentationVisible: signal(true),
                eligibleEpisodeCount: signal(4),
                seasonDisabled: signal(false),
                batchRunning: signal(false),
                enqueueSeason,
            },
        } as unknown as SeasonContainerComponent);

        expect(
            service
                .sections()
                .flatMap((section) => section.items)
                .map((item) => item.id)
        ).not.toContain(SERIES_MENU_ACTION.DownloadSeason);
        expect(service.downloadSections()).toEqual([
            {
                items: [
                    expect.objectContaining({
                        id: SERIES_MENU_ACTION.DownloadSeason,
                        labelKey: 'DOWNLOADS.WHOLE_SEASON',
                        labelParams: { count: 4 },
                        disabled: false,
                    }),
                ],
            },
        ]);
        await service.run(SERIES_MENU_ACTION.DownloadSeason);
        expect(enqueueSeason).toHaveBeenCalledTimes(1);
    });

    it('hands over the whole series (idea 141)', async () => {
        const start = jest.fn().mockResolvedValue(undefined);
        seasonContainer.set({
            seasonWatchBatchRunning: signal(false),
            downloadPresenter: {
                presentationVisible: signal(true),
                eligibleEpisodeCount: signal(4),
                seasonDisabled: signal(false),
                batchRunning: signal(false),
                menuExtras: signal({
                    // A portal says no bitrate: no size.
                    downloadSize: null,
                    series: {
                        count: 62,
                        size: null,
                        disabled: false,
                        busy: false,
                    },
                }),
                series: { start },
            },
        } as unknown as SeasonContainerComponent);

        expect(
            service
                .downloadSections()[0]
                .items.map(({ id, hint }) => [id, hint])
        ).toEqual([
            [SERIES_MENU_ACTION.DownloadSeason, undefined],
            [SERIES_MENU_ACTION.DownloadSeries, undefined],
        ]);
        await service.run(SERIES_MENU_ACTION.DownloadSeries);
        expect(start).toHaveBeenCalledTimes(1);
    });

    it('never offers the next episode to an external player, even with the manager available', () => {
        // 3R-LECTEURS-HTML5-SEUL-F5: HTML5 only.
        expect(externalRow()?.id).toBeUndefined();
        // The same rule with rows in the menu, not only on an empty one.
        seasonContainer.set({
            seasonWatchBatchRunning: signal(false),
            watchPresenter: {
                seriesMenuVisible: signal(true),
                seriesFullyWatched: signal(false),
                seriesWatchEligibleCount: signal(3),
                seriesCountKnown: signal(true),
                seriesActionDisabled: signal(false),
            },
        } as unknown as SeasonContainerComponent);
        const ids = service
            .sections()
            .flatMap((section) => section.items)
            .map((item) => item.id);
        expect(ids).toContain(SERIES_MENU_ACTION.SeriesWatched);
        expect(ids).not.toContain('external-player');
        // Nor with progress, while it plays or while a start resolves.
        for (const state of [hasProgress, playbackActive, startPending]) {
            state.set(true);
            expect(
                service
                    .sections()
                    .flatMap((section) => section.items)
                    .map((item) => item.id)
            ).not.toContain('external-player');
            state.set(false);
        }
    });

    it('launches nothing for the retired external-player action', async () => {
        // 3R-LECTEURS-P18F-2-3: the series page has no MPV/VLC launch left.
        const resetProgress = jest.fn();
        service.bind({
            seasonContainer,
            hasProgress,
            playbackActive,
            startPending,
            resetProgress,
        });
        await expect(service.run('external-player')).resolves.toBeUndefined();
        expect(resetProgress).not.toHaveBeenCalled();
        expect('externalPlayer' in service).toBe(false);
    });

    // C262: « Retélécharger » / « Supprimer du disque » of the season.
    describe('the season on the disk (C262)', () => {
        function diskContainer(count: number) {
            const disk = {
                count: signal(count),
                running: signal(false),
                run: jest.fn().mockResolvedValue(true),
            };
            seasonContainer.set({
                seasonWatchBatchRunning: signal(false),
                downloadPresenter: {
                    presentationVisible: signal(true),
                    eligibleEpisodeCount: signal(0),
                    seasonDisabled: signal(true),
                    batchRunning: signal(false),
                    enqueueSeason: jest.fn(),
                    disk,
                },
            } as unknown as SeasonContainerComponent);
            return disk;
        }

        it('lists both rows in « Télécharger ▾ » while episodes are on the disk', () => {
            diskContainer(2);
            expect(service.downloadSections()[1]?.items).toEqual([
                expect.objectContaining({
                    id: SERIES_MENU_ACTION.SeasonRedownload,
                    labelParams: { count: 2 },
                }),
                expect.objectContaining({
                    id: SERIES_MENU_ACTION.SeasonRemoveFromDisk,
                    labelParams: { count: 2 },
                    tone: 'danger',
                }),
            ]);
        });

        it('has no disk rows without an episode on the disk', () => {
            diskContainer(0);
            expect(service.downloadSections()).toHaveLength(1);
        });

        it.each([
            SERIES_MENU_ACTION.SeasonRedownload,
            SERIES_MENU_ACTION.SeasonRemoveFromDisk,
        ])('hands %s to the season’s disk actions', async (actionId) => {
            const disk = diskContainer(2);
            await service.run(actionId);
            expect(disk.run).toHaveBeenCalledTimes(1);
            expect(disk.run).toHaveBeenCalledWith(actionId);
        });
    });
});
