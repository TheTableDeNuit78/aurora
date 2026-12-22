import {
    hiddenTitleKey,
    type HiddenTitleKeys,
} from '@iptvnator/portal/xtream/data-access';

/** What a Home row's item is matched on: its type and its name. */
export interface DashboardHiddenTitleCandidate {
    readonly type?: string | null;
    readonly title?: string | null;
}

/**
 * A film or a series hidden by hand from Films or Series (« Masquer ce
 * titre », C73 B): by its name, case and accents aside, on every account —
 * the lists those screens filter on. Films and series keep apart lists;
 * a channel is never hidden here.
 */
export function isHiddenDashboardTitle(
    item: DashboardHiddenTitleCandidate,
    keys: HiddenTitleKeys
): boolean {
    const list =
        item.type === 'movie'
            ? keys.vod
            : item.type === 'series'
              ? keys.series
              : null;
    return !!list?.size && list.has(hiddenTitleKey(item.title ?? ''));
}

/**
 * C77 A (Hugo, 19 Nov 2026 at 14:29): a title hidden from Films or Series
 * leaves the Home page's showcase and its « Nouveautés » and « Nouvelles
 * séries » rows too, as the old Aurora's Home left it out
 * (`HomePage.tsx:260-303`, D621). The same list comes back when nothing is
 * hidden from it, so the rows do not redraw.
 */
export function withoutHiddenDashboardTitles<
    T extends DashboardHiddenTitleCandidate,
>(items: T[], keys: HiddenTitleKeys): T[] {
    if (!keys.vod.size && !keys.series.size) return items;
    const kept = items.filter((item) => !isHiddenDashboardTitle(item, keys));
    return kept.length === items.length ? items : kept;
}
