import {
    spaceNeeded,
    type ElectronDownloadDiskSpace,
} from '@iptvnator/shared/interfaces';
import { eq } from 'drizzle-orm';
import { dirname } from 'node:path';
import { getDatabase } from '../../database/connection';
import * as schema from '../../database/schema';
import { readDiskSpace } from './download-disk-space';
import { QUEUE_ORDER } from './download-queue-order';

/**
 * Idea 132: a row waits for the disk its film was begun on, or for the one of
 * the download folder when nothing is written yet.
 */
export async function diskSpaceRequest(
    preferredFolder: () => Promise<string>
): Promise<ElectronDownloadDiskSpace> {
    const folder = await preferredFolder();
    const db = await getDatabase();
    const paused = await db
        .select({
            errorMessage: schema.downloads.errorMessage,
            filePath: schema.downloads.filePath,
            id: schema.downloads.id,
            status: schema.downloads.status,
        })
        .from(schema.downloads)
        .where(eq(schema.downloads.status, 'paused'))
        .orderBy(...QUEUE_ORDER);

    // Each folder asked once: a season waits as a whole.
    const freeBytes = new Map<string, number | null>();
    const freeIn = async (asked: string): Promise<number | null> => {
        if (!freeBytes.has(asked)) {
            const space = await readDiskSpace(asked);
            freeBytes.set(asked, space?.freeBytes ?? null);
        }
        return freeBytes.get(asked) ?? null;
    };

    const ready: number[] = [];
    for (const row of paused) {
        const needed = spaceNeeded(row);
        if (needed === null) continue;
        const free = await freeIn(
            row.filePath ? dirname(row.filePath) : folder
        );
        if (free !== null && free >= needed) ready.push(row.id);
    }
    return { freeBytes: await freeIn(folder), ready };
}
