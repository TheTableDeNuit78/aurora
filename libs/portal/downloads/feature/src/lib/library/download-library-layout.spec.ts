import type { DownloadItem } from '@iptvnator/services';
import type {
    DownloadLibraryEntity,
    DownloadSeriesCardViewModel,
} from '../download-library.viewmodel';
import {
    MAX_EPISODE_CELLS,
    filterLibrary,
    foldForSearch,
    latestSeasonCells,
    libraryGroups,
    librarySpace,
} from './download-library-layout';

function item(overrides: Partial<DownloadItem>): DownloadItem {
    return {
        id: 1,
        playlistId: 'p',
        xtreamId: 1,
        contentType: 'vod',
        title: 'Item',
        url: 'https://media.example.test/item',
        status: 'completed',
        ...overrides,
    };
}

function episode(id: number, season?: number, number?: number): DownloadItem {
    return item({
        id,
        contentType: 'episode',
        seriesXtreamId: 7,
        seasonNumber: season,
        episodeNumber: number,
    });
}

const MOVIE: DownloadLibraryEntity = {
    kind: 'movie',
    key: 'movie:1',
    item: item({ id: 1, title: 'Largo Winch II' }),
    newestTimestamp: 5,
    sourceName: 'A',
    trackedBytes: 3_000,
};
const OTHER_MOVIE: DownloadLibraryEntity = {
    kind: 'movie',
    key: 'movie:2',
    item: item({ id: 2, title: 'Été indien' }),
    newestTimestamp: 4,
    sourceName: 'A',
    trackedBytes: 1_000,
};
const SERIES: DownloadSeriesCardViewModel = {
    kind: 'series',
    key: 'series:p:7',
    representative: episode(3, 1, 1),
    members: [episode(3, 1, 1), episode(4, 1, 2)],
    seriesXtreamId: 7,
    title: 'Sakincali',
    newestTimestamp: 3,
    sourceName: 'A',
    trackedBytes: 4_000,
};
const LOOSE_EPISODE: DownloadLibraryEntity = {
    kind: 'episode',
    key: 'episode:5',
    item: item({ id: 5, contentType: 'episode', title: 'Loose' }),
    newestTimestamp: 2,
    sourceName: 'A',
    trackedBytes: 1_000,
    episodeLabel: 'S01E04',
};
const ARCHIVE: DownloadLibraryEntity = {
    kind: 'catchup',
    key: 'catchup:6',
    item: item({ id: 6, contentType: 'catchup', title: 'News' }),
    newestTimestamp: 1,
    sourceName: 'A',
    trackedBytes: 1_000,
};

describe('libraryGroups', () => {
    it('puts series above movies and archives, each keeping its order', () => {
        const groups = libraryGroups([
            MOVIE,
            ARCHIVE,
            SERIES,
            OTHER_MOVIE,
            LOOSE_EPISODE,
        ]);

        expect(groups.map((group) => group.kind)).toEqual([
            'series',
            'movies',
            'replays',
        ]);
        expect(groups[0].rows).toEqual([SERIES]);
        expect(groups[0].cards).toEqual([LOOSE_EPISODE]);
        expect(groups[0].count).toBe(2);
        expect(groups[1].rows).toEqual([]);
        expect(groups[1].cards).toEqual([MOVIE, OTHER_MOVIE]);
        expect(groups[2].cards).toEqual([ARCHIVE]);
    });

    it('drops the kinds that have nothing on disk', () => {
        expect(libraryGroups([MOVIE]).map((group) => group.kind)).toEqual([
            'movies',
        ]);
        expect(libraryGroups([])).toEqual([]);
    });
});

describe('librarySpace', () => {
    it('sums the space per kind, films first, and counts every file', () => {
        const space = librarySpace([
            SERIES,
            MOVIE,
            LOOSE_EPISODE,
            ARCHIVE,
            OTHER_MOVIE,
        ]);

        expect(space.total).toBe(10_000);
        // 2 episodes in the series row, plus 4 single files.
        expect(space.files).toBe(6);
        expect(space.parts).toEqual([
            { kind: 'movies', bytes: 4_000, share: 40 },
            { kind: 'series', bytes: 5_000, share: 50 },
            { kind: 'replays', bytes: 1_000, share: 10 },
        ]);
    });

    it('leaves out an empty kind and ignores sizes it cannot trust', () => {
        const space = librarySpace([
            MOVIE,
            { ...OTHER_MOVIE, trackedBytes: Number.NaN },
            { ...ARCHIVE, trackedBytes: -5 },
        ]);

        expect(space.total).toBe(3_000);
        expect(space.files).toBe(3);
        expect(space.parts).toEqual([
            { kind: 'movies', bytes: 3_000, share: 100 },
        ]);
    });

    it('draws no part when nothing weighs anything', () => {
        expect(librarySpace([{ ...MOVIE, trackedBytes: 0 }]).parts).toEqual([]);
    });
});

describe('latestSeasonCells', () => {
    it('lights the episodes of the latest season and shows the gaps', () => {
        // Out of order, and episode 4 twice (a re-download).
        const cells = latestSeasonCells([
            episode(3, 2, 4),
            episode(1, 1, 3),
            episode(2, 2, 1),
            episode(4, 2, 4),
        ]);

        expect(cells).toEqual({
            season: 2,
            start: 1,
            cells: [true, false, false, true],
            present: [1, 4],
        });
    });

    it('keeps the last episodes when a season runs past one row', () => {
        const cells = latestSeasonCells([episode(1, 1, 2), episode(2, 1, 30)]);

        expect(cells?.start).toBe(30 - MAX_EPISODE_CELLS + 1);
        expect(cells?.cells).toHaveLength(MAX_EPISODE_CELLS);
        expect(cells?.cells[MAX_EPISODE_CELLS - 1]).toBe(true);
        expect(cells?.cells.slice(0, -1).every((on) => !on)).toBe(true);
        expect(cells?.present).toEqual([2, 30]);
    });

    it('fits exactly one row without clipping', () => {
        const cells = latestSeasonCells([episode(1, 1, MAX_EPISODE_CELLS)]);

        expect(cells?.start).toBe(1);
        expect(cells?.cells).toHaveLength(MAX_EPISODE_CELLS);
    });

    it('accepts a season 0 and ignores files without numbers', () => {
        expect(latestSeasonCells([episode(1, 0, 2), episode(2)])).toEqual({
            season: 0,
            start: 1,
            cells: [false, true],
            present: [2],
        });
        expect(latestSeasonCells([episode(1), episode(2, 1, 0)])).toBeNull();
        expect(latestSeasonCells([episode(1, 1.5, 2)])).toBeNull();
    });
});

describe('filterLibrary', () => {
    const all = [MOVIE, OTHER_MOVIE, SERIES, LOOSE_EPISODE];

    it('keeps everything for an empty or blank query', () => {
        expect(filterLibrary(all, '')).toBe(all);
        expect(filterLibrary(all, '   ')).toBe(all);
    });

    it('matches titles without case nor accents, series by their name', () => {
        expect(filterLibrary(all, 'ETE')).toEqual([OTHER_MOVIE]);
        expect(filterLibrary(all, ' largo ')).toEqual([MOVIE]);
        expect(filterLibrary(all, 'sakin')).toEqual([SERIES]);
        expect(filterLibrary(all, 'nothing')).toEqual([]);
    });

    it('folds accents and case', () => {
        expect(foldForSearch(' Été À Noël ')).toBe('ete a noel');
    });
});
