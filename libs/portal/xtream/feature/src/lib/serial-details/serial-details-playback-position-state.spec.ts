import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { getSeriesQuickStartAction } from '@iptvnator/portal/shared/util';
import { SerialDetailsPlaybackPositionState } from './serial-details-playback-position-state';
import type { XtreamSerieDetailsView } from './serial-details-playback.service';

function episode(id: string, season: number, episodeNum: number) {
    return {
        id,
        season,
        episode_num: episodeNum,
        title: `Episode ${episodeNum}`,
    };
}

function seriesView(): XtreamSerieDetailsView {
    return {
        series_id: 103,
        info: {},
        episodes: {
            '1': [episode('1001', 1, 1), episode('1002', 1, 2)],
            '2': [episode('2001', 2, 1)],
        },
    } as unknown as XtreamSerieDetailsView;
}

function position(
    contentXtreamId: number,
    overrides: Partial<PlaybackPositionData> = {}
): PlaybackPositionData {
    return {
        contentXtreamId,
        contentType: 'episode',
        seriesXtreamId: 103,
        seasonNumber: 1,
        episodeNumber: 1,
        positionSeconds: 60,
        durationSeconds: 1200,
        playlistId: 'xtream-1',
        updatedAt: '2026-05-10T12:00:00.000Z',
        ...overrides,
    } as PlaybackPositionData;
}

const target = {
    seriesXtreamId: 103,
    contentXtreamId: 2001,
    seasonNumber: 2,
    episodeNumber: 1,
};

// Idea 126: the series was put back under another number, its episodes too.
describe('the positions of a series found again', () => {
    const load = async (rows: PlaybackPositionData[]) => {
        const state = new SerialDetailsPlaybackPositionState(seriesView);
        await state.load('xtream-1', 103, async () => rows);
        return state;
    };
    const shown = (state: SerialDetailsPlaybackPositionState) =>
        [...state.positions()].map(([id, row]) => [
            id,
            row.contentXtreamId,
            row.positionSeconds,
        ]);

    it('show on the episode of the same season and number, and are taken out there', async () => {
        const state = await load([
            position(901, { positionSeconds: 90 }),
            position(902, { episodeNumber: 2 }),
            // Begun again under its new number since: that one stays.
            position(1002, { episodeNumber: 2, positionSeconds: 20 }),
            position(903, { seasonNumber: 2, positionSeconds: 30 }),
            position(909, { episodeNumber: 9 }),
        ]);
        expect(shown(state)).toEqual(
            expect.arrayContaining([
                [1001, 1001, 90],
                [1002, 1002, 20],
                [2001, 2001, 30],
            ])
        );
        expect(state.positions().has(901)).toBe(false);

        // « Vu » taken off: it must not come back from its old number.
        state.remove(1001);
        expect(state.positions().has(1001)).toBe(false);
        state.update(position(2001, { seasonNumber: 2, positionSeconds: 31 }));
        expect(state.positions().get(2001)?.positionSeconds).toBe(31);
    });

    it('stay as they are when each has its episode, or when they are another series’', async () => {
        const rows = [position(1001), position(2001, { seasonNumber: 2 })];
        const same = await load(rows);
        const first = same.positions();
        expect(shown(same).map(([id]) => id)).toEqual([1001, 2001]);
        expect(same.positions()).toBe(first);

        const other = await load([position(901, { seriesXtreamId: 104 })]);
        expect([...other.positions().keys()]).toEqual([901]);
    });
});

