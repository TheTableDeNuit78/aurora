import type { ElectronBridgeApi } from '@iptvnator/shared/interfaces';

/**
 * 3R-SAUVEGARDE-DOSSIER-CHOISIR (Hugo, 7 Dec 2026 at 03:14, « 6. Oui »): a
 * restored backup brings its `downloadFolder` back only as a setting —
 * downloads go to the folder the main authorized through its native dialog.
 * After a file restore, Settings offers that folder; « Choose this folder »
 * opens the dialog on it, and Hugo validates it there.
 */

/** The bridge calls this needs; absent in the web version (no Electron). */
export type DownloadFolderBridge = Partial<
    Pick<
        ElectronBridgeApi,
        'downloadsFolderExists' | 'downloadsGetDefaultFolder'
    >
>;

/** A drive letter, a colon, a separator: `C:\…` or `C:/…`. */
const WINDOWS_DRIVE_PATH = /^[A-Za-z]:[\\/]/;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

/**
 * The file's `settings.values.downloadFolder`, as written (the restore keeps
 * it so), when it is a string with more than blanks; `null` for anything
 * else, an unreadable file included. Never throws.
 */
export function backupDownloadFolder(json: string): string | null {
    let parsed: unknown;
    try {
        parsed = JSON.parse(json);
    } catch {
        return null;
    }
    const settings = isRecord(parsed) ? parsed['settings'] : undefined;
    const values = isRecord(settings) ? settings['values'] : undefined;
    const folder = isRecord(values) ? values['downloadFolder'] : undefined;
    return typeof folder === 'string' && folder.trim() !== '' ? folder : null;
}

/**
 * A path's segments as the main's `path.resolve` sees them: `.` dropped,
 * `..` climbs (never above the root), repeated separators merged.
 */
function joinSegments(
    root: string,
    rest: string,
    separators: RegExp,
    separator: string
): string {
    const parts: string[] = [];
    for (const part of rest.split(separators)) {
        if (part === '' || part === '.') continue;
        if (part === '..') parts.pop();
        else parts.push(part);
    }
    return root + parts.join(separator);
}

/**
 * One way to write a folder, as the main's authorization keys it (`trim`,
 * `path.resolve`, lower case on Windows): a drive path with `\`, `.` and
 * `..` resolved, without trailing separators (the drive root keeps its
 * own), in lower case; an absolute POSIX path the same way with `/`, its
 * case kept; anything else without trailing `/`.
 */
function folderKey(folder: string): string {
    const value = folder.trim();
    if (WINDOWS_DRIVE_PATH.test(value)) {
        const root = `${value.slice(0, 2)}\\`;
        return joinSegments(root, value.slice(3), /[\\/]+/, '\\').toLowerCase();
    }
    if (value.charAt(0) === '/') {
        return joinSegments('/', value.slice(1), /\/+/, '/');
    }
    return value.replace(/\/+$/, '');
}

/** Whether two paths name the same folder, written otherwise. */
export function sameDownloadFolder(a: string, b: string): boolean {
    return folderKey(a) === folderKey(b);
}

/**
 * The backup's download folder to offer: only when the main finds it on this
 * PC (`true` exactly: a local folder, never a network path, within 1 s) and
 * downloads do not already go there. Any doubt offers nothing — no bridge, a
 * call that fails or answers something else — so this PC's folder stays. The
 * bridge is not called for a file without a folder.
 */
export async function downloadFolderToOffer(
    json: string,
    bridge: DownloadFolderBridge | undefined
): Promise<string | null> {
    const folder = backupDownloadFolder(json);
    if (folder === null) return null;
    try {
        if ((await bridge?.downloadsFolderExists?.(folder)) !== true) {
            return null;
        }
        const current = await bridge?.downloadsGetDefaultFolder?.();
        if (typeof current !== 'string') return null;
        return sameDownloadFolder(folder, current) ? null : folder;
    } catch {
        return null;
    }
}
