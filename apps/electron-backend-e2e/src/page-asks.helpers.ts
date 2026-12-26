import type { Page } from '@playwright/test';

/** What the event of an Xtream request keeps of what was asked. */
type Asked = { readonly params?: Readonly<Record<string, string>> };

/**
 * How many times the page has asked for a film's or a series' details, named
 * `action:id` (« get_series_info:12 »), since the app started: the app tells
 * each ask once, when its answer is in. A fake provider cannot tell them: the
 * app itself asks a silent one again (`askAgainWhileSilent`), and a repeat
 * sent just before the answer reached it just after, a second ask to it (two
 * tests at a time, once in three: run 51861918456). It also took two asks of
 * the page at the same time for one and its repeat.
 */
export function pageAsks(page: Page, key: string): Promise<number> {
    return page.evaluate((wanted) => {
        const events = window.__portalDebugEvents ?? [];
        return events.filter(({ operation, request }) => {
            const { params } = request as Asked;
            const id = params?.['vod_id'] ?? params?.['series_id'];
            return `${operation}:${id}` === wanted;
        }).length;
    }, key);
}
