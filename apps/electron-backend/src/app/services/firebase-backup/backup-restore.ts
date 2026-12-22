import {
    BACKUP_KIND_MODULES,
    heardLinkedAccounts,
} from '@iptvnator/shared/database';
import type {
    BackupKind,
    BackupRestoreResult,
    RemoteBackupItem,
} from '@iptvnator/shared/database';
import {
    providerOfAccount,
    shareCategoryPlaces,
} from './backup-category-twins';
import { BackupCryptoError, openSealed } from './backup-crypto';
import {
    children,
    isRecord,
    placeOf,
    tieChildren,
} from './backup-restore-children';
import type { BackupTies } from './backup-restore-children';
import {
    accountSegment,
    BACKUP_BRANCHES,
    backupBranch,
    hashedSegment,
} from './backup-sender';
import type { BackupRemotePlace, BackupRemotePlaces } from './backup-verify';
import { FirebaseBackupError } from './firebase-rest-client';
import type {
    FirebaseErrorCode,
    FirebaseRestClient,
    FirebaseSession,
} from './firebase-rest-client';

/**
 * 3R-FIREBASE: the backup read back at each start (Hugo, 30 Nov 2026 at
 * 19:53, choice a: "à chaque démarrage, l'app relit Firebase et prend ce
 * qui y est plus récent").
 *
 * Reads the four branches under `users/<uid>` whole (a `%h…` segment
 * cannot be named to `client.read`: each segment is escaped, `%` → `%25`),
 * opens each sealed account, finds each child's account by
 * `accountSegment(id)` (the remote accounts', then the PC's own ids, for an
 * account whose place is only a `deleted` trace), then hands the items to
 * `apply` (`applyBackupItems`, one transaction). Nothing is written when
 * Firebase fails or one account will not open with this key: the code is
 * given back, as `sendBackupMarks` does. Once all went well, `onPlaces`
 * gets every readable place by its path, for the check of
 * `backup-verify.ts`.
 */

/** `unreadable`: an account will not open with this key (a wrong key). */
export type BackupRestoreErrorCode = FirebaseErrorCode | 'unreadable' | 'local';

export interface BackupRestoreDeps {
    readonly client: Pick<FirebaseRestClient, 'read'> &
        Partial<Pick<FirebaseRestClient, 'readBytes'>>;
    readonly session: FirebaseSession;
    /** Each renewed session, to keep. */
    readonly onSession?: (session: FirebaseSession) => void;
    /** The backup key (32 bytes) that sealed the accounts. */
    readonly key: Buffer;
    /** The ids of the accounts on this PC (`SELECT id FROM playlists`). */
    readonly localAccountIds: () => readonly string[];
    /**
     * The keys of a `sealed` kind on this PC (`readBackupKeys`): its
     * `deleted` traces name their item by its hash only.
     */
    readonly localKeys?: (kind: string) => readonly string[];
    /**
     * The branches not read this time (C298 b, `backupKindsNotDue`): no
     * request, nothing of theirs applied, no place of theirs given.
     */
    readonly skipKinds?: readonly string[];
    /**
     * 3R-FIREBASE-HORLOGE: waited for once all is read, before `apply` (the
     * clock's gap measured beside the reads); it never rejects.
     */
    readonly beforeApply?: () => Promise<void>;
    /** `applyBackupItems` on the app's base. */
    readonly apply: (items: readonly RemoteBackupItem[]) => BackupRestoreResult;
    /**
     * 5-RELECTURE-TITRES-ECOUTES-F3: the titles heard, applied and checked
     * away from this process (`backup-heard-apart.ts`), once `apply` took
     * the rest: their branch is then read as bytes, never decoded here, and
     * `onPlaces` has none of its places. Absent: read as any other branch.
     */
    readonly heardApart?: (
        json: Uint8Array,
        ties: BackupTies
    ) => Promise<BackupRestoreResult & { readonly read: number }>;
    /** Any error that is not Firebase's, for the app's log. */
    readonly onLocalError?: (error: unknown) => void;
    /**
     * Every readable place, by its path under `users/<uid>`, accounts
     * opened: given only once `apply` took the items (never on an error).
     */
    readonly onPlaces?: (places: BackupRemotePlaces) => void;
}

export interface BackupRestoreOutcome extends BackupRestoreResult {
    /** Places found in Firebase. */
    read: number;
    error: BackupRestoreErrorCode | null;
}

