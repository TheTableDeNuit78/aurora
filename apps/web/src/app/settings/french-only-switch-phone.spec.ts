import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { Playlist } from '@iptvnator/shared/interfaces';
import { PlaylistsService } from '@iptvnator/services';
import {
    XTREAM_DATA_SOURCE,
    type DbCategoryType,
    type IXtreamDataSource,
    type XtreamPcCategory,
    type XtreamPcCategoryChange,
    type XtreamPcCategoryLists,
} from '@iptvnator/portal/xtream/data-access';
import { FrenchOnlyPhoneSwitch } from './french-only-switch-phone';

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

interface PcRow extends XtreamPcCategory {
    readonly playlistId: string;
    readonly type: DbCategoryType;
}

function pcRow(
    xtreamId: number,
    name: string,
    hidden: boolean,
    type: DbCategoryType = 'movies',
    playlistId = 'xtream-1'
): PcRow {
    return { xtreamId, name, hidden, type, playlistId };
}

// 3R-FR-SEUL-TELEPHONE-F5 (Hugo, 8 Dec 2026 at 22:29: « fait le mtn pour que
// dufrancais »): the phone's switch, written by its PC.
describe('FrenchOnlyPhoneSwitch', () => {
    let pc: PcRow[];
    let playlists: Playlist[];
    let pcLists: XtreamPcCategoryLists | undefined;
    const read = jest.fn<
        ReturnType<XtreamPcCategoryLists['read']>,
        Parameters<XtreamPcCategoryLists['read']>
    >();
    const save = jest.fn<
        ReturnType<XtreamPcCategoryLists['save']>,
        Parameters<XtreamPcCategoryLists['save']>
    >();
    const getAllPlaylists = jest.fn<
        ReturnType<PlaylistsService['getAllPlaylists']>,
        Parameters<PlaylistsService['getAllPlaylists']>
    >();

    /** The PC writes a change, as its relay does: its rows change. */
    function pcWrites(
        playlistId: string,
        type: DbCategoryType,
        change: XtreamPcCategoryChange
    ): void {
        pc = pc.map((row) =>
            row.playlistId !== playlistId || row.type !== type
                ? row
                : change.hide.includes(row.xtreamId)
                  ? { ...row, hidden: true }
                  : change.show.includes(row.xtreamId)
                    ? { ...row, hidden: false }
                    : row
        );
    }

    function service(): FrenchOnlyPhoneSwitch {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: XTREAM_DATA_SOURCE,
                    useValue: {
                        pcCategoryLists: async () =>
                            pcLists as XtreamPcCategoryLists,
                    } satisfies Pick<IXtreamDataSource, 'pcCategoryLists'>,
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
        return TestBed.inject(FrenchOnlyPhoneSwitch);
    }

    const shownIn = (playlistId: string, type: DbCategoryType) =>
        save.mock.calls
            .filter(([id, t]) => id === playlistId && t === type)
            .map(([, , change]) => change);

    beforeEach(() => {
        pc = [
            pcRow(1, 'FR| Action', true, 'movies', 'xtream-1'),
            pcRow(2, 'EN| Action', true, 'movies', 'xtream-1'),
            pcRow(3, 'FR| Comédie', false, 'movies', 'xtream-1'),
            pcRow(4, 'SRS - NETFLIX KIDS', true, 'series', 'xtream-1'),
            pcRow(5, 'UK| BBC', true, 'live', 'xtream-2'),
        ];
        playlists = [
            playlist('xtream-1', true),
            playlist('m3u-1', false),
            playlist('xtream-2', true),
        ];
        getAllPlaylists.mockReset().mockImplementation(() => of(playlists));
        read.mockReset().mockImplementation(async (playlistId, type) =>
            pc.filter((row) => row.playlistId === playlistId && row.type === type)
        );
        save.mockReset().mockImplementation(async (playlistId, type, change) => {
            pcWrites(playlistId, type, change);
            return true;
        });
        pcLists = { read, save };
    });

    it('unticked: the PC shows every hidden one, of each account and type, in the provider ids', async () => {
        const shown = await service().show(false);

        expect(shown.count).toBe(4);
        expect(shown.pcAway).toBe(false);
        expect(shownIn('xtream-1', 'movies')).toEqual([
            { hide: [], show: [1, 2] },
        ]);
        expect(shownIn('xtream-1', 'series')).toEqual([
            { hide: [], show: [4] },
        ]);
        expect(shownIn('xtream-2', 'live')).toEqual([{ hide: [], show: [5] }]);
        // Never the M3U list, never a type with nothing hidden.
        expect(read).not.toHaveBeenCalledWith('m3u-1', expect.anything());
        expect(save).toHaveBeenCalledTimes(3);
    });

    it('ticked: only the French ones and those naming no language', async () => {
        const shown = await service().show(true);

        expect(shown.count).toBe(2);
        expect(shownIn('xtream-1', 'movies')).toEqual([{ hide: [], show: [1] }]);
        expect(shownIn('xtream-1', 'series')).toEqual([{ hide: [], show: [4] }]);
        expect(shownIn('xtream-2', 'live')).toEqual([]);
    });

    it('nothing hidden: nothing asked of the PC', async () => {
        pc = pc.map((row) => ({ ...row, hidden: false }));
        const shown = await service().show(false);

        expect(shown).toMatchObject({ count: 0, pcAway: false });
        expect(save).not.toHaveBeenCalled();
    });

    it('a page no PC feeds: nothing read, nothing asked', async () => {
        pcLists = undefined;
        const shown = await service().show(false);

        expect(shown).toMatchObject({ count: 0, pcAway: false });
        expect(getAllPlaylists).not.toHaveBeenCalled();
        expect(read).not.toHaveBeenCalled();
    });

    it('an account whose lists do not come from the PC is left alone', async () => {
        read.mockImplementation(async (playlistId, type) =>
            playlistId === 'xtream-1'
                ? null
                : pc.filter(
                      (row) => row.playlistId === playlistId && row.type === type
                  )
        );
        const shown = await service().show(false);

        expect(shown.count).toBe(1);
        expect(shownIn('xtream-2', 'live')).toEqual([{ hide: [], show: [5] }]);
        expect(save).toHaveBeenCalledTimes(1);
    });

    it('a list that cannot be read is skipped, the others still go', async () => {
        read.mockImplementation(async (playlistId, type) => {
            if (type === 'movies') throw new Error('catalog unreadable');
            return pc.filter(
                (row) => row.playlistId === playlistId && row.type === type
            );
        });
        const shown = await service().show(false);

        expect(shown.count).toBe(2);
        expect(shownIn('xtream-1', 'series')).toEqual([{ hide: [], show: [4] }]);
        expect(shownIn('xtream-2', 'live')).toEqual([{ hide: [], show: [5] }]);
    });

    it('the PC away: says so, stops asking, counts only what it wrote', async () => {
        save.mockImplementation(async (playlistId, type, change) => {
            if (type === 'series') return false;
            pcWrites(playlistId, type, change);
            return true;
        });
        const shown = await service().show(false);

        expect(shown).toMatchObject({ count: 2, pcAway: true });
        // Movies written, series refused: live never asked.
        expect(save).toHaveBeenCalledTimes(2);
        expect(shownIn('xtream-2', 'live')).toEqual([]);
    });

    it('a save that throws counts as the PC away', async () => {
        save.mockRejectedValue(new Error('offline'));
        const shown = await service().show(false);

        expect(shown).toMatchObject({ count: 0, pcAway: true });
    });

    it('the playlists unreadable: nothing asked', async () => {
        getAllPlaylists.mockImplementation(() =>
            throwError(() => new Error('storage down'))
        );
        const shown = await service().show(false);

        expect(shown).toMatchObject({ count: 0, pcAway: false });
        expect(read).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
    });

    it('« Annuler » hides exactly what it showed, each list on the PC', async () => {
        const switcher = service();
        const shown = await switcher.show(true);
        save.mockClear();

        await expect(shown.hideAgain()).resolves.toBe(true);
        expect(save.mock.calls).toEqual([
            ['xtream-1', 'movies', { hide: [1], show: [] }],
            ['xtream-1', 'series', { hide: [4], show: [] }],
        ]);
        expect(pc.filter((row) => row.hidden).map((row) => row.xtreamId)).toEqual(
            [1, 2, 4, 5]
        );
    });

    it('« Annuler » refused by the PC for one list: false, the others still asked', async () => {
        const shown = await service().show(false);
        save.mockReset().mockImplementation(async (_id, type) => type !== 'movies');

        await expect(shown.hideAgain()).resolves.toBe(false);
        expect(save).toHaveBeenCalledTimes(3);
    });

    it('« Annuler » whose request throws for one list: false, the others still asked', async () => {
        const shown = await service().show(false);
        save.mockReset().mockImplementation(async (_id, type) => {
            if (type === 'series') throw new Error('offline');
            return true;
        });

        await expect(shown.hideAgain()).resolves.toBe(false);
        expect(save.mock.calls.map(([id, type]) => [id, type])).toEqual([
            ['xtream-1', 'movies'],
            ['xtream-1', 'series'],
            ['xtream-2', 'live'],
        ]);
    });

    it('« Annuler » with the PC gone from the page: false, nothing asked', async () => {
        const shown = await service().show(false);
        save.mockClear();
        pcLists = undefined;

        await expect(shown.hideAgain()).resolves.toBe(false);
        expect(save).not.toHaveBeenCalled();
    });

    it('« Annuler » after a switch that showed nothing: nothing to hide, done', async () => {
        pc = [];
        const shown = await service().show(false);

        await expect(shown.hideAgain()).resolves.toBe(true);
        expect(save).not.toHaveBeenCalled();
    });

    it('two switches in a row: the second reads what the first wrote', async () => {
        let release: () => void = () => undefined;
        save.mockImplementationOnce(
            (playlistId, type, change) =>
                new Promise<boolean>((resolve) => {
                    release = () => {
                        pcWrites(playlistId, type, change);
                        resolve(true);
                    };
                })
        );
        const switcher = service();
        const first = switcher.show(false);
        const second = switcher.show(true);
        await new Promise((resolve) => setTimeout(resolve));
        // The first read live (nothing hidden) then movies, and waits for the
        // PC: the second has read nothing yet.
        expect(read.mock.calls).toEqual([
            ['xtream-1', 'live'],
            ['xtream-1', 'movies'],
        ]);
        release();

        await expect(first).resolves.toMatchObject({ count: 4 });
        // Everything shown by the first: nothing left for the second.
        await expect(second).resolves.toMatchObject({ count: 0 });
    });

    it('builds without the data source or the playlists; a switch then moves nothing', async () => {
        TestBed.configureTestingModule({});
        const switcher = TestBed.inject(FrenchOnlyPhoneSwitch);

        await expect(switcher.show(false)).resolves.toMatchObject({
            count: 0,
            pcAway: false,
        });
    });
});
