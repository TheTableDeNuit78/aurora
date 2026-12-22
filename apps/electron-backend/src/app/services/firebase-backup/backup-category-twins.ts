import type { RemoteBackupItem } from '@iptvnator/shared/database';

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

interface Group {
    readonly type: string;
    readonly providerId: string;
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
    providerById.forEach((provider, id) => {
        const ids = accountsOf.get(provider) ?? [];
        ids.push(id);
        accountsOf.set(provider, ids);
    });
    for (const item of items) {
        const parts = item.kind === CATEGORY_KIND ? item.key.split(SEP) : [];
        const provider =
            parts.length === 3 ? providerById.get(parts[0]) : undefined;
        const twins = provider === undefined ? [] : accountsOf.get(provider);
        if (provider === undefined || twins === undefined || twins.length < 2) {
            out.push(item);
            continue;
        }
        const name = [provider, parts[1], parts[2]].join(SEP);
        const group = groups.get(name) ?? {
            type: parts[1],
            providerId: parts[2],
            best: item,
            own: new Map<string, RemoteBackupItem>(),
        };
        if (item.at > group.best.at) group.best = item;
        group.own.set(parts[0], item);
        groups.set(name, group);
    }
    groups.forEach((group) => {
        const provider = providerById.get(group.best.key.split(SEP)[0]);
        for (const id of accountsOf.get(provider ?? '') ?? []) {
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
