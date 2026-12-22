import { TestBed } from '@angular/core/testing';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    type DbCategoryType,
    XTREAM_DATA_SOURCE,
    type XtreamCategoryFromDb,
} from '../data-sources/xtream-data-source.interface';
import { XtreamCategoryRowsAhead } from './xtream-category-rows-ahead';
import { XTREAM_SHEET_AHEAD_FRESH_MS } from './xtream-kept-sheets';

// 3R-FICHE-ACCUEIL-LIGNE-CATEGORIE-SAUTE-F5 (the 5th window, 12 Dec 2026):
// an account's categories read while one of its cards is hovered, for the
// sheet's category line in its first frame.

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((done, fail) => {
        resolve = done;
        reject = fail;
    });
    return { promise, resolve, reject };
}

const settle = async (turns = 5) => {
    for (let turn = 0; turn < turns; turn++)
        await new Promise((done) => setTimeout(done, 0));
};

const category = (
    xtreamId: number,
    name: string,
    type: XtreamCategoryFromDb['type'] = 'movies'
): XtreamCategoryFromDb => ({
    id: 900 + xtreamId,
    name,
    playlist_id: 'p',
    type,
    xtream_id: xtreamId,
    hidden: false,
});

function setUp(sqlite = true) {
    const getAllCategories = jest.fn<
        Promise<XtreamCategoryFromDb[]>,
        [string, DbCategoryType]
    >(async (_playlistId, type) =>
        type === 'movies'
            ? [category(5, 'FR - Action')]
            : [category(7, 'FR - Drame', 'series')]
    );
    TestBed.configureTestingModule({
        providers: [
            { provide: XTREAM_DATA_SOURCE, useValue: { getAllCategories } },
            {
                provide: RuntimeCapabilitiesService,
                useValue: { supportsXtreamSqliteDataSource: sqlite },
            },
        ],
    });
    return {
        ahead: TestBed.inject(XtreamCategoryRowsAhead),
        getAllCategories,
    };
}

afterEach(() => TestBed.resetTestingModule());

describe('XtreamCategoryRowsAhead (3R-FICHE-ACCUEIL-LIGNE-CATEGORIE-SAUTE-F5)', () => {
    it("reads a film's or a series' categories of the base, for its account, under Electron", async () => {
        const { ahead, getAllCategories } = setUp();
        expect(ahead.peek('p', 'vod', 1_000)).toBeUndefined();

        ahead.readAhead('p', 'vod', 1_000);
        ahead.readAhead('p', 'series', 1_000);
        await settle();
        expect(getAllCategories.mock.calls).toEqual([
            ['p', 'movies'],
            ['p', 'series'],
        ]);
        expect(ahead.peek('p', 'vod', 1_000)).toEqual([
            category(5, 'FR - Action'),
        ]);
        expect(ahead.peek('p', 'series', 1_000)).toEqual([
            category(7, 'FR - Drame', 'series'),
        ]);
        expect(ahead.peek('q', 'vod', 1_000)).toBeUndefined();
    });

    it('reads nothing on the web: getAllCategories would ask the provider', async () => {
        const { ahead, getAllCategories } = setUp(false);

        ahead.readAhead('p', 'vod', 1_000);
        await settle();
        expect(getAllCategories).not.toHaveBeenCalled();
        expect(ahead.peek('p', 'vod', 1_000)).toBeUndefined();
    });

    it('reads once while the read runs or stays fresh, again past it; trusted as long as a sheet answer read ahead', async () => {
        const { ahead, getAllCategories } = setUp();
        const first = deferred<XtreamCategoryFromDb[]>();
        getAllCategories.mockReturnValueOnce(first.promise);

        ahead.readAhead('p', 'vod', 1_000);
        ahead.readAhead('p', 'vod', 1_050);
        await settle();
        expect(getAllCategories).toHaveBeenCalledTimes(1);
        first.resolve([category(5, 'FR - Action')]);
        await settle();

        ahead.readAhead('p', 'vod', 1_000 + XTREAM_SHEET_AHEAD_FRESH_MS);
        await settle();
        expect(getAllCategories).toHaveBeenCalledTimes(1);
        // Dated when its read began.
        expect(
            ahead.peek('p', 'vod', 1_000 + XTREAM_SHEET_AHEAD_FRESH_MS)
        ).toEqual([category(5, 'FR - Action')]);
        expect(
            ahead.peek('p', 'vod', 1_001 + XTREAM_SHEET_AHEAD_FRESH_MS)
        ).toBeUndefined();

        ahead.readAhead('p', 'vod', 1_001 + XTREAM_SHEET_AHEAD_FRESH_MS);
        await settle();
        expect(getAllCategories).toHaveBeenCalledTimes(2);
        expect(
            ahead.peek('p', 'vod', 1_001 + XTREAM_SHEET_AHEAD_FRESH_MS)
        ).toEqual([category(5, 'FR - Action')]);
    });

    it('keeps nothing from a failed read, and reads again at the next hover', async () => {
        const { ahead, getAllCategories } = setUp();
        const failed = deferred<XtreamCategoryFromDb[]>();
        getAllCategories.mockReturnValueOnce(failed.promise);

        ahead.readAhead('p', 'vod', 1_000);
        failed.reject(new Error('base busy'));
        await settle();
        expect(ahead.peek('p', 'vod', 1_000)).toBeUndefined();

        ahead.readAhead('p', 'vod', 1_010);
        await settle();
        expect(getAllCategories).toHaveBeenCalledTimes(2);
        expect(ahead.peek('p', 'vod', 1_010)).toEqual([
            category(5, 'FR - Action'),
        ]);
    });
});
