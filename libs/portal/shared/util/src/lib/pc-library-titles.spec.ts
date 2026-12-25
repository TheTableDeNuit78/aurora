import type { PcLibraryFile } from '@iptvnator/shared/interfaces';
import {
    pcLibraryNeighbour,
    pcLibraryTitles,
    pcLibraryUpNext,
    type PcLibrarySeries,
} from './pc-library-titles';

const HOUR = 3600;

const film = (
    title: string,
    more: Partial<PcLibraryFile> = {}
): PcLibraryFile => ({
    id: `film-${title}`,
    kind: 'film',
    modifiedAt: 1,
    playsHere: true,
    sizeBytes: 1000,
    title,
    ...more,
});

const episode = (
    seriesTitle: string,
    season: number,
    number: number,
    more: Partial<PcLibraryFile> = {}
): PcLibraryFile => ({
    ...film(''),
    episode: number,
    id: `${seriesTitle}-${season}-${number}`,
    kind: 'episode',
    season,
    seriesTitle,
    ...more,
});

/** Left at `percent` of an hour, `at` saying which was watched last. */
const left = (percent: number, at: number) => ({
    place: {
        at,
        durationSeconds: HOUR,
        positionSeconds: (HOUR * percent) / 100,
    },
});

const seriesOf = (...files: PcLibraryFile[]): PcLibrarySeries =>
    pcLibraryTitles(files).series[0];

const codeOf = (file: PcLibraryFile | null) =>
    file && [file.season, file.episode];

describe('pcLibraryTitles', () => {
    it('lists what he has started first, the last one watched ahead, then the alphabet', () => {
        const { films, series } = pcLibraryTitles([
            film('Zodiac', left(40, 10)),
            film('Étoile'),
            film('Alien 10'),
            film('Alien 2'),
            film('Dune', left(95, 90)),
            film('Heat', left(20, 30)),
            episode('Lost', 1, 1, left(100, 5)),
            episode('Lost', 1, 2),
            episode('Fargo', 1, 1, left(100, 80)),
            episode('Alias', 1, 1),
        ]);
        expect(films.map(({ title }) => title)).toEqual([
            'Heat',
            'Zodiac',
            'Alien 2',
            'Alien 10',
            'Dune',
            'Étoile',
        ]);
        // « Fargo » is watched to the end: nothing of it goes on.
        expect(series.map(({ title }) => title)).toEqual([
            'Lost',
            'Alias',
            'Fargo',
        ]);
    });

    it('takes two spellings for one series, and what a single file of it says', () => {
        const { series } = pcLibraryTitles([
            episode('Les Révenants', 2, 1),
            episode('les revenants', 1, 2, { year: 2012 }),
            episode('Les.Revenants', 1, 1, { posterUrl: 'p.jpg', tmdbId: 7 }),
        ]);
        expect(series).toHaveLength(1);
        expect(series[0]).toMatchObject({
            key: 'serie-les-revenants',
            posterUrl: 'p.jpg',
            title: 'Les Révenants',
            tmdbId: 7,
            year: 2012,
        });
        expect(
            series[0].seasons.map(({ episodes, number }) => [
                number,
                episodes.map((file) => file.episode),
            ])
        ).toEqual([
            [1, [1, 2]],
            [2, [1]],
        ]);
    });

    it('parts two series of one name by their year, each at its own address', () => {
        const { series } = pcLibraryTitles([
            episode('Battlestar Galactica', 1, 1, { id: 'a', year: 2003 }),
            episode('Battlestar Galactica', 1, 1, { id: 'b', year: 1978 }),
        ]);
        expect(series.map(({ key, year }) => [key, year])).toEqual([
            ['serie-battlestar-galactica-1978', 1978],
            ['serie-battlestar-galactica-2003', 2003],
        ]);
    });
});

describe('pcLibraryUpNext', () => {
    it('goes on with the episode left halfway, then with the one after it', () => {
        const halfway = seriesOf(
            episode('Lost', 1, 1, left(100, 10)),
            episode('Lost', 1, 2, left(50, 20)),
            // Marked as not watched since.
            episode('Lost', 1, 3, left(0, 30))
        );
        expect(pcLibraryUpNext(halfway)).toMatchObject({
            episode: { episode: 2 },
            why: 'resume',
        });
        const finished = seriesOf(
            episode('Lost', 1, 1, left(100, 10)),
            episode('Lost', 1, 2, left(100, 20)),
            episode('Lost', 1, 3)
        );
        expect(pcLibraryUpNext(finished)).toMatchObject({
            episode: { episode: 3 },
            why: 'next',
        });
    });

    it('starts at the first season, not at the specials, and again once all is watched', () => {
        const fresh = seriesOf(episode('Lost', 0, 1), episode('Lost', 1, 1));
        expect(pcLibraryUpNext(fresh)).toMatchObject({
            episode: { season: 1 },
            why: 'first',
        });
        const watched = seriesOf(
            episode('Lost', 1, 1),
            episode('Lost', 1, 2, left(100, 20))
        );
        expect(pcLibraryUpNext(watched)).toMatchObject({
            episode: { episode: 1 },
            why: 'first',
        });
    });
});

describe('pcLibraryNeighbour', () => {
    it('goes by the number, from one season to the next and back', () => {
        const kept = [
            episode('Lost', 1, 1),
            episode('Lost', 1, 2, { id: 'avi', playsHere: false }),
            episode('Lost', 1, 2, { id: 'mkv' }),
            episode('Lost', 2, 1),
        ];
        const lost = seriesOf(...kept);
        const [first, avi, mkv, second] = kept;
        // Two files of one episode: the one our player reads.
        expect(pcLibraryNeighbour(lost, first, 'next')?.id).toBe('mkv');
        expect(codeOf(pcLibraryNeighbour(lost, avi, 'next'))).toEqual([2, 1]);
        expect(codeOf(pcLibraryNeighbour(lost, mkv, 'previous'))).toEqual([
            1, 1,
        ]);
        expect(pcLibraryNeighbour(lost, second, 'previous')?.id).toBe('mkv');
        expect(pcLibraryNeighbour(lost, second, 'next')).toBeNull();
        expect(pcLibraryNeighbour(lost, first, 'previous')).toBeNull();
    });

    it('never skips an episode that is not on the disk, nor crosses the specials', () => {
        const kept = [
            episode('Lost', 0, 1),
            episode('Lost', 1, 1),
            episode('Lost', 1, 3),
            episode('Lost', 2, 2),
        ];
        const lost = seriesOf(...kept);
        const [special, first, third, second] = kept;
        expect(pcLibraryNeighbour(lost, first, 'next')).toBeNull();
        expect(pcLibraryNeighbour(lost, third, 'next')).toBeNull();
        expect(pcLibraryNeighbour(lost, second, 'previous')).toBeNull();
        expect(pcLibraryNeighbour(lost, special, 'next')).toBeNull();
        expect(pcLibraryNeighbour(lost, first, 'previous')).toBeNull();
    });
});
