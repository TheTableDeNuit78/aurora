import { TestBed } from '@angular/core/testing';
import { signalStore } from '@ngrx/signals';
import {
    forgetHideWatchedChoices,
    RETIRED_HIDE_WATCHED_KEYS,
    withRetiredHideWatchedKeys,
} from './retired-hide-watched-keys';

const VOD = 'aurora-catalog-hide-watched-vod';
const SERIES = 'aurora-catalog-hide-watched-series';

/** A Map-backed `Storage`, the type of the renderer's `localStorage`. */
class FakeStorage implements Storage {
    private readonly entries = new Map<string, string>();
    [name: string]: unknown;

    get length(): number {
        return this.entries.size;
    }
    clear(): void {
        this.entries.clear();
    }
    getItem(key: string): string | null {
        return this.entries.get(key) ?? null;
    }
    key(index: number): string | null {
        return [...this.entries.keys()][index] ?? null;
    }
    removeItem(key: string): void {
        this.entries.delete(key);
    }
    setItem(key: string, value: string): void {
        this.entries.set(key, value);
    }
}

/** A root store with the feature, as `XtreamStore` has it. */
const createRootStore = () =>
    signalStore({ providedIn: 'root' }, withRetiredHideWatchedKeys());
let RootStore: ReturnType<typeof createRootStore>;
beforeEach(() => {
    RootStore = createRootStore();
});

describe('forgetHideWatchedChoices', () => {
    it('names the two keys « Masquer les vus » kept', () => {
        expect([...RETIRED_HIDE_WATCHED_KEYS].sort()).toEqual([SERIES, VOD]);
    });

    it('forgets both keys and leaves every other key alone', () => {
        const storage = new FakeStorage();
        storage.setItem(VOD, '1');
        storage.setItem(SERIES, '1');
        storage.setItem('aurora-other-key', 'kept');

        forgetHideWatchedChoices(storage);

        // both keys there → gone, another key untouched
        expect(storage.getItem('aurora-catalog-hide-watched-vod')).toBeNull();
        expect(
            storage.getItem('aurora-catalog-hide-watched-series')
        ).toBeNull();
        expect(storage.getItem('aurora-other-key')).toBe('kept');
        expect(storage.length).toBe(1);
    });

    it('writes nothing when neither key is there, nor on a second start', () => {
        const storage = new FakeStorage();
        storage.setItem('aurora-other-key', 'kept');
        const removeItem = jest.spyOn(storage, 'removeItem');

        forgetHideWatchedChoices(storage);

        // nothing there → nothing written
        expect(removeItem).not.toHaveBeenCalled();

        storage.setItem(VOD, '1');
        forgetHideWatchedChoices(storage);
        expect(removeItem).toHaveBeenCalledTimes(1);
        forgetHideWatchedChoices(storage);
        expect(removeItem).toHaveBeenCalledTimes(1);
        expect(storage.getItem('aurora-other-key')).toBe('kept');
    });

    it('forgets the one key left when the other is gone', () => {
        const storage = new FakeStorage();
        storage.setItem(SERIES, '');
        const removeItem = jest.spyOn(storage, 'removeItem');

        forgetHideWatchedChoices(storage);

        expect(removeItem).toHaveBeenCalledTimes(1);
        expect(removeItem).toHaveBeenCalledWith(SERIES);
        expect(storage.length).toBe(0);
    });

    it('leaves the start alone without a storage, or with one that refuses', () => {
        expect(() => forgetHideWatchedChoices(null)).not.toThrow();
        const storage = new FakeStorage();
        jest.spyOn(storage, 'getItem').mockImplementation(() => {
            throw new DOMException('denied', 'SecurityError');
        });
        const removeItem = jest.spyOn(storage, 'removeItem');
        expect(() => forgetHideWatchedChoices(storage)).not.toThrow();
        expect(removeItem).not.toHaveBeenCalled();

        const removing = new FakeStorage();
        removing.setItem(VOD, '1');
        jest.spyOn(removing, 'removeItem').mockImplementation(() => {
            throw new DOMException('denied', 'SecurityError');
        });
        expect(() => forgetHideWatchedChoices(removing)).not.toThrow();
    });
});

describe('withRetiredHideWatchedKeys, as a root store starts', () => {
    afterEach(() => {
        jest.restoreAllMocks();
        localStorage.clear();
        TestBed.resetTestingModule();
    });

    it("forgets the old choice from the renderer's localStorage", () => {
        localStorage.setItem(VOD, '1');
        localStorage.setItem(SERIES, '1');
        localStorage.setItem('aurora-other-key', 'kept');

        TestBed.inject(RootStore);

        expect(localStorage.getItem(VOD)).toBeNull();
        expect(localStorage.getItem(SERIES)).toBeNull();
        expect(localStorage.getItem('aurora-other-key')).toBe('kept');
    });

    it('writes nothing when the old choice is gone', () => {
        localStorage.setItem('aurora-other-key', 'kept');
        const removeItem = jest.spyOn(Storage.prototype, 'removeItem');

        TestBed.inject(RootStore);

        expect(removeItem).not.toHaveBeenCalled();
        expect(localStorage.getItem('aurora-other-key')).toBe('kept');
    });

    it('starts even when the renderer refuses its localStorage', () => {
        jest.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
            throw new DOMException('denied', 'SecurityError');
        });

        expect(() => TestBed.inject(RootStore)).not.toThrow();
    });
});
