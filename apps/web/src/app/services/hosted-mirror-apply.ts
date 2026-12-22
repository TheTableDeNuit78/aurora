import type { EnvironmentInjector } from '@angular/core';
import { Store } from '@ngrx/store';
import { PlaylistActions } from '@iptvnator/m3u-state';
import { DataService, PlaylistStorageBackend } from '@iptvnator/services';
import { materializeSource } from '@iptvnator/services/source-sync';
import type { SourceDefinition } from '@iptvnator/shared/interfaces';

/**
 * Writes the phone's accounts into the PC's library (T3, C245 b), each under
 * the PC id it carries, the way IPTVnator's source sync writes a server's
 * account: its own fields (favourites, recently viewed, EPG choices) stay,
 * an M3U is read again only when its address or text changed. Resolves with
 * the ids written; the library on screen is read again when one was.
 */
export async function applyHostedMirrorIncoming(
    injector: EnvironmentInjector,
    sources: readonly SourceDefinition[]
): Promise<string[]> {
    const documents = injector.get(PlaylistStorageBackend).documentStore();
    if (!documents) return [];
    const data = injector.get(DataService);
    const written: string[] = [];
    for (const source of sources) {
        try {
            const current =
                (await documents.dbGetAppPlaylist(source.id)) ?? undefined;
            const next = await materializeSource(source, current, data);
            const result = await documents.dbUpsertAppPlaylist(next);
            if (result && result.success === false) continue;
            written.push(source.id);
        } catch {
            // Left out: the server's next pass brings it again.
        }
    }
    if (written.length > 0)
        injector.get(Store).dispatch(PlaylistActions.loadPlaylists());
    return written;
}
