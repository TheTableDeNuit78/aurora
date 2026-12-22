import { matchQueryTitles, titleAliases } from './catalog-title-match.service';

// 3R-TENDANCES-TITRE-FR-EN-F5 (Hugo, 10 Dec 2026 at 15:00: « Et quand je tape
// moi-même le nom en anglais, il le trouve. Donc on a toujours un problème
// sur les noms anglais-français des films et séries »): the Trending rail,
// « Similar in your portals » and the actor pages search a TMDB title under
// its original title too.
describe('titleAliases', () => {
    it("gives the title in the app's language, then the original one", () => {
        expect(
            titleAliases({ title: "L'Odyssée", originalTitle: 'The Odyssey' })
        ).toEqual(["L'Odyssée", 'The Odyssey']);
    });

    it('gives the title alone when the original is the same, empty or missing', () => {
        expect(
            titleAliases({ title: 'Clayface', originalTitle: 'Clayface' })
        ).toEqual(['Clayface']);
        expect(titleAliases({ title: 'Bleach', originalTitle: '  ' })).toEqual([
            'Bleach',
        ]);
        expect(titleAliases({ title: 'Dune', originalTitle: null })).toEqual([
            'Dune',
        ]);
        expect(titleAliases({ title: 'Dune' })).toEqual(['Dune']);
    });

    // Measured on his base (15:25): 31 searches for the 18 cards with every
    // original, one per title that differs only by its spelling saved.
    it('gives the title alone when the original only differs by its spelling', () => {
        expect(
            titleAliases({
                title: 'Avengers : Doomsday',
                originalTitle: 'Avengers: Doomsday',
            })
        ).toEqual(['Avengers : Doomsday']);
        expect(
            titleAliases({ title: 'Bleach', originalTitle: 'BLEACH' })
        ).toEqual(['Bleach']);
    });

    it('trims the original title', () => {
        expect(
            titleAliases({ title: 'Englouti', originalTitle: ' Whalefall ' })
        ).toEqual(['Englouti', 'Whalefall']);
    });
});

describe('matchQueryTitles', () => {
    it('keeps each item with its original title, in the items order', () => {
        expect(
            matchQueryTitles([
                { title: "L'Odyssée", originalTitle: 'The Odyssey' },
                { title: 'Clayface', originalTitle: 'Clayface' },
                { title: 'Englouti', originalTitle: 'Whalefall' },
            ])
        ).toEqual([
            "L'Odyssée",
            'The Odyssey',
            'Clayface',
            'Englouti',
            'Whalefall',
        ]);
    });

    it('gives nothing for no item', () => {
        expect(matchQueryTitles([])).toEqual([]);
    });
});
