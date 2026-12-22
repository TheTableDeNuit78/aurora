import {
    VodDetailsItem,
    getVodId,
    getXtreamVodInfo,
    isStalkerSeriesItem,
    xtreamVodListTitle,
} from '@iptvnator/shared/interfaces';
import type { TmdbMatchContext } from '@iptvnator/services';

/** The title « Corriger la correspondance TMDB » is about; null without one. */
export function vodTmdbMatch(
    item: VodDetailsItem,
    title: string
): TmdbMatchContext | null {
    const itemId = String(getVodId(item) ?? '').trim();
    if (
        !item.playlistId ||
        !itemId ||
        (item.type !== 'stalker' && item.type !== 'xtream')
    )
        return null;
    return {
        identity: {
            provider: item.type,
            ...(item.type === 'stalker' ? { catalog: 'vod' as const } : {}),
            playlistId: item.playlistId,
            mediaType:
                item.type === 'stalker' &&
                (item.data.info.tmdb_media_type === 'tv' ||
                    isStalkerSeriesItem(
                        item.data as typeof item.data & {
                            is_series?: unknown;
                            series?: unknown;
                        }
                    ))
                    ? 'tv'
                    : 'movie',
            itemId: String(itemId),
            // C204 d: the list's name, the card's — every copy's choice; a
            // Stalker title's provider name, as its TMDB pass reads it.
            title:
                item.type === 'stalker'
                    ? (item.data.info.tmdb_provider_info ?? item.data.info).name
                    : xtreamVodListTitle(item.data),
        },
        title,
        tmdbId:
            Number(
                item.type === 'stalker'
                    ? item.data.info.tmdb_id
                    : getXtreamVodInfo(item.data)?.tmdb_id
            ) || null,
    };
}
