import { hasJustFailed, RETRY_WHEN_POSSIBLE } from './download-waits';
import { downloadsOnPhone } from './downloader';
import type { DownloadItem } from './downloads.models';

const MINUTE_MS = 60_000;
/** Four tries on its own, further and further apart; then it waits for a click. */
export const RETRY_DELAYS_MS: readonly number[] = [
    1 * MINUTE_MS,
    5 * MINUTE_MS,
    30 * MINUTE_MS,
    120 * MINUTE_MS,
];
/** Less than this did not move it on (as in the engine's `download-reconnect.ts`). */
const PROGRESS_MIN_BYTES = 65_536;

/**
 * What may pass on its own: the connection cut, the provider out of reach or
 * refusing for now. Not a film it no longer has (404, 410), its message in
 * place of the film, nor the disk.
 */
const PASSING =
    /^(DOWNLOAD_NETWORK_INTERRUPTED\b|Transfer ended before the advertised size|DOWNLOAD_UNREACHABLE\b|(DOWNLOAD_REFUSED \(|Request failed with status code )(?!404\b|410\b))/;

interface Retry {
    /** The tries made on its own since it last moved on, the next included. */
    tries: number;
    /**
     * The most it ever had on the disk: a server that starts over each time,
     * cut now early, now late, would otherwise be tried for ever.
     */
    bytes: number;
    /** `null` while it runs. */
    at: number | null;
    /** The failed row a try on its own was started from. */
    startedFrom?: DownloadItem;
}

/** Idea 136: when each download that failed for a passing reason is tried again. */
export class DownloadRetries {
    private readonly retries = new Map<number, Retry>();

    /** To call with each list read, `before` being the one it replaces. */
    follow(
        before: readonly DownloadItem[] | null,
        list: readonly DownloadItem[],
        now: number
    ): void {
        const rows = new Map(list.map((item) => [item.id, item]));
        for (const [id, retry] of this.retries) {
            const status = rows.get(id)?.status;
            if (!status || status === 'completed' || status === 'canceled') {
                this.retries.delete(id);
            } else if (status !== 'failed') {
                retry.at = null;
            }
        }
        for (const item of list) {
            const from = this.retries.get(item.id)?.startedFrom;
            // A try can fail between two lists: only its date tells.
            const again =
                item.status === 'failed' &&
                from !== undefined &&
                item.updatedAt !== from.updatedAt;
            if (again || hasJustFailed(before, item)) this.plan(item, now);
        }
    }

    /** One of them waits for its time. */
    waiting(): boolean {
        return [...this.retries.values()].some(({ at }) => at !== null);
    }

    /** Those whose time has come, in the order they failed. */
    due(now: number): number[] {
        return [...this.retries]
            .filter(([, { at }]) => at !== null && at <= now)
            .map(([id]) => id);
    }

    /** The network is back: no need to wait for the time given. */
    hurry(now: number): void {
        for (const retry of this.retries.values()) {
            if (retry.at !== null) retry.at = Math.min(retry.at, now);
        }
    }

    started(item: DownloadItem): void {
        const retry = this.retries.get(item.id);
        if (!retry) return;
        retry.at = null;
        retry.startedFrom = item;
    }

    /** The engine would not even queue it: a try like the others. */
    refused(item: DownloadItem, now: number): void {
        if (this.retries.has(item.id)) this.plan(item, now);
    }

    /** What the list shows: each id, its time or {@link RETRY_WHEN_POSSIBLE}. */
    times(now: number): Map<number, number> {
        const times = new Map<number, number>();
        for (const [id, { at }] of this.retries) {
            if (at !== null) times.set(id, at > now ? at : RETRY_WHEN_POSSIBLE);
        }
        return times;
    }

    private plan(item: DownloadItem, now: number): void {
        const last = this.retries.get(item.id);
        const bytes = item.bytesDownloaded ?? 0;
        // Tried by hand meanwhile, or moved on: it starts counting again.
        const again =
            last?.startedFrom && bytes - last.bytes < PROGRESS_MIN_BYTES
                ? last
                : null;
        const tries = again?.tries ?? 0;
        const delay = RETRY_DELAYS_MS[tries];
        this.retries.delete(item.id);
        // An archive starts over from nothing: a click decides that. The phone
        // goes on with its own.
        if (
            delay === undefined ||
            (item.contentType === 'catchup' && !downloadsOnPhone()) ||
            !PASSING.test(item.errorMessage ?? '')
        ) {
            return;
        }
        this.retries.set(item.id, {
            tries: tries + 1,
            bytes: Math.max(bytes, again?.bytes ?? 0),
            at: now + delay,
        });
    }
}
