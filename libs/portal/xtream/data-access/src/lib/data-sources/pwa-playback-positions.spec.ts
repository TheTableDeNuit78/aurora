import { TestBed } from '@angular/core/testing';
import { PlaylistsService } from '@iptvnator/services';
import { observeActivityChanges } from '@iptvnator/services/activity-changes';
import { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import { XtreamApiService } from '../services/xtream-api.service';
import { PwaXtreamDataSource } from './pwa-xtream-data-source';

describe('PwaXtreamDataSource', () => {
    let dataSource: PwaXtreamDataSource;

    beforeEach(() => {
        localStorage.clear();
        TestBed.configureTestingModule({
            providers: [
                PwaXtreamDataSource,
                { provide: XtreamApiService, useValue: {} },
                {
                    provide: PlaylistsService,
                    useValue: {
                        getPlaylistById: jest.fn(() => of(undefined)),
                        transformPlaylistMeta: jest.fn(() => of(null)),
                    },
                },
            ],
        });
        dataSource = TestBed.inject(PwaXtreamDataSource);
    });

    afterEach(() => {
        localStorage.clear();
    });

    describe('playback position batches', () => {
        const storageKey = 'xtream-playback-positions';

        const position = (
            overrides: Partial<PlaybackPositionData> = {}
        ): PlaybackPositionData => ({
            contentXtreamId: 100,
            contentType: 'vod',
            positionSeconds: 42,
            durationSeconds: 5400,
            playlistId: 'playlist-1',
            ...overrides,
        });

        it('retains concurrent single and batch saves across playlists', async () => {
            await Promise.all([
                dataSource.savePlaybackPosition('playlist-1', position()),
                dataSource.savePlaybackPositionsBatch('playlist-1', [
                    position({
                        contentXtreamId: 101,
                        contentType: 'episode',
                        seriesXtreamId: 9,
                    }),
                ]),
                dataSource.savePlaybackPosition(
                    'playlist-2',
                    position({ playlistId: 'playlist-2' })
                ),
            ]);

            expect(
                await dataSource.getAllPlaybackPositions('playlist-1')
            ).toHaveLength(2);
            expect(
                await dataSource.getAllPlaybackPositions('playlist-2')
            ).toHaveLength(1);
            expect(
                await dataSource.getSeriesPlaybackPositions('playlist-1', 9)
            ).toEqual([expect.objectContaining({ contentXtreamId: 101 })]);
            await dataSource.clearPlaybackPosition('playlist-1', 100, 'vod');
            expect(
                await dataSource.getPlaybackPosition('playlist-1', 100, 'vod')
            ).toBeNull();
            expect(
                await dataSource.getRecentPlaybackPositions('playlist-1', 1)
            ).toEqual([expect.objectContaining({ contentXtreamId: 101 })]);
            expect(
                await dataSource.getPlaybackPosition('playlist-2', 100, 'vod')
            ).not.toBeNull();
        });

        it('writes a playback-position batch save as one storage write with upsert semantics', async () => {
            localStorage.setItem(
                storageKey,
                JSON.stringify({
                    'playlist-1': [
                        position({
                            contentXtreamId: 100,
                            contentType: 'episode',
                            positionSeconds: 10,
                            updatedAt: '2026-01-01T00:00:00.000Z',
                        }),
                    ],
                    'playlist-2': [
                        position({
                            playlistId: 'playlist-2',
                            contentXtreamId: 900,
                            updatedAt: '2026-01-01T00:00:00.000Z',
                        }),
                    ],
                })
            );
            const setItemSpy = jest.spyOn(Storage.prototype, 'setItem');

            await dataSource.savePlaybackPositionsBatch('playlist-1', [
                position({
                    contentXtreamId: 100,
                    contentType: 'episode',
                    positionSeconds: 1200,
                }),
                position({
                    contentXtreamId: 101,
                    contentType: 'episode',
                    positionSeconds: 1300,
                }),
            ]);

            expect(setItemSpy).toHaveBeenCalledTimes(1);
            setItemSpy.mockRestore();

            const stored = JSON.parse(localStorage.getItem(storageKey) || '{}');
            const playlistRows = stored['playlist-1'] as PlaybackPositionData[];
            expect(playlistRows).toHaveLength(2);

            const replaced = playlistRows.find(
                (row) => row.contentXtreamId === 100
            );
            const appended = playlistRows.find(
                (row) => row.contentXtreamId === 101
            );
            expect(replaced).toEqual(
                expect.objectContaining({
                    contentType: 'episode',
                    positionSeconds: 1200,
                })
            );
            expect(replaced?.updatedAt).not.toBe('2026-01-01T00:00:00.000Z');
            // The whole batch is stamped with one shared timestamp.
            expect(appended?.updatedAt).toBe(replaced?.updatedAt);
            expect(stored['playlist-2']).toEqual([
                expect.objectContaining({
                    contentXtreamId: 900,
                    updatedAt: '2026-01-01T00:00:00.000Z',
                }),
            ]);
        });

        it('removes only the named rows in a single write on batch clear', async () => {
            localStorage.setItem(
                storageKey,
                JSON.stringify({
                    'playlist-1': [
                        position({
                            contentXtreamId: 100,
                            contentType: 'episode',
                        }),
                        position({
                            contentXtreamId: 101,
                            contentType: 'episode',
                        }),
                        position({ contentXtreamId: 202 }),
                    ],
                    'playlist-2': [
                        position({
                            playlistId: 'playlist-2',
                            contentXtreamId: 100,
                            contentType: 'episode',
                        }),
                    ],
                })
            );
            const setItemSpy = jest.spyOn(Storage.prototype, 'setItem');

            await dataSource.clearPlaybackPositionsBatch('playlist-1', [
                { contentXtreamId: 100, contentType: 'episode' },
                { contentXtreamId: 101, contentType: 'episode' },
            ]);

            expect(setItemSpy).toHaveBeenCalledTimes(1);
            setItemSpy.mockRestore();

            const stored = JSON.parse(localStorage.getItem(storageKey) || '{}');
            expect(stored['playlist-1']).toEqual([
                expect.objectContaining({
                    contentXtreamId: 202,
                    contentType: 'vod',
                }),
            ]);
            // Another playlist's row with the same episode key survives.
            expect(stored['playlist-2']).toEqual([
                expect.objectContaining({
                    contentXtreamId: 100,
                    contentType: 'episode',
                }),
            ]);
        });

        it('skips storage writes for empty batches and missing playlist buckets', async () => {
            const setItemSpy = jest.spyOn(Storage.prototype, 'setItem');

            await dataSource.savePlaybackPositionsBatch('playlist-1', []);
            await dataSource.clearPlaybackPositionsBatch('playlist-1', []);
            await dataSource.clearPlaybackPositionsBatch('playlist-1', [
                { contentXtreamId: 100, contentType: 'vod' },
            ]);

            expect(setItemSpy).not.toHaveBeenCalled();
            setItemSpy.mockRestore();
        });

        // 4.25: the PC's base does the same, once a sheet is kept
        // (`series-episode-renumber.ts`).
        it('goes on where he stopped once a series’ fresh sheet numbers its episodes anew, in an idle moment', async () => {
            const episode = (
                contentXtreamId: number,
                seasonNumber: number,
                episodeNumber: number,
                overrides: Partial<PlaybackPositionData> = {}
            ) =>
                position({
                    contentXtreamId,
                    contentType: 'episode',
                    seriesXtreamId: 9,
                    seasonNumber,
                    episodeNumber,
                    updatedAt: '2026-12-01T20:00:00.000Z',
                    ...overrides,
                });
            const before = [
                episode(501, 1, 1, {
                    activityIdentity: {
                        episode: 501,
                    } as unknown as PlaybackPositionData['activityIdentity'],
                }),
                // Numbered anew twice: the last one watched goes on.
                episode(502, 1, 2),
                episode(402, 1, 2, { updatedAt: '2026-12-02T20:00:00.000Z' }),
                // Begun under its new number, then two of the same number.
                episode(503, 1, 3),
                episode(603, 1, 3),
                episode(504, 1, 4),
                episode(511, 2, 1),
                // Another series, and a film of the same number.
                episode(805, 1, 5, { seriesXtreamId: 8 }),
                position({ contentXtreamId: 501 }),
            ];
            const elsewhere = [
                episode(501, 1, 1, { playlistId: 'playlist-2' }),
            ];
            localStorage.setItem(
                storageKey,
                JSON.stringify({
                    'playlist-1': before,
                    'playlist-2': elsewhere,
                })
            );
            const stored = () =>
                JSON.parse(localStorage.getItem(storageKey) ?? '{}');
            const listed = (
                id: number,
                season: number,
                episode_num: number
            ) => ({
                id: String(id),
                season,
                episode_num,
            });
            const answer = JSON.stringify({
                episodes: {
                    1: [
                        listed(601, 1, 1),
                        listed(602, 1, 2),
                        listed(603, 1, 3),
                        listed(604, 1, 4),
                        listed(614, 1, 4),
                        listed(605, 1, 5),
                    ],
                    2: [listed(611, 2, 1)],
                },
            });
            const idle: (() => void)[] = [];
            Object.assign(globalThis, {
                requestIdleCallback: (run: () => void) => idle.push(run),
            });
            const changed = jest.fn();
            const unheard = observeActivityChanges(changed);
            const setItemSpy = jest.spyOn(Storage.prototype, 'setItem');
            const turn = () => new Promise((resolve) => setTimeout(resolve));
            try {
                const sheet = { playlistId: 'playlist-1', itemId: '9' };
                // A film, an opening of a sheet, its TMDB merge: no answer of
                // a series. Then one that cannot be read, and the fresh one.
                dataSource.keepDetailAnswer({ ...sheet, kind: 'vod', answer });
                dataSource.keepDetailAnswer({ ...sheet, kind: 'series' });
                dataSource.keepDetailAnswer({
                    ...sheet,
                    kind: 'series',
                    merge: answer,
                });
                dataSource.keepDetailAnswer({
                    ...sheet,
                    kind: 'series',
                    answer: '{"episodes":',
                });
                dataSource.keepDetailAnswer({
                    ...sheet,
                    kind: 'series',
                    answer,
                });
                for (let turns = 0; turns < 500 && idle.length < 2; turns++)
                    await turn();
                await turn();
                expect(idle).toHaveLength(2);
                // Never while the sheet is being drawn.
                expect(stored()['playlist-1']).toEqual(before);

                for (const run of idle) run();
                await turn();

                const now: Record<number, number> = { 0: 601, 2: 602, 6: 611 };
                expect(stored()).toEqual({
                    // Each at its date and its place.
                    'playlist-1': before.map((was, index) =>
                        index in now
                            ? {
                                  ...was,
                                  contentXtreamId: now[index],
                                  activityIdentity: undefined,
                              }
                            : was
                    ),
                    'playlist-2': elsewhere,
                });
                expect(setItemSpy).toHaveBeenCalledTimes(1);
                expect(changed).toHaveBeenCalledTimes(1);
            } finally {
                setItemSpy.mockRestore();
                unheard();
                Reflect.deleteProperty(globalThis, 'requestIdleCallback');
            }

            // « Marquer non vu » names the new number: it left the old one,
            // and the episode was watched again at the next opening.
            await dataSource.clearPlaybackPosition(
                'playlist-1',
                601,
                'episode'
            );
            expect(
                await dataSource.getSeriesPlaybackPositions('playlist-1', 9)
            ).not.toContainEqual(
                expect.objectContaining({ seasonNumber: 1, episodeNumber: 1 })
            );
        });
    });
});
