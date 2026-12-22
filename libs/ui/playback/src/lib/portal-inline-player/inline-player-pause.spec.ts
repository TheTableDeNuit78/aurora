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
