import { eq, sql, type SQL } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';

export type ContentPatch = Partial<typeof schema.content.$inferInsert>;

type PreparedPatch = { run(values: Record<string, unknown>): unknown };

/**
 * Writes kept `content` rows by their id, with one prepared statement per set
 * of columns, run for every row that changes those columns
 * (3R-ACTUALISER-PREPARE-PAR-LIGNE-REGRESSION-F1).
 *
 * SQLite compiles the title index's folded triggers (`content-title-fold.ts`:
 * 103 nested `replace()`, 4 345 signs each) into every statement that renames a
 * row. Prepared once per row, « Actualiser » paid 0.3 ms for each renamed title
 * — 665 → 997 ms on 106 522 films since 9e2eafa5ca, measured by the 2 on
 * 21 Dec 2026 (`prepare` 305-340 µs against 11-12 µs without the folds;
 * `run` unchanged). A refresh renames many titles with the same few patch
 * shapes, so a handful of statements serve all of them.
 *
 * Drizzle's `.set()` takes no bare Placeholder (favorites.operations.ts); an
 * undefined value is left out, as `.set()` leaves it out.
 */
export function contentPatchWriter(db: AppDatabase) {
    const statements = new Map<string, PreparedPatch>();
    return (id: number, patch: ContentPatch): void => {
        const columns = (Object.keys(patch) as Array<keyof ContentPatch>)
            .filter((column) => patch[column] !== undefined)
            .sort();
        if (columns.length === 0) return;
        const shape = columns.join(',');
        let statement = statements.get(shape);
        if (!statement) {
            const set: Partial<Record<keyof ContentPatch, SQL>> = {};
            for (const column of columns)
                set[column] = sql`${sql.placeholder(column)}`;
            statement = db
                .update(schema.content)
                .set(set)
                .where(eq(schema.content.id, sql.placeholder('id')))
                .prepare();
            statements.set(shape, statement);
        }
        const values: Record<string, unknown> = { id };
        for (const column of columns) values[column] = patch[column];
        statement.run(values);
    };
}
