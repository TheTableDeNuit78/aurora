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
    it('names the keys the embedded MPV player, the outside MPV/VLC, the update channel, the remote control, the muted titles, the zoom and the portal pause kept', () => {
        expect([...RETIRED_STORE_KEYS].sort()).toEqual([
            'APP_UPDATE_CHANNEL',
            'EMBEDDED_MPV_AUTO_RECONNECT',
            'EMBEDDED_MPV_EXTRA_OPTIONS',
            'EMBEDDED_MPV_FRAME_COPY',
            'HOSTED_MIRROR_MUTED',
            'MPV_PLAYER_ARGUMENTS',
            'MPV_PLAYER_PATH',
            'MPV_REUSE_INSTANCE',
            'PORTAL_CONNECTIVITY_GUARD',
            'VLC_PLAYER_ARGUMENTS',
            'VLC_PLAYER_PATH',
            'VLC_REUSE_INSTANCE',
            'ZOOM_LEVEL',
            'remoteControl',
            'remoteControlPort',
        ]);
    });

    it('deletes each retired key still in the file, and only those', () => {
        const store = fakeStore([
            'EMBEDDED_MPV_FRAME_COPY',
            'EMBEDDED_MPV_AUTO_RECONNECT',
            'MPV_PLAYER_PATH',
            'VLC_REUSE_INSTANCE',
            'WINDOW_BOUNDS',
            'STARTUP_WINDOW_MODE',
        ]);

        forgetRetiredStoreKeys(store);

        expect(store.deleted.sort()).toEqual([
            'EMBEDDED_MPV_AUTO_RECONNECT',
            'EMBEDDED_MPV_FRAME_COPY',
            'MPV_PLAYER_PATH',
            'VLC_REUSE_INSTANCE',
        ]);
        expect([...store.left].sort()).toEqual([
            'STARTUP_WINDOW_MODE',
            'WINDOW_BOUNDS',
        ]);
    });

    it('writes nothing when no retired key is left (a delete rewrites the file)', () => {
        const store = fakeStore(['WINDOW_BOUNDS']);

        forgetRetiredStoreKeys(store);
        forgetRetiredStoreKeys(store);

        expect(store.deleted).toEqual([]);
    });

    it('forgets them once: a second start finds nothing to delete', () => {
        const store = fakeStore([...RETIRED_STORE_KEYS]);

        forgetRetiredStoreKeys(store);
        expect(store.deleted).toHaveLength(RETIRED_STORE_KEYS.length);
        forgetRetiredStoreKeys(store);

        expect(store.deleted).toHaveLength(RETIRED_STORE_KEYS.length);
        expect(store.left.size).toBe(0);
    });
});
