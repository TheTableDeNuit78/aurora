import { eq, like } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';

export type CatalogType = 'live' | 'movie' | 'series';

/** A title of his the provider took out, kept by its name (idea 126). */
export interface GoneTitle {
    readonly type: CatalogType;
    readonly xtreamId: number;
    readonly title: string;
    /** When he last watched it: its history row went with it. */
    readonly viewedAt?: string;
}

type GoneTitlesDatabase = Pick<AppDatabase, 'select' | 'insert' | 'delete'>;

/** One row of `app_state` per account. */
const PREFIX = 'aurora:gone-titles:';
export const goneTitlesKey = (playlistId: string): string =>
    PREFIX + playlistId;
/** Of each kind: hundreds of channels never push his films out. */
const GONE_TITLES_KEPT = 500;
const KINDS: readonly CatalogType[] = ['live', 'movie', 'series'];

const keysOf = (playlistId?: string) =>
    playlistId
        ? eq(schema.appState.key, goneTitlesKey(playlistId))
        : like(schema.appState.key, `${PREFIX}%`);

export function readGoneTitles(
    db: GoneTitlesDatabase,
    playlistId: string
): GoneTitle[] {
    const row = db
        .select({ value: schema.appState.value })
        .from(schema.appState)
        .where(keysOf(playlistId))
        .get();
    if (!row) return [];
    try {
        const titles: unknown = JSON.parse(row.value);
        return Array.isArray(titles) ? (titles as GoneTitle[]) : [];
    } catch {
        return [];
    }
}

export function writeGoneTitles(
    db: GoneTitlesDatabase,
    playlistId: string,
    titles: readonly GoneTitle[]
): void {
    if (titles.length === 0) return deleteGoneTitles(db, playlistId);
    const value = JSON.stringify(
        KINDS.flatMap((type) =>
            titles
                .filter((title) => title.type === type)
                .slice(-GONE_TITLES_KEPT)
        )
    );
    db.insert(schema.appState)
        .values({ key: goneTitlesKey(playlistId), value })
        .onConflictDoUpdate({ target: schema.appState.key, set: { value } })
        .run();
}

/** A history he cleared never comes back with a title; its favourite may. */
export function forgetGoneHistory(
    db: GoneTitlesDatabase,
    playlistId?: string
): void {
    for (const { key } of db
        .select({ key: schema.appState.key })
        .from(schema.appState)
        .where(keysOf(playlistId))
        .all()) {
        const account = key.slice(PREFIX.length);
        writeGoneTitles(
            db,
            account,
            readGoneTitles(db, account).map(({ type, xtreamId, title }) => ({
                type,
                xtreamId,
                title,
            }))
        );
    }
}

export function deleteGoneTitles(
    db: GoneTitlesDatabase,
    playlistId?: string
): void {
    db.delete(schema.appState).where(keysOf(playlistId)).run();
}
