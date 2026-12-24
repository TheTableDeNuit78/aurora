import { eq, or, sql } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';

/**
 * Get a single EPG channel mapping by lookup key.
 */
export async function getEpgMapping(
    db: AppDatabase,
    channelKey: string
): Promise<{
    id: number;
    channelKey: string;
    epgChannelId: string;
    playlistId: string | null;
} | null> {
    const rows = await db
        .select({
            id: schema.epgChannelMappings.id,
            channelKey: schema.epgChannelMappings.channelKey,
            epgChannelId: schema.epgChannelMappings.epgChannelId,
            playlistId: schema.epgChannelMappings.playlistId,
        })
        .from(schema.epgChannelMappings)
        .where(eq(schema.epgChannelMappings.channelKey, channelKey))
        .limit(1);

    return rows[0] ?? null;
}

/**
 * Batch lookup of EPG channel mappings for multiple keys.
 * Returns a Map of channelKey → epgChannelId (only for keys that have mappings).
 *
 * The table is read whole: its links are made by hand, one at a time, so it
 * holds few of them, while a list asks for all its channels at once, twice a
 * minute, in the process that holds the whole app. Looked up by their keys,
 * ten thousand channels took 18 ms, linked or not
 * (5-LIENS-DU-GUIDE-TOUTES-LES-CHAINES-F1).
 */
export async function getEpgMappingsBatch(
    db: AppDatabase,
    channelKeys: string[]
): Promise<Map<string, string>> {
    if (channelKeys.length === 0) {
        return new Map();
    }

    const asked = new Set(channelKeys);
    const links = await db
        .select({
            channelKey: schema.epgChannelMappings.channelKey,
            epgChannelId: schema.epgChannelMappings.epgChannelId,
        })
        .from(schema.epgChannelMappings);
    return new Map(
        links
            .filter(({ channelKey }) => asked.has(channelKey))
            .map(({ channelKey, epgChannelId }) => [channelKey, epgChannelId])
    );
}

/**
 * Create or update an EPG channel mapping (upsert).
 */
export async function setEpgMapping(
    db: AppDatabase,
    channelKey: string,
    epgChannelId: string,
    playlistId?: string
): Promise<{ success: boolean }> {
    await db
        .insert(schema.epgChannelMappings)
        .values({
            channelKey,
            epgChannelId,
            playlistId: playlistId ?? null,
        })
        .onConflictDoUpdate({
            target: schema.epgChannelMappings.channelKey,
            set: {
                epgChannelId,
                playlistId: playlistId ?? null,
                updatedAt: sql`(datetime('now'))`,
            },
        });

    return { success: true };
}

/**
 * Remove an EPG channel mapping.
 */
export async function deleteEpgMapping(
    db: AppDatabase,
    channelKey: string
): Promise<{ success: boolean }> {
    await db
        .delete(schema.epgChannelMappings)
        .where(eq(schema.epgChannelMappings.channelKey, channelKey));

    return { success: true };
}

/**
 * Search EPG channels by display name for the mapping dialog.
 */
export async function searchEpgChannels(
    db: AppDatabase,
    searchTerm: string,
    limit = 50
): Promise<Array<{ id: string; displayName: string; iconUrl: string | null }>> {
    // Escape the escape character itself and the LIKE wildcards so user
    // input like "HBO%", "_BC" or a trailing "\" is matched literally —
    // an unescaped backslash would pair with the following character (or
    // the closing "%") under the ESCAPE clause and corrupt the pattern.
    const escaped = searchTerm.trim().replace(/[\\%_]/g, '\\$&');
    const pattern = `%${escaped}%`;

    return db
        .select({
            id: schema.epgChannels.id,
            displayName: schema.epgChannels.displayName,
            iconUrl: schema.epgChannels.iconUrl,
        })
        .from(schema.epgChannels)
        .where(
            or(
                sql`${schema.epgChannels.displayName} LIKE ${pattern} ESCAPE '\\'`,
                sql`${schema.epgChannels.id} LIKE ${pattern} ESCAPE '\\'`
            )
        )
        .orderBy(schema.epgChannels.displayName)
        .limit(limit);
}
