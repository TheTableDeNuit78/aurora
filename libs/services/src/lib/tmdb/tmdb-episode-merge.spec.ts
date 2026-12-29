import { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import { mergeEpisodesWithTmdb } from './tmdb-episode-merge';
import { TmdbEpisode } from './tmdb.types';

function providerEpisode(
    overrides: Partial<XtreamSerieEpisode> = {}
): XtreamSerieEpisode {
    return {
        id: '1001',
        episode_num: 4,
        title: 'Episode 4',
        container_extension: 'mp4',
        info: [],
        custom_sid: '',
        added: '',
        season: 1,
        direct_source: '',
        ...overrides,
    };
}

const tmdbEpisode: TmdbEpisode = {
    episode_number: 4,
    season_number: 1,
    name: 'The Female of the Species',
    overview: 'TMDB episode overview',
    still_path: '/still.jpg',
    air_date: '2019-08-16',
    vote_average: 8.1,
    vote_count: 500,
};

describe('mergeEpisodesWithTmdb', () => {
    it('replaces generic titles and fills editorial fields', () => {
        const [merged] = mergeEpisodesWithTmdb(
            [providerEpisode()],
            [tmdbEpisode]
        );

        expect(merged.title).toBe('The Female of the Species');
        const info = merged.info as Exclude<
            XtreamSerieEpisode['info'],
            unknown[]
        >;
        expect(info.plot).toBe('TMDB episode overview');
        expect(info.movie_image).toBe(
            'https://image.tmdb.org/t/p/w300/still.jpg'
        );
        expect(info.releasedate).toBe('2019-08-16');
        expect(info.rating).toBe(8.1);
    });

    it("keeps the provider's overview ahead of one in the show's own language only", () => {
        const read = (plot: string, aurora_original_overview?: true) => {
            const [merged] = mergeEpisodesWithTmdb(
                [
                    providerEpisode({
                        info: { plot } as XtreamSerieEpisode['info'],
                    }),
                ],
                [{ ...tmdbEpisode, aurora_original_overview }]
            );
            return (merged.info as { plot?: string }).plot;
        };
        expect(read('Le texte du fournisseur', true)).toBe(
            'Le texte du fournisseur'
        );
        expect(read('', true)).toBe('TMDB episode overview');
        expect(read('Le texte du fournisseur')).toBe('TMDB episode overview');
    });

    it('recognizes localized and SxxEyy generic titles', () => {
        const cases = ['Серия 4', 'S01E04', '4', ''];
        for (const title of cases) {
            const [merged] = mergeEpisodesWithTmdb(
                [providerEpisode({ title })],
                [tmdbEpisode]
            );
            expect(merged.title).toBe('The Female of the Species');
        }
    });

    it('keeps a meaningful provider title', () => {
        const [merged] = mergeEpisodesWithTmdb(
            [providerEpisode({ title: 'Особый эпизод — финал' })],
            [tmdbEpisode]
        );
        expect(merged.title).toBe('Особый эпизод — финал');
    });

    /*
     * Defect #27 (window 5, 21 Nov 2026 at 01:57): « NF - Lost in Space -
     * S01E04 » only repeats the series and the number, like « Episode 4 »:
     * TMDB's real name beats it too. A title with a name of its own stays.
     */
    it('replaces a title that only repeats the series and the number', () => {
        const [merged] = mergeEpisodesWithTmdb(
            [providerEpisode({ title: 'NF - Lost in Space - S01E04' })],
            [tmdbEpisode],
            'NF - Lost in Space'
        );
        expect(merged.title).toBe('The Female of the Species');
    });

    it('keeps a series-prefixed title that has a name of its own', () => {
        const [merged] = mergeEpisodesWithTmdb(
            [
                providerEpisode({
                    title: 'NF - Lost in Space - S01E04 - Diamonds',
                }),
            ],
            [tmdbEpisode],
            'NF - Lost in Space'
        );
        expect(merged.title).toBe('NF - Lost in Space - S01E04 - Diamonds');
    });

    it('keeps a series-prefixed title when the series is not given', () => {
        const [merged] = mergeEpisodesWithTmdb(
            [providerEpisode({ title: 'NF - Lost in Space - S01E04' })],
            [tmdbEpisode]
        );
        expect(merged.title).toBe('NF - Lost in Space - S01E04');
    });

    it('keeps the season code of a flat collection, where it is no number', () => {
        const [merged] = mergeEpisodesWithTmdb(
            [
                providerEpisode({
                    title: 'NF - Lost in Space - S09E04',
                    season: 9,
                    seasonUnknown: true,
                }),
            ],
            [tmdbEpisode],
            'NF - Lost in Space'
        );
        expect(merged.title).toBe('NF - Lost in Space - S09E04');
    });

    it('keeps provider info fields that TMDB should not overwrite', () => {
        const [merged] = mergeEpisodesWithTmdb(
            [
                providerEpisode({
                    info: {
                        releasedate: '2019-01-01',
                        rating: 6,
                        duration: '00:55:00',
                        duration_secs: 3300,
                    },
                }),
            ],
            [tmdbEpisode]
        );

        const info = merged.info as Exclude<
            XtreamSerieEpisode['info'],
            unknown[]
        >;
        expect(info.releasedate).toBe('2019-01-01');
        expect(info.rating).toBe(6);
        expect(info.duration).toBe('00:55:00');
        expect(info.duration_secs).toBe(3300);
    });

    it('fills a missing runtime from TMDB but keeps a provider runtime', () => {
        const withRuntime = { ...tmdbEpisode, runtime: 46 };
        const [filled] = mergeEpisodesWithTmdb(
            [providerEpisode()],
            [withRuntime]
        );
        const [zeroString] = mergeEpisodesWithTmdb(
            [providerEpisode({ info: { duration: '00:00:00' } as never })],
            [withRuntime]
        );
        const [kept] = mergeEpisodesWithTmdb(
            [providerEpisode({ info: { duration_secs: 2520 } as never })],
            [withRuntime]
        );
        const [noTmdbRuntime] = mergeEpisodesWithTmdb(
            [providerEpisode()],
            [{ ...tmdbEpisode, runtime: null }]
        );

        expect(filled.info).toMatchObject({ duration_secs: 2760 });
        expect(zeroString.info).toMatchObject({ duration_secs: 2760 });
        expect(kept.info).toMatchObject({ duration_secs: 2520 });
        expect(noTmdbRuntime.info).not.toHaveProperty('duration_secs');
    });

    it('passes through episodes without a TMDB counterpart', () => {
        const episode = providerEpisode({ episode_num: 99 });
        const [merged] = mergeEpisodesWithTmdb([episode], [tmdbEpisode]);
        expect(merged).toBe(episode);
    });

    it('returns a copy when TMDB has no episodes', () => {
        const episodes = [providerEpisode()];
        const merged = mergeEpisodesWithTmdb(episodes, []);
        expect(merged).toEqual(episodes);
        expect(merged).not.toBe(episodes);
    });
});
