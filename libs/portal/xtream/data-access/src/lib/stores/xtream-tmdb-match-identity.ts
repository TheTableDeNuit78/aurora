import type { TmdbMatchIdentity } from '@iptvnator/services';
import { xtreamVodListTitle } from '@iptvnator/shared/interfaces';

type SelectionRecord = { readonly [key: string]: unknown };

/**
 * C204 d: the selected item's name as its list wrote it — the key its TMDB
 * choice is kept under for every copy (`TmdbMatchIdentity.title`), the same
 * the sheet's « Corriger la correspondance TMDB… » gives: a film's
 * `xtreamVodListTitle`, a series' `info.name`. Null for another item.
 */
export function selectedXtreamListTitle(
    item: SelectionRecord | null,
    idField: 'stream_id' | 'series_id',
    id: string | number
): string | null {
    if (!item || String(item[idField]) !== String(id)) return null;
    if (idField === 'stream_id') return xtreamVodListTitle(item);
    const info = item['info'] as { name?: unknown } | null | undefined;
    return typeof info?.name === 'string' && info.name.trim()
        ? info.name
        : null;
}

/**
 * The TMDB match identity of a selected Xtream film (`stream_id`) or series
 * (`series_id`) of a source, with its list name (C204 d); none without a
 * source, as before.
 */
export function xtreamMatchIdentity(
    playlistId: string | undefined,
    item: SelectionRecord | null,
    idField: 'stream_id' | 'series_id',
    id: string | number
): TmdbMatchIdentity | undefined {
    if (!playlistId) return undefined;
    return {
        provider: 'xtream',
        playlistId,
        mediaType: idField === 'stream_id' ? 'movie' : 'tv',
        itemId: String(id),
        title: selectedXtreamListTitle(item, idField, id),
    };
}
