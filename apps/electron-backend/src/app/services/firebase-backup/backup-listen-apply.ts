/**
 * 3R-FIREBASE-ECOUTE-DIRECT: the places a stream brought, applied through
 * `restoreBackup` as a start reads them back (out of `backup-listen.ts`,
 * for its size).
 */
import type {
    BackupRestoreResult,
    RemoteBackupItem,
} from '@iptvnator/shared/database';
import { treeOf } from './backup-listen-places';
import type { HeardPlace } from './backup-listen-places';
import { restoreBackup } from './backup-restore';
import type { BackupRestoreOutcome } from './backup-restore';
import { backupBranch } from './backup-sender';
import type { FirebaseSession } from './firebase-rest-client';

const ACCOUNTS = backupBranch('account') as string;

/** What applying needs of the listening (`BackupListenDeps`). */
export interface HeardApplyDeps {
    readonly session: () => FirebaseSession;
    readonly key: Buffer;
    readonly localAccountIds: () => readonly string[];
    readonly localKeys?: (kind: string) => readonly string[];
    readonly apply: (items: readonly RemoteBackupItem[]) => BackupRestoreResult;
}

/**
 * The branch's tree of `places`, with the accounts taken (their providers,
 * for the categories): the account branch applies only accounts, any other
 * never one.
 */
export async function applyHeard(
    deps: HeardApplyDeps,
    branch: { readonly kind: string; readonly name: string },
    places: readonly HeardPlace[],
    accounts: ReadonlyMap<string, unknown>,
    log: (message: string, error?: unknown) => void
): Promise<BackupRestoreOutcome> {
    const isAccount = branch.kind === 'account';
    const trees: Record<string, unknown> = {};
    trees[branch.name] = treeOf(places);
    if (!isAccount && accounts.size > 0) {
        const taken: Record<string, unknown> = {};
        for (const [segment, raw] of accounts) taken[segment] = raw;
        trees[ACCOUNTS] = taken;
    }
    const read = <T = unknown>(
        session: FirebaseSession,
        path: readonly string[]
    ): Promise<{ value: T | null; session: FirebaseSession }> =>
        Promise.resolve({
            value: (trees[path[2]] ?? null) as T | null,
            session,
        });
    const outcome = await restoreBackup({
        client: { read },
        session: deps.session(),
        key: deps.key,
        localAccountIds: deps.localAccountIds,
        localKeys: deps.localKeys,
        apply: (items) =>
            deps.apply(
                isAccount
                    ? items
                    : items.filter((item) => item.kind !== 'account')
            ),
        onLocalError: (error) =>
            log(`a change of ${branch.name} failed here`, error),
    });
    if (outcome.error === 'unreadable')
        log(`a change of ${branch.name} does not open: ignored`);
    else if (outcome.error !== null)
        log(`a change of ${branch.name} was not applied`);
    return outcome;
}
