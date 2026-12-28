import { randomUUID } from 'node:crypto';
import { type Playlist } from '@iptvnator/shared/interfaces';
import { sourceFromPlaylist } from '@iptvnator/shared/interfaces/source-definition';
import { databaseWorkerClient } from './database-worker-client';
import {
    HOSTED_MIRROR_DEVICE,
    HOSTED_MIRROR_LINKS,
    store,
} from './store.service';

/**
 * T3: who the PC is on its own server and which of its accounts the server
 * holds. Moved as they were out of `hosted-server.service.ts` (which reached
 * its 400 lines with C249 b), nothing changed.
 */

/** The PC's own device id on its server, made once. */
export function mirrorDeviceId(): string {
    const saved = store.get(HOSTED_MIRROR_DEVICE, '');
    if (typeof saved === 'string' && /^pc-[0-9a-f-]{36}$/.test(saved))
        return saved;
    const made = `pc-${randomUUID()}`;
    store.set(HOSTED_MIRROR_DEVICE, made);
    return made;
}

export const playlists = () =>
    databaseWorkerClient.request<Playlist[]>('DB_GET_APP_PLAYLISTS', {});

/**
 * Idea 174: an account's id on the PC's server, the one its phone knows it by:
 * most often the PC's own, another when the server already had the account.
 */
export function remoteAccountId(pcId: string): string {
    return store.get(HOSTED_MIRROR_LINKS, {})[pcId]?.remoteId ?? pcId;
}

/** The other way: the PC's own id of an account its phone names. */
export function pcAccountId(remoteId: string): string {
    const links = store.get(HOSTED_MIRROR_LINKS, {});
    return (
        Object.keys(links).find((id) => links[id].remoteId === remoteId) ??
        remoteId
    );
}

/** The PC's Xtream accounts its server holds: PC id and the server's id. */
export async function sharedXtreamAccounts() {
    const links = store.get(HOSTED_MIRROR_LINKS, {});
    return (await playlists())
        .filter(
            (playlist) =>
                links[playlist._id] &&
                sourceFromPlaylist(playlist, false).kind === 'xtream'
        )
        .map((playlist) => ({
            pcId: playlist._id,
            remoteId: links[playlist._id].remoteId,
        }));
}
