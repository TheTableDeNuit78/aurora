import {
    AURORA_RECENT_LIMIT,
    toXtreamRecentlyAddedTimestamp,
    type AuroraCatalogType,
    type AuroraRecentRow,
    type XtreamCategory,
} from '@iptvnator/shared/interfaces';
import { frenchOnlyCategories, frenchOnlyStreams } from './french-only-rows';
import { providerCategoryChoices } from './provider-category-choices';
import { heardRows } from './provider-heard-rows';
import type { XtreamCachedContentItem } from './pwa-cached-content';
import { PWA_CATALOG_OBJECT_STORE } from './pwa-catalog-cache';
import { normalizePwaCatalogContent } from './pwa-content-metadata';

/**
 * The newest films and series of the provider's own catalog, for the phone's
 * Home (3.42, Hugo, 23 Dec 2026 at 02:54: « Dans accueil, j'ai que 3 films ou
 * séries, alors que c'est 5 »). Its showcase, « Nouveaux films » and
 * « Nouvelles séries » show what the PC's Home reads (`pwa-pc-recent`); the
 * phone app has no PC to ask, so only his own titles were left.
 *
 * Drawn when the provider's lists come (`provider-catalog-kept`), by the PC's
 * rule (`getGlobalRecentlyAdded`), with « Show French content only » ticked
 * and not, and kept beside them: the Home reads a few rows, never the
 * catalog. Every failure reads as « nothing kept »: no rows, as before.
 */
export const PROVIDER_RECENT_TYPES = ['movie', 'series'] as const;
export type ProviderRecentType = (typeof PROVIDER_RECENT_TYPES)[number];

/** Newest first, `AURORA_RECENT_LIMIT` at most in each. */
export interface ProviderRecentRows {
    readonly french: readonly AuroraRecentRow[];
    readonly all: readonly AuroraRecentRow[];
}

export interface KeptProviderRecent extends ProviderRecentRows {
    readonly savedAt: number;
    readonly source: string;
    /** The categories he hid or showed by hand when they were drawn (4.5). */
    readonly choices?: string;
}

/**
 * `XTREAM_CATALOG_CHANGED_EVENT` of `@iptvnator/services/xtream-daily-refresh`,
 * kept equal by the spec: the open Home reads its newest titles again. Written
 * here rather than imported, that service stays off the phone's lists.
 */
export const CATALOG_CHANGED_EVENT = 'aurora-xtream-catalog-changed';

const isRecentType = (type: AuroraCatalogType): type is ProviderRecentType =>
    type === 'movie' || type === 'series';

export const providerRecentKey = (
    playlistId: string,
    type: ProviderRecentType
): string => `provider:${playlistId}:recent:${type}`;

/** When the provider added it, in seconds; 0: undated, or dated ahead. */
export function addedAt(
    item: XtreamCachedContentItem,
    type: ProviderRecentType,
    now: number
): number {
    const date =
        type === 'series'
            ? item.last_modified || item.added
            : item.added || item.last_modified;
    return Math.floor(toXtreamRecentlyAddedTimestamp(date, now) / 1000);
}

/** A title's date and its place, in one number: sorted 100,000 at a time. */
const PLACES = 2 ** 20;

function newestFirst(
    rows: readonly XtreamCachedContentItem[],
    type: ProviderRecentType,
    now: number
): Float64Array {
    const count = Math.min(rows.length, PLACES);
    const dates = new Float64Array(count);
    for (let place = 0; place < count; place++) {
        const seconds = addedAt(rows[place], type, now);
        // Of two titles of one second, the last listed first, as on the PC.
        if (seconds) dates[place] = seconds * PLACES + place;
    }
    return dates.sort().reverse();
}

/** The first wide image a series' list gives, as the PC keeps it. */
function wideImageOf(item: XtreamCachedContentItem): string | null {
    const listed = (item as { backdrop_path?: unknown }).backdrop_path;
    const addresses = [
        item.backdrop_url,
        ...(Array.isArray(listed) ? listed : [listed]),
    ];
    for (const address of addresses) {
        const trimmed = typeof address === 'string' ? address.trim() : '';
        if (trimmed) return trimmed;
    }
    return null;
}

/** The title as the PC's database gives it for its own Home, or `null`. */
function toRecentRow(
    item: XtreamCachedContentItem,
    playlistId: string,
    type: ProviderRecentType,
    now: number
): AuroraRecentRow | null {
    const [title] = normalizePwaCatalogContent([item], type);
    const id = Number(title.xtream_id);
    if (!Number.isSafeInteger(id) || id <= 0 || !title.title) return null;
    return {
        id,
        xtream_id: id,
        playlist_id: playlistId,
        type,
        title: title.title,
        category_id: title.category_id,
        rating: title.rating,
        poster_url: title.poster_url,
        backdrop_url: wideImageOf(item),
        added_at: String(addedAt(item, type, now)),
    };
}

