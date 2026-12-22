/**
 * Drizzle ORM schema for the Xtream sheets kept on disk (C145 d1, Hugo,
 * 25 Nov 2026 at 21:00: « C145 fait le meilleur possible ect »): each
 * recently opened film or series sheet — the provider's last detail answer,
 * and the TMDB merge drawn with it — so a sheet opened again after a restart
 * is drawn whole in its first frame, as it is within the session.
 *
 * The playlist foreign key with ON DELETE CASCADE lives in the raw CREATE
 * TABLE in connection.ts, as `vod-source-pins.schema.ts` explains.
 */

import {
    index,
    integer,
    primaryKey,
    sqliteTable,
    text,
} from 'drizzle-orm/sqlite-core';

export const xtreamDetailAnswers = sqliteTable(
    'xtream_detail_answers',
    {
        playlistId: text('playlist_id').notNull(),
        kind: text('kind', { enum: ['vod', 'series'] }).notNull(),
        // The provider's id of the film or the series.
        itemId: text('item_id').notNull(),
        // The provider's answer, as its JSON text.
        answer: text('answer').notNull(),
        // The TMDB merge drawn with it, as its JSON text; null without one.
        merge: text('merge'),
        // Epoch milliseconds of the sheet's last opening.
        openedAt: integer('opened_at').notNull(),
    },
    (table) => [
        primaryKey({
            columns: [table.playlistId, table.kind, table.itemId],
        }),
        index('idx_xtream_detail_answers_opened').on(
            table.playlistId,
            table.openedAt
        ),
    ]
);

export type XtreamDetailAnswerRow = typeof xtreamDetailAnswers.$inferSelect;
