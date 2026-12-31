import { sql } from 'drizzle-orm';
import type { TitleSourceKind } from '@iptvnator/shared/interfaces';
import {
    isFrenchContentOnlyFilterActive,
    leftOutBeside,
} from '../content-language-filter';
import type { AppDatabase } from '../database.types';
import { titleKindCondition } from './title-sources-words';

/**
 * C614 A (Hugo, 21 Dec 2026 at 22:11: « sil y a un choix ou autre vous prenez
 * le meilleurs »): under « N'afficher que le français », a film heard in
 * French leaves the lists beside its French copy, or beside the heard title of
 * the same film that goes before it (`heard-french-left-out.ts`) — and was
 * then on no sheet at all: the sources look only in the other accounts. The
 * sheet of the copy that stays now offers it in its « Sources », under the
 * account the film is open in (« 2 copies dans cette source »), to play or
 * check from there (3R-DEUX-COPIES-ETRANGERES-EN-FRANCAIS-F4: « les autres
 * dans « Autres versions » »).
 *
 * Only what the option hides: a copy in a category Hugo hid stays hidden, and
 * with the option off every title is in the lists already.
 */

/** One row of a hidden copy, one per category it sits in. */
export interface HiddenCopyRow {
    content_id: number;
    title: string;
    xtream_id: number;
    poster_url: string | null;
    category_xtream_id: number;
    playlist_id: string;
    playlist_name: string;
    category_name: string | null;
}

export interface HiddenCopy {
    row: HiddenCopyRow;
    /** Every shown category it sits in, for the language read off them. */
    categoryNames: string[];
}

/**
 * The open film's own names in its account, one per category. `+c.type`, as
 * in `heard-french-left-out.ts`: the bare column takes `idx_content_type` and
 * walks every film of the base.
 */
function filmNamesQuery(
    playlistId: string,
    xtreamId: number,
    kind: TitleSourceKind | undefined
) {
    return sql`
        SELECT DISTINCT c.title AS title
        FROM content AS c
        CROSS JOIN categories AS cat ON cat.id = c.category_id
        WHERE c.xtream_id = ${xtreamId}
        AND +${titleKindCondition(kind)}
        AND cat.playlist_id = ${playlistId}
    `;
}

/** The hidden copies' rows, from their ids (`idx_content_xtream`). */
function hiddenRowsQuery(
    playlistId: string,
    ids: readonly number[],
    kind: TitleSourceKind | undefined
) {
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
        FROM content AS c
        CROSS JOIN categories AS cat ON cat.id = c.category_id
        INNER JOIN playlists AS p ON p.id = cat.playlist_id
        WHERE c.xtream_id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))
        AND +${titleKindCondition(kind)}
        AND cat.playlist_id = ${playlistId}
        AND cat.hidden = 0
        AND p.type = 'xtream'
        ORDER BY c.id
    `;
}

/**
 * The copies the option hides beside the film `xtreamId` of `playlistId`,
 * each under the name it was heard by; none without both, or with the option
 * off. Two indexed reads, and only the first while the account hides nothing.
 * Unreadable, none: the other sources stay.
 */
export async function hiddenCopiesBeside(
    db: AppDatabase,
    playlistId: string | null | undefined,
    xtreamId: number | null | undefined,
    kind?: TitleSourceKind
): Promise<HiddenCopy[]> {
    if (
        !playlistId ||
        typeof xtreamId !== 'number' ||
        !Number.isSafeInteger(xtreamId) ||
        !isFrenchContentOnlyFilterActive()
    ) {
        return [];
    }

    try {
        return await readHiddenCopies(db, playlistId, xtreamId, kind);
    } catch {
        return [];
    }
}

async function readHiddenCopies(
    db: AppDatabase,
    playlistId: string,
    xtreamId: number,
    kind: TitleSourceKind | undefined
): Promise<HiddenCopy[]> {
    const names = (
        (await db.all(filmNamesQuery(playlistId, xtreamId, kind))) as {
            title: string;
        }[]
    ).map(({ title }) => title);
    const hidden = leftOutBeside(playlistId, kind ?? 'movie', {
        xtreamId,
        names,
    });
    if (hidden.length === 0) {
        return [];
    }

    const heardAs = new Map(hidden.map((copy) => [copy.xtreamId, copy.title]));
    const rows = (await db.all(
        hiddenRowsQuery(playlistId, [...heardAs.keys()], kind)
    )) as HiddenCopyRow[];

    // Every category of the stream says the same of its language, the
    // differently named rows included — as the sources' own merge does.
    const categoryNames = new Map<number, string[]>();
    for (const row of rows) {
        const names = categoryNames.get(row.xtream_id) ?? [];
        const name = row.category_name?.trim();
        if (name && !names.includes(name)) {
            names.push(name);
        }
        categoryNames.set(row.xtream_id, names);
    }

    // The row under the name it was heard by: renamed since, it is no longer
    // the title the option hides.
    const copies = new Map<number, HiddenCopy>();
    for (const row of rows) {
        if (
            row.title !== heardAs.get(row.xtream_id) ||
            copies.has(row.xtream_id)
        ) {
            continue;
        }
        copies.set(row.xtream_id, {
            row,
            categoryNames: categoryNames.get(row.xtream_id) ?? [],
        });
    }
    return [...copies.values()];
}
