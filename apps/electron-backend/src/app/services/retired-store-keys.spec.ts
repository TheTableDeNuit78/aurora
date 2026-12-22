import {
    forgetRetiredStoreKeys,
    RETIRED_STORE_KEYS,
    type RetiredKeysStore,
} from './retired-store-keys';

function fakeStore(keys: string[]): RetiredKeysStore & {
    deleted: string[];
    left: Set<string>;
} {
    const left = new Set(keys);
    const deleted: string[] = [];
    return {
        deleted,
        left,
        has: (key: string) => left.has(key),
        delete: (key: string) => {
            deleted.push(key);
            left.delete(key);
        },
    };
}

describe('forgetRetiredStoreKeys', () => {
    it('names the three keys the embedded MPV player kept', () => {
        expect([...RETIRED_STORE_KEYS].sort()).toEqual([
            'EMBEDDED_MPV_AUTO_RECONNECT',
            'EMBEDDED_MPV_EXTRA_OPTIONS',
            'EMBEDDED_MPV_FRAME_COPY',
        ]);
    });

    it('deletes each retired key still in the file, and only those', () => {
        const store = fakeStore([
            'EMBEDDED_MPV_FRAME_COPY',
            'EMBEDDED_MPV_AUTO_RECONNECT',
            'MPV_PLAYER_PATH',
            'WINDOW_BOUNDS',
        ]);

        forgetRetiredStoreKeys(store);

        expect(store.deleted.sort()).toEqual([
            'EMBEDDED_MPV_AUTO_RECONNECT',
            'EMBEDDED_MPV_FRAME_COPY',
        ]);
        expect([...store.left].sort()).toEqual([
            'MPV_PLAYER_PATH',
            'WINDOW_BOUNDS',
        ]);
    });

    it('writes nothing when no retired key is left (a delete rewrites the file)', () => {
        const store = fakeStore(['MPV_PLAYER_PATH']);

        forgetRetiredStoreKeys(store);
        forgetRetiredStoreKeys(store);

        expect(store.deleted).toEqual([]);
    });

    it('forgets them once: a second start finds nothing to delete', () => {
        const store = fakeStore([...RETIRED_STORE_KEYS]);

        forgetRetiredStoreKeys(store);
        expect(store.deleted).toHaveLength(3);
        forgetRetiredStoreKeys(store);

        expect(store.deleted).toHaveLength(3);
        expect(store.left.size).toBe(0);
    });
});
