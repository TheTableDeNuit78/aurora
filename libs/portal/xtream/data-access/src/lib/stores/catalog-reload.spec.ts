import type { XtreamAccountUpdated } from '@iptvnator/services';
import { reloadOnCatalogChange } from './catalog-reload';

/** The update's listeners, told by hand. */
class FakeUpdates {
    readonly listeners = new Set<(update: XtreamAccountUpdated) => void>();
    observeUpdates(
        listener: (update: XtreamAccountUpdated) => void
    ): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }
    tell(update: XtreamAccountUpdated): void {
        for (const listener of this.listeners) listener(update);
    }
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((ok) => {
        resolve = ok;
    });
    return { promise, resolve };
}

describe('reloadOnCatalogChange (R5-cache, C207 b, C216 a)', () => {
    let updates: FakeUpdates;
    let open: string | null;
    let store: {
        playlistId: () => string | null;
        updatePlaylist: jest.Mock<void, [{ updateDate: number }]>;
        reloadCategories: jest.Mock<Promise<void>, []>;
        reloadCachedContent: jest.Mock<Promise<void>, []>;
    };

    beforeEach(() => {
        updates = new FakeUpdates();
        open = null;
        store = {
            playlistId: () => open,
            updatePlaylist: jest.fn(),
            reloadCategories: jest.fn(() => Promise.resolve()),
            reloadCachedContent: jest.fn(() => Promise.resolve()),
        };
    });

    it('the open account reads its catalog again: the categories, then the rows', async () => {
        reloadOnCatalogChange(updates, store);
        open = 'p';
        const categories = deferred();
        store.reloadCategories.mockReturnValue(categories.promise);

        updates.tell({ playlistId: 'p', changed: true, updateDate: 7 });
        await settle();
        expect(store.reloadCategories).toHaveBeenCalledTimes(1);
        // The rows wait for the categories they sit in.
        expect(store.reloadCachedContent).not.toHaveBeenCalled();

        categories.resolve();
        await settle();
        expect(store.reloadCachedContent).toHaveBeenCalledTimes(1);
    });

    it('the open account takes the day its update wrote, at once, changed or not: its route does not re-open it (R5-cache-vide)', () => {
        reloadOnCatalogChange(updates, store);
        open = 'p';

        // Synchronous: told before the playlists' store, whose new day the
        // route compares with this one.
        updates.tell({ playlistId: 'p', changed: false, updateDate: 42 });
        expect(store.updatePlaylist).toHaveBeenCalledWith({ updateDate: 42 });
        // Nothing changed: nothing read again.
        expect(store.reloadCategories).not.toHaveBeenCalled();

        updates.tell({ playlistId: 'p', changed: true, updateDate: 43 });
        expect(store.updatePlaylist).toHaveBeenLastCalledWith({
            updateDate: 43,
        });
        expect(store.updatePlaylist.mock.invocationCallOrder[1]).toBeLessThan(
            store.reloadCategories.mock.invocationCallOrder[0]
        );
    });

    it('a list left unread writes no day: the account keeps the one it has', () => {
        reloadOnCatalogChange(updates, store);
        open = 'p';
        updates.tell({ playlistId: 'p', changed: true });
        expect(store.updatePlaylist).not.toHaveBeenCalled();
        expect(store.reloadCategories).toHaveBeenCalledTimes(1);
    });

    it('another account, or none open, reads nothing and keeps its day', async () => {
        reloadOnCatalogChange(updates, store);
        updates.tell({ playlistId: 'p', changed: true, updateDate: 7 });
        open = 'q';
        updates.tell({ playlistId: 'p', changed: true, updateDate: 7 });
        await settle();
        expect(store.updatePlaylist).not.toHaveBeenCalled();
        expect(store.reloadCategories).not.toHaveBeenCalled();
        expect(store.reloadCachedContent).not.toHaveBeenCalled();
    });

    it('a failed category reload reads no rows and throws nothing', async () => {
        reloadOnCatalogChange(updates, store);
        open = 'p';
        store.reloadCategories.mockRejectedValue(new Error('worker'));

        expect(() =>
            updates.tell({ playlistId: 'p', changed: true, updateDate: 7 })
        ).not.toThrow();
        await settle();
        expect(store.reloadCachedContent).not.toHaveBeenCalled();
    });

    it('stops listening when asked', () => {
        const stop = reloadOnCatalogChange(updates, store);
        expect(updates.listeners.size).toBe(1);
        stop();
        expect(updates.listeners.size).toBe(0);
    });
});
