import { sql } from 'drizzle-orm';
import {
    filmCopyOf,
    type FilmCopy,
    type TitleSourceKind,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import type { HiddenCopy, HiddenCopyRow } from './title-sources-hidden-copies';
import {
    buildFtsMatchQuery,
    titleKindCondition,
    titleWordsCondition,
} from './title-sources-words';

/**
 * Idea 118 (Hugo, 23 Dec 2026): the search shows a film the provider lists
 * twice once (`search-one-per-film.ts`), and « Sources » looked only in the
 * other accounts: the copies it leaves out were on no sheet. The sheet now
 * offers every other copy of the open film in its own account, told by the
 * same `filmCopyOf`. A copy in a category he hid stays hidden.
 */

/** The open film's rows in its account (`idx_content_xtream`). */
function openFilmQuery(
    playlistId: string,
    xtreamId: number,
    kind: TitleSourceKind | undefined
) {
    return sql`
        SELECT c.title AS title, cat.name AS category
        FROM content AS c
        CROSS JOIN categories AS cat ON cat.id = c.category_id
        WHERE c.xtream_id = ${xtreamId}
        AND +${titleKindCondition(kind)}
        AND cat.playlist_id = ${playlistId}
    `;
}

/**
 * The account's rows that may be copies of this film: its words, and its year
 * when it says one, looked up in the title index; `filmCopyOf` decides. No
 * window, unlike the other accounts' search: a copy past it would be on no
 * screen. Without a year, a short name (« Her ») is inside too many words: it
 * must stand as words of its own.
 */
function maybeCopiesQuery(
    playlistId: string,
    xtreamId: number,
    { words, year }: FilmCopy,
    title: string,
    kind: TitleSourceKind | undefined
) {
    const match = buildFtsMatchQuery(`${words} ${year}`);
    return sql`
        SELECT
            c.id AS content_id,
            c.title AS title,
            c.xtream_id AS xtream_id,
            c.poster_url AS poster_url,
            cat.xtream_id AS category_xtream_id,
            cat.playlist_id AS playlist_id,
            p.name AS playlist_name,
            cat.name AS category_name
        FROM content_title_fts
        CROSS JOIN content AS c ON c.id = content_title_fts.rowid
        CROSS JOIN categories AS cat ON cat.id = c.category_id
        CROSS JOIN playlists AS p ON p.id = cat.playlist_id
        WHERE content_title_fts MATCH ${match}
        AND +${titleKindCondition(kind)}
        AND c.xtream_id <> ${xtreamId}
        AND cat.playlist_id = ${playlistId}
        AND cat.hidden = 0
        AND p.type = 'xtream'
        ${year ? sql`` : sql`AND ${titleWordsCondition(words, title)}`}
        ORDER BY content_title_fts.rowid
    `;
}

/**
 * The other copies of the film `xtreamId` in `playlistId`, one per stream.
 * Unreadable, none: the other sources stay.
 */
export async function ownCopiesBeside(
    db: AppDatabase,
    playlistId: string | null | undefined,
    xtreamId: number | null | undefined,
    kind?: TitleSourceKind
): Promise<HiddenCopy[]> {
    if (
        !playlistId ||
        typeof xtreamId !== 'number' ||
        !Number.isSafeInteger(xtreamId)
    ) {
        return [];
    }

    try {
        return await readOwnCopies(db, playlistId, xtreamId, kind);
    } catch {
        return [];
    }
}

async function readOwnCopies(
    db: AppDatabase,
    playlistId: string,
    xtreamId: number,
    kind: TitleSourceKind | undefined
): Promise<HiddenCopy[]> {
    const open = (await db.all(openFilmQuery(playlistId, xtreamId, kind))) as {
        title: string;
        category: string | null;
    }[];
    // One film under one name mostly, whatever its categories: one lookup.
    const keys = new Set<string>();
    const lookups = new Map<string, { film: FilmCopy; title: string }>();
    for (const { title, category } of open) {
        const film = filmCopyOf(title, category);
        if (!film) continue;
        keys.add(film.key);
        const lookup = `${film.words}|${film.year}`;
        if (!lookups.has(lookup)) lookups.set(lookup, { film, title });
    }

    const copies = new Map<number, HiddenCopy>();
    for (const { film, title } of lookups.values()) {
        const rows = (await db.all(
            maybeCopiesQuery(playlistId, xtreamId, film, title, kind)
        )) as HiddenCopyRow[];
        // Every category of the stream says the same of its language.
        const categoryNames = new Map<number, string[]>();
        for (const row of rows) {
            const names = categoryNames.get(row.xtream_id) ?? [];
            const name = row.category_name?.trim();
            if (name && !names.includes(name)) names.push(name);
            categoryNames.set(row.xtream_id, names);
        }
        for (const row of rows) {
            if (copies.has(row.xtream_id)) continue;
            if (keys.has(filmCopyOf(row.title, row.category_name)?.key ?? ''))
                copies.set(row.xtream_id, {
                    row,
                    categoryNames: categoryNames.get(row.xtream_id) ?? [],
                });
        }
    }
    return [...copies.values()];
}
