import type { ElectronDownloadMovePlacement } from '@iptvnator/shared/interfaces';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import * as schema from '../../database/schema';
import type { DownloadsDatabase } from './download-task';

/**
 * 4-22 (Hugo, 9 Dec 2026 at 20:29: « Ordonner la file des téléchargements,
 * ouais. Et quand je mets un premier, il se télécharge avant le deuxième. »;
 * C553 A, A, A). One order for the list and for the start: the place written
 * on each row (`queue_position`), then the date added — a row older than the
 * order reads as 0, so the old ones keep their old order.
 */
export const QUEUE_ORDER = [
    sql`COALESCE(${schema.downloads.queuePosition}, 0)`,
    asc(schema.downloads.createdAt),
    asc(schema.downloads.id),
];

/**
 * The place of a row entering the queue (new, started again, retried, fetched
 * again): after every other, read and written in the same statement. A
 * resumed one keeps its own place.
 */
export const NEXT_QUEUE_POSITION = sql<number>`(SELECT COALESCE(MAX(queue_position), 0) + 1 FROM downloads)`;

/**
 * The place of the download that starts: before every waiting one (a row
 * older than the order read as 0), so the order the list shows — the running
 * one first — is the one a restart, which pauses it, finds again.
 */
export const RUNNING_QUEUE_POSITION = sql<number>`(SELECT COALESCE(MIN(COALESCE(queue_position, 0)), 0) - 1 FROM downloads WHERE status IN ('queued', 'paused'))`;

const WAITING_STATUSES = ['queued', 'paused'] as const;

export function isMovePlacement(
    value: unknown
): value is ElectronDownloadMovePlacement {
    if (typeof value !== 'object' || value === null) return false;
    const placement = value as Record<string, unknown>;
    if (placement['position'] === 'first') return true;
    return (
        (placement['position'] === 'before' ||
            placement['position'] === 'after') &&
        Number.isSafeInteger(placement['targetId']) &&
        (placement['targetId'] as number) > 0
    );
}

/**
 * The waiting ids, in queue order, once `id` moved; null when `id` or its
 * neighbour is not waiting.
 */
export function placeInQueue(
    waiting: readonly number[],
    id: number,
    placement: ElectronDownloadMovePlacement
): number[] | null {
    if (!waiting.includes(id)) return null;
    const rest = waiting.filter((other) => other !== id);
    if (placement.position === 'first') return [id, ...rest];
    const target = rest.indexOf(placement.targetId);
    if (target === -1) return null;
    const at = placement.position === 'before' ? target : target + 1;
    return [...rest.slice(0, at), id, ...rest.slice(at)];
}

/** The waiting rows (queued or paused), in queue order. */
export async function readWaitingDownloads(
    db: DownloadsDatabase
): Promise<{ id: number; status: string }[]> {
    return db
        .select({ id: schema.downloads.id, status: schema.downloads.status })
        .from(schema.downloads)
        .where(inArray(schema.downloads.status, [...WAITING_STATUSES]))
        .orderBy(...QUEUE_ORDER);
}

/** The given ids, in queue order (the runtime's next start). */
export async function readQueueOrder(
    db: DownloadsDatabase,
    ids: readonly number[]
): Promise<number[]> {
    if (ids.length === 0) return [];
    const rows = await db
        .select({ id: schema.downloads.id })
        .from(schema.downloads)
        .where(inArray(schema.downloads.id, [...ids]))
        .orderBy(...QUEUE_ORDER);
    return rows.map((row) => row.id);
}

/**
 * Places 1, 2, 3… in this order, all or nothing; the running one keeps the
 * place in front of them (0), unless it is in the order (it steps aside).
 */
export function writeQueueOrder(
    db: DownloadsDatabase,
    orderedIds: readonly number[]
): void {
    db.transaction((tx) => {
        tx.update(schema.downloads)
            .set({ queuePosition: 0 })
            .where(eq(schema.downloads.status, 'downloading'))
            .run();
        orderedIds.forEach((id, index) => {
            tx.update(schema.downloads)
                .set({ queuePosition: index + 1 })
                .where(eq(schema.downloads.id, id))
                .run();
        });
    });
}
