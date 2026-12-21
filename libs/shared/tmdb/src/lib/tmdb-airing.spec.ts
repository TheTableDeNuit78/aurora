import {
    announcedNextEpisode,
    localDay,
    providerEpisodes,
    readTmdbAiring,
    type TmdbAiring,
} from './tmdb-airing';

describe('providerEpisodes', () => {
    const episode = (
        season: number | string,
        episodeNum: number | string,
        seasonUnknown?: boolean
    ) => ({ season, episode_num: episodeNum, seasonUnknown });

    it('finds the furthest season, then episode, whatever the order', () => {
        expect(
            providerEpisodes({
                '2': [episode(2, 10), episode(2, 3)],
                '3': [episode(3, 6), episode('3', '2')],
                '1': [episode(1, 12)],
            })
        ).toEqual({ comparable: true, last: { season: 3, episode: 6 } });
    });

    it('has no last episode when the provider has none', () => {
        expect(providerEpisodes({ '1': [] })).toEqual({
            comparable: true,
            last: null,
        });
        expect(providerEpisodes(undefined)).toEqual({
            comparable: true,
            last: null,
        });
    });

    it('compares nothing against an absolute numbering', () => {
        expect(providerEpisodes({ '1': [episode(1, 140, true)] })).toEqual({
            comparable: false,
            last: null,
        });
    });
});

// Idea 9 (CHOISIES.md:41; Hugo, 22 Nov 2026 at 14:45): « Prochain épisode :
// S03E07, le jeudi 15 oct. (États-Unis) » under a series' title. The old
// Aurora's rule (`position-serie.ts:67-81`, `client.ts:376-377`), adapted.
describe('readTmdbAiring', () => {
    it('reads the next episode and the first country of origin', () => {
        expect(
            readTmdbAiring({
                next_episode_to_air: {
                    season_number: 3,
                    episode_number: 7,
                    air_date: '2026-11-26',
                },
                origin_country: ['US', 'CA'],
            })
        ).toEqual({
            next: { season: 3, episode: 7, date: '2026-11-26' },
            country: 'US',
        });
    });

    it('keeps no day that is not a whole one, and no country TMDB did not give', () => {
        expect(
            readTmdbAiring({
                next_episode_to_air: {
                    season_number: 1,
                    episode_number: 2,
                    air_date: '2026-11',
                },
                origin_country: ['usa'],
            })
        ).toEqual({
            next: { season: 1, episode: 2, date: null },
            country: null,
        });
    });

    it('reads nothing from an ended show, a broken entry or no details', () => {
        const none: TmdbAiring = { next: null, country: null };
        expect(readTmdbAiring({ next_episode_to_air: null })).toEqual(none);
        expect(
            readTmdbAiring({
                next_episode_to_air: { episode_number: 3 },
            })
        ).toEqual(none);
        expect(readTmdbAiring(null)).toEqual(none);
    });
});

describe('announcedNextEpisode', () => {
    const airing = (date: string | null): TmdbAiring => ({
        next: { season: 3, episode: 7, date },
        country: 'US',
    });

    it('announces an episode of today or later, further than the provider has', () => {
        expect(
            announcedNextEpisode(
                airing('2026-11-26'),
                { season: 3, episode: 6 },
                '2026-11-22'
            )
        ).toEqual({ season: 3, episode: 7, date: '2026-11-26' });
        expect(
            announcedNextEpisode(airing('2026-11-22'), null, '2026-11-22')
        ).toEqual({ season: 3, episode: 7, date: '2026-11-22' });
    });

    it('announces nothing past, undated, or already on the provider', () => {
        expect(
            announcedNextEpisode(airing('2026-11-21'), null, '2026-11-22')
        ).toBeNull();
        expect(
            announcedNextEpisode(airing(null), null, '2026-11-22')
        ).toBeNull();
        expect(
            announcedNextEpisode(
                airing('2026-11-26'),
                { season: 3, episode: 7 },
                '2026-11-22'
            )
        ).toBeNull();
        expect(
            announcedNextEpisode(
                airing('2026-11-26'),
                { season: 4, episode: 1 },
                '2026-11-22'
            )
        ).toBeNull();
        expect(announcedNextEpisode(null, null, '2026-11-22')).toBeNull();
    });
});

it('writes the local day, never the UTC one', () => {
    expect(localDay(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
    expect(localDay(new Date(2026, 10, 22, 0, 10))).toBe('2026-11-22');
});
