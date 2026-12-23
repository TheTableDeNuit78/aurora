import {
    channelsToldApartByCountry,
    PC_CATALOG_FRENCH,
    titleCountryEntry,
    type AuroraCatalog,
    type CatalogTitleMatch,
} from '@iptvnator/shared/interfaces';
import { readProviderCategories } from './provider-catalog-head';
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

interface KeptTitleIndex extends PwaTitleIndex {
    /** The PC's categories, hidden ones too; none from a provider's lists. */
    readonly categories: readonly KeptCategory[];
}

/** A category under the provider's id, which the phone's titles carry. */
interface KeptCategory {
    readonly id: string;
    readonly name: string;
}

interface KeptIndex {
    readonly generation: number;
    readonly box: boolean;
    /** The categories he hides or shows by hand on this phone (4.5). */
    readonly choices: string;
    /** `null`: nothing kept, or a catalog that could not be read. */
    readonly index: Promise<KeptTitleIndex | null>;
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
): Promise<KeptTitleIndex[]> {
    const cache = cacheOf(store);
    const reads: Promise<KeptTitleIndex | null>[] = [];
    for (const account of accounts) {
        for (const type of types) {
            reads.push(keptIndex(store, cache, account, type, box, provider));
        }
    }
    return (await Promise.all(reads)).filter(
        (index): index is KeptTitleIndex => index !== null
    );
}

/** Titles read before the page breathes. */
const TITLES_PER_STEP = 1000;

/**
 * 4.35 — the phone's side of the PC's `dbTitlesToldApartByCountry`: the keys
 * of an account's films and series whose closing country tells two apart, by
 * the rule the grids apply to the same lists. Read from the index above, which
 * the Home's rails share: the catalog is not read twice. `null`: neither its
 * films nor its series are kept here.
 */
export async function keptTitleCountries(
    store: PwaCatalogStore,
    account: KeptTitleAccount,
    box: boolean,
    provider?: ProviderAccounts
): Promise<{ movie: string[]; series: string[] } | null> {
    const cache = cacheOf(store);
    const keys = { movie: [] as string[], series: [] as string[] };
    let kept = false;
    for (const type of MATCHED_TYPES) {
        const index = await keptIndex(
            store,
            cache,
            account,
            type,
            box,
            provider
        );
        if (!index) continue;
        kept = true;
        const entries: ReturnType<typeof titleCountryEntry>[] = [];
        for (const rows of index.exact.values()) {
            for (const { title } of rows) {
                entries.push(titleCountryEntry(title));
                if (entries.length % TITLES_PER_STEP === 0) {
                    await new Promise((resolve) => setTimeout(resolve));
                }
            }
        }
        keys[type] = [...channelsToldApartByCountry(entries)];
    }
    return kept ? keys : null;
}

/**
 * 4.35 — the phone's side of `dbGetAllCategories`: the categories of an
 * account's films or series, hidden ones too, so a title whose name tells no
 * language wears the one its category names. A provider's lists hold them in
 * their head, read alone; a PC's catalog is one record, read for the index.
 * `null`: nothing kept.
 */
export async function keptCategories(
    store: PwaCatalogStore,
    account: KeptTitleAccount,
    type: (typeof MATCHED_TYPES)[number],
    box: boolean,
    provider?: ProviderAccounts
): Promise<readonly KeptCategory[] | null> {
    const own =
        provider &&
        (await readProviderCategories(provider, store, account.id, type));
    if (own) {
        return own.map(({ category_id, category_name }) => ({
            id: String(category_id),
            name: category_name,
        }));
    }
    const index = await keptIndex(
        store,
        cacheOf(store),
        account,
        type,
        box,
        provider
    );
    return index && index.categories;
}

/** « Aussi en français » is the phone's own: it names no language. */
function pcCategories({ categories }: AuroraCatalog): KeptCategory[] {
    const named: KeptCategory[] = [];
    for (const row of categories as readonly Record<string, unknown>[]) {
        const id = row?.['xtream_id'] ?? row?.['category_id'];
        const name = row?.['name'] ?? row?.['category_name'];
        if (id == null || typeof name !== 'string') continue;
        if (row['fr'] === PC_CATALOG_FRENCH.alsoInFrench) continue;
        named.push({ id: String(id), name });
    }
    return named;
}

function cacheOf(store: PwaCatalogStore): Map<string, KeptIndex> {
    let cache = keptIndexes.get(store);
    if (!cache) {
        cache = new Map();
        keptIndexes.set(store, cache);
    }
    return cache;
}

async function keptIndex(
    store: PwaCatalogStore,
    cache: Map<string, KeptIndex>,
    account: KeptTitleAccount,
    type: MatchedType,
    box: boolean,
    provider: ProviderAccounts | undefined
): Promise<KeptTitleIndex | null> {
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
): Promise<KeptTitleIndex | null> {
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
        if (catalog && lists) {
            addPwaCategoryNames(index, lists.categories);
            return { ...index, categories: pcCategories(catalog) };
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
        return kept ? { ...index, categories: [] } : null;
    } catch {
        return null;
    }
}
