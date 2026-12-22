import { signal, type Signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    type DbCategoryType,
    type IXtreamDataSource,
    XTREAM_DATA_SOURCE,
    type XtreamCategoryFromDb,
    XtreamCategoryRowsAhead,
    type XtreamPlaylistData,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import type { XtreamCategory } from '@iptvnator/shared/interfaces';
import {
    injectSheetCategoryName,
    sheetCategoryName,
    SheetCategoryNamesService,
    sheetMovieCategoryId,
} from './sheet-category-names.service';

/** A read whose answer the test gives when it chooses. */
function deferred<T>(): {
    readonly promise: Promise<T>;
    readonly resolve: (value: T) => void;
} {
    let resolve: (value: T) => void = () => undefined;
    const promise = new Promise<T>((done) => {
        resolve = done;
    });
    return { promise, resolve };
}

/**
 * 3R-FICHE-PUCE-LANGUE-CATEGORIE (Hugo, 7 Dec 2026, 03:14): the name of a
 * title's own category, for the sheet's line and its language chip — the
 * lists in memory first, else, on Electron only, one read of the local
 * base per account and kind, redone once the account is refreshed, and
 * asked again on the next demand after a failed read.
 */
describe('SheetCategoryNamesService', () => {
    const getAllCategories = jest.fn<
        Promise<XtreamCategoryFromDb[]>,
        [string, DbCategoryType]
    >();
    const currentPlaylist = signal<Pick<
        XtreamPlaylistData,
        'id' | 'updateDate'
    > | null>({ id: 'p1' });

    /** A category of the base (hidden: the lists leave it out). */
    const storedCategory = (
        xtreamId: number,
        name: string,
        playlistId = 'p1',
        type: XtreamCategoryFromDb['type'] = 'movies'
    ): XtreamCategoryFromDb => ({
        id: 900 + xtreamId,
        name,
        playlist_id: playlistId,
        type,
        xtream_id: xtreamId,
        hidden: true,
    });

    /** The open account, its lists in memory empty. */
    const withoutLists = () => ({
        currentPlaylist,
        vodCategories: signal([]),
        vodCategoriesPlaylistId: signal('p1'),
        serialCategories: signal([]),
    });

    /**
     * The store's fields the service reads, with the store's own types: the
     * lists may be left out (a test that never reaches them), the account
     * keeps only `id` and `updateDate` (its `importDate`, the listing's
     * fallback, is tested by `categoryNamesListing` itself).
     */
    type XtreamStoreFake = Partial<
        Pick<
            InstanceType<typeof XtreamStore>,
            'vodCategories' | 'vodCategoriesPlaylistId' | 'serialCategories'
        >
    > & {
        readonly currentPlaylist: Signal<Pick<
            XtreamPlaylistData,
            'id' | 'updateDate'
        > | null>;
    };

    function setup(
        store: XtreamStoreFake,
        sqlite = true
    ): SheetCategoryNamesService {
        const dataSource: Pick<IXtreamDataSource, 'getAllCategories'> = {
            getAllCategories,
        };
        const runtime: Pick<
            RuntimeCapabilitiesService,
            'supportsXtreamSqliteDataSource'
        > = { supportsXtreamSqliteDataSource: sqlite };
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamStore, useValue: store },
                { provide: XTREAM_DATA_SOURCE, useValue: dataSource },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
            ],
        });
        return TestBed.inject(SheetCategoryNamesService);
    }

    const flush = () => new Promise((done) => setTimeout(done, 0));

    beforeEach(() => {
        getAllCategories.mockReset().mockResolvedValue([]);
        currentPlaylist.set({ id: 'p1' });
    });

    afterEach(() => TestBed.resetTestingModule());

    it('names nothing, and reads no list, without a category id', async () => {
        // A store without lists: reading one would throw.
        const service = setup({ currentPlaylist });

        expect(service.name('movie', '')).toBeNull();
        expect(service.name('series', '  ')).toBeNull();
        expect(service.name('movie', null)).toBeNull();
        expect(service.name('series', undefined)).toBeNull();
        await flush();
        expect(getAllCategories).not.toHaveBeenCalled();
    });

    it('names nothing, and reads no list, without an open account', async () => {
        currentPlaylist.set(null);
        const service = setup({ currentPlaylist });

        expect(service.name('movie', '40')).toBeNull();
        expect(service.name('series', '30')).toBeNull();
        await flush();
        expect(getAllCategories).not.toHaveBeenCalled();
    });

    it('names nothing, and reads nothing, for an account without an id', async () => {
        currentPlaylist.set({ id: '' });
        const service = setup(withoutLists());

        expect(service.name('movie', '40')).toBeNull();
        expect(service.name('series', '30')).toBeNull();
        await flush();
        expect(getAllCategories).not.toHaveBeenCalled();
    });

    it('names from the lists in memory first, without reading the base', async () => {
        const service = setup({
            currentPlaylist,
            vodCategories: signal<XtreamCategory[]>([
                {
                    category_id: '40',
                    category_name: 'VOD | QC | Films',
                    parent_id: 0,
                },
            ]),
            vodCategoriesPlaylistId: signal('p1'),
            serialCategories: signal<XtreamCategory[]>([
                {
                    category_id: '30',
                    category_name: 'SÉRIES | QC',
                    parent_id: 0,
                },
            ]),
        });

        expect(service.name('movie', 40)).toBe('VOD | QC | Films');
        expect(service.name('movie', ' 40 ')).toBe('VOD | QC | Films');
        expect(service.name('series', '30')).toBe('SÉRIES | QC');
        await flush();
        expect(getAllCategories).not.toHaveBeenCalled();
    });

    it("never takes the film list of another account for the open one's", async () => {
        const service = setup({
            ...withoutLists(),
            vodCategories: signal<XtreamCategory[]>([
                {
                    category_id: '40',
                    category_name: 'VOD | QC | Films',
                    parent_id: 0,
                },
            ]),
            vodCategoriesPlaylistId: signal('p2'),
        });

        expect(service.name('movie', '40')).toBeNull();
        await flush();
        // The base answers no category (beforeEach): that empty answer is
        // kept, the next demand reads nothing more.
        expect(service.name('movie', '40')).toBeNull();
        await flush();
        expect(getAllCategories).toHaveBeenCalledTimes(1);
        expect(getAllCategories).toHaveBeenCalledWith('p1', 'movies');
    });

    it('reads the base once per account and kind, for every caller', async () => {
        getAllCategories
            .mockResolvedValueOnce([storedCategory(444, 'VOD | QC | Films')])
            .mockResolvedValueOnce([
                storedCategory(444, 'SÉRIES | QC', 'p1', 'series'),
            ]);
        const service = setup(withoutLists());

        expect(service.name('movie', '444')).toBeNull();
        expect(service.name('movie', 444)).toBeNull();
        // Started after the asking `computed`, never inside it.
        expect(getAllCategories).not.toHaveBeenCalled();
        await flush();
        expect(service.name('movie', '444')).toBe('VOD | QC | Films');
        expect(getAllCategories).toHaveBeenCalledTimes(1);
        expect(getAllCategories).toHaveBeenCalledWith('p1', 'movies');

        // The series are another read.
        expect(service.name('series', '444')).toBeNull();
        await flush();
        expect(getAllCategories).toHaveBeenCalledTimes(2);
        expect(getAllCategories).toHaveBeenLastCalledWith('p1', 'series');
        expect(service.name('series', '444')).toBe('SÉRIES | QC');
        expect(service.name('movie', '444')).toBe('VOD | QC | Films');
    });

    // 3R-FICHE-ACCUEIL-LIGNE-CATEGORIE-SAUTE-F5 (the 5th window, 12 Dec 2026;
    // Hugo, 18:32: « n'importe quel défaut qui donne des fausses choses ou
    // ment sur des trucs, etc. Pour le choix 530, faut le corriger. »): from
    // the home page after a start, no list in memory held the category, and
    // the line came a frame after the sheet's first one.
    it("names the category at its first demand from what its card's hover read, its own read still having the last word", async () => {
        const own = deferred<XtreamCategoryFromDb[]>();
        getAllCategories
            .mockResolvedValueOnce([storedCategory(444, 'VOD | QC | Films')])
            .mockReturnValueOnce(own.promise);
        const service = setup(withoutLists());
        TestBed.inject(XtreamCategoryRowsAhead).readAhead('p1', 'vod');
        await flush();
        expect(getAllCategories).toHaveBeenCalledTimes(1);

        // The sheet's first frame: its own read not answered yet.
        expect(service.name('movie', '444')).toBe('VOD | QC | Films');
        // Another account's sheet takes nothing of it.
        currentPlaylist.set({ id: 'p2' });
        expect(service.name('movie', '444')).toBeNull();
        currentPlaylist.set({ id: 'p1' });

        await flush();
        expect(getAllCategories).toHaveBeenCalledWith('p1', 'movies');
        own.resolve([storedCategory(444, 'VOD | QC | Nouveaux')]);
        await flush();
        expect(service.name('movie', '444')).toBe('VOD | QC | Nouveaux');
    });

    it("a sheet opened while its card's read runs names the category as soon as it answers", async () => {
        const hover = deferred<XtreamCategoryFromDb[]>();
        const own = deferred<XtreamCategoryFromDb[]>();
        getAllCategories
            .mockReturnValueOnce(hover.promise)
            .mockReturnValueOnce(own.promise);
        setup(withoutLists());
        TestBed.inject(XtreamCategoryRowsAhead).readAhead('p1', 'vod');
        const name = TestBed.runInInjectionContext(() =>
            injectSheetCategoryName(
                () => 'movie',
                () => '444'
            )
        );

        expect(name()).toBeNull();
        hover.resolve([storedCategory(444, 'VOD | QC | Films')]);
        await flush();
        expect(name()).toBe('VOD | QC | Films');
        expect(getAllCategories).toHaveBeenCalledTimes(2);
    });

    it('reads the base again for another account, never answering with the first one', async () => {
        getAllCategories
            .mockResolvedValueOnce([storedCategory(444, 'Compte 1')])
            .mockResolvedValueOnce([storedCategory(444, 'Compte 2', 'p2')]);
        const service = setup(withoutLists());
        service.name('movie', '444');
        await flush();
        expect(service.name('movie', '444')).toBe('Compte 1');

        currentPlaylist.set({ id: 'p2' });
        expect(service.name('movie', '444')).toBeNull();
        await flush();
        expect(getAllCategories).toHaveBeenCalledTimes(2);
        expect(getAllCategories).toHaveBeenLastCalledWith('p2', 'movies');
        expect(service.name('movie', '444')).toBe('Compte 2');
    });

    it('reads again when the account is refreshed, keeping its last names meanwhile', async () => {
        currentPlaylist.set({ id: 'p1', updateDate: 1 });
        getAllCategories.mockResolvedValueOnce([
            storedCategory(444, 'VOD | QC | Films'),
        ]);
        const service = setup(withoutLists());
        service.name('movie', '444');
        await flush();
        expect(service.name('movie', '444')).toBe('VOD | QC | Films');

        const refreshed = deferred<XtreamCategoryFromDb[]>();
        getAllCategories.mockReturnValueOnce(refreshed.promise);
        currentPlaylist.set({ id: 'p1', updateDate: 2 });
        expect(service.name('movie', '444')).toBe('VOD | QC | Films');
        await flush();
        expect(getAllCategories).toHaveBeenCalledTimes(2);
        expect(service.name('movie', '444')).toBe('VOD | QC | Films');

        refreshed.resolve([storedCategory(444, 'VOD | QC | Nouveaux')]);
        await flush();
        expect(service.name('movie', '444')).toBe('VOD | QC | Nouveaux');
        expect(getAllCategories).toHaveBeenCalledTimes(2);
    });

    it('keeps the last names when the refreshed read fails', async () => {
        currentPlaylist.set({ id: 'p1', updateDate: 1 });
        getAllCategories
            .mockResolvedValueOnce([storedCategory(444, 'VOD | QC | Films')])
            .mockRejectedValueOnce(new Error('base fermée'))
            .mockResolvedValueOnce([
                storedCategory(444, 'VOD | QC | Nouveaux'),
            ]);
        const service = setup(withoutLists());
        service.name('movie', '444');
        await flush();

        currentPlaylist.set({ id: 'p1', updateDate: 2 });
        expect(service.name('movie', '444')).toBe('VOD | QC | Films');
        await flush();
        expect(getAllCategories).toHaveBeenCalledTimes(2);
        // Without a demand, the failed refresh is never asked again.
        await flush();
        expect(getAllCategories).toHaveBeenCalledTimes(2);
        // The next demand keeps the last names and asks the failed
        // refresh again, once: its new names arrive.
        expect(service.name('movie', '444')).toBe('VOD | QC | Films');
        await flush();
        expect(getAllCategories).toHaveBeenCalledTimes(3);
        expect(getAllCategories).toHaveBeenLastCalledWith('p1', 'movies');
        expect(service.name('movie', '444')).toBe('VOD | QC | Nouveaux');
        await flush();
        expect(getAllCategories).toHaveBeenCalledTimes(3);
    });

    it('never lets an older answer replace a newer one', async () => {
        currentPlaylist.set({ id: 'p1', updateDate: 1 });
        const older = deferred<XtreamCategoryFromDb[]>();
        const newer = deferred<XtreamCategoryFromDb[]>();
        getAllCategories
            .mockReturnValueOnce(older.promise)
            .mockReturnValueOnce(newer.promise);
        const service = setup(withoutLists());
        service.name('movie', '444');
        await flush();
        currentPlaylist.set({ id: 'p1', updateDate: 2 });
        service.name('movie', '444');
        await flush();
        expect(getAllCategories).toHaveBeenCalledTimes(2);

        newer.resolve([storedCategory(444, 'Neuf')]);
        await flush();
        older.resolve([storedCategory(444, 'Vieux')]);
        await flush();

        expect(service.name('movie', '444')).toBe('Neuf');
    });

    it('a failed older read never starts the newer one again', async () => {
        currentPlaylist.set({ id: 'p1', updateDate: 1 });
        const newer = deferred<XtreamCategoryFromDb[]>();
        getAllCategories
            .mockRejectedValueOnce(new Error('base fermée'))
            .mockReturnValueOnce(newer.promise);
        const service = setup(withoutLists());
        service.name('movie', '444');
        currentPlaylist.set({ id: 'p1', updateDate: 2 });
        service.name('movie', '444');
        await flush();
        expect(getAllCategories).toHaveBeenCalledTimes(2);
        expect(service.name('movie', '444')).toBeNull();
        await flush();
        expect(getAllCategories).toHaveBeenCalledTimes(2);

        newer.resolve([storedCategory(444, 'Neuf')]);
        await flush();
        expect(service.name('movie', '444')).toBe('Neuf');
    });

    it('names nothing and throws nothing after a failed read, and reads again on the next demand', async () => {
        // zone.js keeps a lost rejection to itself (no `unhandledRejection`
        // for node): its own hook is the one that sees it.
        const zone = (
            globalThis as unknown as {
                Zone: { __symbol__(name: string): string } & Record<
                    string,
                    unknown
                >;
            }
        ).Zone;
        const hook = zone.__symbol__('unhandledPromiseRejectionHandler');
        const unhandled = jest.fn();
        zone[hook] = unhandled;
        try {
            getAllCategories
                .mockRejectedValueOnce(new Error('base fermée'))
                .mockResolvedValueOnce([
                    storedCategory(444, 'VOD | QC | Films'),
                ]);
            const service = setup(withoutLists());

            expect(service.name('movie', '444')).toBeNull();
            await flush();
            // Nothing asks again by itself (the sheet's signal: see "never loops on a failed read").
            expect(getAllCategories).toHaveBeenCalledTimes(1);

            let afterFailure: string | null | undefined;
            expect(() => {
                afterFailure = service.name('movie', '444');
            }).not.toThrow();
            expect(afterFailure).toBeNull();
            await flush();
            expect(getAllCategories).toHaveBeenCalledTimes(2);
            expect(service.name('movie', '444')).toBe('VOD | QC | Films');
            await flush();
            expect(unhandled).not.toHaveBeenCalled();
        } finally {
            zone[hook] = undefined;
        }
    });

    it('never loops on a failed read: the sheet asks again only on its next demand', async () => {
        getAllCategories.mockRejectedValue(new Error('base fermée'));
        setup(withoutLists());
        const categoryId = signal('444');
        const name = TestBed.runInInjectionContext(() =>
            injectSheetCategoryName(
                () => 'movie',
                () => categoryId()
            )
        );

        expect(name()).toBeNull();
        await flush();
        expect(name()).toBeNull();
        await flush();
        expect(name()).toBeNull();
        expect(getAllCategories).toHaveBeenCalledTimes(1);

        // Its next demand (another title on the sheet) asks once more, then
        // waits again.
        categoryId.set('445');
        expect(name()).toBeNull();
        await flush();
        expect(getAllCategories).toHaveBeenCalledTimes(2);
        expect(name()).toBeNull();
        await flush();
        expect(getAllCategories).toHaveBeenCalledTimes(2);
    });

    it('reads the base outside the asking computed: what the data source writes is never refused', async () => {
        const written = signal(0);
        getAllCategories.mockImplementation(() => {
            written.set(written() + 1);
            return Promise.resolve([]);
        });
        setup(withoutLists());
        const name = TestBed.runInInjectionContext(() =>
            injectSheetCategoryName(
                () => 'movie',
                () => '444'
            )
        );

        expect(() => name()).not.toThrow();
        expect(name()).toBeNull();
        await flush();
        expect(getAllCategories).toHaveBeenCalledTimes(1);
        expect(written()).toBe(1);
    });

    it('reads no base on the web', async () => {
        const service = setup(withoutLists(), false);

        expect(service.name('movie', '444')).toBeNull();
        await flush();
        expect(getAllCategories).not.toHaveBeenCalled();
    });

    it('names nothing, and throws nothing, without a data source', async () => {
        const store: XtreamStoreFake = withoutLists();
        const runtime: Pick<
            RuntimeCapabilitiesService,
            'supportsXtreamSqliteDataSource'
        > = { supportsXtreamSqliteDataSource: true };
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamStore, useValue: store },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
            ],
        });
        const service = TestBed.inject(SheetCategoryNamesService);

        expect(service.name('movie', '444')).toBeNull();
        await flush();
        expect(service.name('movie', '444')).toBeNull();
        // Nothing here can read the base; the guard itself (no data source)
        // is held by tsc (strict), not by this test.
        expect(getAllCategories).not.toHaveBeenCalled();
    });

    it('still names from the lists in memory without a data source', () => {
        const store: XtreamStoreFake = {
            ...withoutLists(),
            vodCategories: signal<XtreamCategory[]>([
                {
                    category_id: '40',
                    category_name: 'VOD | QC | Films',
                    parent_id: 0,
                },
            ]),
        };
        const runtime: Pick<
            RuntimeCapabilitiesService,
            'supportsXtreamSqliteDataSource'
        > = { supportsXtreamSqliteDataSource: true };
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamStore, useValue: store },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
            ],
        });
        const service = TestBed.inject(SheetCategoryNamesService);

        expect(service.name('movie', '40')).toBe('VOD | QC | Films');
    });

    it("never answers with a category of another account's", async () => {
        getAllCategories.mockResolvedValue([
            storedCategory(444, 'Autre compte', 'p2'),
        ]);
        const service = setup(withoutLists());
        service.name('movie', '444');
        await flush();

        expect(service.name('movie', '444')).toBeNull();
        await flush();
        expect(getAllCategories).toHaveBeenCalledTimes(1);
        expect(getAllCategories).toHaveBeenCalledWith('p1', 'movies');
    });

    it("names the open account's category by its provider id only", () => {
        expect(
            sheetCategoryName(
                [
                    storedCategory(444, 'Autre compte', 'p2'),
                    storedCategory(40, 'Pas celle-ci'),
                    storedCategory(444, 'VOD | QC | Films'),
                ],
                '444',
                'p1'
            )
        ).toBe('VOD | QC | Films');
        // The base's own id (900 + 444) is never a provider id.
        expect(
            sheetCategoryName(
                [storedCategory(444, 'VOD | QC | Films')],
                '1344',
                'p1'
            )
        ).toBeNull();
        // The base's xtream_id first; the provider's category_id without it.
        expect(
            sheetCategoryName(
                [
                    { xtream_id: 7, category_id: '40', name: 'Sept' },
                    { xtream_id: 40, name: 'Quarante' },
                ],
                '40',
                'p1'
            )
        ).toBe('Quarante');
        expect(
            sheetCategoryName([storedCategory(444, '   ')], '444', 'p1')
        ).toBeNull();
        expect(
            sheetCategoryName(
                [{ category_id: '40', category_name: ' VOD | QC | Films ' }],
                '40',
                'p1'
            )
        ).toBe('VOD | QC | Films');
        expect(
            sheetCategoryName(
                [
                    {
                        xtream_id: null,
                        category_id: null,
                        category_name: 'Sans id',
                    },
                ],
                'null',
                'p1'
            )
        ).toBeNull();
        // A provider id of 0 is an id like any other.
        expect(
            sheetCategoryName([{ xtream_id: 0, name: 'Zéro' }], '0', 'p1')
        ).toBe('Zéro');
        // A row without an id never answers, even to the text 'undefined'.
        expect(
            sheetCategoryName([{ category_name: 'Sans id' }], 'undefined', 'p1')
        ).toBeNull();
    });

    it("reads a film's own category id from the provider's answer", () => {
        expect(
            sheetMovieCategoryId({ movie_data: { category_id: '40' } })
        ).toBe('40');
        expect(sheetMovieCategoryId({ movie_data: { category_id: 40 } })).toBe(
            40
        );
        expect(
            sheetMovieCategoryId({ movie_data: { category_id: { id: 40 } } })
        ).toBeNull();
        expect(
            sheetMovieCategoryId({ movie_data: { category_id: true } })
        ).toBeNull();
        expect(
            sheetMovieCategoryId({ movie_data: { category_id: null } })
        ).toBeNull();
        expect(sheetMovieCategoryId(undefined)).toBeNull();
        expect(sheetMovieCategoryId({ movie_data: {} })).toBeNull();
        expect(sheetMovieCategoryId({ movie_data: null })).toBeNull();
        expect(sheetMovieCategoryId({ info: {} })).toBeNull();
        expect(sheetMovieCategoryId(null)).toBeNull();
        expect(sheetMovieCategoryId('40')).toBeNull();
    });
});
