import type Database from 'better-sqlite3';
import type { BackupKindModule } from './backup-kind';
import { BACKUP_ACCOUNT_LISTS_MODULE } from './backup-kind-account-lists';
import { BACKUP_CATALOG_MODULES } from './backup-kind-catalog';
import { BACKUP_HEARD_MODULE } from './backup-kind-heard';
import { BACKUP_HEARD_LINK_MODULE } from './backup-kind-heard-link';
import { BACKUP_SETTING_MODULE } from './backup-kind-setting';

/**
 * 3R-FIREBASE-TOUT-PETIT: every kind of item the backup keeps besides its
 * first four (accounts, favourites, history, positions), in the order they
 * are read back. The outbox, the sender, the read-back and the check at each
 * start take each one from here; one more kind = its module, listed here.
 */
export const BACKUP_KIND_MODULES: readonly BackupKindModule[] = [
    BACKUP_SETTING_MODULE,
    // The categories hidden, the source pinned for a film, the EPG links.
    ...BACKUP_CATALOG_MODULES,
    // The favourites and channels watched of an M3U or Stalker list, apart
    // from its account (3R-FIREBASE-M3U-FAVORI-RENVOIE-LISTE-F4).
    BACKUP_ACCOUNT_LISTS_MODULE,
    // The provider of each account deleted (C347 b): its titles follow it.
    // A `sealed` kind: read back before every account kind's items anyway.
    BACKUP_HEARD_LINK_MODULE,
    // The titles the French-sound listening read (3R-ECOUTE-TOUT): last, the
    // biggest branch, after the accounts it needs.
    BACKUP_HEARD_MODULE,
];

/** The module of a kind; `undefined` for the first four (and an unknown one). */
export function backupKindModule(kind: string): BackupKindModule | undefined {
    for (const module of BACKUP_KIND_MODULES) {
        if (module.kind === kind) return module;
    }
    return undefined;
}

/**
 * A read-back's items written (`applied` only), inside its transaction:
 * each module that keeps more than its rows (`afterApply`) gets the keys of
 * its kind, once. A failure throws, and undoes the whole read-back. The
 * kinds written, for the caller to tell once the transaction committed.
 */
export function afterBackupApply(
    db: Database.Database,
    applied: readonly { readonly kind: string; readonly key: string }[]
): ReadonlySet<string> {
    const kinds = new Set<string>();
    const keys = new Map<string, string[]>();
    for (const item of applied) {
        kinds.add(item.kind);
        if (backupKindModule(item.kind)?.afterApply === undefined) continue;
        const list = keys.get(item.kind) ?? [];
        list.push(item.key);
        keys.set(item.kind, list);
    }
    keys.forEach((list, kind) =>
        backupKindModule(kind)?.afterApply?.(db, list)
    );
    return kinds;
}
