import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type {
    KeptXtreamDetailAnswer,
    XtreamDetailAnswerKind,
    XtreamDetailAnswerWrite,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import { renumberEpisodePositions } from './series-episode-renumber';

/**
 * The Xtream sheets kept on disk (C145 d1, Hugo, 25 Nov 2026 at 21:00:
 * « C145 fait le meilleur possible ect »). The renderer keeps the last 40
 * opened sheets in memory for the session (`xtream-details-request-guard.ts`);
 * these keep them across restarts, read back when a playlist opens.
 */

/** Sheets kept per playlist; the least recently opened go first. */
export const XTREAM_DETAIL_ANSWERS_KEPT = 200;
/** Sheets read back when a playlist opens, as many as the session keeps. */
export const XTREAM_DETAIL_ANSWERS_READ = 40;
/** Characters read back at most (UTF-16 units), as the session keeps. */
export const XTREAM_DETAIL_ANSWERS_READ_CHARS = 8_000_000;
/** A sheet not opened for 30 days is no longer drawn from disk. */
export const XTREAM_DETAIL_ANSWERS_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** One answer's characters at most: a bigger one stays in memory only. */
export const XTREAM_DETAIL_ANSWER_MAX_CHARS = 2_000_000;

const table = schema.xtreamDetailAnswers;

/**
 * The playlist's recently opened sheets, the most recent first, within the
 * age, count and size the session keeps.
 */
export async function getXtreamDetailAnswers(
    db: AppDatabase,
    playlistId: string,
    now = Date.now()
): Promise<KeptXtreamDetailAnswer[]> {
    const rows = await db
        .select({
            kind: table.kind,
            itemId: table.itemId,
            answer: table.answer,
            merge: table.merge,
        })
        .from(table)
        .where(
            and(
                eq(table.playlistId, playlistId),
                gte(table.openedAt, now - XTREAM_DETAIL_ANSWERS_MAX_AGE_MS)
            )
        )
        .orderBy(desc(table.openedAt))
        .limit(XTREAM_DETAIL_ANSWERS_READ);
    const kept: KeptXtreamDetailAnswer[] = [];
    let chars = 0;
    for (const row of rows) {
        chars += row.answer.length + (row.merge?.length ?? 0);
        if (chars > XTREAM_DETAIL_ANSWERS_READ_CHARS) break;
        kept.push(row);
    }
    return kept;
}

/**
 * Keeps what the renderer wrote: a fresh answer, a merge for the answer kept,
 * or an opening. A fresh answer keeps the merge: it carries the provider's
 * sheet it was drawn with, and the renderer draws it only on that same sheet
 * (`withKeptTmdbMerge`), as in the session. Past `XTREAM_DETAIL_ANSWERS_KEPT`,
 * the playlist's least recently opened sheets go.
 */
export async function keepXtreamDetailAnswer(
    db: AppDatabase,
    entry: XtreamDetailAnswerWrite,
    now = Date.now()
): Promise<{ success: boolean }> {
    const where = and(
        eq(table.playlistId, entry.playlistId),
        eq(table.kind, entry.kind),
        eq(table.itemId, entry.itemId)
    );
    if (entry.answer === undefined) {
        await db
            .update(table)
            .set({
                openedAt: now,
                ...(entry.merge !== undefined ? { merge: entry.merge } : {}),
            })
            .where(where);
        return { success: true };
    }
    // Ideas 126 and 159: never a reason to lose the sheet.
    if (entry.kind === 'series') {
        try {
            renumberEpisodePositions(
                db,
                entry.playlistId,
                Number(entry.itemId),
                entry.answer
            );
        } catch (error) {
            console.warn('Episode positions not renumbered:', error);
        }
    }
    if (entry.answer.length > XTREAM_DETAIL_ANSWER_MAX_CHARS) {
        await db.delete(table).where(where);
        return { success: true };
    }
    await db
        .insert(table)
        .values({
            playlistId: entry.playlistId,
            kind: entry.kind,
            itemId: entry.itemId,
            answer: entry.answer,
            merge: entry.merge ?? null,
            openedAt: now,
        })
        .onConflictDoUpdate({
            target: [table.playlistId, table.kind, table.itemId],
            set: {
                answer: entry.answer,
                openedAt: now,
                ...(entry.merge !== undefined ? { merge: entry.merge } : {}),
            },
        });
    await db.run(sql`
        DELETE FROM xtream_detail_answers
        WHERE playlist_id = ${entry.playlistId}
          AND rowid NOT IN (
            SELECT rowid FROM xtream_detail_answers
            WHERE playlist_id = ${entry.playlistId}
            ORDER BY opened_at DESC
            LIMIT ${XTREAM_DETAIL_ANSWERS_KEPT}
          )
    `);
    return { success: true };
}

/**
 * Forgets a playlist's kept sheets of one kind once its catalog is imported
 * again: a provider id may then name another title.
 */
export async function forgetXtreamDetailAnswers(
    db: AppDatabase,
    playlistId: string,
    kind: XtreamDetailAnswerKind
): Promise<void> {
    await db
        .delete(table)
        .where(and(eq(table.playlistId, playlistId), eq(table.kind, kind)));
}

/**
 * Forgets only the kept sheets of these provider ids (R5, the daily update):
 * a title renamed or gone may now name another work; the others stay kept.
 */
export async function forgetXtreamDetailAnswersFor(
    db: AppDatabase,
    playlistId: string,
    kind: XtreamDetailAnswerKind,
    itemIds: readonly number[]
): Promise<void> {
    // `item_id` is the id as text, as the renderer wrote it.
    const ids = [...new Set(itemIds.map(String))];
    for (let at = 0; at < ids.length; at += 500) {
        await db
            .delete(table)
            .where(
                and(
                    eq(table.playlistId, playlistId),
                    eq(table.kind, kind),
                    inArray(table.itemId, ids.slice(at, at + 500))
                )
            );
    }
}
