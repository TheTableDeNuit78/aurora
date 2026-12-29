import {
    type DownloadMetadataSnapshot,
    type ElectronBridgeDownloadStatus,
    type ElectronDownloadFileAvailability,
} from '@iptvnator/shared/interfaces';
import { lstatSync, type Stats } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { broadcastDownloadUpdate } from './download-broadcast';
import { decodeDownloadMetadataSnapshot } from './download-metadata-snapshot';

interface DownloadFileRow {
    filePath?: string | null;
    metadataSnapshot?: string | null;
    status: ElectronBridgeDownloadStatus;
}

export type DownloadLstat = (
    filePath: string
) => Pick<Stats, 'isFile' | 'isSymbolicLink'>;

type DownloadAsyncLstat = (
    filePath: string
) => Promise<Pick<Stats, 'isFile' | 'isSymbolicLink'>>;

type DownloadFileAvailabilityProbeResult = boolean | 'unknown';

type DownloadFileAvailabilityProbe = (
    filePath: string
) => Promise<DownloadFileAvailabilityProbeResult>;

/**
 * Two at once, whatever the length of the list: Node has four threads for every
 * disk and for the names of the servers. Four films asked of a disk asleep took
 * them all, and no provider answered until it woke
 * (5-DISQUE-ENDORMI-BLOQUE-LE-MOTEUR-F4).
 */
const DEFAULT_MAX_CONCURRENT_FILE_PROBES = 2;
const DEFAULT_FILE_PROBE_TIMEOUT_MS = 1_000;
/** What a list waits for the disk, before it goes with what is known. */
const LIST_PROBE_TIMEOUT_MS = 200;

export type BoundedDownloadFileAvailability =
    ElectronDownloadFileAvailability | 'unknown';

function isMissingFileSystemError(error: unknown): boolean {
    if (!error || typeof error !== 'object' || !('code' in error)) {
        return false;
    }
    const code = (error as { code?: unknown }).code;
    return code === 'ENOENT' || code === 'ENOTDIR';
}

export function createDownloadFileAvailabilityProbe(
    asyncLstat: DownloadAsyncLstat = lstat,
    maxConcurrent = DEFAULT_MAX_CONCURRENT_FILE_PROBES
): DownloadFileAvailabilityProbe {
    const concurrency = Math.max(1, Math.floor(maxConcurrent));
    const pending: Array<() => void> = [];
    // Coalesce unfinished probes, including work waiting for a slot. Caller
    // deadlines never evict this raw operation, so a stalled lstat remains
    // charged to the concurrency cap instead of being duplicated by refreshes.
    // Completed results are discarded so later filesystem changes stay visible.
    const inFlight = new Map<
        string,
        Promise<DownloadFileAvailabilityProbeResult>
    >();
    let active = 0;

    const acquire = (): Promise<void> => {
        if (active < concurrency) {
            active += 1;
            return Promise.resolve();
        }
        return new Promise((resolve) => pending.push(resolve));
    };

    const release = (): void => {
        const next = pending.shift();
        if (next) {
            next();
        } else {
            active -= 1;
        }
    };

    const inspect = async (
        filePath: string
    ): Promise<DownloadFileAvailabilityProbeResult> => {
        await acquire();
        try {
            const stats = await asyncLstat(filePath);
            return stats.isFile() && !stats.isSymbolicLink();
        } catch (error) {
            return isMissingFileSystemError(error) ? false : 'unknown';
        } finally {
            release();
        }
    };

    return (filePath: string) => {
        const existing = inFlight.get(filePath);
        if (existing) {
            return existing;
        }

        const probe = inspect(filePath);
        inFlight.set(filePath, probe);
        const clear = () => {
            if (inFlight.get(filePath) === probe) {
                inFlight.delete(filePath);
            }
        };
        void probe.then(clear, clear);
        return probe;
    };
}

const probeDownloadFileAvailability = createDownloadFileAvailabilityProbe();

function toBoundedDownloadFileAvailability(
    available: DownloadFileAvailabilityProbeResult
): BoundedDownloadFileAvailability {
    if (available === 'unknown') {
        return available;
    }
    return available ? 'available' : 'missing';
}

