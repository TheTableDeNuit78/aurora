import type { VodMoreMenuSection } from './vod-more-menu.model';

/** The rows' ids, given to `SERIES_MENU_ACTION` (no import back: no cycle). */
export const SEASON_DISK_ACTION = {
    /** The season's files to the recycle bin, then queued again. */
    Redownload: 'season-redownload',
    /** The season's files off the disk, to the bin or for good. */
    RemoveFromDisk: 'season-remove-from-disk',
} as const;

/**
 * C262 (Hugo, 1 Dec 2026, 03:36-03:41: « Retélécharger » and « Supprimer du
 * disque » on a series sheet — the old one had neither): the selected
 * season's finished episodes on the disk, as the film sheet's two rows
 * (`VodDiskActionsService`), in the « ⬇ Télécharger ▾ » list. Held while one
 * runs, and while the season is being queued.
 */
export function seasonDiskSection(
    count: number,
    held: boolean
): VodMoreMenuSection {
    return {
        items: [
            {
                id: SEASON_DISK_ACTION.Redownload,
                labelKey: 'PORTALS.DETAIL.DISK.SEASON_REDOWNLOAD',
                labelParams: { count },
                icon: 'refresh',
                tooltipKey: 'PORTALS.DETAIL.DISK.SEASON_REDOWNLOAD_HINT',
                disabled: held,
                testId: 'season-redownload',
            },
            {
                id: SEASON_DISK_ACTION.RemoveFromDisk,
                labelKey: 'PORTALS.DETAIL.DISK.SEASON_REMOVE',
                labelParams: { count },
                icon: 'delete_outline',
                tone: 'danger',
                disabled: held,
                testId: 'season-remove-from-disk',
            },
        ],
    };
}
