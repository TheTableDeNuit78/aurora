import type { PortalActivityItem } from '@iptvnator/shared/interfaces';

/**
 * The two weeks a provider addition stays « Nouveau » (Hugo's choice C46,
 * 17 Nov 2026 at 17:40) — moved to `@iptvnator/shared/interfaces` when the
 * Films grid's cards took the same mark (T7a F5, 18 Nov 2026): one rule for
 * the home rows and the grid.
 */
export { NEW_TITLE_DAYS, isNewTitle } from '@iptvnator/shared/interfaces';

/** One title of one account, whatever list it comes from. */
export function dashboardTitleKey(
    item: Pick<PortalActivityItem, 'playlist_id' | 'xtream_id' | 'type'>
): string {
    return `${item.playlist_id}::${item.xtream_id}::${item.type}`;
}

/**
 * The titles already met: IPTVnator's history keeps what was played (a page
 * only opened leaves no trace there, where the old app counted it too).
 * Those lose their mark.
 */
export function dashboardKnownTitleKeys(
    history: readonly Pick<
        PortalActivityItem,
        'playlist_id' | 'xtream_id' | 'type'
    >[]
): ReadonlySet<string> {
    return new Set(history.map((item) => dashboardTitleKey(item)));
}
