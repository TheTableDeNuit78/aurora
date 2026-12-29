import { trailingReleaseYear } from '@iptvnator/portal/shared/util';
import { rowWideImage } from '@iptvnator/services';
import { readProviderRating } from '@iptvnator/shared/interfaces';
import type { XtreamVodInfo } from '@iptvnator/shared/interfaces';
import type { VodMoreMenuSection } from '@iptvnator/ui/components';
import type { SheetRowExtras } from './sheet-row-extras';

/**
 * A film's catalog row: the provider's list item (the web app) or the
 * database's row (Electron: `title`, `rating`, `poster_url`, `xtream_id` —
 * neither a backdrop nor a year, `content-fields.ts`).
 */
export type VodCatalogRow = {
    readonly title?: string;
    readonly name?: string;
    readonly poster_url?: string;
    readonly stream_icon?: string;
    readonly rating?: unknown;
    readonly rating_imdb?: unknown;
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
 * « The Odyssey (2026) »: the year a provider writes in brackets at the end
 * of a title — the only year a list without one of its own knows. A year
 * inside the title (« Blade Runner 2049 ») is not one. Short tags after it
 * (« Watson (2025) (US) ») do not hide it: the sheet's own rule
 * (`trailingReleaseYear`), so the head keeps its name when the detail comes.
 */
export function yearInTitle(title: string | undefined): string | undefined {
    return trailingReleaseYear(title);
}

/**
 * C141 a (Hugo, 25 Nov 2026 at 15:52: « c141 a »): the film sheet's head
 * while the provider's detail is on its way, from what the list knows — the
 * title, the year, the rating, the poster and the backdrop, nothing else: the
 * summary, the chips and the credits the detail brings keep their grey
 * place. Null without a row, or without a name to show.
 *
 * H26 4-8: under Electron, what the film's own database row answered
 * (`sheetRowExtras`: the backdrop and year a detail opened before kept)
 * fills what its list row lacks — the list's own fields first. Never the
 * backdrop of a match he turned down on this very sheet (`rowWideImage`).
 */
export function vodCatalogPreview(
    row: VodCatalogRow | null | undefined,
    extras?: SheetRowExtras | null
): XtreamVodInfo | null {
    const name = text(row?.title) ?? text(row?.name);
    if (!row || !name) return null;
    const poster = text(row.poster_url) ?? text(row.stream_icon) ?? '';
    const backdrop = rowWideImage(
        'movie',
        name,
        text(row.backdrop_url) ?? text(extras?.backdrop_url)
    );
    const year = text(row.release_year) ?? text(extras?.release_year);
    return {
        kinopoisk_url: '',
        tmdb_id: '',
        name,
        o_name: '',
        cover_big: poster,
        movie_image: poster,
        releasedate: year ?? yearInTitle(name) ?? '',
        episode_run_time: 0,
        youtube_trailer: '',
        director: '',
        actors: '',
        cast: '',
        description: '',
        plot: '',
        age: '',
        mpaa_rating: '',
        rating_count_kinopoisk: 0,
        country: '',
        genre: '',
        backdrop_path: backdrop ? [backdrop] : [],
        duration_secs: 0,
        duration: '',
        video: [],
        audio: [],
        bitrate: 0,
        rating: '',
        rating_imdb:
            readProviderRating(row.rating_imdb) ??
            readProviderRating(row.rating),
    };
}

/**
 * The old sheet's « ⋯ » while the detail is on its way (MovieDetailPage.tsx
 * :550): every row there, every row greyed.
 */
export function greyedMenuSections(
    sections: readonly VodMoreMenuSection[]
): VodMoreMenuSection[] {
    return sections.map((section) => ({
        ...section,
        items: section.items.map((item) => ({ ...item, disabled: true })),
    }));
}
