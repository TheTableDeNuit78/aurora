import { computed, signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import type { SeriesQuickStartAction } from '@iptvnator/portal/shared/util';
import {
    XTREAM_DATA_SOURCE,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import {
    SERIES_MENU_ACTION,
    type SeasonContainerComponent,
} from '@iptvnator/ui/components';
import { MiniPlayerService } from '@iptvnator/ui/playback';
import { AccountFullCheckService } from '../account-full/account-full-check.service';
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
    const categoriesSignal = signal<unknown[]>([]);
    const categoryIdSignal = signal('');
    const openSnackBar = jest.fn();
    const beforeStart = jest.fn().mockReturnValue(true);
    let service: SerialDetailsMenuService;

    beforeEach(() => {
        quickStartSignal.set(quickStart());
        recentItemsSignal.set([]);
        episodePositionsSignal.set(new Map());
        episodesSignal.set({});
        seasonContainer.set(undefined);
        categoriesSignal.set([]);
        categoryIdSignal.set('');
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
                        getContentByXtreamId: jest
                            .fn()
                            .mockResolvedValue({ id: 9001 }),
                    },
                },
                { provide: Router, useValue: { navigate: jest.fn() } },
                { provide: MatSnackBar, useValue: { open: openSnackBar } },
                { provide: AccountFullCheckService, useValue: { beforeStart } },
                { provide: MiniPlayerService, useValue: { close: jest.fn() } },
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
                        info: { name: 'La Série' },
                        episodes: episodesSignal(),
                    }) as never
            ),
            quickStart: quickStartSignal,
            seasonContainer,
            categoryId: categoryIdSignal,
            episodePositions: episodePositionsSignal,
            playbackActive: signal(false),
            resetProgress: jest.fn(),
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

    it('says the season’s size and hands over the whole series (ideas 133 and 141)', async () => {
        const container = watchableContainer();
        const start = jest.fn().mockResolvedValue(undefined);
        Object.assign(container.downloadPresenter, {
            presentationVisible: signal(true),
            menuExtras: signal({
                downloadSize: 'about 12 GB',
                series: {
                    count: 62,
                    size: 'about 70 GB',
                    disabled: false,
                    busy: false,
                },
            }),
            series: { start },
        });
        seasonContainer.set(container);

        expect(
            service
                .downloadSections()[0]
                .items.map(({ id, hint }) => [id, hint])
        ).toEqual([
            [SERIES_MENU_ACTION.DownloadSeason, 'about 12 GB'],
            [SERIES_MENU_ACTION.DownloadSeries, 'about 70 GB'],
        ]);
        await service.run(SERIES_MENU_ACTION.DownloadSeries);
        expect(start).toHaveBeenCalledTimes(1);
    });

    it('offers the next episode to the clipboard, never to an external player', () => {
        // 3R-LECTEURS-HTML5-SEUL-F5: HTML5 only, even with the manager
        // available and an episode to start.
        expect(rowIds()).toContain(SERIES_MENU_ACTION.CopyUrl);
        expect(rowIds()).not.toContain('external-player');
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

    it('offers no episode rows once the series is completed', () => {
        // The completed quick start still names the last episode, but it
        // is a label, not something to copy.
        quickStartSignal.set(quickStart({ kind: 'completed', disabled: true }));

        expect(rowIds()).not.toContain('external-player');
        expect(rowIds()).not.toContain(SERIES_MENU_ACTION.CopyUrl);
    });

    it('holds the series-watched row only while the season container holds it', () => {
        // 3R-LECTEURS-HTML5-SEUL-F5: no forced MPV/VLC launch any more
        // whose missing session a bulk watched action would include.
        const id = SERIES_MENU_ACTION.SeriesWatched;
        const container = watchableContainer();
        seasonContainer.set(container);
        expect(row(id)?.disabled).toBe(false);

        (
            container.watchPresenter
                .seriesActionDisabled as WritableSignal<boolean>
        ).set(true);
        expect(row(id)?.disabled).toBe(true);
    });

    // H26 4-5 (Hugo, 26 Nov 2026 at 23:48: « mettre vu ou autre les trucs
    // vraiment utiles »): « ✓ Saison vue » left the « ⋯ » for its own
    // button in the row; it waits while a season batch runs.
    it('gives the season toggle its own button, held while a season batch runs', () => {
        const running = signal(false);
        seasonContainer.set({
            ...watchableContainer(),
            seasonWatchBatchRunning: running,
        } as unknown as SeasonContainerComponent);

        expect(rowIds()).not.toContain(SERIES_MENU_ACTION.SeasonWatched);
        expect(service.seasonWatched()).toEqual({
            id: SERIES_MENU_ACTION.SeasonWatched,
            active: false,
            disabled: false,
            hintKey: 'XTREAM.MARK_SEASON_WATCHED',
            hintParams: { count: 2 },
        });

        running.set(true);
        expect(service.seasonWatched()?.disabled).toBe(true);
    });

    it('hands the episode « Lire » plays to the phone’s other player, from where it was left (Hugo, 29 Dec 2026)', async () => {
        const app = globalThis as { AuroraPhone?: unknown };
        const tell = jest.fn();
        app.AuroraPhone = { tell };
        const address = 'http://xtream.example/episode.mp4';
        try {
            await expect(service.openInOtherPlayer()).resolves.toBe(true);
            quickStartSignal.set(
                quickStart({
                    kind: 'resume',
                    position: {
                        contentXtreamId: 1002,
                        contentType: 'episode',
                        positionSeconds: 640,
                        durationSeconds: 2600,
                    },
                })
            );
            await service.openInOtherPlayer();
            // The series is watched to its end: nothing to hand over.
            quickStartSignal.set(quickStart({ disabled: true }));
            await expect(service.openInOtherPlayer()).resolves.toBe(false);
        } finally {
            delete app.AuroraPhone;
        }
        const film = expect.any(String);
        expect(tell.mock.calls).toEqual([
            ['openExternal', address, 'La Série S01E02', 0, film],
            ['openExternal', address, 'La Série S01E02', 640, film],
        ]);
        // What VLC's closing brings back: the episode's place, the series seen.
        expect(JSON.parse(tell.mock.calls[1][4])).toEqual({
            url: address,
            content: {
                playlistId: 'xtream-1',
                contentXtreamId: 1002,
                contentType: 'episode',
                seriesXtreamId: 103,
                seasonNumber: 1,
                episodeNumber: 2,
            },
            startSeconds: 640,
            durationSeconds: 2600,
            handedAt: expect.any(Number),
            seen: {
                playedContent: expect.objectContaining({ title: 'La Série' }),
            },
        });
    });

    it('starts nothing for the old MPV/VLC action', async () => {
        // 3R-LECTEURS-HTML5-SEUL-F5: the row is gone, and so is its action.
        await service.run('external-player');

        expect(openSnackBar).not.toHaveBeenCalled();
        expect(TestBed.inject(Router).navigate).not.toHaveBeenCalled();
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

        // 3R-COLLECTION-ECRITURE-RATEE-MUETTE-F6
        it('never says a series left Continue Watching when the removal is refused', async () => {
            jest.mocked(
                TestBed.inject(XTREAM_DATA_SOURCE).removeRecentItem
            ).mockRejectedValueOnce(new Error('SQLite write failed'));

            await service.run(SERIES_MENU_ACTION.HideFromContinueWatching);

            expect(openSnackBar.mock.calls.map(([words]) => words)).toEqual([
                'WORKSPACE.DASHBOARD.ACTION_FAILED',
            ]);
        });

        it.each([true, false])(
            'hides a series without a catalog row only without SQLite, as on the phone (sqlite=%s)',
            async (sqlite) => {
                const data = TestBed.inject(XTREAM_DATA_SOURCE);
                jest.mocked(data.getContentByXtreamId).mockResolvedValue(null);
                jest.spyOn(
                    TestBed.inject(RuntimeCapabilitiesService),
                    'supportsXtreamSqliteDataSource',
                    'get'
                ).mockReturnValue(sqlite);
                jest.mocked(
                    TestBed.inject(XtreamStore).loadRecentItems
                ).mockClear();
                episodePositionsSignal.set(new Map([watched(1001)]));
                expect(rowIds()).toContain(
                    SERIES_MENU_ACTION.HideFromContinueWatching
                );
                await service.run(SERIES_MENU_ACTION.HideFromContinueWatching);
                expect(data.removeRecentItem).toHaveBeenCalledTimes(
                    sqlite ? 0 : 1
                );
                if (!sqlite)
                    expect(data.removeRecentItem).toHaveBeenCalledWith(
                        { id: 103, providerId: 103, type: 'series' },
                        'xtream-1'
                    );
                expect(
                    TestBed.inject(XtreamStore).loadRecentItems
                ).toHaveBeenCalledTimes(sqlite ? 0 : 1);
                expect(openSnackBar).toHaveBeenCalledTimes(sqlite ? 0 : 1);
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
