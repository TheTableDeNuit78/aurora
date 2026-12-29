import { and, ne, sql } from 'drizzle-orm';
import { getDatabase } from '../../database/connection';
import * as schema from '../../database/schema';

/** Another download, or a recording, says this file is its own. */
export async function isPathClaimed(
    path: string,
    exceptId: number
): Promise<boolean> {
    const db = await getDatabase();
    // Both sides through SQLite's lower(): it folds ASCII only, so a JS
    // toLowerCase() on one side would miss « É » == « É ».
    const [otherDownload] = await db
        .select({ id: schema.downloads.id })
        .from(schema.downloads)
        .where(
            and(
                sql`lower(${schema.downloads.filePath}) = lower(${path})`,
                ne(schema.downloads.id, exceptId)
            )
        )
        .limit(1);
    if (otherDownload) return true;
    const [recording] = await db
        .select({ id: schema.recordings.id })
        .from(schema.recordings)
        .where(sql`lower(${schema.recordings.filePath}) = lower(${path})`)
        .limit(1);
    return Boolean(recording);
}
