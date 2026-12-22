import { inlinePauseDetails } from './inline-player-pause';

const EPISODE = {
    label: 'S01E02',
    seasonNumber: 1,
    episodeNumber: 2,
    title: 'NF - Lost in Space - S01E02 - Diamonds',
};

describe('inlinePauseDetails — the pause screen of the inline player (idea 24)', () => {
    it("recalls an episode's numbers, its own name and its summary", () => {
        expect(
            inlinePauseDetails({
                isLive: false,
                seriesTitle: 'Lost in Space',
                metadata: EPISODE,
                episodeOverview: '  The Robinsons\n find a cave. ',
                overview: 'A family lost in space.',
                year: null,
            })
        ).toEqual({
            season: 1,
            episode: 2,
            episodeTitle: 'Diamonds',
            overview: 'The Robinsons find a cave.',
        });
    });

    it("falls back on the series' summary, and drops a name that is only the series'", () => {
        expect(
            inlinePauseDetails({
                isLive: false,
                seriesTitle: 'Lost in Space',
                metadata: { ...EPISODE, title: 'Lost in Space' },
                episodeOverview: '',
                overview: 'A family lost in space.',
                year: null,
            })
        ).toMatchObject({
            episodeTitle: null,
            overview: 'A family lost in space.',
        });
    });

    it("recalls a film's year and summary, '' meaning none", () => {
        expect(
            inlinePauseDetails({
                isLive: false,
                seriesTitle: null,
                metadata: null,
                episodeOverview: null,
                overview: 'Twelve shells land.',
                year: '2016',
            })
        ).toEqual({ year: '2016', overview: 'Twelve shells land.' });
        expect(
            inlinePauseDetails({
                isLive: false,
                seriesTitle: null,
                metadata: null,
                episodeOverview: null,
                overview: '',
                year: '',
            })
        ).toEqual({ year: null, overview: null });
    });

    // 3R-LECTEUR-TITRE-SERIE (5 Dec 2026): the series' sheet shows its own
    // name (TMDB's) while the provider's episodes repeat the provider's.
    it("names the episode without the provider's name when the sheet shows another", () => {
        const details = inlinePauseDetails({
            isLive: false,
            seriesTitle: 'La casa de papel',
            seriesProviderName: 'FR - Money Heist',
            metadata: {
                label: 'S01E03',
                seasonNumber: 1,
                episodeNumber: 3,
                title: 'FR - Money Heist - S01E03 - Le braquage',
            },
            episodeOverview: null,
            overview: null,
            year: null,
        });
        expect(details?.episodeTitle).toBe('Le braquage');
        expect(details).toMatchObject({ season: 1, episode: 3 });
    });

    it("drops a name that is only the provider's or the sheet's, and the sheet's before a code", () => {
        const sources = {
            isLive: false,
            seriesTitle: 'La casa de papel',
            seriesProviderName: 'FR - Money Heist',
            episodeOverview: null,
            overview: null,
            year: null,
        };
        const episode = { label: 'S01E03', seasonNumber: 1, episodeNumber: 3 };
        for (const title of [
            'FR - Money Heist',
            'La casa de papel',
            'FR - Money Heist - S01E03',
            'La casa de papel - S01E03',
        ]) {
            expect(
                inlinePauseDetails({
                    ...sources,
                    metadata: { ...episode, title },
                })?.episodeTitle
            ).toBeNull();
        }
        expect(
            inlinePauseDetails({
                ...sources,
                metadata: {
                    ...episode,
                    title: 'La casa de papel - S01E03 - Le braquage',
                },
            })?.episodeTitle
        ).toBe('Le braquage');
    });

    it("changes nothing without the provider's name (Stalker) or when it is the sheet's", () => {
        for (const seriesProviderName of [undefined, null, 'Lost in Space']) {
            expect(
                inlinePauseDetails({
                    isLive: false,
                    seriesTitle: 'Lost in Space',
                    seriesProviderName,
                    metadata: EPISODE,
                    episodeOverview: 'A cave.',
                    overview: null,
                    year: null,
                })
            ).toEqual({
                season: 1,
                episode: 2,
                episodeTitle: 'Diamonds',
                overview: 'A cave.',
            });
        }
    });

    it('recalls nothing on a live channel', () => {
        expect(
            inlinePauseDetails({
                isLive: true,
                seriesTitle: null,
                metadata: null,
                episodeOverview: null,
                overview: 'News',
                year: null,
            })
        ).toBeNull();
    });
});
