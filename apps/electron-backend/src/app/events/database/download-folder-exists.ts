import {
    lstat as fsLstat,
    readlink as fsReadlink,
    stat as fsStat,
} from 'node:fs/promises';
import { posix } from 'node:path';

/**
 * 3R-SAUVEGARDE-DOSSIER-TELECHARGEMENT (Hugo, 7 Dec 2026 at 03:14): whether a
 * backup file's download folder is a folder on this PC, so the restore takes
 * that setting or keeps this PC's. The path comes from a file made elsewhere:
 * only a drive-letter path (elsewhere, an absolute path) is probed, never a
 * path that names a host (`\\host\share`, `/net/<host>`, macOS's `/Network`),
 * nor, outside Windows, one that reaches such a mount through a link or a `..`
 * (`statOutsideNetworkMounts`); the restore waits for it at most
 * `DOWNLOAD_FOLDER_PROBE_TIMEOUT_MS` (1 s). The probe itself (outside Windows,
 * its `lstat`s and `readlink`s too) cannot be cancelled: on an unreachable
 * mapped drive (`Z:`) or network mount it runs on until the system gives up,
 * but nothing waits for it, and the same path, as written, is not probed
 * twice meanwhile.
 */

/**
 * 1 s, the same bound as the download file probes
 * (`DEFAULT_FILE_PROBE_TIMEOUT_MS`, download-file-availability.ts).
 */
const DOWNLOAD_FOLDER_PROBE_TIMEOUT_MS = 1_000;

export type DownloadFolderStat = { isDirectory(): boolean };

export interface DownloadFolderProbeOptions {
    platform?: NodeJS.Platform;
    /** Replaces the real probe, the link resolution included (tests). */
    stat?: (folder: string) => Promise<DownloadFolderStat>;
    /** 0 to 2 147 483 647 ms (Node's longest); anything else, 1 000 ms. */
    timeoutMs?: number;
}

/** A drive letter, a colon, a separator: `C:\…` or `C:/…`. */
const WINDOWS_DRIVE_PATH = /^[A-Za-z]:[\\/]/;

/**
 * Mounts that reach a host named in the path: `/net/<host>/…` (autofs: macOS,
 * and Linux when autofs runs) and macOS's `/Network/…`, in any case (macOS's
 * disk ignores it by default), tested once `//`, `/./` and `..` are resolved.
 * Since macOS 10.15 the `/net` map is also mounted at
 * `/System/Volumes/Data/net`. `u` folds case the Unicode way: the Kelvin
 * sign (U+212A), which a case-insensitive disk may take for a `k`, is one;
 * `foldCase` also expands ligatures (U+FB06 → `st`).
 */
const NETWORK_MOUNT = /^\/(system\/volumes\/data\/)?(net|network)(\/|$)/iu;

/**
 * Full case folding, near enough, for the disks that may fold that way:
 * U+FB06 → `st`, `ß` → `ss`, U+212A → `k`, `ſ` → `s`. It can only refuse more,
 * and a refused folder keeps this PC's.
 */
const foldCase = (path: string): string => path.toUpperCase().toLowerCase();

/**
 * Under Windows, only `X:\…` or `X:/…`: `path.isAbsolute` also takes `\Films`
 * and `/Users/x` (the root of the current drive), and a network path
 * (`\\host\share`, `//host/share`, `\\?\UNC\…`) would make Windows open an SMB
 * connection to a host named by the file. Elsewhere, an absolute path, never
 * a `NETWORK_MOUNT` (`//net/…`, `/./net/…`, `/NET/…` reach `/net` too).
 */
