import { HttpErrorResponse, type HttpClient } from '@angular/common/http';
import {
    AURORA_CATALOG_TYPES,
    PC_CATALOG_FRENCH,
    PWA_CATALOG_DB,
    PWA_CATALOG_OBJECT_STORE,
    parseAuroraCatalog,
    type AuroraCatalog,
    type AuroraCatalogType,
    type XtreamCategory,
} from '@iptvnator/shared/interfaces';
import { noteKeptTitlesChanged } from '@iptvnator/portal/shared/util/tokens';
import { firstValueFrom, timeout } from 'rxjs';
import type { XtreamCachedContentItem } from './pwa-cached-content';
import {
    isLeftOutPcRow,
    listsPcRow,
    noteHeardFrenchRows,
    pcCatalogFrenchOnly,
    pcCatalogFrenchOnlyUnder,
    pcRowUnderBox,
    type PcCatalogOwner,
} from './pc-catalog-language';
import { markPcCatalogRows } from './pc-catalog-rows';
import { normalizePwaCatalogContent } from './pwa-content-metadata';
import type {
    XtreamContentItem,
    XtreamPcCategory,
} from './xtream-data-source.interface';

/**
 * 3R-TEL-CATALOGUE, the phone's side: the catalogs the PC sent, kept in this
 * device's IndexedDB in the PC database's own shape, as objects — half the
 * room of the provider's shape and the fastest to read back (measured on
 * 1 Dec 2026: 12.6 MB, 140 ms). The page is `http://`: IndexedDB is there,
 * `navigator.storage.persist()` is not, so the browser may clear it at any
 * time. Every failure therefore reads as « nothing kept », never as an error:
 * the page then does as it always did.
 */
export interface PwaCatalogStore {
    /** The kept catalog, or `null`: absent, cleared, damaged or refused. */
    read(
        account: string,
        type: AuroraCatalogType
    ): Promise<AuroraCatalog | null>;
    /**
     * One transaction per catalog, so a page closed midway keeps the one it
     * had. Whether it was kept; a failure never throws.
     */
    write(account: string, catalog: AuroraCatalog): Promise<boolean>;
    /** The catalogs of an account that no longer exists; never throws. */
    remove(account: string): Promise<void>;
    /**
     * The database itself, for the provider's own lists the phone app keeps
     * beside them (`provider-catalog-kept`); `null`: none here.
     */
    open?(): Promise<IDBDatabase | null>;
}

export { PWA_CATALOG_DB, PWA_CATALOG_OBJECT_STORE };
const PWA_CATALOG_DB_VERSION = 1;
/** An open that hangs (another tab blocking it) is « nothing kept ». */
const PWA_CATALOG_OPEN_TIMEOUT_MS = 5000;
/** As the source server's own `get` (a whole catalog on the Wi-Fi). */
export const PWA_CATALOG_REQUEST_TIMEOUT_MS = 120_000;

export function pwaCatalogKey(
    account: string,
    type: AuroraCatalogType
): string {
    return `${account}:${type}`;
}

let keptGeneration = 0;

/**
 * 3R-TEL-ACCUEIL-TMDB-F5: counts the catalogs this page wrote or removed in
 * the device's IndexedDB — what was read from it before may be stale once it
 * moved. Never reset: a reader compares two of its values.
 */
export function pwaCatalogGeneration(): number {
    return keptGeneration;
}

/**
 * Films or series were kept or removed, the PC's or the provider's own
 * (`provider-catalog-kept`): the Home tells their countries apart again.
 */
export function notePwaCatalogWritten(): void {
    keptGeneration++;
    noteKeptTitlesChanged();
}

export class IndexedDbPwaCatalogStore implements PwaCatalogStore {
    private database: Promise<IDBDatabase | null> | null = null;

    constructor(
        private readonly factory: () => IDBFactory | undefined = () =>
            typeof indexedDB === 'undefined' ? undefined : indexedDB
    ) {}

