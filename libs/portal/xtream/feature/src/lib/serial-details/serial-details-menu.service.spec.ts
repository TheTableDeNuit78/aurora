import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import type { SeriesQuickStartAction } from '@iptvnator/portal/shared/util';
import {
    XTREAM_DATA_SOURCE,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import {
    VideoPlayer,
    type PlaybackPositionData,
} from '@iptvnator/shared/interfaces';
import {
    SERIES_MENU_ACTION,
    type SeasonContainerComponent,
} from '@iptvnator/ui/components';
import { SerialDetailsMenuService } from './serial-details-menu.service';
import {
    CONNECTION_KEY,
    prepareSourceConnection,
} from '@iptvnator/services/source-sync/connection';

function quickStart(
    overrides: Partial<SeriesQuickStartAction> = {}
): SeriesQuickStartAction {
    return {
        kind: 'play-next',
        labelKey: 'XTREAM.PLAY_NEXT',
        episodeLabel: 'S01E02',
        icon: 'play_arrow',
        episode: { id: '1002', season: 1, episode_num: 2, title: 'Two' },
        position: null,
        disabled: false,
        ...overrides,
    } as SeriesQuickStartAction;
}

/** A season container whose watched rows are shown and that holds none of them back itself. */
function watchableContainer(): SeasonContainerComponent {
    return {
        seasonWatchBatchRunning: signal(false),
        watchPresenter: {
            seasonWatchToggleVisible: signal(true),
            selectedSeasonFullyWatched: signal(false),
            seasonWatchEligibleCount: signal(2),
            seriesMenuVisible: signal(true),
            seriesFullyWatched: signal(false),
            seriesWatchEligibleCount: signal(3),
            seriesCountKnown: signal(true),
            seriesActionDisabled: signal(false),
        },
        downloadPresenter: {
            presentationVisible: signal(false),
            eligibleEpisodeCount: signal(0),
            seasonDisabled: signal(true),
            batchRunning: signal(false),
        },
    } as unknown as SeasonContainerComponent;
}

describe('SerialDetailsMenuService', () => {
    const quickStartSignal = signal<SeriesQuickStartAction | null>(null);
    const recentItemsSignal = signal<{ type: string; xtream_id: number }[]>([]);
    const episodePositionsSignal = signal(
        new Map<number, PlaybackPositionData>()
    );
    const episodesSignal = signal<Record<string, unknown[]>>({});
    const seasonContainer = signal<SeasonContainerComponent | undefined>(
        undefined
    );
    const startPending = signal(false);
    const categoriesSignal = signal<unknown[]>([]);
    const categoryIdSignal = signal('');
    const openEpisodeExternally = jest.fn().mockResolvedValue(undefined);
    const openSnackBar = jest.fn();
    let pageToken: string;
    let service: SerialDetailsMenuService;

    beforeEach(() => {
        quickStartSignal.set(quickStart());
        recentItemsSignal.set([]);
        episodePositionsSignal.set(new Map());
        episodesSignal.set({});
        seasonContainer.set(undefined);
        startPending.set(false);
        categoriesSignal.set([]);
        categoryIdSignal.set('');
        pageToken = 'xtream-1:103#1.0';
        openEpisodeExternally.mockClear();
        openSnackBar.mockClear();
        TestBed.configureTestingModule({
            providers: [
                SerialDetailsMenuService,
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ id: 'xtream-1' }),
                        loadRecentItems: jest.fn(),
                        serialCategories: categoriesSignal,
                        recentItems: recentItemsSignal,
                        constructEpisodeStreamUrl: () =>
                            'http://xtream.example/episode.mp4',
                    },
                },
                {
                    provide: XTREAM_DATA_SOURCE,
                    useValue: {
                        removeRecentItem: jest.fn(),
                        supportsPortableHistory: jest
                            .fn()
                            .mockResolvedValue(false),
                        getContentByXtreamId: jest
                            .fn()
                            .mockResolvedValue({ id: 9001 }),
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsManagedExternalPlayers: true },
                },
                {
                    provide: SettingsStore,
                    useValue: { player: signal(VideoPlayer.MPV) },
                },
                { provide: Router, useValue: { navigate: jest.fn() } },
                { provide: MatSnackBar, useValue: { open: openSnackBar } },
                {
                    provide: TranslateService,
                    useValue: { instant: (key: string) => key },
                },
            ],
        });
        service = TestBed.inject(SerialDetailsMenuService);
        service.bind({
            selectedItem: computed(
                () =>
                    ({
                        series_id: 103,
                        info: {},
                        episodes: episodesSignal(),
                    }) as never
            ),
            quickStart: quickStartSignal,
            seasonContainer,
            categoryId: categoryIdSignal,
            episodePositions: episodePositionsSignal,
            playbackActive: signal(false),
            startPending,
            resetProgress: jest.fn(),
            pageToken: () => pageToken,
            openEpisodeExternally,
        });
    });

    function rowIds(): string[] {
        return service
            .sections()
            .flatMap((section) => section.items)
            .map((item) => item.id);
    }

    function row(id: string) {
        return service
            .sections()
            .flatMap((section) => section.items)
            .find((item) => item.id === id);
    }

    it('moves the season download out of the « ⋯ » into « Télécharger ▾ »', async () => {
        expect(service.downloadSections()).toEqual([]);
        const container = watchableContainer();
        const enqueueSeason = jest.fn().mockResolvedValue(undefined);
        Object.assign(container.downloadPresenter, {
            presentationVisible: signal(true),
            eligibleEpisodeCount: signal(4),
            seasonDisabled: signal(false),
            enqueueSeason,
        });
        seasonContainer.set(container);

        expect(rowIds()).not.toContain(SERIES_MENU_ACTION.DownloadSeason);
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

    it('offers the next episode to the clipboard, never to an external player', () => {
        // 3R-LECTEURS-HTML5-SEUL-F5: HTML5 only, even with the manager
        // available and an episode to start.
        expect(rowIds()).toContain(SERIES_MENU_ACTION.CopyUrl);
        expect(rowIds()).not.toContain(SERIES_MENU_ACTION.ExternalPlayer);
    });

    // C262: « Retélécharger » / « Supprimer du disque » of the season.
    describe('the season on the disk (C262)', () => {
        function diskContainer(count: number) {
            const container = watchableContainer();
            const disk = {
                count: signal(count),
                running: signal(false),
                run: jest.fn().mockResolvedValue(true),
            };
            Object.assign(container.downloadPresenter, {
                presentationVisible: signal(true),
                eligibleEpisodeCount: signal(0),
                seasonDisabled: signal(true),
                disk,
            });
            seasonContainer.set(container);
            return disk;
        }

        it('lists both rows in « Télécharger ▾ » while episodes are on the disk', () => {
            const disk = diskContainer(3);
            const [, rows] = service.downloadSections();
            expect(rows.items).toEqual([
                expect.objectContaining({
                    id: SERIES_MENU_ACTION.SeasonRedownload,
                    labelParams: { count: 3 },
                    disabled: false,
                }),
                expect.objectContaining({
                    id: SERIES_MENU_ACTION.SeasonRemoveFromDisk,
                    labelParams: { count: 3 },
                    tone: 'danger',
                    disabled: false,
                }),
            ]);
            disk.running.set(true);
            expect(
                service
                    .downloadSections()[1]
                    .items.every((item) => item.disabled)
            ).toBe(true);
            // Not in the « ⋯ ».
            expect(rowIds()).not.toContain(SERIES_MENU_ACTION.SeasonRedownload);
        });

        it('has no disk rows without an episode on the disk', () => {
            diskContainer(0);
            expect(service.downloadSections()).toHaveLength(1);
        });

        it.each([
            SERIES_MENU_ACTION.SeasonRedownload,
            SERIES_MENU_ACTION.SeasonRemoveFromDisk,
        ])('hands %s to the season’s disk actions', async (actionId) => {
            const disk = diskContainer(3);
            await service.run(actionId);
            expect(disk.run).toHaveBeenCalledTimes(1);
            expect(disk.run).toHaveBeenCalledWith(actionId);
        });
    });

    describe('« Show in category »', () => {
        it('names the route category from the stored rows, which carry `id` and `name`', async () => {
            // The shape both data sources store (`XtreamCategoryFromDb`): on
            // the desktop `id` is the row a title's `category_id` points to.
            categoriesSignal.set([
                { id: 6, name: 'EN - Drama', xtream_id: 60 },
                { id: 7, name: 'FR - Séries', xtream_id: 70 },
            ]);
            categoryIdSignal.set('7');

            expect(row(SERIES_MENU_ACTION.ShowInCategory)).toEqual(
                expect.objectContaining({ hint: 'FR - Séries' })
            );
            await service.run(SERIES_MENU_ACTION.ShowInCategory);
            expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith([
                '/workspace/xtreams',
                'xtream-1',
                'series',
                '7',
            ]);
        });

        it('still names a category in the provider shape, `category_id` and `category_name`', () => {
            categoriesSignal.set([
                { category_id: '7', category_name: 'FR - Séries' },
            ]);
            categoryIdSignal.set('7');

            expect(row(SERIES_MENU_ACTION.ShowInCategory)?.hint).toBe(
                'FR - Séries'
            );
        });

        it('is not offered for a category the list does not hold, a hidden one', () => {
            categoriesSignal.set([
                { id: 6, name: 'EN - Drama', xtream_id: 60 },
            ]);
            categoryIdSignal.set('7');

            expect(rowIds()).not.toContain(SERIES_MENU_ACTION.ShowInCategory);
        });

        // D1202: the same name tells the hero a title's language.
        it('hands the category name on, in either shape, or null', () => {
            categoriesSignal.set([
                { id: 7, name: 'SÉRIES | QC', xtream_id: 70 },
            ]);
            categoryIdSignal.set('7');
            expect(service.categoryName()).toBe('SÉRIES | QC');

            categoriesSignal.set([
                { category_id: '7', category_name: 'EU | GERMANY SERIES' },
            ]);
            expect(service.categoryName()).toBe('EU | GERMANY SERIES');

            categoriesSignal.set([]);
            expect(service.categoryName()).toBeNull();
            categoryIdSignal.set('');
            expect(service.categoryName()).toBeNull();
        });
    });

    it('offers no episode rows once the series is completed', async () => {
        // The completed quick start still names the last episode, but it
        // is a label, not something to launch or copy.
        quickStartSignal.set(quickStart({ kind: 'completed', disabled: true }));

        expect(rowIds()).not.toContain(SERIES_MENU_ACTION.ExternalPlayer);
        expect(rowIds()).not.toContain(SERIES_MENU_ACTION.CopyUrl);

        await service.run(SERIES_MENU_ACTION.ExternalPlayer);
        expect(openEpisodeExternally).not.toHaveBeenCalled();
    });

    it('holds the series-watched row while a forced launch has not settled', () => {
        const id = SERIES_MENU_ACTION.SeriesWatched;
        seasonContainer.set(watchableContainer());
        expect(row(id)?.disabled).toBe(false);

        // The launching episode has no session yet: a bulk watched action
        // would include it, and another launch would open beside it.
        startPending.set(true);
        expect(row(id)?.disabled).toBe(true);
    });

    // H26 4-5 (Hugo, 26 Nov 2026 at 23:48: « mettre vu ou autre les trucs
    // vraiment utiles »): « ✓ Saison vue » left the « ⋯ » for its own
    // button in the row; it still waits for a forced launch to settle.
    it('gives the season toggle its own button, held while a forced launch has not settled', () => {
        seasonContainer.set(watchableContainer());

        expect(rowIds()).not.toContain(SERIES_MENU_ACTION.SeasonWatched);
        expect(service.seasonWatched()).toEqual({
            id: SERIES_MENU_ACTION.SeasonWatched,
            active: false,
            disabled: false,
            hintKey: 'XTREAM.MARK_SEASON_WATCHED',
            hintParams: { count: 2 },
        });

        startPending.set(true);
        expect(service.seasonWatched()?.disabled).toBe(true);
    });

    describe('a failed external launch', () => {
        let warn: jest.SpyInstance;

        beforeEach(() => {
            warn = jest
                .spyOn(console, 'warn')
                .mockImplementation(() => undefined);
        });

        afterEach(() => warn.mockRestore());

        it('is reported on the visit that asked for it', async () => {
            openEpisodeExternally.mockRejectedValueOnce(
                new Error('spawn failed')
            );

            await service.run(SERIES_MENU_ACTION.ExternalPlayer);

            expect(openEpisodeExternally).toHaveBeenCalledWith(
                expect.objectContaining({ id: '1002' }),
                'mpv'
            );
            expect(openSnackBar).toHaveBeenCalledWith(
                'PORTALS.PLAYBACK_ERROR',
                undefined,
                { duration: 3000 }
            );
        });

        it('stays quiet once the page shows another visit', async () => {
            openEpisodeExternally.mockImplementationOnce(async () => {
                // The viewer left the series and came back while the
                // launch ran: same series, a new page token.
                pageToken = 'xtream-1:103#1.2';
                throw new Error('spawn failed');
            });

            await service.run(SERIES_MENU_ACTION.ExternalPlayer);

            expect(openEpisodeExternally).toHaveBeenCalledTimes(1);
            expect(openSnackBar).not.toHaveBeenCalled();
        });
    });

    describe('Hide from Continue Watching', () => {
        const watched = (
            contentXtreamId: number,
            updatedAt = '2026-10-04T08:00:00Z'
        ): [number, PlaybackPositionData] => [
            contentXtreamId,
            {
                contentXtreamId,
                contentType: 'episode',
                seriesXtreamId: 103,
                // Stopped during the credits: 55 s left.
                positionSeconds: 1887,
                durationSeconds: 1942,
                updatedAt,
            },
        ];
        const episode = (id: number, episodeNum: number) => ({
            id: String(id),
            season: 1,
            episode_num: episodeNum,
            title: `Episode ${episodeNum}`,
        });

        beforeEach(() => {
            recentItemsSignal.set([{ type: 'series', xtream_id: 103 }]);
            episodesSignal.set({
                '1': [episode(1001, 1), episode(1002, 2), episode(1003, 3)],
            });
        });

        it('removes only the typed series when hiding it from Continue Watching', async () => {
            await service.run(SERIES_MENU_ACTION.HideFromContinueWatching);

            expect(
                TestBed.inject(XTREAM_DATA_SOURCE).getContentByXtreamId
            ).toHaveBeenCalledWith(103, 'xtream-1', 'series');
            expect(
                TestBed.inject(XTREAM_DATA_SOURCE).removeRecentItem
            ).toHaveBeenCalledWith(
                { id: 9001, type: 'series', providerId: 103 },
                'xtream-1'
            );
        });

        it.each([undefined, false, true])(
            'hides a received series without a native row only with portable history (%s)',
            async (portable) => {
                const data = TestBed.inject(XTREAM_DATA_SOURCE);
                jest.mocked(data.getContentByXtreamId).mockResolvedValue(null);
                if (portable === undefined)
                    data.supportsPortableHistory = undefined;
                else
                    jest.mocked(
                        data.supportsPortableHistory!
                    ).mockResolvedValue(portable);
                jest.mocked(
                    TestBed.inject(XtreamStore).loadRecentItems
                ).mockClear();
                episodePositionsSignal.set(new Map([watched(1001)]));
                expect(rowIds()).toContain(
                    SERIES_MENU_ACTION.HideFromContinueWatching
                );
                await service.run(SERIES_MENU_ACTION.HideFromContinueWatching);
                expect(data.removeRecentItem).toHaveBeenCalledTimes(
                    portable ? 1 : 0
                );
                if (portable)
                    expect(data.removeRecentItem).toHaveBeenCalledWith(
                        { id: 103, providerId: 103, type: 'series' },
                        'xtream-1'
                    );
                expect(
                    TestBed.inject(XtreamStore).loadRecentItems
                ).toHaveBeenCalledTimes(portable ? 1 : 0);
                expect(openSnackBar).toHaveBeenCalledTimes(portable ? 1 : 0);
            }
        );

        it('does not hide a replacement source after an asynchronous lookup', async () => {
            const saved = localStorage.getItem(CONNECTION_KEY);
            const epochKey =
                'iptvnator-server:synthetic-instance:history-source-epoch:xtream-1';
            const savedEpoch = localStorage.getItem(epochKey);
            try {
                localStorage.setItem(
                    CONNECTION_KEY,
                    JSON.stringify({
                        apiUrl: 'https://history.example/api',
                        instanceId: 'synthetic-instance',
                    })
                );
                await prepareSourceConnection();
                const data = TestBed.inject(XTREAM_DATA_SOURCE);
                let complete!: (value: null) => void;
                jest.mocked(data.getContentByXtreamId).mockReturnValue(
                    new Promise<null>((resolve) => {
                        complete = resolve;
                    })
                );
                jest.mocked(data.supportsPortableHistory!).mockResolvedValue(
                    true
                );
                const action = service.run(
                    SERIES_MENU_ACTION.HideFromContinueWatching
                );
                localStorage.setItem(epochKey, 'synthetic-replacement');
                complete(null);
                await action;
                expect(data.removeRecentItem).not.toHaveBeenCalled();
                expect(openSnackBar).not.toHaveBeenCalled();
            } finally {
                if (saved == null) localStorage.removeItem(CONNECTION_KEY);
                else localStorage.setItem(CONNECTION_KEY, saved);
                if (savedEpoch == null) localStorage.removeItem(epochKey);
                else localStorage.setItem(epochKey, savedEpoch);
                await prepareSourceConnection();
            }
        });

        it('is offered once an episode is finished while the next one remains, as the rail lists the series with it', () => {
            episodePositionsSignal.set(new Map([watched(1001)]));

            expect(rowIds()).toContain(
                SERIES_MENU_ACTION.HideFromContinueWatching
            );
        });

        it('is not offered once every episode is watched, as the rail no longer lists the series', () => {
            episodePositionsSignal.set(
                new Map([watched(1001), watched(1002), watched(1003)])
            );
            quickStartSignal.set(
                quickStart({ kind: 'completed', disabled: true })
            );

            expect(rowIds()).not.toContain(
                SERIES_MENU_ACTION.HideFromContinueWatching
            );
        });

        it('is not offered once the run is watched, even with an extra watched after it', () => {
            const extra = (id: number, episodeNum: number) => ({
                ...episode(id, episodeNum),
                season: 0,
            });
            episodesSignal.set({
                '0': [extra(1090, 1), extra(1091, 2)],
                '1': [episode(1001, 1), episode(1002, 2), episode(1003, 3)],
            });
            episodePositionsSignal.set(
                new Map([
                    watched(1001),
                    watched(1002),
                    watched(1003),
                    watched(1090, '2026-10-05T08:00:00Z'),
                ])
            );

            expect(rowIds()).not.toContain(
                SERIES_MENU_ACTION.HideFromContinueWatching
            );
        });

        it('is not offered once the last episode is watched, though the page still offers one skipped before it', () => {
            episodePositionsSignal.set(
                new Map([
                    watched(1001, '2026-10-03T08:00:00Z'),
                    watched(1003, '2026-10-04T08:00:00Z'),
                ])
            );
            // Quick start names episode 2, the one skipped.
            quickStartSignal.set(quickStart({ kind: 'play-next' }));

            expect(rowIds()).not.toContain(
                SERIES_MENU_ACTION.HideFromContinueWatching
            );
            expect(rowIds()).toContain(SERIES_MENU_ACTION.CopyUrl);
        });
    });
});
