import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { Playlist } from '@iptvnator/shared/interfaces';
import {
    DatabaseService,
    PlaylistsService,
    XCategoryFromDb,
} from '@iptvnator/services';
import {
    categoriesShownBySwitch,
    FrenchOnlySwitchService,
} from './french-only-switch';

type CategoryType = XCategoryFromDb['type'];

function category(
    id: number,
    name: string,
    hidden: boolean,
    type: CategoryType = 'movies',
    playlistId = 'xtream-1'
): XCategoryFromDb {
    return { id, name, hidden, type, playlist_id: playlistId, xtream_id: id };
}

// What `PlaylistsService.getAllPlaylists` resolves: whole playlists.
function playlist(id: string, xtream: boolean): Playlist {
    return {
        _id: id,
        title: id,
        count: 0,
        importDate: '2026-12-08T00:00:00.000Z',
        lastUsage: '2026-12-08T00:00:00.000Z',
        autoRefresh: false,
        ...(xtream
            ? { serverUrl: 'http://x', username: 'u', password: 'p' }
            : { url: 'http://list.m3u' }),
    };
}

// C414 A (Hugo, 8 Dec 2026 at 21:12: « si j'active ou si je desactive ca
// montre ou se cache et je cache jamais de categori »).
describe('categoriesShownBySwitch', () => {
    const rows = [
        category(1, 'FR| Action', true),
        category(2, 'EN| Action', true),
        category(3, 'SRS - NETFLIX KIDS', true),
        category(4, 'VOD - أفلام أجنبية', true),
        category(5, 'FR| Comédie', false),
        category(6, 'DE| Krimi', false),
    ];

    it('ticked: shows the hidden French ones and those naming no language, never another language', () => {
        expect(categoriesShownBySwitch(rows, true).map((r) => r.id)).toEqual([
            1, 3,
        ]);
    });

    it('unticked: shows every hidden one, all the languages', () => {
        expect(categoriesShownBySwitch(rows, false).map((r) => r.id)).toEqual([
            1, 2, 3, 4,
        ]);
    });

    it('reads a stored 1 as hidden and a 0 as shown', () => {
        const stored = [
            { id: 7, name: 'FR| Drame', hidden: 1 },
            { id: 8, name: 'FR| Western', hidden: 0 },
        ];
        expect(categoriesShownBySwitch(stored, true).map((r) => r.id)).toEqual(
            [7]
        );
    });

    it('shows nothing when nothing is hidden', () => {
        expect(
            categoriesShownBySwitch([category(9, 'EN| News', false)], false)
        ).toEqual([]);
    });
});

describe('FrenchOnlySwitchService, built with the settings form', () => {
    // The settings page builds it on opening: neither the playlists nor the
    // database (nor its IndexedDB store) are built then, only on a switch.
    it('builds without them, and a switch that cannot read them moves nothing', async () => {
        TestBed.configureTestingModule({});
        const service = TestBed.inject(FrenchOnlySwitchService);
        await expect(service.show(true)).resolves.toEqual([]);
        await expect(service.hideAgain([1])).resolves.toBe(false);
    });
});