describe('SerialDetailsPlaybackPositionState', () => {
    let state: SerialDetailsPlaybackPositionState;

    beforeEach(() => {
        state = new SerialDetailsPlaybackPositionState();
    });

    async function loadPositions(
        positions: PlaybackPositionData[] = [position(2001)]
    ): Promise<void> {
        await state.load('xtream-1', 103, () => Promise.resolve(positions));
    }

    describe('load', () => {
        it('keeps only the latest concurrent load result', async () => {
            let resolveFirst!: (value: PlaybackPositionData[]) => void;
            const first = state.load(
                'xtream-1',
                103,
                () =>
                    new Promise<PlaybackPositionData[]>((resolve) => {
                        resolveFirst = resolve;
                    })
            );
            await loadPositions([position(2001, { positionSeconds: 84 })]);

            resolveFirst([position(1001, { positionSeconds: 5 })]);
            await first;

            expect(state.positions().get(2001)?.positionSeconds).toBe(84);
            expect(state.positions().has(1001)).toBe(false);
        });

        // 5-FICHE-SERIE-PROGRESSION-DES-LA-1RE-IMAGE-F4: a series begun
        // opened as never watched, then again on its own season.
        it('shows at once the rows already known, as the series opens only; the read keeps the last word', async () => {
            const known = [position(1001), position(1002)];
            state = new SerialDetailsPlaybackPositionState(
                undefined,
                (playlistId, seriesId) =>
                    playlistId === 'xtream-1' && seriesId === 103
                        ? known
                        : undefined
            );
            const reading = (rows: Promise<PlaybackPositionData[]>) =>
                state.load('xtream-1', 103, () => rows);

            const first = reading(Promise.resolve([{ ...known[0] }]));
            expect([...state.positions().values()]).toEqual(known);
            // A start asked for waits for the read.
            expect(state.answered()).toBe(false);
            expect(state.isLoaded('xtream-1', 103)).toBe(false);
            await first;
            expect([...state.positions().keys()]).toEqual([1001]);
            expect(state.answered()).toBe(true);
            expect(state.isLoaded('xtream-1', 103)).toBe(true);

            // Read again while open: what was known is older than the page,
            // and the very same rows wake nothing.
            const shown = state.positions();
            const second = reading(Promise.resolve([{ ...known[0] }]));
            expect(state.positions()).toBe(shown);
            expect(state.answered()).toBe(true);
            await second;
            expect(state.positions()).toBe(shown);
            await reading(
                Promise.resolve([{ ...known[0], positionSeconds: 61 }])
            );
            expect(state.positions().get(1001)?.positionSeconds).toBe(61);

            // The next series starts from its own; a failed read leaves them.
            state.reset();
            expect(state.positions().size).toBe(0);
            expect(state.answered()).toBe(false);
            const warnSpy = jest
                .spyOn(console, 'warn')
                .mockImplementation(() => undefined);
            await reading(Promise.reject(new Error('storage unavailable')));
            warnSpy.mockRestore();
            expect([...state.positions().values()]).toEqual(known);
            expect(state.answered()).toBe(true);
            expect(state.isLoaded('xtream-1', 103)).toBe(false);
        });
    });

    describe('bulk mutators', () => {
        it('dates the rows the page writes, so the episode just played ranks newest', async () => {
            jest.useFakeTimers({ now: new Date('2026-10-04T09:00:00.000Z') });
            try {
                // Stored rows carry the store's time; a player tick, an
                // external-player update and a toggle do not.
                await loadPositions([
                    position(1001, {
                        positionSeconds: 600,
                        updatedAt: '2026-10-03 08:00:00',
                    }),
                ]);
                const tick = position(1002, { positionSeconds: 600 });
                delete tick.updatedAt;

                state.update(tick);

                expect(state.positions().get(1002)?.updatedAt).toBe(
                    '2026-10-04T09:00:00.000Z'
                );
                // The series page resumes the episode just played, not the
                // one stored yesterday.
                expect(
                    getSeriesQuickStartAction({
                        seasons: seriesView().episodes,
                        playbackPositions: state.positions(),
                    })
                ).toMatchObject({ kind: 'resume', episode: { id: '1002' } });

                state.updateMany([{ ...tick, contentXtreamId: 2001 }]);
                expect(state.positions().get(2001)?.updatedAt).toBe(
                    '2026-10-04T09:00:00.000Z'
                );
                // The caller's row is not modified, and a dated row keeps its date.
                expect(tick.updatedAt).toBeUndefined();
                state.update(
                    position(1001, { updatedAt: '2026-10-05 07:00:00' })
                );
                expect(state.positions().get(1001)?.updatedAt).toBe(
                    '2026-10-05 07:00:00'
                );
            } finally {
                jest.useRealTimers();
            }
        });

        it('updates many positions with a single map replacement', async () => {
            await loadPositions([position(1001)]);
            const before = state.positions();

            state.updateMany([
                position(1002, { episodeNumber: 2 }),
                position(2001, { seasonNumber: 2 }),
            ]);

            expect(state.positions()).not.toBe(before);
            expect(state.positions().size).toBe(3);
            expect(state.positions().get(1002)?.episodeNumber).toBe(2);

            state.updateMany([]);
            expect(state.positions().size).toBe(3);
        });

        it('removes many positions and keeps the rest', async () => {
            await loadPositions([
                position(1001),
                position(1002),
                position(2001),
            ]);

            state.removeMany([1001, 2001]);

            expect(state.positions().size).toBe(1);
            expect(state.positions().has(1002)).toBe(true);

            const current = state.positions();
            state.removeMany([]);
            expect(state.positions()).toBe(current);
        });
    });

    describe('click', () => {
        it('holds the rows clicked over any read until their last click is over, and never past a reset', async () => {
            const shown = () => [...state.positions().keys()];
            await loadPositions([position(1001), position(1002)]);
            const first = state.click([
                [1001, position(1001, { positionSeconds: 1200 })],
                [2001, position(2001)],
            ]);
            const second = state.click([[1001, null]]);
            expect(shown()).toEqual([1002, 2001]);

            // A read that started before the writes lands in between.
            await loadPositions([position(1001)]);
            expect(shown()).toEqual([2001]);
            first();
            expect(shown()).toEqual([]);
            second();
            expect(shown()).toEqual([1001]);

            const late = state.click([[1001, null]]);
            state.reset();
            state.click([[1001, position(1001)]]);
            late();
            expect(shown()).toEqual([1001]);
        });
    });

    describe('takeResumeEpisode', () => {
        it('rejects targets before positions finish loading', () => {
            expect(
                state.takeResumeEpisode({
                    playlistId: 'xtream-1',
                    selectedItem: seriesView(),
                    target,
                })
            ).toBeNull();
        });

        it('rejects targets that belong to another series', async () => {
            await loadPositions();

            expect(
                state.takeResumeEpisode({
                    playlistId: 'xtream-1',
                    selectedItem: seriesView(),
                    target: { ...target, seriesXtreamId: 999 },
                })
            ).toBeNull();
        });

        it('consumes a matching target only once', async () => {
            await loadPositions();
            const request = {
                playlistId: 'xtream-1',
                selectedItem: seriesView(),
                target,
            };

            expect(state.takeResumeEpisode(request)?.id).toBe('2001');
            expect(state.takeResumeEpisode(request)).toBeNull();
        });

        it('falls back to season/episode matching for unknown episode ids', async () => {
            await loadPositions();

            expect(
                state.takeResumeEpisode({
                    playlistId: 'xtream-1',
                    selectedItem: seriesView(),
                    target: { ...target, contentXtreamId: 5555 },
                })?.id
            ).toBe('2001');
        });

        it('leaves unmatched targets unconsumed until episodes arrive', async () => {
            await loadPositions();
            const request = {
                playlistId: 'xtream-1',
                selectedItem: {
                    ...seriesView(),
                    episodes: {},
                } as unknown as XtreamSerieDetailsView,
                target,
            };

            expect(state.takeResumeEpisode(request)).toBeNull();
            expect(
                state.takeResumeEpisode({
                    ...request,
                    selectedItem: seriesView(),
                })?.id
            ).toBe('2001');
        });

        it('stops resolving targets after a reset', async () => {
            await loadPositions();
            state.reset();

            expect(
                state.takeResumeEpisode({
                    playlistId: 'xtream-1',
                    selectedItem: seriesView(),
                    target,
                })
            ).toBeNull();
        });
    });

    describe('update and remove', () => {
        it('updates and removes entries by content id', () => {
            state.update(position(1001));
            expect(state.positions().get(1001)?.positionSeconds).toBe(60);

            state.remove(1001);
            expect(state.positions().has(1001)).toBe(false);
        });

        it('keeps a reported position only for an episode of the series shown, on its playlist', () => {
            const shown = { playlistId: 'xtream-1', seriesXtreamId: 103 };
            state.updateIfShown(position(1001, { contentType: 'vod' }), shown);
            state.updateIfShown(
                position(1002, { playlistId: 'xtream-2' }),
                shown
            );
            state.updateIfShown(position(2001, { seriesXtreamId: 555 }), shown);
            expect(state.positions().size).toBe(0);

            state.updateIfShown(position(1001, { positionSeconds: 95 }), shown);
            expect(state.positions().get(1001)?.positionSeconds).toBe(95);
        });
    });
});