    async read(
        account: string,
        type: AuroraCatalogType
    ): Promise<AuroraCatalog | null> {
        try {
            const database = await this.open();
            if (!database) return null;
            const value = await new Promise<unknown>((resolve) => {
                const transaction = database.transaction(
                    PWA_CATALOG_OBJECT_STORE,
                    'readonly'
                );
                transaction.onabort = () => resolve(null);
                const request = transaction
                    .objectStore(PWA_CATALOG_OBJECT_STORE)
                    .get(pwaCatalogKey(account, type));
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => resolve(null);
            });
            const catalog = parseAuroraCatalog(value);
            return catalog?.type === type ? catalog : null;
        } catch {
            this.database = null;
            return null;
        }
    }

    async write(account: string, catalog: AuroraCatalog): Promise<boolean> {
        try {
            const database = await this.open();
            if (!database) return false;
            return await new Promise<boolean>((resolve, reject) => {
                const transaction = database.transaction(
                    PWA_CATALOG_OBJECT_STORE,
                    'readwrite'
                );
                transaction.oncomplete = () => {
                    // Channels answer no film or series title.
                    if (catalog.type === 'live') keptGeneration++;
                    else notePwaCatalogWritten();
                    resolve(true);
                };
                transaction.onerror = () => resolve(false);
                transaction.onabort = () => resolve(false);
                try {
                    // Only the contract's four fields: never what else the
                    // answer carried.
                    transaction.objectStore(PWA_CATALOG_OBJECT_STORE).put(
                        {
                            version: catalog.version,
                            type: catalog.type,
                            categories: catalog.categories,
                            items: catalog.items,
                        } satisfies AuroraCatalog,
                        pwaCatalogKey(account, catalog.type)
                    );
                } catch (error) {
                    reject(error);
                }
            });
        } catch {
            this.database = null;
            return false;
        }
    }

    async remove(account: string): Promise<void> {
        try {
            const database = await this.open();
            if (!database) return;
            await new Promise<void>((resolve, reject) => {
                const transaction = database.transaction(
                    PWA_CATALOG_OBJECT_STORE,
                    'readwrite'
                );
                transaction.oncomplete = () => {
                    notePwaCatalogWritten();
                    resolve();
                };
                transaction.onerror = () => resolve();
                transaction.onabort = () => resolve();
                try {
                    const store = transaction.objectStore(
                        PWA_CATALOG_OBJECT_STORE
                    );
                    // The exact keys: an account id may hold a « : ».
                    for (const type of AURORA_CATALOG_TYPES) {
                        store.delete(pwaCatalogKey(account, type));
                    }
                } catch (error) {
                    reject(error);
                }
            });
        } catch {
            this.database = null;
        }
    }

    open(): Promise<IDBDatabase | null> {
        if (!this.database) {
            const opening = this.connect().then((database) => {
                // Nothing opened: the next call tries again.
                if (!database && this.database === opening) {
                    this.database = null;
                }
                return database;
            });
            this.database = opening;
        }
        return this.database;
    }

    private connect(): Promise<IDBDatabase | null> {
        return new Promise<IDBDatabase | null>((resolve) => {
            let settled = false;
            const settle = (database: IDBDatabase | null) => {
                if (settled) {
                    // Opened after it was given up: never left open.
                    database?.close();
                    return;
                }
                settled = true;
                clearTimeout(timer);
                resolve(database);
            };
            const timer = setTimeout(
                () => settle(null),
                PWA_CATALOG_OPEN_TIMEOUT_MS
            );
            try {
                const factory = this.factory();
                if (!factory) {
                    settle(null);
                    return;
                }
                const request = factory.open(
                    PWA_CATALOG_DB,
                    PWA_CATALOG_DB_VERSION
                );
                request.onupgradeneeded = () => {
                    const database = request.result;
                    if (
                        !database.objectStoreNames.contains(
                            PWA_CATALOG_OBJECT_STORE
                        )
                    ) {
                        database.createObjectStore(PWA_CATALOG_OBJECT_STORE);
                    }
                };
                request.onsuccess = () => {
                    const database = request.result;
                    const forget = () => {
                        this.database = null;
                    };
                    database.onversionchange = () => {
                        database.close();
                        forget();
                    };
                    database.onclose = forget;
                    settle(database);
                };
                request.onerror = () => settle(null);
                request.onblocked = () => settle(null);
            } catch {
                settle(null);
            }
        });
    }
}

export type PwaCatalogAnswer =
    | { readonly kind: 'catalog'; readonly catalog: AuroraCatalog }
    | { readonly kind: 'unchanged' }
    | { readonly kind: 'unavailable' };

