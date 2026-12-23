import type { VodMoreMenuSection } from './vod-more-menu.model';

/** The row's id, given to `SERIES_MENU_ACTION` (no import back: no cycle). */
export const DOWNLOAD_SERIES_ACTION = 'download-series';

/** Ideas 133 and 141, beside the season's count; none where nobody says. */
export interface SeriesDownloadMenuExtras {
    /** « environ 12 Go »: what the selected season's download weighs. */
    readonly downloadSize?: string | null;
    /** The whole series; none while it has a single season. */
    readonly series?: {
        readonly count: number;
        readonly size: string | null;
        readonly disabled: boolean;
        readonly busy: boolean;
    } | null;
}

/** « Toute la série (62) », just under the season (idea 141). */
export function seriesDownloadItem({
    count,
    size,
    disabled,
    busy,
}: NonNullable<
    SeriesDownloadMenuExtras['series']
>): VodMoreMenuSection['items'][number] {
    return {
        id: DOWNLOAD_SERIES_ACTION,
        labelKey: busy ? 'DOWNLOADS.ADDING_TO_QUEUE' : 'DOWNLOADS.WHOLE_SERIES',
        labelParams: { count },
        icon: 'download',
        hint: (!busy && size) || undefined,
        disabled,
        testId: 'download-series',
    };
}
