/**
 * What Aurora's icon says of the downloads (idea 197): how far those asked
 * for together have come, whether they are paused, whether one failed.
 *
 * Together, not one by one: with ten episodes asked for, the icon fills once,
 * a tenth for each, instead of ten times. Their sizes are not known before
 * they start, so each counts for the same share.
 *
 * Only what ran since Aurora opened counts. A download left paused weeks ago,
 * or failed the day before, would otherwise colour the icon at every launch.
 */
import { inArray, or } from 'drizzle-orm';
import * as schema from '../../database/schema';
import type { DownloadsDatabase } from './download-task';

const UNDER_WAY = ['queued', 'downloading'] as const;
/** Under the icon the bar is some 24 px wide: less than this is not seen. */
export const LEAST_SEEN = 0.08;

export interface IconDownload {
    readonly id: number;
    readonly status: string;
    readonly bytesDownloaded: number | null;
    readonly totalBytes: number | null;
}

/** How far they really are, and as `BrowserWindow.setProgressBar` says it. */
export interface IconProgress {
    readonly value: number;
    readonly mode: 'normal' | 'indeterminate' | 'paused' | 'error';
}

/** Those under way, and the given ones whatever became of them. */
export async function readIconDownloads(
    db: DownloadsDatabase,
    ids: readonly number[]
): Promise<IconDownload[]> {
    return db
        .select({
            id: schema.downloads.id,
            status: schema.downloads.status,
            bytesDownloaded: schema.downloads.bytesDownloaded,
            totalBytes: schema.downloads.totalBytes,
        })
        .from(schema.downloads)
        .where(
            or(
                inArray(schema.downloads.status, [...UNDER_WAY]),
                inArray(schema.downloads.id, [...ids])
            )
        );
}

function isUnderWay({ status }: IconDownload): boolean {
    return (UNDER_WAY as readonly string[]).includes(status);
}

/** How much of it is on the disk, 0 to 1; null while its size is not known. */
function shareOf({ bytesDownloaded, totalBytes }: IconDownload): number | null {
    return totalBytes ? Math.min(1, (bytesDownloaded ?? 0) / totalBytes) : null;
}

/** The downloads asked for together: from the first one until none is left. */
export class DownloadBatch {
    /** Whether each one is on the disk. */
    private readonly arrived = new Map<number, boolean>();
    private failed: number[] = [];

    /** Those whose end is still to be read. */
    get awaited(): number[] {
        return [...this.arrived].filter(([, done]) => !done).map(([id]) => id);
    }

    /** What the icon shows for these rows; null for nothing. */
    read(rows: readonly IconDownload[]): IconProgress | null {
        for (const row of rows) {
            if (isUnderWay(row)) this.arrived.set(row.id, false);
        }
        const byId = new Map(rows.map((row) => [row.id, row]));
        const left: IconDownload[] = [];
        this.failed = [];
        for (const id of this.awaited) {
            const row = byId.get(id);
            if (row?.status === 'completed') this.arrived.set(id, true);
            // Cancelled, or taken off the list.
            else if (!row || row.status === 'canceled') this.arrived.delete(id);
            else if (row.status === 'failed') this.failed.push(id);
            else left.push(row);
        }

        if (left.length === 0) {
            // Over: the next ones start from zero. A failure stays to be seen.
            for (const [id, done] of this.arrived) {
                if (done) this.arrived.delete(id);
            }
            return this.failed.length > 0 ? { value: 1, mode: 'error' } : null;
        }
        return this.progressOf(left);
    }

    /** He is back in front of Aurora: true when a failure was still shown. */
    seeFailures(): boolean {
        for (const id of this.failed) this.arrived.delete(id);
        return this.failed.splice(0).length > 0;
    }

    private progressOf(left: readonly IconDownload[]): IconProgress {
        const done = this.arrived.size - this.awaited.length;
        const shares = left.map(shareOf);
        const value =
            shares.reduce<number>((sum, share) => sum + (share ?? 0), done) /
            (done + left.length);
        const rounded = Math.round(value * 100) / 100;

        if (!left.some(isUnderWay)) {
            return this.failed.length > 0
                ? { value: 1, mode: 'error' }
                : { value: rounded, mode: 'paused' };
        }
        // Nothing says how far it is: the icon says only that it works.
        return done === 0 && shares.every((share) => share === null)
            ? { value: 1, mode: 'indeterminate' }
            : { value: rounded, mode: 'normal' };
    }
}
