/**
 * A downloaded film or episode keeps its whole address, and an Xtream address
 * holds the account: `{server}/movie/{username}/{password}/{id}.{extension}`
 * (`XtreamUrlService`). Retry, Resume and the recovery of a missing file ask
 * that address again: once he changed the server or the password, they kept
 * asking the old one. So the addresses follow the account when it is saved,
 * from its page here (`updatePlaylist`) or from his phone (`upsertAppPlaylist`).
 */

import { and, eq, sql } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import { normalizeXtreamServerUrl } from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';

const { downloads, playlists } = schema;

export interface DownloadAccount {
    readonly serverUrl?: string | null;
    readonly username?: string | null;
    readonly password?: string | null;
}

/** The account as it stands, before `changes` that touch it are saved. */
export async function readDownloadAccount(
    db: AppDatabase,
    playlistId: string,
    changes: DownloadAccount
): Promise<DownloadAccount | undefined> {
    if (!changes.serverUrl && !changes.username && !changes.password) {
        return undefined;
    }
    const rows = await db
        .select({
            serverUrl: playlists.serverUrl,
            username: playlists.username,
            password: playlists.password,
        })
        .from(playlists)
        .where(eq(playlists.id, playlistId))
        .limit(1);
    return rows[0];
}

/** What every address of the account's films, then episodes, begins with. */
function addressStarts(account: DownloadAccount): string[] {
    const username = account.username?.trim();
    const password = account.password?.trim();
    if (!account.serverUrl || !username || !password) {
        return [];
    }
    let server: string;
    try {
        server = normalizeXtreamServerUrl(account.serverUrl);
    } catch {
        return [];
    }
    return ['movie', 'series'].map(
        (kind) =>
            `${server}/${kind}/${encodeURIComponent(username)}/${encodeURIComponent(password)}/`
    );
}

/**
 * Only an address that begins with the former account moves: a file served
 * from elsewhere (the provider's direct source, a backup server) stays. The
 * validator spoke for the former address: without it, a resume compares the
 * end of the file before adding a byte.
 */
export async function moveDownloadAddresses(
    db: AppDatabase,
    playlistId: string,
    before: DownloadAccount | undefined,
    changes: DownloadAccount
): Promise<void> {
    if (!before) {
        return;
    }
    const next = addressStarts({
        serverUrl: changes.serverUrl ?? before.serverUrl,
        username: changes.username ?? before.username,
        password: changes.password ?? before.password,
    });
    for (const [index, start] of addressStarts(before).entries()) {
        if (!next[index] || next[index] === start) {
            continue;
        }
        await db
            .update(downloads)
            .set({
                resumeValidator: null,
                url: sql`${next[index]} || substr(${downloads.url}, ${start.length + 1})`,
            })
            .where(
                and(
                    eq(downloads.playlistId, playlistId),
                    sql`substr(${downloads.url}, 1, ${start.length}) = ${start}`
                )
            );
    }
}
