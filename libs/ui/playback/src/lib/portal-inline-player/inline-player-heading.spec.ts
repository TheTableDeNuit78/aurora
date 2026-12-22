import { inlinePlayerHeading } from './inline-player-heading';

const episodeOne = { label: 'S01E01', seasonNumber: 1, episodeNumber: 1 };

describe('inlinePlayerHeading', () => {
    it('says the series, then the code alone when the name only repeats them (seen in the exe on 20 Nov 2026)', () => {
        expect(
            inlinePlayerHeading('FR - Insecure - S01E01', 'Insecure', {
                ...episodeOne,
                title: 'FR - Insecure - S01E01',
            })
        ).toEqual({ title: 'Insecure', episodeText: 'S01E01' });
    });

    it('keeps the name an episode has of its own, without the series before it', () => {
        expect(
            inlinePlayerHeading('Insecure - S01E02 - Pilot', 'Insecure', {
                label: 'S01E02',
                seasonNumber: 1,
                episodeNumber: 2,
                title: 'Insecure - S01E02 - Pilot',
            })
        ).toEqual({ title: 'Insecure', episodeText: 'S01E02 - Pilot' });
        expect(
            inlinePlayerHeading('Pilot', 'Insecure', {
                ...episodeOne,
                title: 'Pilot',
            })
        ).toEqual({ title: 'Insecure', episodeText: 'S01E01 - Pilot' });
    });

    it('finds the series under its provider tag and its year', () => {
        expect(
            inlinePlayerHeading(
                'FR - Insecure - S01E01',
                'FR - Insecure (2016)',
                {
                    ...episodeOne,
                    title: 'FR - Insecure - S01E01',
                }
            )
        ).toEqual({ title: 'FR - Insecure (2016)', episodeText: 'S01E01' });
    });

    it('keeps a code that names another episode, and a word that only starts like the series', () => {
        expect(
            inlinePlayerHeading('Insecure - S01E03', 'Insecure', {
                ...episodeOne,
                title: 'Insecure - S01E03',
            })
        ).toEqual({ title: 'Insecure', episodeText: 'S01E01 - S01E03' });
        expect(
            inlinePlayerHeading('Insecurely Yours', 'Insecure', {
                ...episodeOne,
                title: 'Insecurely Yours',
            })
        ).toEqual({
            title: 'Insecure',
            episodeText: 'S01E01 - Insecurely Yours',
        });
    });

    it('without the series, heads with the title and does not say it twice', () => {
        expect(
            inlinePlayerHeading('Episode 2', null, {
                label: 'S01E02',
                seasonNumber: 1,
                episodeNumber: 2,
                title: 'Episode 2',
            })
        ).toEqual({ title: 'Episode 2', episodeText: 'S01E02' });
    });

    it('leaves a film or a channel as it was', () => {
        expect(inlinePlayerHeading('Dune', 'Dune', null)).toEqual({
            title: 'Dune',
            episodeText: '',
        });
    });
});
