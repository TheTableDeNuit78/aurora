import type { BackupItemKey, BackupKind } from '@iptvnator/shared/database';
import { categoryHeldByTwin } from './backup-category-twins';
import { backupPath } from './backup-sender';

/**
 * 3R-FIREBASE: the check made at each start, right after a read-back that
 * worked and before the first send (Hugo, 2 Dec 2026 at 21:45 and 21:47:
 * « a chaque ouverture de l'app […] verifie pour bien avoir une save dans
 * firebase a jour » — « oui je veux cet option si ca marche »).
 *
 * Each item of this PC whose place in Firebase is missing (erased in the
 * console, never arrived), unreadable, or not what this PC would send gets a
 * `put` mark, so the first send of the session sets it right.
 *
 * - No request of its own: it uses the places `restoreBackup` just read.
 * - A mark already waiting is never touched (`addBackupMarks`: its op and
 *   its `seq` stay).
 * - The same in Firebase: nothing, so two starts in a row mark nothing the
 *   second time.
 * - A `deleted` trace never gets a mark: the read-back decides deletions
 *   (with no newer mark here, it deletes the item on this PC). One it could
 *   not apply — a hashed place cannot be named by a trace — would otherwise
 *   come back to life in Firebase, against another device's deletion.
 * - Accounts are compared opened (each seal has its own random iv): their
 *   place holds the account `restoreBackup` opened, without its id.
 * - A category with no place of its own that a twin — another account of
 *   its provider — holds alike gets no mark (3R-CATEGORIES-FR-CACHEES, C406
 *   B): the read-back gave it from that twin, and sent again from here it
 *   was a choice of this PC dated now, the newest of the provider once the
 *   twin's account was deleted (45 hidden on the account Hugo added again,
 *   7 Dec 2026 at 20:16).
 */

/** A place read back from Firebase; an account's `v` is opened, without `id`. */
export type BackupRemotePlace =
    | { readonly deleted: true }
    | { readonly deleted: false; readonly v: unknown };

/** Every readable place, by its path under `users/<uid>` (`backupPath`). */
export type BackupRemotePlaces = ReadonlyMap<string, BackupRemotePlace>;

export interface BackupVerifyInput {
    /** What `restoreBackup` read (its `onPlaces`). */
    readonly places: BackupRemotePlaces;
    /** Every item of this PC (`readBackupKeys`). */
    readonly keys: readonly BackupItemKey[];
    /** `readBackupItem`: the value the sender would send; `null` when gone. */
    readonly readItem: (item: BackupItemKey) => Record<string, unknown> | null;
}

/**
 * History: the read-back compares and writes back only these
 * (`applyRecent`); the title's own fields come from each PC's catalog, and
 * comparing them would send the history again at each start, in turn, from
 * two devices whose catalogs differ.
 */
const COMPARED_FIELDS: Partial<Record<BackupKind, readonly string[]>> = {
    recent: ['type', 'xtream_id', 'viewed_at'],
};

type Tree = Record<string, unknown>;

const isTree = (value: unknown): value is Tree =>
    typeof value === 'object' && value !== null;

/**
 * A value as Firebase keeps it: written as JSON (`toJSON` used, a number
 * that is not finite becomes `null`), with no `null` and no empty object;
 * an array is an object keyed by its indexes, as Firebase reads one back.
 * `undefined` for nothing kept.
 */
function kept(value: unknown): unknown {
    if (value === null || value === undefined) return undefined;
    if (typeof value === 'number')
        return Number.isFinite(value) ? value : undefined;
    if (typeof value === 'string' || typeof value === 'boolean') return value;
    if (!isTree(value)) return undefined;
    const toJson = (value as { toJSON?: unknown }).toJSON;
    if (typeof toJson === 'function') return kept(toJson.call(value));
    const out: Tree = {};
    for (const name of Object.keys(value)) {
        const child = kept(value[name]);
        if (child !== undefined) out[name] = child;
    }
    return Object.keys(out).length > 0 ? out : undefined;
}

/** Two values `kept` gave: equal, whatever the order of their keys. */
function same(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    if (!isTree(a) || !isTree(b)) return false;
    const names = Object.keys(a);
    if (names.length !== Object.keys(b).length) return false;
    return names.every(
        (name) =>
            Object.prototype.hasOwnProperty.call(b, name) &&
            same(a[name], b[name])
    );
}

function compared(kind: BackupKind, value: unknown): unknown {
    const fields = COMPARED_FIELDS[kind];
    if (fields === undefined || !isTree(value)) return value;
    const out: Tree = {};
    for (const field of fields) out[field] = value[field];
    return out;
}

/** The PC's value and the one in Firebase: the same once Firebase kept it. */
export function sameBackupValue(
    kind: BackupKind,
    local: unknown,
    remote: unknown
): boolean {
    return same(kept(compared(kind, local)), kept(compared(kind, remote)));
}

/**
 * The items of this PC that Firebase lacks, or holds otherwise, in the
 * order of `keys`; an item whose key has no place (`backupPath`) or whose
 * row is gone is left out, as the sender would leave it.
 */
export function backupItemsToResend(input: BackupVerifyInput): BackupItemKey[] {
    const out: BackupItemKey[] = [];
    const heldByTwin = categoryHeldByTwin(input.places);
    for (const item of input.keys) {
        const path = backupPath(item);
        if (path === null) continue;
        const place = input.places.get(path);
        if (place === undefined) {
            const local = input.readItem(item);
            if (
                local !== null &&
                !heldByTwin(path, (value) =>
                    sameBackupValue(item.kind, local, value)
                )
            )
                out.push({ kind: item.kind, key: item.key });
            continue;
        }
        // `=== true`: the main builds without `strict`, where a truthy test
        // does not narrow the union (webpack: no `v` on the deleted place).
        if (place.deleted === true) continue;
        const local = input.readItem(item);
        if (local !== null && !sameBackupValue(item.kind, local, place.v))
            out.push({ kind: item.kind, key: item.key });
    }
    return out;
}
