import { eq } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../../database.types';
import { saveCategories } from '../category.operations';
import { saveContent } from '../content.operations';
import { setAppState } from '../playlist.operations';

/** The catalog-sync scenarios' shared rows (xtream-catalog-sync-scenarios.ts). */
export type Type = 'live' | 'movie' | 'series';
export const category = (id: number, name: string) => ({
    category_id: String(id),
    category_name: name,
});
export const film = (
    id: number,
    categoryId: number,
    name: string,
    extra: Record<string, unknown> = {}
) => ({
    stream_id: id,
    category_id: String(categoryId),
    name,
    added: '1700000000',
    rating: '6',
    stream_icon: `https://posters.example.invalid/${id}.jpg`,
    ...extra,
});

export async function importCatalog(
    db: AppDatabase,
    type: Type,
    categories: ReturnType<typeof category>[],
    streams: Array<Record<string, unknown>>,
    playlistId = 'p'
) {
    await saveCategories(
        db,
        playlistId,
        categories,
        type === 'movie' ? 'movies' : type
    );
    await saveContent(db, playlistId, streams, type);
    await setAppState(
        db,
        `xtream-import-status:${playlistId}:${type}`,
        'completed'
    );
}

export async function rows(db: AppDatabase, type: Type = 'movie') {
    const all = await db
        .select()
        .from(schema.content)
        .where(eq(schema.content.type, type));
    return new Map(all.map((row) => [row.xtreamId, row]));
}
