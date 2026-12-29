import {
    episodeInName,
    seasonOfFolder,
    titleInName,
    tmdbIdInName,
} from './pc-library-names';

describe('titleInName', () => {
    it.each<[string, string, number?]>([
        [
            'Dune.Part.Two.2024.MULTi.VFF.2160p.WEB-DL.x265-GRP',
            'Dune Part Two',
            2024,
        ],
        ['Le Dîner de cons (1998)', 'Le Dîner de cons', 1998],
        ['Amélie_FRENCH_DVDRip', 'Amélie'],
        ['Old.Boys.FRENCH', 'Old Boys'],
        ['The.French.Dispatch.2021.1080p', 'The French Dispatch', 2021],
        ['The French Dispatch', 'The French Dispatch'],
        [
            '[ Torrent911.com ] Oppenheimer 2023 TRUEFRENCH BluRay',
            'Oppenheimer',
            2023,
        ],
        ['www.site.com - Oppenheimer', 'Oppenheimer'],
        ['[Team] Akira [1080p]', 'Akira'],
        ['[REC] 2 (2009)', '[REC] 2', 2009],
        ['(500) jours ensemble (2009)', '(500) jours ensemble', 2009],
        ['(2010) Inception 1080p', 'Inception', 2010],
        ['Inception (2010) {tmdb-27205}', 'Inception', 2010],
        ['Blade Runner (1982) {edition-Final Cut}', 'Blade Runner', 1982],
        // A year that is the title, or a part of it.
        ['1917.2019.1080p', '1917', 2019],
        ['2012', '2012'],
        ['Blade.Runner.2049.2017.1080p', 'Blade Runner 2049', 2017],
        ['Blade Runner 2049', 'Blade Runner 2049'],
        ['2001.A.Space.Odyssey.1968', '2001 A Space Odyssey', 1968],
        // The old Aurora read « 20x108 » in it.
        ['Inception.2010.1920x1080.x264', 'Inception', 2010],
        ['S.W.A.T.2017.720p', 'S.W.A.T.', 2017],
        ['M.A.S.H', 'M.A.S.H'],
        ['Mr. Nobody (2009)', 'Mr. Nobody', 2009],
        ['Dune.Part.Two (2024)', 'Dune Part Two', 2024],
        // Points and spaces at once, and a point left at the end.
        ['Les.Tuche 3', 'Les Tuche 3'],
        ['Mission Cléopâtre. (2002)', 'Mission Cléopâtre', 2002],
        ['Up.[Là-haut].2009', 'Up', 2009],
        // The provider's own way; « IT » alone is a film.
        ['FR - 1917 (2019)', '1917', 2019],
        ['IT (2017)', 'IT', 2017],
        // Nothing left once cleaned: the name as it is.
        ['1080p', '1080p'],
        // `...[year]`: jest hands its `done` to a parameter a row leaves out.
    ])('%s', (name, title, ...[year]) => {
        const found = titleInName(name);
        expect([found.title, found.year]).toEqual([title, year]);
    });
});

describe('episodeInName', () => {
    const LOST = ['Saison 2', 'Lost (2004)', 'Séries'];

    it.each<[string, string[], string, number, number, string, number?]>([
        ['Lost.S01E02.MULTi.1080p.WEB-GRP', [], 'Lost', 1, 2, ''],
        [
            'Lost in Space (2018) - S01E02 - Diamonds',
            [],
            'Lost in Space',
            1,
            2,
            'Diamonds',
            2018,
        ],
        ['The.100.1x02.Earth.Skills.720p', [], 'The 100', 1, 2, 'Earth Skills'],
        ['1923.S01E03.FRENCH', [], '1923', 1, 3, ''],
        ['Dark S01E01E02', [], 'Dark', 1, 1, ''],
        ['Dark.S01E01-02.1080p', [], 'Dark', 1, 1, ''],
        ['Lost.in.Space - S01 - Episode 02', [], 'Lost in Space', 1, 2, ''],
        ['Dark Saison 1 Épisode 12', [], 'Dark', 1, 12, ''],
        [
            'Stranger.Things.S04E09.Back.to.1986',
            [],
            'Stranger Things',
            4,
            9,
            'Back to 1986',
        ],
        ['Dark.S01E02.2017.1080p', [], 'Dark', 1, 2, ''],
        // The provider's own way: all said twice, then its number again.
        [
            'FR - Dark (2017) (DE) - S02E01 - FR - Dark - S02E01 - Épisode 1',
            [],
            'Dark',
            2,
            1,
            '',
            2017,
        ],
        // The folder says what the file does not.
        ['S02E05 - Titre', LOST, 'Lost', 2, 5, 'Titre', 2004],
        // One series, not two: written as its folder writes it.
        ['lost.s02e05', LOST, 'Lost', 2, 5, '', 2004],
        ['Lost 05 720p', LOST, 'Lost', 2, 5, '', 2004],
        ['The 100 - 05 - Titre', ['Saison 2'], 'The 100', 2, 5, 'Titre'],
        ['05 - Titre', LOST, 'Lost', 2, 5, 'Titre', 2004],
        ['Épisode 7', LOST, 'Lost', 2, 7, '', 2004],
        ['03', ['Lost.S03.MULTi.1080p'], 'Lost', 3, 3, ''],
        ['01', ['Specials', 'Lost'], 'Lost', 0, 1, ''],
    ])(
        '%s dans %j',
        (name, folders, series, season, episode, title, ...[year]) => {
            expect(episodeInName(name, folders)).toEqual({
                episode,
                season,
                seriesTitle: series,
                title,
                ...(year ? { year } : {}),
            });
        }
    );

    it.each([
        ['Inception.2010.1920x1080.x264', ['Films']],
        ['4x4 (2019)', ['Films']],
        ["Ocean's 11", ['Films']],
        // A number first only counts in a season's folder.
        ['12 Monkeys', ['Films']],
        ['1917', ['Films']],
    ])('%s est un film', (name, folders) => {
        expect(episodeInName(name, folders)).toBeNull();
    });
});

it('lit la saison d’un dossier et le numéro de TMDB', () => {
    expect(
        [
            'Saison 1',
            'Season 02',
            'S03',
            'Lost S04 1080p',
            'Saison 00',
            'Films',
        ].map(seasonOfFolder)
    ).toEqual([1, 2, 3, 4, 0, null]);
    expect(
        [
            'Dune (2021) {tmdb-438631}',
            'Dune [tmdbid=438631]',
            'Dune {imdb-tt1160419}',
        ].map(tmdbIdInName)
    ).toEqual([438631, 438631, undefined]);
});