function isProbeableFolder(
    folder: unknown,
    platform: NodeJS.Platform
): folder is string {
    if (typeof folder !== 'string') return false;
    if (platform === 'win32') return WINDOWS_DRIVE_PATH.test(folder);
    if (!posix.isAbsolute(folder)) return false;
    return !NETWORK_MOUNT.test(foldCase(posix.normalize(folder)));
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

/** What the resolution needs from `node:fs/promises`, injectable in tests. */
export interface DownloadFolderFs {
    lstat: (path: string) => Promise<{ isSymbolicLink(): boolean }>;
    readlink: (path: string) => Promise<string>;
    stat: (path: string) => Promise<DownloadFolderStat>;
}

/** Links followed before giving up: macOS's MAXSYMLINKS (Linux allows 40). */
const MAX_LINKS = 32;

/** A refused path: not a folder, and never stat'ed. */
const NOT_A_FOLDER: DownloadFolderStat = { isDirectory: () => false };

/**
 * Outside Windows, the stat follows links and resolves `..` on the disk, not
 * in the text: `/Volumes/Macintosh HD/net/…` (macOS), `/proc/self/root/net/…`
 * or `/var/run/../net/…` (Linux) reach `/net`. So the path is resolved one
 * component at a time, each link read, and refused before it would step into
 * a `NETWORK_MOUNT`; only the resolved path is stat'ed. A missing component
 * rejects. A `..` is asked of the disk too: in a file, or a folder it may not
 * search, it rejects. A bind mount (Linux) or a firmlink (macOS) is not a
 * link: not seen. `folder` is absolute (`isProbeableFolder`): a relative one
 * would be read from `/`.
 */
export async function statOutsideNetworkMounts(
    folder: string,
    fs: DownloadFolderFs
): Promise<DownloadFolderStat> {
    // The disk refuses a longer path before reading any of it (ENAMETOOLONG):
    // macOS's MAXPATHLEN, 1 024 bytes; Linux's PATH_MAX, 4 096.
    const limit = process.platform === 'darwin' ? 1024 : 4096;
    if (Buffer.byteLength(folder, 'utf8') >= limit) return NOT_A_FOLDER;
    const parts = folder.split('/');
    let real = '/';
    let links = 0;
    for (let part = parts.shift(); part !== undefined; part = parts.shift()) {
        if (part === '' || part === '.') continue;
        if (part === '..') {
            // The disk refuses `..` in a file (ENOTDIR) or in a folder it
            // may not search (EACCES): ask it (`real` is never a mount above).
            if (real !== '/') await fs.lstat(`${real}/..`);
            real = posix.dirname(real);
            continue;
        }
        const next = posix.join(real, part);
        if (NETWORK_MOUNT.test(foldCase(next))) return NOT_A_FOLDER;
        const info = await fs.lstat(next);
        if (!info.isSymbolicLink()) {
            real = next;
            continue;
        }
        links += 1;
        if (links > MAX_LINKS) return NOT_A_FOLDER;
        const target = await fs.readlink(next);
        if (target.startsWith('/')) real = '/';
        parts.unshift(...target.split('/'));
    }
    return fs.stat(real);
}

const realStat = oneStatPerFolder(fsStat);

/** Outside Windows, the same, each path resolved first (shared as a whole). */
const realPosixStat = oneStatPerFolder((folder) =>
    statOutsideNetworkMounts(folder, {
        lstat: fsLstat,
        readlink: fsReadlink,
        stat: fsStat,
    })
);

/**
 * `true` only for a folder that answers in time; a path the rule refuses (not
 * a string, no drive letter under Windows, not absolute elsewhere, a path that
 * names a host or, outside Windows, reaches one through a link or a `..`), a
 * file, a missing path, a failure or no answer within `timeoutMs` (an
 * unreachable drive): `false`, so this PC's folder stays. The timer is
 * cleared either way.
 */
export async function downloadFolderExists(
    folder: unknown,
    options: DownloadFolderProbeOptions = {}
): Promise<boolean> {
    const platform = options.platform ?? process.platform;
    if (!isProbeableFolder(folder, platform)) {
        return false;
    }
    const stat =
        options.stat ?? (platform === 'win32' ? realStat : realPosixStat);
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
