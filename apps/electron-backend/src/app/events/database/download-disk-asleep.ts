import { eq } from 'drizzle-orm';
import { lstat } from 'node:fs/promises';
import * as schema from '../../database/schema';
import type { DownloadsDatabase } from './download-task';

/** The two files a download may have: the film, and what came of it so far. */
export function filesOfDownload(filePath: string | null | undefined): string[] {
    return filePath ? [filePath, `${filePath}.part`] : [];
}

/**
 * Asks the disk for `paths` without holding the app; answers those it has.
 *
 * A hard disk asleep takes seconds to wake. What checks a download's file then
 * deletes or reserves it asks the disk in one go, so that no click comes in
 * between — and the whole app froze for as long as the disk slept. Asked here
 * first, the disk is awake and Windows remembers its answer: the check behind
 * no longer waits. To call before the row is read, never between the reading
 * and the check: a click may have changed it meanwhile
 * (5-DISQUE-ENDORMI-BLOQUE-LE-MOTEUR-F4).
 *
 * One file at a time: Node has four threads for every disk and for the names
 * of the servers, and a disk asleep keeps each one it is asked on.
 */
export async function askDisk(paths: Iterable<string>): Promise<Set<string>> {
    const there = new Set<string>();
    for (const path of paths) {
        try {
            await lstat(path);
            there.add(path);
        } catch {
            // Missing, or its disk is gone: the check behind says which.
        }
    }
    return there;
}

/** `askDisk` for the files of one download, before its row is read. */
export async function askDiskOfDownload(
    db: DownloadsDatabase,
    downloadId: number
): Promise<void> {
    const [row] = await db
        .select({ filePath: schema.downloads.filePath })
        .from(schema.downloads)
        .where(eq(schema.downloads.id, downloadId))
        .limit(1);
    await askDisk(filesOfDownload(row?.filePath));
}