/**
 * One `GET` of a catalog from the PC, by the app's `HttpClient`: the source
 * server's interceptor checks the instance and signs it as every other
 * request to the PC. `version` sends `If-None-Match`; `304` is « unchanged ».
 * A `404`, an outage, a timeout or a body that is not a catalog of this type:
 * « unavailable », never a throw.
 */
export async function fetchAuroraCatalog(
    http: HttpClient,
    url: string,
    type: AuroraCatalogType,
    version: string | null
): Promise<PwaCatalogAnswer> {
    try {
        const body = await firstValueFrom(
            http
                .get<unknown>(url, {
                    headers: version ? { 'If-None-Match': `"${version}"` } : {},
                })
                .pipe(timeout(PWA_CATALOG_REQUEST_TIMEOUT_MS))
        );
        const catalog = parseAuroraCatalog(body);
        return catalog && catalog.type === type
            ? { kind: 'catalog', catalog }
            : { kind: 'unavailable' };
    } catch (error) {
        return version &&
            error instanceof HttpErrorResponse &&
            error.status === 304
            ? { kind: 'unchanged' }
            : { kind: 'unavailable' };
    }
}

/** The phone's session lists, in the shape its screens have always read. */
export interface PwaCatalogLists {
    readonly categories: XtreamCategory[];
    readonly items: XtreamContentItem[];
    /**
     * The titles out of `items` beside their French copy, for the favorites
     * and the history that name one; absent without any.
     */
    readonly leftOut?: XtreamContentItem[];
    /**
     * 3R-TEL-CATEGORIES-GERER-F5: the PC's whole list, hidden ones too, for
     * the phone's « Gérer les catégories »; only from a PC's own rows.
     */
    readonly pcCategories?: readonly XtreamPcCategory[];
    /** The catalog's version, to ask the PC whether it changed. */
    readonly version?: string;
}

type CatalogRow = Readonly<Record<string, unknown>>;