/** A wrong key: ask Hugo for his backup password again. */
export function needsBackupKey(code: BackupRestoreErrorCode | null): boolean {
    return code === 'unreadable';
}

/** The branches read: the first four kinds, then each module's (3R-FIREBASE-TOUT-PETIT). */
const KINDS: readonly string[] = (
    ['account', 'favorite', 'recent', 'position'] as string[]
).concat(BACKUP_KIND_MODULES.map((module) => module.kind));

/** The kinds kept as favorites are: under an account, then two parts. */
const CHILD_KINDS: readonly string[] = (
    ['favorite', 'recent', 'position'] as string[]
).concat(
    BACKUP_KIND_MODULES.filter((module) => module.shape === 'account').map(
        (module) => module.kind
    )
);

/** An opened value without its `id` (the key, kept apart). */
function withoutId(tree: Record<string, unknown>): Record<string, unknown> {
    const value: Record<string, unknown> = {};
    for (const name of Object.keys(tree)) {
        if (name !== 'id') value[name] = tree[name];
    }
    return value;
}

const COUNTS: readonly (keyof BackupRestoreResult)[] = [
    'applied',
    'kept',
    'waiting',
    'unchanged',
    'ignored',
    'failed',
];

function emptyOutcome(): BackupRestoreOutcome {
    return {
        applied: 0,
        kept: 0,
        waiting: 0,
        unchanged: 0,
        ignored: 0,
        failed: 0,
        read: 0,
        error: null,
    };
}

