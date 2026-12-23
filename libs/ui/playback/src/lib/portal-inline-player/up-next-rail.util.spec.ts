import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { buildFullscreenEpisodePanelSeasons } from '../fullscreen-episode-panel/fullscreen-episode-panel.util';
import { buildUpNextRailItems } from './up-next-rail.util';
import {
    resolveSeriesPlaybackEpisodeState,
    getSeriesEpisodeMetadata,
    getSeriesPlaybackNavigation,
} from './series-playback-navigation';

interface TestEpisode {
    id: string;
    episode_num: number;
    season: number;
    title?: string;
    info?: { movie_image?: string } | unknown[];
}

function episode(
    id: number,
    season: number,
    episodeNum: number,
    overrides: Partial<TestEpisode> = {}
): TestEpisode {
    return {
        id: String(id),
        episode_num: episodeNum,
        season,
        title: `Episode ${episodeNum}`,
        ...overrides,
    };
}

function position(
    contentXtreamId: number,
    positionSeconds: number,
    durationSeconds: number
): PlaybackPositionData {
    return {
        playlistId: 'playlist-1',
        contentXtreamId,
        contentType: 'episode',
        positionSeconds,
        durationSeconds,
    };
}

const EPISODES_BY_SEASON = {
    '1': [episode(11, 1, 1), episode(12, 1, 2), episode(13, 1, 3)],
    '2': [episode(21, 2, 1), episode(22, 2, 2)],
};

