import type { Page } from '@playwright/test';

// ---------------------------------------------------------------------------
// R5-cache-vide (30 Nov 2026): a MutationObserver in the page, armed before a
// change, that notes each DOM change after which the grid has no card — what
// it holds instead (IPTVnator's `@empty`, the skeleton), whether the grid and
// its view are still the nodes seen when armed, and when the cards come back.
// Samples taken every 50 ms see such a gap only by chance (3 times out of 6);
// the observer sees each (6 out of 6, e2e-r5-f).
// ---------------------------------------------------------------------------

const WATCH = '__auroraEmptyWatch';

export async function armEmptyWatch(page: Page, cards: string): Promise<void> {
    await page.evaluate(
        ({ selector, key }) => {
            const view = document.querySelector('app-category-content-view');
            const grid = document.querySelector(
                'app-grid-list .grid-list__grid'
            );
            const start = performance.now();
            const notes: string[] = [];
            let empty = false;
            const observer = new MutationObserver(() => {
                const count = document.querySelectorAll(selector).length;
                const at = Math.round(performance.now() - start);
                if (count === 0 && !empty) {
                    empty = true;
                    const nowGrid = document.querySelector(
                        'app-grid-list .grid-list__grid'
                    );
                    const emptyState =
                        document.querySelector('.grid-empty-state');
                    const sameView =
                        document.querySelector('app-category-content-view') ===
                        view;
                    const said = emptyState
                        ? JSON.stringify(
                              (emptyState.textContent ?? '').trim().slice(0, 80)
                          )
                        : 'no';
                    notes.push(
                        [
                            `empty@${at}ms`,
                            `sameView=${sameView}`,
                            `sameGrid=${nowGrid === grid}`,
                            `gridChildren=${nowGrid?.children.length ?? -1}`,
                            `skeleton=${document.querySelectorAll('.grid-skeleton-card').length}`,
                            `emptyState=${said}`,
                            `busy=${document.querySelector('app-grid-list')?.getAttribute('aria-busy')}`,
                        ].join(' ')
                    );
                } else if (count > 0 && empty) {
                    empty = false;
                    notes.push(`back@${at}ms cards=${count}`);
                }
            });
            observer.observe(document.body, { childList: true, subtree: true });
            (window as unknown as Record<string, unknown>)[key] = {
                observer,
                notes,
            };
        },
        { selector: cards, key: WATCH }
    );
}

/** What the observer saw since it was armed; it stops watching. */
export async function readEmptyWatch(page: Page): Promise<string[]> {
    return page.evaluate((key) => {
        const watch = (window as unknown as Record<string, unknown>)[key] as
            { observer: MutationObserver; notes: string[] } | undefined;
        watch?.observer.disconnect();
        return watch?.notes ?? [];
    }, WATCH);
}

/**
 * Opens a path of the app's own, whole (its base included: taken from a URL
 * the app showed), as a link inside it would.
 */
export async function openPathInApp(page: Page, path: string): Promise<void> {
    await page.evaluate((target) => {
        const url = new URL(window.location.href);
        url.pathname = target;
        url.search = '';
        url.hash = '';
        window.history.pushState(null, '', url);
        window.dispatchEvent(new PopStateEvent('popstate'));
    }, path);
}
