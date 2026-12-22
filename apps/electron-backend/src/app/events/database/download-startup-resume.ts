/**
 * 4-40 (idea 40, C44 no. 11; notes/comparaison-aurora/CHOISIES.md): the
 * downloads a quit or a crash cut off start again on their own at the next
 * launch, instead of waiting paused for a click (Hugo kept the idea on
 * 18 Nov 2026 at 01:09 and opened the ideas on 15 Dec 2026 at 23:07, #78).
 *
 * The old Aurora put every one back in its queue at load and started it at
 * once. Here, better:
 * - only those the restart cut off (download-recovery.ts hands them over): a
 *   download paused by hand stays paused, one whose partial is gone stays
 *   failed;
 * - in the queue's order (4-22), read when they start, so a move made
 *   meanwhile counts — the one that was running comes first;
 * - each through what « Resume » does (download-resume-requests.ts: the
 *   address, the folder, the file type and the headers checked again), one
 *   after the other, so the runtime keeps its one-at-a-time queue;
 * - not while the PC has no network (`net.isOnline()` false, a local call):
 *   it looks again every few seconds instead of failing each one in turn;
 * - a hand wins: a download resumed, put first, paused, cancelled, retried or
 *   removed meanwhile is left alone (`forgetStartupResume`).
 */
import { setTimeout as sleep } from 'node:timers/promises';

/** How often the network is looked at while it is missing (as the backup's watch). */
export const STARTUP_RESUME_NETWORK_INTERVAL_MS = 5_000;

export interface StartupResumeDeps {
    /** `net.isOnline()`: only `false` means offline; a throw counts as online. */
    readonly isOnline: () => boolean;
    /** The given ids in queue order (download-queue-order.ts). */
    readonly readOrder: (ids: readonly number[]) => Promise<number[]>;
    /** What « Resume » does for one download. */
    readonly resume: (
        downloadId: number
    ) => Promise<{ success: boolean; error?: string }>;
    readonly wait?: (ms: number) => Promise<void>;
    readonly intervalMs?: number;
    /** The app's log: ids only, never an address. */
    readonly log?: (message: string, error?: unknown) => void;
}

/** The cut-off downloads still waiting for their automatic start. */
const awaiting = new Set<number>();

/** A hand touched this download: the automatic start leaves it alone. */
export function forgetStartupResume(downloadId: unknown): void {
    if (typeof downloadId === 'number') awaiting.delete(downloadId);
}

function isOnline(deps: StartupResumeDeps): boolean {
    try {
        return deps.isOnline() !== false;
    } catch {
        return true;
    }
}

function defaultLog(message: string, error?: unknown): void {
    if (error === undefined) console.log(`[Downloads] ${message}`);
    else console.warn(`[Downloads] ${message}`, error);
}

/**
 * Starts the cut-off downloads again, in queue order, once the PC has a
 * network. Returns the ids started again; never throws.
 */
export async function resumeDownloadsCutByRestart(
    downloadIds: readonly number[],
    deps: StartupResumeDeps
): Promise<number[]> {
    if (downloadIds.length === 0) return [];
    const log = deps.log ?? defaultLog;
    const wait =
        deps.wait ?? ((ms: number) => sleep(ms, undefined, { ref: false }));
    for (const id of downloadIds) awaiting.add(id);

    let told = false;
    while (awaiting.size > 0 && !isOnline(deps)) {
        if (!told) {
            told = true;
            log(
                `no network: ${awaiting.size} download(s) cut by the restart wait for it`
            );
        }
        await wait(deps.intervalMs ?? STARTUP_RESUME_NETWORK_INTERVAL_MS);
    }

    let order: number[];
    try {
        order = await deps.readOrder([...awaiting]);
    } catch (error) {
        log('queue order unreadable: the restart order kept', error);
        order = [...awaiting];
    }

    const resumed: number[] = [];
    for (const id of order) {
        // Read just before: a hand may have taken it during the last start.
        if (!awaiting.delete(id)) continue;
        try {
            const result = await deps.resume(id);
            if (result.success) resumed.push(id);
            else
                log(
                    `download ${id} not started again: ${result.error ?? 'refused'}`
                );
        } catch (error) {
            log(`download ${id} not started again`, error);
        }
    }
    // One the order no longer knows was removed meanwhile.
    for (const id of downloadIds) awaiting.delete(id);
    if (resumed.length > 0)
        log(`${resumed.length} download(s) cut by the restart started again`);
    return resumed;
}
