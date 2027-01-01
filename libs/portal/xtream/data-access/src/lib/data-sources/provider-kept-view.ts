import {
    XTREAM_CONTENT_TYPES,
    type AuroraCatalogType,
    type XtreamCategory,
} from '@iptvnator/shared/interfaces';
import type { KeptListsReader } from './phone-arrivals.token';
import { categoryTypeOf } from './provider-catalog-head';
import {
    readProviderLists,
    type ProviderListsOwner,
} from './provider-catalog-kept';
import { providerRowsUnderBox } from './provider-catalog-language';
import type { PwaCatalogStore } from './pwa-catalog-cache';
import { cachedContentIdentity } from './pwa-collection-identity';
import { foldList, rankTwoLetters, searchTitles } from './pwa-title-search';
import type { XtreamContentItem } from './xtream-data-source.interface';

/**
 * The mobile app, 4.47: the lists this phone has, read for the arrivals
 * (`provider-arrivals`). This session's when it holds them, else those kept on
 * the phone, a part at a time: 107,249 films are never held at once for a
 * search, nor read again for each. The search is the page's
 * (`PwaXtreamDataSource.searchContent`): its words, his languages, his
 * categories.
 *
 * `failed`: an account whose lists could not be read; what was asked rejects.
 */
export function keptListsReader(
    owner: ProviderListsOwner,
    store: PwaCatalogStore,
    failed: (playlistId: string) => void
): KeptListsReader {
    /** Gives the categories of the type, all of them. */
    async function read(
        playlistId: string,
        type: AuroraCatalogType,
        take: (rows: XtreamContentItem[]) => void
    ): Promise<readonly XtreamCategory[]> {
        const session = owner.contentCache.get(`${playlistId}-${type}-content`);
        if (session?.length) {
            take(session as XtreamContentItem[]);
            return (
                owner.categoryCache.get(
                    `${playlistId}-${categoryTypeOf(type)}-categories`
                ) ?? []
            );
        }
        const kept = await readProviderLists(
            owner,
            store,
            playlistId,
            type,
            take
        ).catch(() => null);
        if (kept) return kept.categories;
        failed(playlistId);
        throw new Error('No list to look in');
    }

    return {
        search: async ({ playlistId, types }, wanted) => {
            const found = new Map<string, XtreamContentItem[]>();
            for (const type of XTREAM_CONTENT_TYPES) {
                if (!types.includes(type)) continue;
                const asked = wanted.filter((one) => one.types.includes(type));
                if (asked.length === 0) continue;
                const hits = asked.map((): XtreamContentItem[] => []);
                const searching: Promise<void>[] = [];
                const categories = await read(playlistId, type, (rows) => {
                    searching.push(
                        (async () => {
                            // Nobody folds a part ahead: whole, for several.
                            if (asked.length > 1) await foldList(rows);
                            for (const [at, { term }] of asked.entries())
                                for (const row of await searchTitles(
                                    rows,
                                    term
                                ))
                                    hits[at].push(row);
                        })()
                    );
                });
                await Promise.all(searching);
                for (const [at, { term, excludeHidden }] of asked.entries()) {
                    // Each part had its best first: the best of all, now.
                    const listed = providerRowsUnderBox(
                        owner,
                        playlistId,
                        type,
                        await searchTitles(hits[at], term),
                        categories,
                        !excludeHidden
                    );
                    found.set(term, (found.get(term) ?? []).concat(listed));
                }
            }
            for (const [term, rows] of found)
                found.set(term, await rankTwoLetters(rows, term));
            return found;
        },
        series: async (playlistId, ids) => {
            const found = new Map<number, XtreamContentItem>();
            await read(playlistId, 'series', (rows) => {
                for (const row of rows) {
                    const id = cachedContentIdentity(row, 'series');
                    if (ids.has(id) && !found.has(id)) found.set(id, row);
                }
            });
            return found;
        },
    };
}
