import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { noteCollectionWrite } from '@iptvnator/portal/shared/util';
import {
    FavoritesService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { of } from 'rxjs';
import { XtreamFavoriteMarksService } from './portal-channels-list/xtream-favorite-marks.service';
import {
    injectXtreamGridFavorites,
    xtreamGridFavoriteType,
    type XtreamGridFavoriteType,
} from './xtream-grid-favorites';

/**
 * C68 A (Hugo, 18 Nov 2026 at 14:00): the star on each card of Films, Series
 * and Direct — which of the grid's titles are favourites, and the toggle.
 */
describe('injectXtreamGridFavorites', () => {
    const playlist = signal<{ id: string } | null>({ id: 'account-1' });
    const contentState = signal('ready');
    const type = signal<XtreamGridFavoriteType | null>('movie');
    const favorites = [
        { type: 'movie', xtream_id: 11 },
        { type: 'movie', xtream_id: 12 },
        { type: 'series', xtream_id: 11 },
        { type: 'live', xtream_id: 30 },
    ];
    const getFavorites = jest.fn(() => of(favorites));
    const toggleFavorite = jest.fn(async () => true);
    const settle = async (): Promise<void> => {
        for (let turn = 0; turn < 4; turn += 1) {
            TestBed.flushEffects();
            await new Promise((resolve) => setTimeout(resolve));
        }
    };
    const create = () =>
        TestBed.runInInjectionContext(() => injectXtreamGridFavorites(type));

    beforeEach(() => {
        playlist.set({ id: 'account-1' });
        contentState.set('ready');
        type.set('movie');
        getFavorites.mockClear();
        toggleFavorite.mockReset();
        toggleFavorite.mockResolvedValue(true);
        TestBed.configureTestingModule({
            providers: [
                { provide: FavoritesService, useValue: { getFavorites } },
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: playlist,
                        selectedTypeContentReady: computed(
                            () => contentState() === 'ready'
                        ),
                        toggleFavorite,
                    },
                },
            ],
        });
    });

    it('names the types as favourites do', () => {
        expect(xtreamGridFavoriteType('vod')).toBe('movie');
        expect(xtreamGridFavoriteType('series')).toBe('series');
        expect(xtreamGridFavoriteType('live')).toBe('live');
        expect(xtreamGridFavoriteType(null)).toBeNull();
        expect(xtreamGridFavoriteType('itv')).toBeNull();
    });

    it("gives the account's favourite films by provider id, and nothing of another type", async () => {
        const grid = create();
        await settle();

        expect(getFavorites).toHaveBeenCalledWith('account-1', false);
        expect([...(grid.ids() ?? [])]).toEqual(['11', '12']);

        type.set('live');
        expect(grid.ids()).toBeNull();
        await settle();
        expect([...(grid.ids() ?? [])]).toEqual(['30']);
    });

    it('reads nothing before the section is loaded, nor in the turn that loads it', async () => {
        contentState.set('loading');
        const grid = create();
        await settle();
        expect(getFavorites).not.toHaveBeenCalled();
        expect(grid.ids()).toBeNull();

        contentState.set('ready');
        TestBed.flushEffects();
        expect(getFavorites).not.toHaveBeenCalled();
        await settle();
        expect(getFavorites).toHaveBeenCalledTimes(1);
    });

    it('reads again when a favourite changes elsewhere', async () => {
        create();
        await settle();
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        await settle();

        expect(getFavorites).toHaveBeenCalledTimes(2);
    });

    // 5-ETOILES-RETOUR-VIDES-F3: the page is built again at each visit, and
    // no card had its star until the base had answered.
    it('has the stars of the last visit at once, and the same ones wake no card', async () => {
        create();
        await settle();
        contentState.set('loading');
        const grid = create();
        const shown = grid.ids();
        expect([...(shown ?? [])]).toEqual(['11', '12']);
        expect(getFavorites).toHaveBeenCalledTimes(1);

        // Read again behind them (the first grid is still there too).
        contentState.set('ready');
        await settle();
        expect(getFavorites.mock.calls.length).toBeGreaterThan(1);
        expect(grid.ids()).toBe(shown);

        // Another type has its own, known since that same reading; back on
        // this one, before any other.
        getFavorites.mockClear();
        type.set('series');
        TestBed.flushEffects();
        expect([...(grid.ids() ?? [])]).toEqual(['11']);
        type.set('movie');
        TestBed.flushEffects();
        expect([...(grid.ids() ?? [])]).toEqual(['11', '12']);
        expect(getFavorites).not.toHaveBeenCalled();
    });

    it.each([
        ['written since', () => noteCollectionWrite('favorites')],
        [
            'told by another page',
            () =>
                window.dispatchEvent(new Event('iptvnator-favorites-changed')),
        ],
        [
            'written while they were read',
            async () => {
                getFavorites.mockImplementation(() => {
                    noteCollectionWrite('favorites');
                    return of(favorites);
                });
                create();
                await settle();
                getFavorites.mockImplementation(() => of(favorites));
            },
        ],
    ])('waits for the base after a favourite %s', async (_case, change) => {
        create();
        await settle();
        await change();

        const grid = create();
        expect(grid.ids()).toBeNull();
        await settle();
        expect([...(grid.ids() ?? [])]).toEqual(['11', '12']);
    });

    it('follows a heart toggled in a channel list of the same account', async () => {
        const grid = create();
        await settle();
        TestBed.inject(XtreamFavoriteMarksService).notify({
            playlistId: 'account-1',
            key: 'movie:13',
            isFavorite: true,
        });
        TestBed.inject(XtreamFavoriteMarksService).notify({
            playlistId: 'account-2',
            key: 'movie:14',
            isFavorite: true,
        });

        expect([...(grid.ids() ?? [])]).toEqual(['11', '12', '13']);
    });

    it('toggles through the store, then tells the lists and the pages', async () => {
        const grid = create();
        await settle();
        const notify = jest.spyOn(
            TestBed.inject(XtreamFavoriteMarksService),
            'notify'
        );
        const changed = jest.fn();
        window.addEventListener('iptvnator-favorites-changed', changed);

        grid.toggle({ xtream_id: 13, title: 'Dune' });
        await settle();

        // The store writes what this star shows since the click.
        expect(toggleFavorite).toHaveBeenCalledWith(
            13,
            'account-1',
            'movie',
            undefined,
            undefined,
            true
        );
        expect([...(grid.ids() ?? [])]).toEqual(['11', '12', '13']);
        expect(notify).toHaveBeenCalledWith({
            playlistId: 'account-1',
            key: 'movie:13',
            isFavorite: true,
        });
        expect(changed).toHaveBeenCalledTimes(1);
        // Its own news is not read back from the database.
        expect(getFavorites).toHaveBeenCalledTimes(1);
        // And the next visit has it at once.
        expect([...(create().ids() ?? [])]).toEqual(['11', '12', '13']);
        window.removeEventListener('iptvnator-favorites-changed', changed);
    });

    it('lights the star at the click, and takes it back when nothing was written', async () => {
        let answer: (isFavorite: boolean) => void = () => undefined;
        toggleFavorite.mockReturnValue(
            new Promise<boolean>((resolve) => (answer = resolve))
        );
        const grid = create();
        await settle();

        grid.toggle({ xtream_id: 13 });
        expect([...(grid.ids() ?? [])]).toEqual(['11', '12', '13']);

        answer(false);
        await settle();
        expect([...(grid.ids() ?? [])]).toEqual(['11', '12']);
    });

    it('tells nobody when the write did not change anything', async () => {
        toggleFavorite.mockResolvedValue(true);
        const grid = create();
        await settle();
        const changed = jest.fn();
        window.addEventListener('iptvnator-favorites-changed', changed);

        // 11 is a favourite: a failed removal gives `true` back.
        grid.toggle({ xtream_id: 11 });
        await settle();

        expect([...(grid.ids() ?? [])]).toEqual(['11', '12']);
        expect(changed).not.toHaveBeenCalled();
        window.removeEventListener('iptvnator-favorites-changed', changed);
    });

    it('does nothing without an account or a provider id', async () => {
        const grid = create();
        await settle();
        grid.toggle({ title: 'no id' });
        grid.toggle({ xtream_id: 0 });
        playlist.set(null);
        grid.toggle({ xtream_id: 13 });

        expect(toggleFavorite).not.toHaveBeenCalled();
    });
});