describe('buildUpNextRailItems', () => {
    it('keeps flat episodes numbered without a false season in the player and rail', () => {
        const episodesBySeason = {
            '9': [{ ...episode(189, 9, 189), seasonUnknown: true }],
        };
        const items = buildUpNextRailItems({
            episodesBySeason,
            currentEpisodeId: 189,
        });
        expect(items[0].label).toBe('E189');
        const state = resolveSeriesPlaybackEpisodeState({
            episodesBySeason,
            currentEpisodeId: 189,
        });
        expect(getSeriesEpisodeMetadata(state)).toEqual(
            expect.objectContaining({
                label: 'E189',
                seasonNumber: 9,
                episodeNumber: 189,
            })
        );
    });
    // Idea 27: « Quand une saison finit, la suivante s'enchaîne ».
    it('goes on from a season to the next one that has episodes, and back, extras apart', () => {
        const episodesBySeason = {
            Bonus: [episode(91, 0, 1)],
            '10': [episode(101, 10, 1)],
            '3': [],
            ...EPISODES_BY_SEASON,
            '0': [episode(1, 0, 1), episode(2, 0, 2)],
        };
        const stateOf = (currentEpisodeId: number) =>
            resolveSeriesPlaybackEpisodeState({
                episodesBySeason,
                currentEpisodeId,
            });
        const around = (currentEpisodeId: number) => {
            const state = stateOf(currentEpisodeId);
            return [state?.previous, state?.next].map((near) =>
                near ? Number(near.id) : null
            );
        };

        expect(around(12)).toEqual([11, 13]);
        expect(around(13)).toEqual([12, 21]);
        expect(around(21)).toEqual([13, 22]);
        expect(around(22)).toEqual([21, 101]);
        expect(around(101)).toEqual([22, null]);
        expect(around(11)).toEqual([null, 12]);
        expect(around(2)).toEqual([1, null]);
        expect(around(91)).toEqual([null, null]);

        // Season 2 ends and the next one there is the 10th: Next goes to it,
        // the end of the episode does not.
        const goesOn = (currentEpisodeId: number) => {
            const navigation = getSeriesPlaybackNavigation(
                stateOf(currentEpisodeId)
            );
            return [navigation?.canNext, navigation?.autoplayEnabled];
        };
        expect(goesOn(12)).toEqual([true, true]);
        expect(goesOn(13)).toEqual([true, true]);
        expect(goesOn(22)).toEqual([true, false]);
        // Two seasons with names follow each other, as the provider lists them.
        expect(
            getSeriesPlaybackNavigation(
                resolveSeriesPlaybackEpisodeState({
                    episodesBySeason: {
                        'Livre 1': [episode(31, 1, 1)],
                        'Livre 2': [episode(32, 2, 1)],
                    },
                    currentEpisodeId: 31,
                })
            )
        ).toEqual({ canPrevious: false, canNext: true, autoplayEnabled: true });
    });
    // S2-8 (Hugo, 28 Nov 2026 at 20:38: « quand je clique sur l'épisode 3,
    // l'épisode 1 et 2 est masqué […] J'aimerais bien qu'on garde l'épisode 1
    // ou 2, enfin tout ce qui est avant »).
    it('keeps every episode before the playing one above it, then spills over into the next season (S2-8)', () => {
        const items = buildUpNextRailItems({
            episodesBySeason: EPISODES_BY_SEASON,
            currentEpisodeId: 13,
        });

        expect(items.map((item) => item.id)).toEqual([11, 12, 13, 21, 22]);
        expect(items.map((item) => item.label)).toEqual([
            'S01E01',
            'S01E02',
            'S01E03',
            'S02E01',
            'S02E02',
        ]);
        expect(items.map((item) => item.isPlaying)).toEqual([
            false,
            false,
            true,
            false,
            false,
        ]);
    });

    it('keeps the earlier seasons too when the playing episode opens a season (S2-8)', () => {
        const items = buildUpNextRailItems({
            episodesBySeason: EPISODES_BY_SEASON,
            currentEpisodeId: 22,
        });

        expect(items.map((item) => item.id)).toEqual([11, 12, 13, 21, 22]);
        expect(items.find((item) => item.isPlaying)?.id).toBe(22);
    });

    // C189 b (Hugo, 29 Nov 2026 at 02:27: « 189b »): a provider can put a long
    // anime in one « season » of 1 000 episodes; all of them above the playing
    // row would be 1 000 rows refreshed at each progress update, where the
    // list had 12 before S2-8. Fifty earlier ones cover two seasons of a usual
    // series; the sheet still lists every episode.
    it('keeps at most 50 episodes before the playing one (C189, a 1 000-episode season)', () => {
        const longSeason = {
            '1': Array.from({ length: 1000 }, (_, index) =>
                episode(1000 + index, 1, index + 1)
            ),
        };
        const items = buildUpNextRailItems({
            episodesBySeason: longSeason,
            currentEpisodeId: 1000 + 899,
        });

        expect(items).toHaveLength(50 + 12);
        expect(items[0].label).toBe('S01E850');
        expect(items[50]).toEqual(
            expect.objectContaining({ id: 1899, isPlaying: true })
        );
        expect(items.filter((item) => item.isPlaying)).toHaveLength(1);
        expect(
            buildUpNextRailItems({
                episodesBySeason: longSeason,
                currentEpisodeId: 1000 + 899,
                earlierLimit: 3,
                limit: 2,
            }).map((item) => item.label)
        ).toEqual(['S01E897', 'S01E898', 'S01E899', 'S01E900', 'S01E901']);
    });

    it('orders numeric season keys numerically, not lexicographically', () => {
        const items = buildUpNextRailItems({
            episodesBySeason: {
                '10': [episode(101, 10, 1)],
                '2': [episode(21, 2, 1)],
                '1': [episode(11, 1, 1)],
            },
            currentEpisodeId: 11,
        });

        expect(items.map((item) => item.id)).toEqual([11, 21, 101]);
    });

    it('returns an empty list when the playing episode is not in the seasons', () => {
        expect(
            buildUpNextRailItems({
                episodesBySeason: EPISODES_BY_SEASON,
                currentEpisodeId: 999,
            })
        ).toEqual([]);
    });

    it('returns an empty list without seasons or a current episode', () => {
        expect(
            buildUpNextRailItems({
                episodesBySeason: null,
                currentEpisodeId: 12,
            })
        ).toEqual([]);
        expect(
            buildUpNextRailItems({
                episodesBySeason: EPISODES_BY_SEASON,
                currentEpisodeId: null,
            })
        ).toEqual([]);
    });

    it('caps the episodes from the playing one on at the given limit, never the ones before', () => {
        expect(
            buildUpNextRailItems({
                episodesBySeason: EPISODES_BY_SEASON,
                currentEpisodeId: 11,
                limit: 2,
            }).map((item) => item.id)
        ).toEqual([11, 12]);
        expect(
            buildUpNextRailItems({
                episodesBySeason: EPISODES_BY_SEASON,
                currentEpisodeId: 13,
                limit: 2,
            }).map((item) => item.id)
        ).toEqual([11, 12, 13, 21]);
    });

    it('maps watch progress from playback positions and null when unstarted', () => {
        const positions = new Map<number, PlaybackPositionData>([
            [12, position(12, 600, 1200)],
        ]);

        const items = buildUpNextRailItems({
            episodesBySeason: EPISODES_BY_SEASON,
            currentEpisodeId: 12,
            playbackPositions: positions,
        });

        const byId = (id: number) => items.find((item) => item.id === id);
        expect(byId(12)?.progressPercent).toBe(50);
        expect(byId(11)?.progressPercent).toBeNull();
        expect(byId(13)?.progressPercent).toBeNull();
    });

    it('marks an episode seen to its end as watched, like the fullscreen list', () => {
        const items = buildUpNextRailItems({
            episodesBySeason: EPISODES_BY_SEASON,
            currentEpisodeId: 13,
            playbackPositions: new Map<number, PlaybackPositionData>([
                [11, position(11, 1150, 1200)],
                [12, position(12, 600, 1200)],
            ]),
        });

        expect(items.map((item) => item.watched)).toEqual([
            true,
            false,
            false,
            false,
            false,
        ]);
    });

    // 3R-ECRANS-IPTVNATOR (Hugo, 19 Dec 2026 at 01:12): the rail repeated
    // « FR - Insecure - S01E01 » on every row, beside the code itself.
    it('takes the series’ name and the code off the names, under both of its names', () => {
        const options = {
            episodesBySeason: {
                '1': [
                    episode(11, 1, 1, {
                        title: 'FR - Money Heist - S01E01 - Le plan',
                    }),
                    episode(12, 1, 2, { title: 'La casa de papel - S01E02' }),
                    episode(13, 1, 3, { title: '  Le braquage ' }),
                    episode(14, 1, 4, { title: undefined }),
                ],
            },
            currentEpisodeId: 11,
            seriesTitle: 'La casa de papel',
            seriesProviderName: 'FR - Money Heist',
        };
        const items = buildUpNextRailItems(options);

        expect(items.map((item) => item.name)).toEqual([
            'Le plan',
            '',
            'Le braquage',
            '',
        ]);
        expect(items.map((item) => item.episodeNumber)).toEqual([1, 2, 3, 4]);
        // What the pick carries to the player stays the provider's title.
        expect(items[0].title).toBe('FR - Money Heist - S01E01 - Le plan');

        // The two lists of the player say the same of every episode.
        const [season] = buildFullscreenEpisodePanelSeasons(options);
        expect(season.episodes).toEqual(
            items.map((item) => expect.objectContaining(item))
        );
    });

    it('uses http(s) episode thumbnails and rejects other schemes', () => {
        const items = buildUpNextRailItems({
            episodesBySeason: {
                '1': [
                    episode(11, 1, 1, {
                        info: { movie_image: 'https://cdn.example.com/a.jpg' },
                    }),
                    episode(12, 1, 2, {
                        info: { movie_image: 'javascript:alert(1)' },
                    }),
                    episode(13, 1, 3, { info: [] }),
                ],
            },
            currentEpisodeId: 11,
        });

        expect(items[0].thumbnailUrl).toBe('https://cdn.example.com/a.jpg');
        expect(items[1].thumbnailUrl).toBeNull();
        expect(items[2].thumbnailUrl).toBeNull();
    });

    it('carries the raw episode object through for host playback', () => {
        const items = buildUpNextRailItems({
            episodesBySeason: EPISODES_BY_SEASON,
            currentEpisodeId: 13,
        });

        expect(items.find((item) => item.id === 21)?.episode).toBe(
            EPISODES_BY_SEASON['2'][0]
        );
        expect(items[0].episode).toBe(EPISODES_BY_SEASON['1'][0]);
    });
});
