import { stat as fsStat } from 'node:fs/promises';

/**
 * 3R-SAUVEGARDE-DOSSIER-TELECHARGEMENT (Hugo, 7 Dec 2026 at 03:14): whether a
 * backup file's download folder is a folder on this PC, so the restore takes
 * that setting or keeps this PC's. The path comes from a file made elsewhere:
 * only a drive-letter path is probed, never one that names a host
 * (`\\host\share`); the restore waits for it at most
 * `DOWNLOAD_FOLDER_PROBE_TIMEOUT_MS` (1 s). The probe itself cannot be
 * cancelled: on an unreachable mapped drive (`Z:`) it runs on until the system
 * gives up, but nothing waits for it, and the same path, as written, is not
 * probed twice meanwhile.
 */

/**
 * 1 s, the same bound as the download file probes
 * (`DEFAULT_FILE_PROBE_TIMEOUT_MS`, download-file-availability.ts).
 */
const DOWNLOAD_FOLDER_PROBE_TIMEOUT_MS = 1_000;

export type DownloadFolderStat = { isDirectory(): boolean };

export interface DownloadFolderProbeOptions {
    /** Replaces the real probe (tests). */
    stat?: (folder: string) => Promise<DownloadFolderStat>;
    /** 0 to 2 147 483 647 ms (Node's longest); anything else, 1 000 ms. */
    timeoutMs?: number;
}

/** A drive letter, a colon, a separator: `C:\…` or `C:/…`. */
const WINDOWS_DRIVE_PATH = /^[A-Za-z]:[\\/]/;

/**
 * Only `X:\…` or `X:/…`: `path.isAbsolute` also takes `\Films` and
 * `/Users/x` (the root of the current drive), and a network path
 * (`\\host\share`, `//host/share`, `\\?\UNC\…`) would make Windows open an
 * SMB connection to a host named by the file.
 */
function isProbeableFolder(folder: unknown): folder is string {
    return typeof folder === 'string' && WINDOWS_DRIVE_PATH.test(folder);
}

/**
 * One real stat per folder at a time: a stat on an unreachable mapped drive
 * cannot be cancelled and holds one of libuv's few threads until the system
 * gives up; a restore repeated meanwhile shares it instead of taking another
 * (keyed by the path as written: the same backup names it the same way).
 */
export function oneStatPerFolder(
    lowLevel: (folder: string) => Promise<DownloadFolderStat>
): (folder: string) => Promise<DownloadFolderStat> {
    const pending = new Map<string, Promise<DownloadFolderStat>>();
    return (folder) => {
        const known = pending.get(folder);
        if (known) return known;
        const probe = lowLevel(folder);
        pending.set(folder, probe);
        const forget = () => {
            pending.delete(folder);
        };
        void probe.then(forget, forget);
        return probe;
    };
}

const realStat = oneStatPerFolder(fsStat);

/**
 * `true` only for a folder that answers in time; a path the rule refuses (not
 * a string, no drive letter, a path that names a host), a file, a missing
 * path, a failure or no answer within `timeoutMs` (an unreachable drive):
 * `false`, so this PC's folder stays. The timer is cleared either way.
 */
export async function downloadFolderExists(
    folder: unknown,
    options: DownloadFolderProbeOptions = {}
): Promise<boolean> {
    if (!isProbeableFolder(folder)) {
        return false;
    }
    const stat = options.stat ?? realStat;
    const wanted = options.timeoutMs;
    // Above 2 147 483 647 ms, Node fires the timer after 1 ms: the default too.
    const usable =
        wanted !== undefined &&
        Number.isFinite(wanted) &&
        wanted >= 0 &&
        wanted <= 2_147_483_647;
    const timeoutMs = usable ? wanted : DOWNLOAD_FOLDER_PROBE_TIMEOUT_MS;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<false>((resolve) => {
        timeout = setTimeout(() => resolve(false), timeoutMs);
    });
    try {
        return await Promise.race([
            stat(folder).then((info) => info.isDirectory() === true),
            timedOut,
        ]);
    } catch {
        return false;
    } finally {
        clearTimeout(timeout);
    }
}