describe('FrenchOnlySwitchService', () => {
    let service: FrenchOnlySwitchService;
    let catalog: XCategoryFromDb[];
    let playlists: Playlist[];
    const getAllXtreamCategories = jest.fn<
        ReturnType<DatabaseService['getAllXtreamCategories']>,
        Parameters<DatabaseService['getAllXtreamCategories']>
    >();
    const updateCategoryVisibility = jest.fn<
        ReturnType<DatabaseService['updateCategoryVisibility']>,
        Parameters<DatabaseService['updateCategoryVisibility']>
    >();
    const getAllPlaylists = jest.fn<
        ReturnType<PlaylistsService['getAllPlaylists']>,
        Parameters<PlaylistsService['getAllPlaylists']>
    >();

    beforeEach(() => {
        catalog = [
            category(1, 'FR| Action', true, 'movies', 'xtream-1'),
            category(2, 'EN| Action', true, 'movies', 'xtream-1'),
            category(3, 'FR| Séries', true, 'series', 'xtream-1'),
            category(4, 'FR| TF1', true, 'live', 'xtream-2'),
            category(5, 'UK| BBC', true, 'live', 'xtream-2'),
            category(6, 'FR| M3U', true, 'movies', 'm3u-1'),
        ];
        playlists = [
            playlist('xtream-1', true),
            playlist('m3u-1', false),
            playlist('xtream-2', true),
        ];
        getAllPlaylists.mockReset().mockImplementation(() => of(playlists));
        getAllXtreamCategories
            .mockReset()
            .mockImplementation(async (playlistId, type) =>
                catalog.filter(
                    (row) => row.playlist_id === playlistId && row.type === type
                )
            );
        updateCategoryVisibility.mockReset().mockResolvedValue(true);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: DatabaseService,
                    useValue: {
                        getAllXtreamCategories,
                        updateCategoryVisibility,
                    } satisfies Pick<
                        DatabaseService,
                        'getAllXtreamCategories' | 'updateCategoryVisibility'
                    >,
                },
                {
                    provide: PlaylistsService,
                    useValue: { getAllPlaylists } satisfies Pick<
                        PlaylistsService,
                        'getAllPlaylists'
                    >,
                },
            ],
        });
        service = TestBed.inject(FrenchOnlySwitchService);
    });

    it('ticked: shows the French ones of every Xtream account and type, in one explicit write', async () => {
        await expect(service.show(true)).resolves.toEqual([1, 3, 4]);
        expect(updateCategoryVisibility).toHaveBeenCalledTimes(1);
        expect(updateCategoryVisibility).toHaveBeenCalledWith(
            [1, 3, 4],
            false,
            true
        );
    });

    it('unticked: shows every hidden one of the Xtream accounts', async () => {
        await expect(service.show(false)).resolves.toEqual([1, 2, 3, 4, 5]);
        expect(updateCategoryVisibility).toHaveBeenCalledWith(
            [1, 2, 3, 4, 5],
            false,
            true
        );
    });

    it('reads no category of a playlist that is not an Xtream account', async () => {
        await service.show(false);
        const read = getAllXtreamCategories.mock.calls.map(([id]) => id);
        expect(read).not.toContain('m3u-1');
        expect(getAllXtreamCategories.mock.calls).toEqual([
            ['xtream-1', 'live'],
            ['xtream-1', 'movies'],
            ['xtream-1', 'series'],
            ['xtream-2', 'live'],
            ['xtream-2', 'movies'],
            ['xtream-2', 'series'],
        ]);
    });

    it('writes nothing when nothing is hidden', async () => {
        catalog = catalog.map((row) => ({ ...row, hidden: false }));
        await expect(service.show(false)).resolves.toEqual([]);
        expect(updateCategoryVisibility).not.toHaveBeenCalled();
    });

    it('a refused write resolves none: nothing to undo', async () => {
        updateCategoryVisibility.mockResolvedValue(false);
        await expect(service.show(true)).resolves.toEqual([]);
    });

    it('an unread list writes nothing and resolves none', async () => {
        getAllXtreamCategories.mockRejectedValueOnce(new Error('worker'));
        await expect(service.show(true)).resolves.toEqual([]);
        expect(updateCategoryVisibility).not.toHaveBeenCalled();
    });

    it('unread accounts write nothing and resolve none', async () => {
        getAllPlaylists.mockImplementation(() =>
            throwError(() => new Error('store'))
        );
        await expect(service.show(true)).resolves.toEqual([]);
        expect(updateCategoryVisibility).not.toHaveBeenCalled();
    });

    it('« Annuler » hides exactly them again, explicit', async () => {
        await expect(service.hideAgain([1, 3])).resolves.toBe(true);
        expect(updateCategoryVisibility).toHaveBeenCalledWith(
            [1, 3],
            true,
            true
        );
    });

    it('« Annuler » refused or thrown resolves false', async () => {
        updateCategoryVisibility.mockResolvedValueOnce(false);
        await expect(service.hideAgain([1])).resolves.toBe(false);
        updateCategoryVisibility.mockRejectedValueOnce(new Error('worker'));
        await expect(service.hideAgain([1])).resolves.toBe(false);
    });

    it('« Annuler » with nothing shown writes nothing', async () => {
        await expect(service.hideAgain([])).resolves.toBe(true);
        expect(updateCategoryVisibility).not.toHaveBeenCalled();
    });
});
