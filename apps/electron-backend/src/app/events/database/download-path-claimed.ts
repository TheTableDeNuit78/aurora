import { and, ne, notInArray, sql } from 'drizzle-orm';
import { getDatabase } from '../../database/connection';
import * as schema from '../../database/schema';

// Both sides through SQLite's lower(): it folds ASCII only, so a JS
// toLowerCase() on one side would miss « É » == « É ».
const isAt = (path: string) =>
    sql`lower(${schema.downloads.filePath}) = lower(${path})`;

/**
 * Another download, not finished, fills the `.part` of this path. A finished
 * one has none: its film erased by hand, its name is free for another.
 */
export async function isPartialClaimed(
    path: string,
    exceptIds: readonly number[]
): Promise<boolean> {
    const db = await getDatabase();
    const [other] = await db
        .select({ id: schema.downloads.id })
        .from(schema.downloads)
        .where(
            and(
                isAt(path),
                ne(schema.downloads.status, 'completed'),
                notInArray(schema.downloads.id, [...exceptIds])
            )
        )
        .limit(1);
    return Boolean(other);
}

/** Another download, or a recording, says this file is its own. */
export async function isPathClaimed(
    path: string,
    exceptId: number
): Promise<boolean> {
    const db = await getDatabase();
    const [otherDownload] = await db
        .select({ id: schema.downloads.id })
        .from(schema.downloads)
        .where(and(isAt(path), ne(schema.downloads.id, exceptId)))
        .limit(1);
    if (otherDownload) return true;
    const [recording] = await db
        .select({ id: schema.recordings.id })
        .from(schema.recordings)
        .where(sql`lower(${schema.recordings.filePath}) = lower(${path})`)
        .limit(1);
    return Boolean(recording);
}