function isCatalogRow(value: unknown): value is CatalogRow {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * A category Hugo hid: the PC sends a true boolean, never SQLite's `1`
 * (drizzle's boolean mode; `phone-catalog.sqlite.spec.ts`).
 */
const isHiddenRow = (row: CatalogRow) => row['hidden'] === true;

/** The PC's row as the phone's dialog lists it; « Aussi en français » is none. */
function toPcCategory(row: CatalogRow): XtreamPcCategory | null {
    const name = row['name'];
    const xtreamId = Number(row['xtream_id']);
    const fr = row['fr'];
    if (
        typeof name !== 'string' ||
        row['xtream_id'] == null ||
        !Number.isFinite(xtreamId) ||
        fr === PC_CATALOG_FRENCH.alsoInFrench
    )
        return null;
    return {
        xtreamId,
        name,
        hidden: isHiddenRow(row),
        ...(typeof fr === 'number' ? { fr } : {}),
    };
}

/**
 * The PC's rows (`id` and `category_id` are its database's own ids) become
 * what the phone held before, from the provider: categories keyed by the
 * provider's id, each row's `category_id` turned into its category's provider
 * id, the provider's id fields, then the same normalization as a list from
 * the provider (`normalizePwaCatalogContent`). Rows already in the provider's
 * shape pass as they are. Anything that is not a row is left out.
 *
 * A catalog whose rows the PC marked (`fr`) is listed under this device's
 * « French only » (`pc-catalog-language.ts`): `owner` and `playlistId` let it
 * list them again when the box changes; without them, as if ticked. `box`,
 * when given, is the box itself, with no watch (the phone's title matcher).
 *
 * A category Hugo hid comes too (3R-TEL-CATEGORIES-GERER-F5), for the
 * phone's dialog only: it is never listed, nor its titles — before, they
 * reached « Tout » under no category.
 */
export function toPwaCatalogLists(
    catalog: AuroraCatalog,
    owner?: PcCatalogOwner,
    playlistId?: string,
    box?: boolean
): PwaCatalogLists {
    const frenchOnly =
        box === undefined
            ? pcCatalogFrenchOnly(catalog, owner, playlistId)
            : pcCatalogFrenchOnlyUnder(catalog, box);
    noteHeardFrenchRows(catalog, frenchOnly, playlistId);
    const categories: XtreamCategory[] = [];
    const providerIds = new Map<string, string>();
    const pcCategories: XtreamPcCategory[] = [];
    const hiddenIds = new Set<string>();
    let databaseShape = false;
    for (const row of catalog.categories) {
        if (!isCatalogRow(row)) continue;
        const pcCategory = toPcCategory(row);
        // A row of the PC's base, listed or not: its list goes to the dialog
        // even when every category is hidden — else none could be shown again.
        if (pcCategory) {
            pcCategories.push(pcCategory);
            databaseShape = true;
        }
        if (isHiddenRow(row)) {
            if (row['id'] != null) hiddenIds.add(String(row['id']));
            continue;
        }
        if (!listsPcRow(row, frenchOnly, true)) continue;
        const name = row['name'];
        const xtreamId = row['xtream_id'];
        if (typeof name === 'string' && xtreamId != null) {
            databaseShape = true;
            const providerId = String(xtreamId);
            if (row['id'] != null) {
                providerIds.set(String(row['id']), providerId);
            }
            categories.push({
                category_id: providerId,
                category_name: name,
                parent_id: 0,
            });
            continue;
        }
        const categoryName = row['category_name'];
        const categoryId = row['category_id'];
        if (typeof categoryName === 'string' && categoryId != null) {
            categories.push({
                category_id: String(categoryId),
                category_name: categoryName,
                parent_id: Number(row['parent_id']) || 0,
            });
        }
    }

    const rows: XtreamCachedContentItem[] = [];
    const leftOutRows: XtreamCachedContentItem[] = [];
    for (const row of catalog.items) {
        if (!isCatalogRow(row) || hiddenIds.has(String(row['category_id'])))
            continue;
        const listed = listsPcRow(row, frenchOnly);
        if (!listed && !isLeftOutPcRow(row, frenchOnly)) continue;
        (listed ? rows : leftOutRows).push(
            toProviderRow(
                pcRowUnderBox(row, frenchOnly, catalog.type),
                catalog.type,
                databaseShape ? providerIds : null
            )
        );
    }
    const items = normalizePwaCatalogContent(rows, catalog.type);
    // Filtered already (« French only », by the PC's rule under this
    // device's box), with what the phone cannot know: a category shown again
    // by hand (C40 B). Marked, the phone's own pass leaves them
    // (3R-TEL-LANGUE-CONTENU-F5).
    markPcCatalogRows(categories);
    markPcCatalogRows(items);
    const lists: PwaCatalogLists = {
        categories,
        items,
        ...(leftOutRows.length > 0
            ? { leftOut: normalizePwaCatalogContent(leftOutRows, catalog.type) }
            : {}),
        ...(databaseShape ? { pcCategories } : {}),
        version: catalog.version,
    };
    listsByCategories.set(categories, lists);
    return lists;
}

/**
 * 3R-TEL-CATEGORIES-GERER-F5: what each list of categories was made from,
 * kept with that list — the session holds it while it shows it, and a list
 * it replaced or forgot takes its own with it, never another's.
 */
const listsByCategories = new WeakMap<
    readonly XtreamCategory[],
    PwaCatalogLists
>();

/** The PC's catalog a session's categories were listed from, if they were. */
export function pwaCatalogListsOf(
    categories: readonly XtreamCategory[] | undefined
): PwaCatalogLists | undefined {
    return categories && listsByCategories.get(categories);
}

function toProviderRow(
    row: CatalogRow,
    type: AuroraCatalogType,
    providerIds: ReadonlyMap<string, string> | null
): XtreamCachedContentItem {
    const xtreamId = row['xtream_id'];
    const poster = row['poster_url'];
    const categoryId = row['category_id'];
    const providerCategory =
        categoryId == null
            ? null
            : (providerIds?.get(String(categoryId)) ?? String(categoryId));
    const provider: Record<string, unknown> = {
        // The provider's own fields, unless the row already has them.
        ...(type === 'series'
            ? { series_id: xtreamId, cover: poster }
            : {
                  stream_id: xtreamId,
                  stream_icon: poster,
                  stream_type: type,
              }),
        ...row,
        ...(providerCategory === null ? {} : { category_id: providerCategory }),
    };
    // Rows from the wire: their fields are as unknown as the provider's were.
    return provider as unknown as XtreamCachedContentItem;
}
