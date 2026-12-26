import {
    readProviderPictures,
    type XtreamSerieItem,
} from '@iptvnator/shared/interfaces';
import { rowWideImage } from '@iptvnator/services';
import type { SheetRowExtras } from '../vod-details/sheet-row-extras';
import { yearInTitle } from '../vod-details/vod-details-preview';
import type { XtreamSerieDetailsView } from './serial-details-playback.service';

/**
 * A series' catalog row: the provider's list item (the web app) or the
 * database's row (Electron: `title`, `poster_url`, `backdrop_url`,
 * `release_year`, `xtream_id`).
 */
type SeriesCatalogRow = Partial<XtreamSerieItem> & {
    readonly xtream_id?: number | string;
    readonly title?: string;
    readonly poster_url?: string;
    readonly backdrop_url?: string | null;
    readonly release_year?: number | string | null;
};

function text(value: unknown): string | undefined {
    if (typeof value !== 'string' && typeof value !== 'number') {
        return undefined;
    }
    const trimmed = String(value).trim();
    return trimmed ? trimmed : undefined;
}

/**
 * C141 a (Hugo, 25 Nov 2026 at 15:52: « c141 a »): the series sheet's head
 * while the provider's detail is on its way, from what the list knows — the
 * title, the year, the rating, the poster and the backdrop, nothing else: the
 * summary, the chips and the episodes the detail brings keep their grey
 * place. Null without a row for this id, or without a name to show.
 *
 * H26 4-8: under Electron, what the series' own database row answered
 * (`sheetRowExtras`) fills what its list row lacks — the list's own fields
 * first, then the row's, then the year in the title. Never the backdrop of a
 * match he turned down on this very sheet (`rowWideImage`).
 */
export function seriesCatalogPreview(
    rows: readonly object[],
    serialId: unknown,
    extras?: SheetRowExtras | null
): XtreamSerieDetailsView | null {
    const id = Number(serialId);
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    const row = (rows as readonly SeriesCatalogRow[]).find(
        (candidate) => Number(candidate.xtream_id ?? candidate.series_id) === id
    );
    const name = text(row?.title) ?? text(row?.name);
    if (!row || !name) return null;
    const backdrop = rowWideImage(
        'tv',
        name,
        text(row.backdrop_url) ??
            readProviderPictures(row.backdrop_path)[0] ??
            text(extras?.backdrop_url)
    );
    return {
        series_id: id,
        seasons: [],
        episodes: {},
        info: {
            name,
            cover: text(row.poster_url) ?? text(row.cover) ?? '',
            plot: '',
            cast: '',
            director: '',
            genre: '',
            releaseDate:
                text(row.releaseDate) ??
                text(row.release_year) ??
                text(extras?.release_year) ??
                yearInTitle(name) ??
                '',
            last_modified: '',
            rating: text(row.rating) ?? '',
            rating_5based: 0,
            backdrop_path: backdrop ? [backdrop] : [],
            youtube_trailer: '',
            episode_run_time: '',
            category_id: '',
        },
    };
}
