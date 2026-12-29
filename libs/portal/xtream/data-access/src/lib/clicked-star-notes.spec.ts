import { TestBed } from '@angular/core/testing';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { TranslateService } from '@ngx-translate/core';
import { signalStore } from '@ngrx/signals';
import { XTREAM_DATA_SOURCE } from './data-sources/xtream-data-source.interface';
import { withFavorites } from './with-favorites.feature';

const KEY = 'xtream-clicked-stars';
const DAY = 24 * 60 * 60 * 1000;

// 5-ETOILE-CLIC-PERDU-SI-PAGE-REFERMEE-F2: the star shows its click at once
// and the base follows; Aurora closed in between lost it without a word.
describe('a star clicked just before Aurora closes', () => {
    const identity = { tmdbId: 949, releaseYear: 1995 };
    const target = { id: 42, providerId: 42, type: 'movie' };
    const changed = jest.fn();
    let stored: boolean;
    let runtime: { supportsXtreamSqliteDataSource: boolean };
    let dataSource: Record<
        | 'addFavorite'
        | 'getContentByXtreamId'
        | 'getPlaylist'
        | 'isFavorite'
        | 'removeFavorite',
        jest.Mock
    >;
    const never = () => new Promise<never>(() => undefined);
    const settle = async () => {
        for (let turn = 0; turn < 10; turn++)
            await new Promise((resolve) => setTimeout(resolve));
    };
    const notes = () => JSON.parse(localStorage.getItem(KEY) ?? '{}');

    /** Aurora started again: another page, the same device and base. */
    const start = () => {
        TestBed.resetTestingModule();
        const Store = signalStore(withFavorites());
        TestBed.configureTestingModule({
            providers: [
                Store,
                {
                    provide: LazySnackBar,
                    useValue: { open: jest.fn().mockResolvedValue(null) },
                },
                {
                    provide: TranslateService,
                    useValue: { instant: (key: string) => key },
                },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                { provide: XTREAM_DATA_SOURCE, useValue: dataSource },
            ],
        });
        return TestBed.inject(Store);
    };
    type Store = ReturnType<typeof start>;
    const open = (store: Store) =>
        store.checkFavoriteStatus(42, 'p1', 'movie', identity);
    const click = (store: Store) =>
        store.toggleFavorite(42, 'p1', 'movie', 'back.jpg', identity);

    beforeEach(() => {
        stored = false;
        runtime = { supportsXtreamSqliteDataSource: false };
        dataSource = {
            addFavorite: jest.fn(async () => void (stored = true)),
            getContentByXtreamId: jest.fn().mockResolvedValue(null),
            getPlaylist: jest.fn().mockResolvedValue({ id: 'p1' }),
            isFavorite: jest.fn(async () => stored),
            removeFavorite: jest.fn(async () => void (stored = false)),
        };
        changed.mockClear();
        window.addEventListener('iptvnator-favorites-changed', changed);
    });

    afterEach(() => {
        window.removeEventListener('iptvnator-favorites-changed', changed);
        window.dispatchEvent(new Event('pageshow'));
        localStorage.clear();
    });

    it.each([true, false])(
        'is written at the next start, and shown until then: %s',
        async (starred) => {
            stored = !starred;
            const before = start();
            await open(before);
            // The page closes while the base is still asked for the title.
            dataSource.getContentByXtreamId.mockImplementationOnce(never);
            void click(before);
            expect(before.isFavorite()).toBe(starred);
            await settle();
            expect(stored).toBe(!starred);

            let account: (row: { id: string }) => void = () => undefined;
            dataSource.getPlaylist.mockReturnValueOnce(
                new Promise((resolve) => (account = resolve))
            );
            const after = start();
            await open(after);
            expect(after.isFavorite()).toBe(starred);
            account({ id: 'p1' });
            await settle();

            const write = starred
                ? dataSource.addFavorite
                : dataSource.removeFavorite;
            expect(write.mock.calls).toEqual([
                [
                    { ...target, identity },
                    'p1',
                    ...(starred ? ['back.jpg'] : []),
                ],
            ]);
            expect(stored).toBe(starred);
            expect(after.isFavorite()).toBe(starred);
            // Every other star on screen is read again.
            expect(changed).toHaveBeenCalledTimes(1);
            expect(notes()).toEqual({});

            // Nothing left: the next start asks and tells nothing.
            start();
            await settle();
            expect(write).toHaveBeenCalledTimes(1);
            expect(changed).toHaveBeenCalledTimes(1);
        }
    );

    it('leaves nothing once written or refused, and only the last of a double click', async () => {
        const store = start();
        await open(store);
        await click(store);
        expect(notes()).toEqual({});
        dataSource.removeFavorite.mockRejectedValueOnce(new Error('busy'));
        await click(store);
        expect(notes()).toEqual({});
        expect(store.isFavorite()).toBe(true);

        // Off is written, on is not: the first one's end leaves the second.
        dataSource.addFavorite.mockImplementationOnce(never);
        void click(store);
        void click(store);
        await settle();
        expect(stored).toBe(false);
        expect(notes()['p1:movie:42'].starred).toBe(true);
        start();
        await settle();
        expect(stored).toBe(true);
        expect(notes()).toEqual({});
    });

    it('is kept when the closing page itself breaks off its write', async () => {
        const store = start();
        await open(store);
        let breakOff: (error: Error) => void = () => undefined;
        dataSource.addFavorite.mockReturnValueOnce(
            new Promise((_resolve, reject) => (breakOff = reject))
        );
        const toggling = click(store);
        await settle();
        window.dispatchEvent(new Event('pagehide'));
        breakOff(new Error('Failed to fetch'));
        await toggling;
        expect(stored).toBe(false);
        const kept = localStorage.getItem(KEY) ?? '';

        // The page comes back after all: its own writes count again.
        window.dispatchEvent(new Event('pageshow'));
        await click(store);
        expect(stored).toBe(true);
        expect(notes()).toEqual({});

        stored = false;
        localStorage.setItem(KEY, kept);
        start();
        await settle();
        expect(stored).toBe(true);
    });

    it('waits for a start that can write it, a week at most, and gives way to another title under its number', async () => {
        const left = (at: number) =>
            localStorage.setItem(
                KEY,
                JSON.stringify({
                    'p1:movie:42': {
                        playlistId: 'p1',
                        type: 'movie',
                        xtreamId: 42,
                        starred: true,
                        at,
                    },
                })
            );
        runtime.supportsXtreamSqliteDataSource = true;
        left(Date.now() - 6 * DAY);
        // Its account, then its catalog row, then the base: not there yet.
        dataSource.getContentByXtreamId.mockResolvedValue({ id: 7 });
        dataSource.getPlaylist.mockResolvedValueOnce(null);
        start();
        await settle();
        dataSource.getContentByXtreamId.mockResolvedValueOnce(null);
        start();
        await settle();
        expect(dataSource.addFavorite).not.toHaveBeenCalled();
        dataSource.addFavorite.mockRejectedValueOnce(new Error('busy'));
        const store = start();
        await open(store);
        await settle();
        // Not written: the star tells what the base holds.
        expect(store.isFavorite()).toBe(false);
        expect(notes()).not.toEqual({});
        start();
        await settle();
        expect(dataSource.addFavorite).toHaveBeenLastCalledWith(
            { ...target, id: 7 },
            'p1',
            undefined
        );
        expect(stored).toBe(true);
        expect(notes()).toEqual({});

        left(Date.now());
        dataSource.addFavorite.mockRejectedValueOnce(
            new Error('XTREAM_FAVORITE_IDENTITY_CONFLICT')
        );
        start();
        await settle();
        expect(notes()).toEqual({});

        left(Date.now() - 8 * DAY);
        dataSource.addFavorite.mockClear();
        start();
        await settle();
        expect(dataSource.addFavorite).not.toHaveBeenCalled();
        expect(notes()).toEqual({});
    });

    it('gives way to a click made while it is being written', async () => {
        const before = start();
        await open(before);
        dataSource.getContentByXtreamId.mockImplementationOnce(never);
        void click(before);
        await settle();

        let account: (row: { id: string }) => void = () => undefined;
        dataSource.getPlaylist.mockReturnValueOnce(
            new Promise((resolve) => (account = resolve))
        );
        const after = start();
        await open(after);
        const off = click(after);
        expect(after.isFavorite()).toBe(false);
        account({ id: 'p1' });
        await expect(off).resolves.toBe(false);
        await settle();
        expect(dataSource.addFavorite).not.toHaveBeenCalled();
        expect(after.isFavorite()).toBe(false);
        expect(notes()).toEqual({});
    });

    it("writes what a list's own star shows, whatever the base held already", async () => {
        const store = start();
        const star = (starred: boolean, title?: typeof identity) =>
            store.toggleFavorite(42, 'p1', 'movie', undefined, title, starred);
        await expect(star(false)).resolves.toBe(false);
        expect(dataSource.addFavorite).not.toHaveBeenCalled();
        stored = true;
        await expect(star(true)).resolves.toBe(true);
        expect(dataSource.removeFavorite).not.toHaveBeenCalled();

        // The sheet opened on a click shows it too, its status never read.
        dataSource.getContentByXtreamId.mockImplementationOnce(never);
        void star(false, identity);
        await open(store);
        expect(store.isFavorite()).toBe(false);
        start();
        await settle();
        expect(stored).toBe(false);
    });
});