/** `categories`: all those of the type, whatever the box says. */
export function newestProviderRows(
    playlistId: string,
    type: ProviderRecentType,
    categories: readonly XtreamCategory[],
    rows: readonly XtreamCachedContentItem[],
    now = Date.now(),
    choices = providerCategoryChoices(playlistId, type)
): ProviderRecentRows {
    const { hidden, shownByHand } = choices;
    // Heard in French by his PCs (4.7): among the French ones.
    const heard = heardRows(rows, categories, choices);
    const listed = new Set(frenchOnlyCategories([...categories], true));
    const isFrenchCategory = new Map(
        categories.map(
            (category) =>
                [Number(category.category_id), listed.has(category)] as const
        )
    );

    const french: AuroraRecentRow[] = [];
    const all: AuroraRecentRow[] = [];
    for (const date of newestFirst(rows, type, now)) {
        if (!date || french.length === AURORA_RECENT_LIMIT) break;
        const item = rows[date % PLACES];
        const category = Number(item.category_id);
        const inFrenchCategory = isFrenchCategory.get(category);
        // Of no category the provider lists: the PC leaves it out too.
        if (inFrenchCategory === undefined || hidden.has(category)) continue;
        const inItsPlace = heard.get(item);
        const inFrench =
            inItsPlace !== undefined ||
            shownByHand.has(category) ||
            (inFrenchCategory &&
                frenchOnlyStreams([item], [], true).length > 0);
        // Few French ones: only the box is read of the others.
        if (!inFrench && all.length === AURORA_RECENT_LIMIT) continue;
        const row = toRecentRow(item, playlistId, type, now);
        if (!row) continue;
        if (all.length < AURORA_RECENT_LIMIT) all.push(row);
        if (!inFrench) continue;
        const category_id = inItsPlace?.category_id ?? row['category_id'];
        french.push({ ...row, category_id });
    }
    return { french, all };
}

/**
 * Drawn from lists just come and kept; the open Home hears of it when they
 * changed. Whether they were kept: never throws.
 */
export function keepProviderRecent(
    database: IDBDatabase,
    playlistId: string,
    type: AuroraCatalogType,
    source: string,
    categories: readonly XtreamCategory[],
    rows: readonly XtreamCachedContentItem[]
): Promise<boolean> {
    if (!isRecentType(type)) return Promise.resolve(false);
    return new Promise((resolve) => {
        const now = Date.now();
        const choices = providerCategoryChoices(playlistId, type);
        const newest = newestProviderRows(
            playlistId,
            type,
            categories,
            rows,
            now,
            choices
        );
        let changed = true;
        const transaction = database.transaction(
            PWA_CATALOG_OBJECT_STORE,
            'readwrite'
        );
        transaction.oncomplete = () => {
            resolve(true);
            if (changed) announce(playlistId);
        };
        transaction.onerror = () => resolve(false);
        transaction.onabort = () => resolve(false);
        const store = transaction.objectStore(PWA_CATALOG_OBJECT_STORE);
        const key = providerRecentKey(playlistId, type);
        const before = store.get(key);
        before.onsuccess = () => {
            const kept = asKeptRecent(before.result);
            changed =
                !kept ||
                kept.source !== source ||
                JSON.stringify([kept.french, kept.all]) !==
                    JSON.stringify([newest.french, newest.all]);
            store.put(
                {
                    ...newest,
                    savedAt: now,
                    source,
                    choices: choices.key,
                } satisfies KeptProviderRecent,
                key
            );
        };
    });
}

function announce(playlistId: string): void {
    window.dispatchEvent(
        new CustomEvent(CATALOG_CHANGED_EVENT, { detail: { playlistId } })
    );
}

function asKeptRecent(value: unknown): KeptProviderRecent | null {
    const kept = value as Partial<KeptProviderRecent> | null | undefined;
    return typeof kept?.savedAt === 'number' &&
        typeof kept.source === 'string' &&
        Array.isArray(kept.french) &&
        Array.isArray(kept.all)
        ? (kept as KeptProviderRecent)
        : null;
}

/** What was kept of a type for an account, or `null`; never throws. */
export function readProviderRecent(
    database: IDBDatabase,
    playlistId: string,
    type: ProviderRecentType
): Promise<KeptProviderRecent | null> {
    return new Promise((resolve) => {
        const transaction = database.transaction(
            PWA_CATALOG_OBJECT_STORE,
            'readonly'
        );
        transaction.onabort = () => resolve(null);
        const request = transaction
            .objectStore(PWA_CATALOG_OBJECT_STORE)
            .get(providerRecentKey(playlistId, type));
        request.onsuccess = () => resolve(asKeptRecent(request.result));
        request.onerror = () => resolve(null);
    });
}
