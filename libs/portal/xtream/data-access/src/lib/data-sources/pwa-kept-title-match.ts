import type { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import {
    readProviderLists,
    type ProviderListsOwner,
} from './provider-catalog-kept';
import {
    listedRows,
    providerCategoryChoices,
    type ProviderCategoryChoices,
} from './provider-category-choices';
import {
    pwaCatalogGeneration,
    pwaCatalogKey,
    toPwaCatalogLists,
    type PwaCatalogStore,
} from './pwa-catalog-cache';
import {
    addPwaCategoryNames,
    addPwaTitles,
    buildPwaTitleIndex,
    matchPwaTitles,
    type PwaTitleIndex,
} from './pwa-title-match';

export { frenchOnlyBox } from './pc-catalog-language';

/**
 * 3R-TEL-ACCUEIL-TMDB-F5 — the phone's title matcher: which titles of the
 * catalogs this device keeps (the PC sent them, `pwa-catalog-cache`) answer
 * TMDB titles, for the home's « Recommandations » and « Tendances de la
 * semaine », the actor page's « Tous les comptes » and « Similaires des
 * autres comptes ». Only what is kept, never the network: an account whose
 * films were never opened here answers nothing yet.
 *
 * Each catalog is listed as the phone's screens list it (`toPwaCatalogLists`:
 * hidden categories out, « Show French content only » under this device's
 * box, the provider's ids), then indexed; the index stays in memory while
 * nothing was written to the device and the box is the same — reading a
 * kept catalog again costs about 140 ms (12.6 MB, measured on 1 Dec 2026).
 * Loaded with its first call, never at startup.
 *
 * The phone app has no PC: it matches the provider's own lists it keeps
 * (3.51), read and indexed a part at a time, so the Home never holds still.
 */

/** One of the phone's Xtream accounts. */
export interface KeptTitleAccount {
    readonly id: string;
    readonly name: string;
}

type MatchedType = PwaTitleIndex['type'];

const MATCHED_TYPES: readonly MatchedType[] = ['movie', 'series'];

interface KeptIndex {
    readonly generation: number;
    readonly box: boolean;
    /** The categories he hides or shows by hand on this phone (4.5). */
    readonly choices: string;
    /** `null`: nothing kept, or a catalog that could not be read. */
    readonly index: Promise<PwaTitleIndex | null>;
}

// Two calls at once (the home's two rails) share one read.

/** Per store, `<account>:<type>` → its index. */
const keptIndexes = new WeakMap<PwaCatalogStore, Map<string, KeptIndex>>();

/** Lent by the data source in the phone app only: whose lists are kept. */
type ProviderAccounts = Pick<ProviderListsOwner, 'getPlaylist'>;

/** Every row of the accounts' kept films and series that answers a title. */
export async function matchKeptCatalogTitles(
    store: PwaCatalogStore,
    titles: readonly string[],
    accounts: readonly KeptTitleAccount[],
    box: boolean,
    provider?: ProviderAccounts
): Promise<CatalogTitleMatch[]> {
    return matchPwaTitles(
        titles,
        await keptTitleIndexes(store, accounts, MATCHED_TYPES, box, provider)
    );
}

/** The accounts' indexes of these types; an account that keeps none has none. */
export async function keptTitleIndexes(
    store: PwaCatalogStore,
    accounts: readonly KeptTitleAccount[],
    types: readonly MatchedType[],
    box: boolean,
    provider?: ProviderAccounts
): Promise<PwaTitleIndex[]> {
    let cache = keptIndexes.get(store);
    if (!cache) {
        cache = new Map();
        keptIndexes.set(store, cache);
    }
    const reads: Promise<PwaTitleIndex | null>[] = [];
    for (const account of accounts) {
        for (const type of types) {
            reads.push(keptIndex(store, cache, account, type, box, provider));
        }
    }
    return (await Promise.all(reads)).filter(
        (index): index is PwaTitleIndex => index !== null
    );
}

async function keptIndex(
    store: PwaCatalogStore,
    cache: Map<string, KeptIndex>,
    account: KeptTitleAccount,
    type: MatchedType,
    box: boolean,
    provider: ProviderAccounts | undefined
): Promise<PwaTitleIndex | null> {
    const key = pwaCatalogKey(account.id, type);
    const generation = pwaCatalogGeneration();
    const choices = providerCategoryChoices(account.id, type);
    let kept = cache.get(key);
    if (
        !kept ||
        kept.generation !== generation ||
        kept.box !== box ||
        kept.choices !== choices.key
    ) {
        kept = {
            generation,
            box,
            choices: choices.key,
            index: readIndex(store, account, type, box, choices, provider),
        };
        cache.set(key, kept);
    }
    const index = await kept.index;
    if (index === null) {
        // Nothing kept is asked again next time (an absent key reads in a
        // few ms): a store that failed once never hides the account. A newer
        // read meanwhile (the box changed) keeps its own.
        if (cache.get(key) === kept) cache.delete(key);
        return null;
    }
    // The account's name of this call: renamed since, the same rows.
    return { ...index, playlistName: account.name };
}

async function readIndex(
    store: PwaCatalogStore,
    account: KeptTitleAccount,
    type: MatchedType,
    box: boolean,
    choices: ProviderCategoryChoices,
    provider: ProviderAccounts | undefined
): Promise<PwaTitleIndex | null> {
    try {
        const catalog = await store.read(account.id, type);
        const lists = catalog
            ? toPwaCatalogLists(catalog, undefined, undefined, box)
            : null;
        const index = buildPwaTitleIndex(
            account.id,
            account.name,
            type,
            lists?.items ?? []
        );
        if (lists) {
            addPwaCategoryNames(index, lists.categories);
            return index;
        }
        const kept =
            provider &&
            (await readProviderLists(
                provider,
                store,
                account.id,
                type,
                (rows, categories) => {
                    if (index.categoryNames.size === 0)
                        addPwaCategoryNames(index, categories);
                    addPwaTitles(
                        index,
                        listedRows(rows, categories, box, choices)
                    );
                }
            ));
        return kept ? index : null;
    } catch {
        return null;
    }
}