export async function restoreBackup(
    deps: BackupRestoreDeps
): Promise<BackupRestoreOutcome> {
    const outcome = emptyOutcome();
    let session = deps.session;
    const trees: Record<string, unknown> = {};
    let heardJson: Uint8Array | null = null;
    try {
        const skipped = deps.skipKinds ?? [];
        for (const kind of KINDS) {
            const branch = backupBranch(kind);
            if (branch === undefined || skipped.indexOf(kind) >= 0) continue;
            const path = ['users', deps.session.uid, branch];
            let renewed: FirebaseSession;
            if (
                kind === 'heard' &&
                deps.heardApart !== undefined &&
                deps.client.readBytes !== undefined
            ) {
                const reply = await deps.client.readBytes(session, path);
                heardJson = reply.bytes;
                renewed = reply.session;
            } else {
                const reply = await deps.client.read(session, path);
                trees[kind] = reply.value;
                renewed = reply.session;
            }
            if (renewed !== session) {
                session = renewed;
                deps.onSession?.(session);
            }
        }
    } catch (error) {
        if (error instanceof FirebaseBackupError) {
            return { ...outcome, error: error.code };
        }
        deps.onLocalError?.(error);
        return { ...outcome, error: 'local' };
    }

    const items: RemoteBackupItem[] = [];
    const places = new Map<string, BackupRemotePlace>();
    const idBySegment = new Map<string, string>();
    /** Accounts whose place is a `deleted` trace: their segment, its `at`. */
    const deletedAt = new Map<string, number>();
    /** Each account read in Firebase, by id: its provider (`backup-category-twins.ts`). */
    const providerById = new Map<string, string>();
    /** One account opened with this key: it is the right one. */
    let keyProven = false;
    try {
        for (const id of deps.localAccountIds()) {
            idBySegment.set(accountSegment(id), id);
        }
    } catch (error) {
        deps.onLocalError?.(error);
        return { ...outcome, error: 'local' };
    }

    for (const [segment, raw] of children(trees.account)) {
        outcome.read += 1;
        const place = placeOf(raw);
        if (place === null) {
            outcome.failed += 1;
            continue;
        }
        const path = `${BACKUP_BRANCHES.account}/${segment}`;
        if (place.deleted) {
            places.set(path, { deleted: true });
            deletedAt.set(segment, place.at);
            const id = idBySegment.get(segment);
            if (id === undefined) outcome.unchanged += 1;
            else
                items.push({
                    kind: 'account',
                    key: id,
                    at: place.at,
                    deleted: true,
                });
            continue;
        }
        let account: unknown;
        try {
            account = openSealed(place.v, deps.key, path);
        } catch (error) {
            if (error instanceof BackupCryptoError) {
                // A wrong key (or a damaged account): nothing at all is written.
                return {
                    ...emptyOutcome(),
                    read: outcome.read,
                    error: 'unreadable',
                };
            }
            deps.onLocalError?.(error);
            return { ...emptyOutcome(), read: outcome.read, error: 'local' };
        }
        if (
            !isRecord(account) ||
            typeof account['id'] !== 'string' ||
            accountSegment(account['id']) !== segment
        ) {
            outcome.failed += 1;
            continue;
        }
        const id = account['id'];
        idBySegment.set(segment, id);
        keyProven = true;
        const value = withoutId(account);
        places.set(path, { deleted: false, v: value });
        items.push({ kind: 'account', key: id, at: place.at, value });
        const provider = providerOfAccount(value);
        if (provider !== null) providerById.set(id, provider);
    }

    // 3R-FIREBASE-TOUT-PETIT: each `sealed` module, at `<branch>/<hash>`.
    for (const module of BACKUP_KIND_MODULES) {
        if (module.shape !== 'sealed') continue;
        const kind = module.kind as BackupKind;
        let localBySegment: Map<string, string> | null = null;
        for (const [segment, raw] of children(trees[kind])) {
            outcome.read += 1;
            const place = placeOf(raw);
            if (place === null) {
                outcome.failed += 1;
                continue;
            }
            const path = `${module.branch}/${segment}`;
            if (place.deleted) {
                places.set(path, { deleted: true });
                if (localBySegment === null) {
                    localBySegment = new Map<string, string>();
                    try {
                        for (const key of deps.localKeys?.(kind) ?? [])
                            localBySegment.set(hashedSegment(key), key);
                    } catch (error) {
                        deps.onLocalError?.(error);
                        return {
                            ...emptyOutcome(),
                            read: outcome.read,
                            error: 'local',
                        };
                    }
                }
                const key = localBySegment.get(segment);
                if (key === undefined) outcome.unchanged += 1;
                else items.push({ kind, key, at: place.at, deleted: true });
                continue;
            }
            let opened: unknown;
            try {
                opened = openSealed(place.v, deps.key, path);
            } catch (error) {
                // An account opened with this key: the key is right, this
                // one place is damaged. Else, as an account: nothing written.
                if (error instanceof BackupCryptoError && keyProven) {
                    outcome.failed += 1;
                    continue;
                }
                if (error instanceof BackupCryptoError)
                    return {
                        ...emptyOutcome(),
                        read: outcome.read,
                        error: 'unreadable',
                    };
                deps.onLocalError?.(error);
                return {
                    ...emptyOutcome(),
                    read: outcome.read,
                    error: 'local',
                };
            }
            if (
                !isRecord(opened) ||
                typeof opened['id'] !== 'string' ||
                hashedSegment(opened['id']) !== segment
            ) {
                outcome.failed += 1;
                continue;
            }
            keyProven = true;
            const value = withoutId(opened);
            places.set(path, { deleted: false, v: value });
            items.push({ kind, key: opened['id'], at: place.at, value });
        }
    }

    // C347 b: an account deleted, linked to its provider: its titles (only)
    // are tied to its old id, and follow the provider (`takeHeardThroughLink`).
    const linked = new Map<string, string>();
    for (const id of heardLinkedAccounts(items))
        linked.set(accountSegment(id), id);

    const ties = { accounts: idBySegment, goneAt: deletedAt, linked };
    for (const childKind of CHILD_KINDS) {
        const kind = childKind as BackupKind;
        tieChildren(kind, trees[kind], ties, { items, places, outcome });
    }

    let applied: BackupRestoreResult;
    try {
        await deps.beforeApply?.();
        // A category hidden under one account reaches its provider's others.
        applied = deps.apply(shareCategoryPlaces(items, providerById));
        if (heardJson !== null && deps.heardApart !== undefined) {
            const heard = await deps.heardApart(heardJson, ties);
            outcome.read += heard.read;
            for (const name of COUNTS) outcome[name] += heard[name];
        }
    } catch (error) {
        // The transaction is rolled back: nothing was written. The titles
        // heard: what was written stays, their date does not move, and the
        // next read-back takes the rest.
        deps.onLocalError?.(error);
        return { ...emptyOutcome(), read: outcome.read, error: 'local' };
    }
    try {
        deps.onPlaces?.(places);
    } catch (error) {
        // The read-back itself worked: only the check after it is lost.
        deps.onLocalError?.(error);
    }
    return {
        applied: outcome.applied + applied.applied,
        kept: outcome.kept + applied.kept,
        waiting: outcome.waiting + applied.waiting,
        unchanged: outcome.unchanged + applied.unchanged,
        ignored: outcome.ignored + applied.ignored,
        failed: outcome.failed + applied.failed,
        read: outcome.read,
        error: null,
    };
}
