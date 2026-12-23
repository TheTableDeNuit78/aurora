import type { AuroraCatalogType } from '@iptvnator/shared/interfaces';
import { pwaCatalogListsOf } from './pwa-catalog-cache';
import { sendPcCategoryChange } from './pwa-pc-categories';
import type { PwaXtreamDataSource } from './pwa-xtream-data-source';
import type {
    DbCategoryType,
    XtreamPcCategoryLists,
} from './xtream-data-source.interface';

const catalogTypeOf = (type: DbCategoryType): AuroraCatalogType =>
    type === 'movies' ? 'movie' : type;

/**
 * 3R-TEL-CATEGORIES-GERER-F5, the phone's data source side (Hugo, 8 Dec
 * 2026: « je ne peux pas coche ce que je veux dans les categories comme sur
 * le pc » ; 19:17, « B »: one list, the PC's). Loaded with the dialog, never
 * at startup: the startup bytes' ratchet allowed 148 more, the two methods
 * weighed 1,175 there.
 */
export function pcCategoryLists(
    source: PwaXtreamDataSource
): XtreamPcCategoryLists {
    /** The PC's catalog this session lists the account's type from. */
    const listed = (playlistId: string, type: AuroraCatalogType) =>
        pwaCatalogListsOf(
            source.categoryCache.get(
                `${playlistId}-${type === 'movie' ? 'vod' : type}-categories`
            )
        );

    return {
        /**
         * Every category of the type, hidden ones too, from the PC's catalog;
         * null without the PC's server, or when the account's lists came
         * from the provider.
         */
        async read(playlistId, type) {
            const catalogType = catalogTypeOf(type);
            const url = source.auroraCatalogUrl(playlistId, catalogType);
            if (!url) return null;
            // Shared with the screens: opened once, until the session forgets.
            await source.openAuroraCatalog(playlistId, catalogType, url);
            return listed(playlistId, catalogType)?.pcCategories ?? null;
        },

        /**
         * Sent to the PC, which writes it as its own dialog and puts its new
         * catalog before it answers; this device then reads that catalog and
         * every open list of the account reads it again — at once, Hugo asked.
         */
        async save(playlistId, type, change) {
            const catalogType = catalogTypeOf(type);
            const url = source.auroraCatalogUrl(playlistId, catalogType);
            if (!url) return false;
            if (!(await sendPcCategoryChange(playlistId, type, change)))
                return false;
            // Its own GET, never one in flight from before the PC wrote.
            const answer = await source.fetchAuroraCatalog(
                url,
                catalogType,
                listed(playlistId, catalogType)?.version ?? null
            );
            if (answer.kind === 'catalog') {
                const { catalogCache, store } = await source.auroraCatalogKit();
                source.applyAuroraCatalog(
                    playlistId,
                    catalogType,
                    catalogCache.toPwaCatalogLists(
                        answer.catalog,
                        source,
                        playlistId
                    )
                );
                void store.write(playlistId, answer.catalog).catch(() => false);
                source.reloadOpenCatalogs(playlistId);
            }
            return true;
        },
    };
}
