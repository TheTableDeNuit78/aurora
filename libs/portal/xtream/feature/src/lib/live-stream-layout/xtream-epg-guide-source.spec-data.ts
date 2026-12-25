import type { XtreamPlaylistData } from '@iptvnator/portal/xtream/data-access';
import type { EpgItem } from '@iptvnator/shared/interfaces';

// The account the guide's spec reads, apart from it: that file is at its
// 1,200 lines.
export const playlist: XtreamPlaylistData = {
    id: 'synthetic-portal',
    name: 'Synthetic Portal',
    type: 'xtream',
    serverUrl: 'https://provider.example',
    username: 'sample',
    password: 'sample',
};
export const one = {
    id: 11,
    xtream_id: 101,
    category_id: 7,
    title: 'Synthetic Channel A',
    epg_channel_id: 'sample.a',
};
export const two = {
    id: 12,
    xtream_id: 102,
    category_id: 8,
    title: 'Synthetic Channel B',
};
export const hidden = {
    id: 13,
    xtream_id: 103,
    category_id: 9,
    title: 'Synthetic Hidden',
};
export const category = (id: number, name: string, hidden = false) => ({
    id,
    category_id: String(id),
    xtream_id: id * 10,
    category_name: name,
    hidden,
});
export const categories = [
    category(7, 'Synthetic Group A'),
    category(8, 'Synthetic Group B'),
    category(9, 'Synthetic Hidden Group', true),
];
/** The row kept for a live channel marked as a favorite. */
export function favoriteOf({ id, xtream_id, category_id }: typeof two) {
    return { content_id: id, xtream_id, category_id, type: 'live' as const };
}
export function program(id: number, start = 100, stop = 200): EpgItem {
    return {
        id: `sample-${id}`,
        channel_id: `sample-${id}`,
        epg_id: '',
        lang: '',
        title: 'Synthetic Programme',
        description: 'Synthetic description',
        start: new Date(start * 1000).toISOString(),
        end: new Date(stop * 1000).toISOString(),
        stop: new Date(stop * 1000).toISOString(),
        start_timestamp: String(start),
        stop_timestamp: String(stop),
    };
}