async function probeDownloadFileAvailabilityWithTimeout(
    filePath: string,
    timeoutMs: number,
    probe: DownloadFileAvailabilityProbe
): Promise<DownloadFileAvailabilityProbeResult> {
    const boundedTimeoutMs =
        Number.isFinite(timeoutMs) && timeoutMs >= 0
            ? timeoutMs
            : DEFAULT_FILE_PROBE_TIMEOUT_MS;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<'unknown'>((resolve) => {
        timeout = setTimeout(() => resolve('unknown'), boundedTimeoutMs);
    });

    try {
        return await Promise.race([probe(filePath), timedOut]);
    } catch {
        return 'unknown';
    } finally {
        if (timeout !== undefined) {
            clearTimeout(timeout);
        }
    }
}

export function isAvailableDownloadFile(
    filePath: string | null | undefined,
    lstat: DownloadLstat = lstatSync
): boolean {
    if (!filePath) {
        return false;
    }

    try {
        const stats = lstat(filePath);
        return stats.isFile() && !stats.isSymbolicLink();
    } catch {
        return false;
    }
}

/** Whether each file was there, the last time the disk said. */
const lastSaid = new Map<string, boolean>();
/** The files a list went without the disk's word on, still to come. */
let lateAnswers = 0;
/** One of them was shown otherwise than the disk says. */
let shownWrong = false;

/**
 * Whether the file is there, as far as can be told without holding the list.
 * A hard disk asleep takes seconds to wake, a hundred files on one a second to
 * be found: the list goes with what the disk said last — there, when it never
 * said, for its row is that of a film written whole — and the window asks
 * again only if the disk says otherwise, once for them all. Taken for missing
 * meanwhile, films on the disk left Home until the next change of any download
 * (5-TELECHARGEMENTS-DISQUE-LENT-F4).
 */
async function isThere(
    filePath: string,
    probe: DownloadFileAvailabilityProbe
): Promise<boolean> {
    const asked = probe(filePath).then(
        (answer) => answer === true,
        () => false
    );
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'late'>((resolve) => {
        timeout = setTimeout(() => resolve('late'), LIST_PROBE_TIMEOUT_MS);
    });
    const said = await Promise.race([asked, late]);
    clearTimeout(timeout);
    if (said !== 'late') {
        lastSaid.set(filePath, said);
        return said;
    }

    const shown = lastSaid.get(filePath) ?? true;
    lateAnswers += 1;
    void asked.then((there) => {
        lateAnswers -= 1;
        lastSaid.set(filePath, there);
        shownWrong ||= there !== shown;
        if (shownWrong && lateAnswers === 0) {
            shownWrong = false;
            broadcastDownloadUpdate();
        }
    });
    return shown;
}

export async function getDownloadFileAvailabilityAsync(
    download: DownloadFileRow,
    probe: DownloadFileAvailabilityProbe = probeDownloadFileAvailability
): Promise<ElectronDownloadFileAvailability> {
    if (download.status !== 'completed') {
        return 'not-applicable';
    }

    if (!download.filePath) {
        return 'missing';
    }

    return (await isThere(download.filePath, probe)) ? 'available' : 'missing';
}

export async function getDownloadFileAvailabilityWithTimeoutAsync(
    download: DownloadFileRow,
    timeoutMs = DEFAULT_FILE_PROBE_TIMEOUT_MS,
    probe: DownloadFileAvailabilityProbe = probeDownloadFileAvailability
): Promise<BoundedDownloadFileAvailability> {
    if (download.status !== 'completed') {
        return 'not-applicable';
    }

    if (!download.filePath) {
        return 'missing';
    }

    return toBoundedDownloadFileAvailability(
        await probeDownloadFileAvailabilityWithTimeout(
            download.filePath,
            timeoutMs,
            probe
        )
    );
}

export async function decorateDownloadItemAsync<T extends DownloadFileRow>(
    download: T,
    probe: DownloadFileAvailabilityProbe = probeDownloadFileAvailability
): Promise<
    Omit<T, 'metadataSnapshot'> & {
        metadataSnapshot: DownloadMetadataSnapshot | undefined;
        fileAvailability: ElectronDownloadFileAvailability;
    }
> {
    return {
        ...download,
        metadataSnapshot: decodeDownloadMetadataSnapshot(
            download.metadataSnapshot
        ),
        fileAvailability: await getDownloadFileAvailabilityAsync(
            download,
            probe
        ),
    };
}
