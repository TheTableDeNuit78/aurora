import type { Playlist } from '@iptvnator/shared/interfaces';
import type { BrowserPlaylistStore } from '../playlist-storage-backend';

/** The phone's cache in memory, with the rules of its IndexedDB transactions. */
export function memoryPlaylistStore(
    rows: Map<string, Playlist>,
    patch: Partial<BrowserPlaylistStore> = {}
): BrowserPlaylistStore {
    const read = (id: string) => structuredClone(rows.get(id) ?? null);
    return {
        dbWithSourceCleanup: (operation) => operation(),
        dbGetAppPlaylist: async (id) => read(id),
        dbGetAppPlaylists: async () => [...rows.values()],
        dbMutateAppPlaylist: async (id, mutate) => {
            const next = mutate(read(id));
            rows.set(id, structuredClone(next));
            return next;
        },
        dbPruneAppPlaylist: async (id, revision, beforeDelete) => {
            const row = rows.get(id);
            if (!row || row.sourceSyncRevision !== revision) return false;
            beforeDelete();
            return rows.delete(id);
        },
        dbUpsertAppPlaylist: async (row) => {
            rows.set(row._id, structuredClone(row));
            return { success: true };
        },
        dbUpsertAppPlaylists: async (playlists) => {
            for (const row of playlists)
                rows.set(row._id, structuredClone(row));
            return { success: true, count: playlists.length };
        },
        dbDeletePlaylist: async (id) => {
            rows.delete(id);
            return { success: true };
        },
        dbDeleteAllPlaylists: async () => {
            rows.clear();
            return { success: true };
        },
        dbGetAppState: async () => null,
        dbSetAppState: async () => ({ success: true }),
        ...patch,
    };
}
