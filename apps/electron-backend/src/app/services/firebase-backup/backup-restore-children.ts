/**
 * The places kept under an account (favorites, history, positions, each
 * module of the `account` shape), read back: each tied to its account of this
 * PC and to its key in the outbox. Out of `backup-restore.ts`, so the titles
 * heard are tied by the same code in a worker (`backup-heard-apart.ts`).
 */
import { BACKUP_KIND_MODULES } from '@iptvnator/shared/database';
import type { BackupKind, RemoteBackupItem } from '@iptvnator/shared/database';
import {
    BACKUP_KEY_FIELDS,
    children,
    isRecord,
    placeOf,
    segmentText,
} from '@iptvnator/shared/firebase-backup';
import type { Tree } from '@iptvnator/shared/firebase-backup';
import { backupBranch } from './backup-sender';
import type { BackupRemotePlace } from './backup-verify';

export { children, isRecord, placeOf } from '@iptvnator/shared/firebase-backup';
export type { Place, Tree } from '@iptvnator/shared/firebase-backup';

/** The accounts a place may belong to, by their segment (`accountSegment`). */
export interface BackupTies {
    /** This PC's accounts, then Firebase's: their ids. */
    readonly accounts: ReadonlyMap<string, string>;
    /** Accounts whose place is a `deleted` trace: its `at`. */
    readonly goneAt: ReadonlyMap<string, number>;
    /**
     * C347 b: an account deleted, linked to its provider: its titles (only)
     * are tied to its old id, and follow the provider (`takeHeardThroughLink`).
     */
    readonly linked: ReadonlyMap<string, string>;
}

/** What tying a branch adds to. */
export interface TiedChildren {
    readonly items: RemoteBackupItem[];
    /** Every readable place, by its path (`backup-verify.ts`). */
    readonly places: Map<string, BackupRemotePlace>;
    /** The places counted, and those no item is made of. */
    readonly outcome: {
        read: number;
        failed: number;
        ignored: number;
        waiting: number;
    };
}

/** `BACKUP_KEY_SEPARATOR` of `backup-outbox.ts`: keep both equal. */
const KEY_SEPARATOR = String.fromCharCode(0x1f);

/** The value's own type and provider id, for a segment that was hashed. */
const KEY_FIELDS: Readonly<Record<string, readonly [string, string]>> =
    BACKUP_KEY_FIELDS;

function keyFieldsOf(kind: string): readonly [string, string] {
    if (Object.prototype.hasOwnProperty.call(KEY_FIELDS, kind))
        return KEY_FIELDS[kind];
    for (const module of BACKUP_KIND_MODULES) {
        if (module.kind === kind && module.keyFields !== undefined)
            return module.keyFields;
    }
    // No field to read a hashed part back from: such an item fails.
    return ['', ''];
}

/** One branch's tree (`<account>/<type>/<id>`), its places tied one by one. */
export function tieChildren(
    kind: BackupKind,
    tree: unknown,
    ties: BackupTies,
    { items, places, outcome }: TiedChildren
): void {
    const fields = keyFieldsOf(kind);
    const branch = backupBranch(kind) as string;
    for (const [segment, byType] of children(tree)) {
        for (const [typeSegment, byId] of children(byType)) {
            for (const [idSegment, raw] of children(byId)) {
                outcome.read += 1;
                const place = placeOf(raw);
                if (place === null || (!place.deleted && !isRecord(place.v))) {
                    outcome.failed += 1;
                    continue;
                }
                places.set(
                    [branch, segment, typeSegment, idSegment].join('/'),
                    place.deleted
                        ? { deleted: true }
                        : { deleted: false, v: place.v }
                );
                const accountId =
                    ties.accounts.get(segment) ??
                    (kind === 'heard' ? ties.linked.get(segment) : undefined);
                if (accountId === undefined) {
                    // No account to tie it to: one deleted after it stays
                    // deleted; otherwise it waits for its account.
                    const gone = ties.goneAt.get(segment);
                    if (gone !== undefined && place.at <= gone)
                        outcome.ignored += 1;
                    else outcome.waiting += 1;
                    continue;
                }
                const value = place.deleted ? null : (place.v as Tree);
                const type = segmentText(typeSegment, value, fields[0]);
                const providerId = segmentText(idSegment, value, fields[1]);
                if (type === null || providerId === null) {
                    outcome.failed += 1;
                    continue;
                }
                const key = [accountId, type, providerId].join(KEY_SEPARATOR);
                items.push(
                    place.deleted
                        ? { kind, key, at: place.at, deleted: true }
                        : { kind, key, at: place.at, value: value as Tree }
                );
            }
        }
    }
}
