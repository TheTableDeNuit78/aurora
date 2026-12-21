import {
    XTREAM_CLIENT_USER_AGENT,
    xtreamServerCandidates,
} from '@iptvnator/shared/interfaces';
import { and, desc, eq } from 'drizzle-orm';
import * as schema from '../../database/schema';
import { requestWithValidatedRedirects } from '../../util/validated-axios';
import type { DownloadsDatabase } from './download-task';

/** How long one server may take to give the film's sheet. */
export const CATALOGUE_SHEET_TIMEOUT_MS = 10_000;

export type CatalogueSheetRead = (
    url: string,
    userAgent: string
) => Promise<unknown>;

async function readSheet(url: string, userAgent: string): Promise<unknown> {
    const response = await requestWithValidatedRedirects<unknown>(
        url,
        {
            method: 'GET',
            headers: { 'User-Agent': userAgent, Accept: 'application/json' },
            timeout: CATALOGUE_SHEET_TIMEOUT_MS,
        },
        { allowPrivateNetworks: true }
    );
    return response.data;
}

function backupsOf(payload: string | null): string[] {
    if (!payload) return [];
    try {
        const value = (JSON.parse(payload) as { backupServerUrls?: unknown })
            ?.backupServerUrls;
        return Array.isArray(value)
            ? value.filter((url): url is string => typeof url === 'string')
            : [];
    } catch {
        return [];
    }
}

/** `movie_data.container_extension`, letters and digits only; else `mp4`. */
function extensionOf(sheet: unknown): string {
    const data = (sheet as { movie_data?: { container_extension?: unknown } })
        ?.movie_data?.container_extension;
    return typeof data === 'string' && /^[a-z0-9]{1,5}$/iu.test(data)
        ? data
        : 'mp4';
}

/**
 * « Santé des serveurs » (4-19): what the speed test reads on an account that
 * finished no download — the newest film of its own catalogue, from the first
 * of its addresses that answers (the principal, then its backups), with the
 * account's player name. The old Aurora read one of its first films, always on
 * the principal. Chosen here, never sent by the page, like a download's
 * address. Null without a film, or for a source that is no Xtream account.
 */
export async function latestCatalogueFilm(
    db: DownloadsDatabase,
    playlistId: string,
    read: CatalogueSheetRead = readSheet
): Promise<{ url: string; headers: Record<string, string> } | null> {
    const [account] = await db
        .select({
            type: schema.playlists.type,
            serverUrl: schema.playlists.serverUrl,
            username: schema.playlists.username,
            password: schema.playlists.password,
            userAgent: schema.playlists.userAgent,
            payload: schema.playlists.payload,
        })
        .from(schema.playlists)
        .where(eq(schema.playlists.id, playlistId))
        .limit(1);
    if (
        account?.type !== 'xtream' ||
        !account.serverUrl ||
        !account.username ||
        !account.password
    ) {
        return null;
    }
    const [film] = await db
        .select({ xtreamId: schema.content.xtreamId })
        .from(schema.content)
        .innerJoin(
            schema.categories,
            eq(schema.content.categoryId, schema.categories.id)
        )
        .where(
            and(
                eq(schema.categories.playlistId, playlistId),
                eq(schema.content.type, 'movie')
            )
        )
        .orderBy(desc(schema.content.added), desc(schema.content.id))
        .limit(1);
    if (!film) return null;

    const username = account.username.trim();
    const password = account.password.trim();
    const userAgent = account.userAgent?.trim() || XTREAM_CLIENT_USER_AGENT;
    let failure: unknown = new Error('No server to ask');
    for (const server of xtreamServerCandidates(
        account.serverUrl,
        backupsOf(account.payload)
    )) {
        const sheet = new URL(`${server}/player_api.php`);
        sheet.search = new URLSearchParams({
            username,
            password,
            action: 'get_vod_info',
            vod_id: String(film.xtreamId),
        }).toString();
        try {
            const extension = extensionOf(await read(sheet.href, userAgent));
            return {
                url: `${server}/movie/${encodeURIComponent(username)}/${encodeURIComponent(password)}/${film.xtreamId}.${extension}`,
                headers: { 'User-Agent': userAgent },
            };
        } catch (error) {
            failure = error;
        }
    }
    throw failure;
}
