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

// 3R-LECTEUR-TITRE-SERIE (5 Dec 2026): the player says the sheet's name (its
// `h1`: TMDB's title, no « FR - »), while the provider's episodes repeat the
// provider's own name — the one taken off them.
describe("inlinePlayerHeading — the sheet's name shown, the provider's taken off", () => {
    it("says the sheet's name, the episode without the provider's name nor its code", () => {
        expect(
            inlinePlayerHeading(
                'FR - Money Heist - S01E03 - Le braquage',
                'La casa de papel',
                {
                    label: 'S01E03',
                    seasonNumber: 1,
                    episodeNumber: 3,
                    title: 'FR - Money Heist - S01E03 - Le braquage',
                },
                'FR - Money Heist'
            )
        ).toEqual({
            title: 'La casa de papel',
            episodeText: 'S01E03 - Le braquage',
        });
        expect(
            inlinePlayerHeading(
                'FR - Money Heist - S01E01',
                'La casa de papel',
                {
                    label: 'S01E01',
                    seasonNumber: 1,
                    episodeNumber: 1,
                    title: 'FR - Money Heist - S01E01',
                },
                'FR - Money Heist'
            )
        ).toEqual({ title: 'La casa de papel', episodeText: 'S01E01' });
    });

    it("takes the sheet's name off too, when the episode is named after it (TMDB)", () => {
        expect(
            inlinePlayerHeading(
                'La casa de papel - S01E03',
                'La casa de papel',
                {
                    label: 'S01E03',
                    seasonNumber: 1,
                    episodeNumber: 3,
                    title: 'La casa de papel - S01E03',
                },
                'FR - Money Heist'
            )
        ).toEqual({ title: 'La casa de papel', episodeText: 'S01E03' });
        expect(
            inlinePlayerHeading(
                'La casa de papel - S01E03 - Le braquage',
                'La casa de papel',
                {
                    label: 'S01E03',
                    seasonNumber: 1,
                    episodeNumber: 3,
                    title: 'La casa de papel - S01E03 - Le braquage',
                },
                'FR - Money Heist'
            )
        ).toEqual({
            title: 'La casa de papel',
            episodeText: 'S01E03 - Le braquage',
        });
    });

    it("never says the provider's name as the episode's", () => {
        expect(
            inlinePlayerHeading(
                'FR - Money Heist',
                'La casa de papel',
                { ...episodeOne, title: 'FR - Money Heist' },
                'FR - Money Heist'
            )
        ).toEqual({ title: 'La casa de papel', episodeText: 'S01E01' });
    });

    it("changes nothing when the sheet's name is the provider's, or the provider's is missing (Stalker)", () => {
        const insecure = { ...episodeOne, title: 'FR - Insecure - S01E01' };
        const pilot = {
            label: 'S01E02',
            seasonNumber: 1,
            episodeNumber: 2,
            title: 'Insecure - S01E02 - Pilot',
        };
        for (const provider of [undefined, null, '', 'Insecure']) {
            expect(
                inlinePlayerHeading(
                    'Insecure - S01E02 - Pilot',
                    'Insecure',
                    pilot,
                    provider
                )
            ).toEqual(
                inlinePlayerHeading(
                    'Insecure - S01E02 - Pilot',
                    'Insecure',
                    pilot
                )
            );
            expect(
                inlinePlayerHeading(
                    'FR - Insecure - S01E01',
                    'Insecure',
                    insecure,
                    provider
                )
            ).toEqual({ title: 'Insecure', episodeText: 'S01E01' });
        }
        expect(
            inlinePlayerHeading(
                'Episode 2',
                null,
                { ...pilot, title: 'Episode 2' },
                null
            )
        ).toEqual({ title: 'Episode 2', episodeText: 'S01E02' });
        expect(inlinePlayerHeading('Dune', 'Dune', null, 'FR - Dune')).toEqual({
            title: 'Dune',
            episodeText: '',
        });
    });
});
