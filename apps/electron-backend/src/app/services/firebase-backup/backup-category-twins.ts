import type { RemoteBackupItem } from '@iptvnator/shared/database';
// A type only: `backup-verify.ts` calls `categoryHeldByTwin` at run time.
import type { BackupRemotePlaces } from './backup-verify';

/**
 * 3R-FIREBASE-CATEGORIE-CACHEE-PAS-RECUE (Hugo, 7 Dec 2026 at 00:21: « j'ai
 * fermé complètement dans Film la catégorie FR […] je suis allé dans
 * catégorie film et tout le FR est là »): a category's place in Firebase is
 * under the hashed id of the account it was hidden on
 * (`categories/<account>/<type>/<xtream id>`). A PC where the same provider
 * is under another id — an account added on each PC before the backup, or
 * imported again — has both accounts, and the mark only reached the copy of
 * the other PC's account, never the one Hugo watches.
 *
 * So each category's place goes to every account of its provider: for one
 * provider (its server, then its user name, as `heardProviderSql` reads it,
 * `heard-french-kept.ts:51-52`), one category type and one provider id, the
 * newest place among its accounts' wins, given to each of them; an account
 * keeps its own place when it is as new. An account with no provider, or
 * alone on its provider, keeps its places as they are.
 */

/** `BACKUP_CATEGORY_MODULE.kind` (`backup-kind-category.ts:173`). */
const CATEGORY_KIND = 'category';
/** `BACKUP_KEY_SEPARATOR` of `backup-outbox.ts`: keep both equal. */
const SEP = String.fromCharCode(0x1f);

/** An account's provider: its server (no scheme, no last `/`, lower case), then its user name. */
export function providerOfAccount(value: unknown): string | null {
    if (typeof value !== 'object' || value === null) return null;
    const server = (value as Record<string, unknown>)['serverUrl'];
    const user = (value as Record<string, unknown>)['username'];
    if (typeof server !== 'string' || typeof user !== 'string') return null;
    const host = server
        .trim()
        .toLowerCase()
        .split('https://')
        .join('')
        .split('http://')
        .join('')
        .replace(/\/+$/, '');
    const name = user.trim();
    return host === '' || name === '' ? null : host + SEP + name;
}

/** `BACKUP_BRANCHES.account` (`backup-sender.ts`): keep both equal. */
const ACCOUNTS_BRANCH = 'accounts';
/** `BACKUP_CATEGORY_MODULE.branch`: keep both equal. */
const CATEGORIES_BRANCH = 'categories';

/**
 * 3R-CATEGORIES-FR-CACHEES (C406 B; Hugo, 8 Dec 2026 at 08:18, « 406 c et
 * b »), for the check at each start (`backupItemsToResend`): whether a
 * category whose own place (`categories/<account>/<type>/<id>`) is missing
 * is in Firebase under a twin — another account of its provider among the
 * places read (`accounts/<account>`) — with a value `same` accepts. The
 * read-back gave it from that twin (`shareCategoryPlaces`): sent again under
 * this account, it would be a new choice of this PC, dated now, newer than
 * the one it copies — and, once that twin's account is deleted, the newest
 * of its provider, given to the account added again (the 45 « cachées » of
 * Hugo's account added again, 7 Dec 2026 at 20:16).
 */
export function categoryHeldByTwin(
    places: BackupRemotePlaces
): (path: string, same: (value: unknown) => boolean) => boolean {
    const providerOf = new Map<string, string>();
    places.forEach((place, at) => {
        const parts = at.split('/');
        if (parts.length !== 2 || parts[0] !== ACCOUNTS_BRANCH) return;
        // A deleted place has no `v` (`BackupRemotePlace`): this narrows it.
        if (place.deleted === true) return;
        const provider = providerOfAccount(place.v);
        if (provider === null) return;
        providerOf.set(parts[1], provider);
    });
    const accounts = Array.from(providerOf);
    return (path, same) => {
        const parts = path.split('/');
        if (parts.length !== 4 || parts[0] !== CATEGORIES_BRANCH) return false;
        // An account not read has no provider (`undefined`): no account read
        // has that one, so it has no twin.
        const provider = providerOf.get(parts[1]);
        return accounts.some(([account, other]) => {
            if (account === parts[1] || other !== provider) return false;
            const twin = places.get(
                [CATEGORIES_BRANCH, account, parts[2], parts[3]].join('/')
            );
            // `=== true`: the main builds without `strict` (`backup-verify.ts`).
            if (twin === undefined || twin.deleted === true) return false;
            return same(twin.v);
        });
    };
}

interface Group {
    readonly type: string;
    readonly providerId: string;
    /** Every account of the provider, in `providerById`'s order. */
    readonly twins: readonly string[];
    best: RemoteBackupItem;
    readonly own: Map<string, RemoteBackupItem>;
}

/**
 * The items, each category's place given to every account of its provider
 * (`providerById`: the accounts read in Firebase, by id). The other kinds,
 * and a category of an account without a provider, are left as they are.
 */
export function shareCategoryPlaces(
    items: readonly RemoteBackupItem[],
    providerById: ReadonlyMap<string, string>
): RemoteBackupItem[] {
    const out: RemoteBackupItem[] = [];
    const groups = new Map<string, Group>();
    const accountsOf = new Map<string, string[]>();
    // Each account's twins: the one list of its provider, itself included.
    const twinsOf = new Map<string, string[]>();
    providerById.forEach((provider, id) => {
        const ids = accountsOf.get(provider) ?? [];
        ids.push(id);
        accountsOf.set(provider, ids);
        twinsOf.set(id, ids);
    });
    for (const item of items) {
        const parts = item.key.split(SEP);
        const twins =
            item.kind === CATEGORY_KIND && parts.length === 3
                ? twinsOf.get(parts[0])
                : undefined;
        if (twins === undefined || twins.length < 2) {
            out.push(item);
            continue;
        }
        const provider = providerById.get(parts[0]);
        const name = [provider, parts[1], parts[2]].join(SEP);
        const group = groups.get(name) ?? {
            type: parts[1],
            providerId: parts[2],
            twins,
            best: item,
            own: new Map<string, RemoteBackupItem>(),
        };
        if (item.at > group.best.at) group.best = item;
        group.own.set(parts[0], item);
        groups.set(name, group);
    }
    groups.forEach((group) => {
        for (const id of group.twins) {
            const own = group.own.get(id);
            if (own !== undefined && own.at >= group.best.at) {
                out.push(own);
                continue;
            }
            const key = [id, group.type, group.providerId].join(SEP);
            out.push({ ...group.best, key });
        }
    });
    return out;
}
