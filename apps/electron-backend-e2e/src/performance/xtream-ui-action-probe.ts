import type { Page } from '@playwright/test';

import type { NumericDistribution } from './xtream-benchmark-contract';
import { summarizeNumbers } from './performance-statistics';
import { assertXtreamBackgroundRefreshActive } from './xtream-renderer-probe';

export const XTREAM_BACKGROUND_WINDOW = 'refresh-lifecycle';
/**
 * Aurora's gestures while the account updates (R5-e2e-banc-fond, 30 Nov
 * 2026), in place of IPTVnator's — its sources filters, list sort and
 * header search left Aurora's pages: the bar's Films, one of their
 * categories, Accueil, then the loupe (the account's search since R3).
 */
export const XTREAM_UI_ACTION_ORDER = Object.freeze([
    'movies',
    'movies-category',
    'dashboard',
    'global-search',
] as const);
/** One title of the 100k catalog (performance.generator.ts, 6 digits). */
export const XTREAM_BACKGROUND_SEARCH_TERM = 'Performance Movie 000042';
export const XTREAM_UI_ACTION_TIMEOUT_MS = 30_000;
const LOADING_OVERLAY =
    '.workspace-loading-overlay, [data-test-id="aurora-loading-screen"]';
const SEARCH_INPUT =
    'app-workspace-shell-header .search-field input[type="search"]';
const GRID_CARD = 'app-grid-list mat-card';

export type XtreamUiActionKind = (typeof XTREAM_UI_ACTION_ORDER)[number];
export type XtreamUiActionCategory = 'action' | 'navigation' | 'search';

export interface XtreamUiActionSample {
    readonly activeAfter: true;
    readonly activeBefore: true;
    readonly category: XtreamUiActionCategory;
    readonly endEpochMs: number;
    readonly kind: XtreamUiActionKind;
    readonly latencyMs: number;
    readonly startEpochMs: number;
}

export interface XtreamUiActionSummary {
    readonly action: NumericDistribution;
    readonly navigation: NumericDistribution;
    readonly search: NumericDistribution;
}

export interface XtreamUiActionProbeResult extends XtreamUiActionSummary {
    readonly dashboardPaintVisibility: 'visible-without-overlay';
    readonly samples: readonly XtreamUiActionSample[];
}

export interface XtreamUiActionProbeOptions {
    readonly searchTerm: string;
}

export async function runXtreamBackgroundUiActions(
    page: Page,
    options: XtreamUiActionProbeOptions = {
        searchTerm: XTREAM_BACKGROUND_SEARCH_TERM,
    }
): Promise<XtreamUiActionProbeResult> {
    const samples: XtreamUiActionSample[] = [];
    samples.push(
        await measureAction(page, 'movies', 'navigation', async () => {
            const start = await clickSelector(
                page,
                '[data-test-id="bar-tab-movies"]'
            );
            await waitForUi(
                page,
                'movies',
                (overlay) => {
                    const shown = (element: Element | null): boolean =>
                        element instanceof HTMLElement &&
                        element.getClientRects().length > 0;
                    return (
                        /\/vod(\/|$)/u.test(location.pathname) &&
                        Array.from(
                            document.querySelectorAll('app-grid-list mat-card')
                        ).some(shown) &&
                        !shown(document.querySelector(overlay))
                    );
                },
                LOADING_OVERLAY
            );
            return start;
        })
    );
    samples.push(await measureMoviesCategory(page));
    samples.push(
        await measureAction(page, 'dashboard', 'navigation', async () => {
            const start = await clickSelector(
                page,
                '[data-test-id="bar-tab-home"]'
            );
            await waitForUi(
                page,
                'dashboard',
                (overlay) => {
                    const shown = (element: Element | null): boolean =>
                        element instanceof HTMLElement &&
                        element.getClientRects().length > 0;
                    return (
                        location.pathname.endsWith('/workspace/dashboard') &&
                        shown(
                            document.querySelector(
                                'lib-workspace-dashboard-rails'
                            )
                        ) &&
                        !shown(document.querySelector(overlay))
                    );
                },
                LOADING_OVERLAY
            );
            return start;
        })
    );
    samples.push(
        await measureAction(page, 'global-search', 'search', async () => {
            const start = await setSearchInput(page, options.searchTerm);
            await waitForUi(
                page,
                'global-search',
                (searchTerm) => {
                    const shown = (element: Element | null): boolean =>
                        element instanceof HTMLElement &&
                        element.getClientRects().length > 0;
                    return (
                        location.pathname.endsWith('/search') &&
                        new URLSearchParams(location.search).get('q') ===
                            searchTerm.trim() &&
                        document.querySelector(
                            'app-search-results .loading-state'
                        ) === null &&
                        Array.from(
                            document.querySelectorAll(
                                'app-search-results .results-container app-content-card'
                            )
                        ).some(shown)
                    );
                },
                options.searchTerm
            );
            return start;
        })
    );
    assertExactActionOrder(samples);
    const summary = summarizeXtreamUiActionSamples(samples);
    return Object.freeze({
        ...summary,
        dashboardPaintVisibility: 'visible-without-overlay',
        samples: Object.freeze([...samples]),
    });
}

export function summarizeXtreamUiActionSamples(
    samples: readonly Pick<
        XtreamUiActionSample,
        'category' | 'endEpochMs' | 'kind' | 'latencyMs' | 'startEpochMs'
    >[]
): XtreamUiActionSummary {
    const values = (category: XtreamUiActionCategory): readonly number[] =>
        samples
            .filter((sample) => sample.category === category)
            .map((sample) => sample.latencyMs);
    return Object.freeze({
        action: summarizeNumbers(values('action')),
        navigation: summarizeNumbers(values('navigation')),
        search: summarizeNumbers(values('search')),
    });
}

async function measureAction(
    page: Page,
    kind: XtreamUiActionKind,
    category: XtreamUiActionCategory,
    triggerAndWait: () => Promise<number>
): Promise<XtreamUiActionSample> {
    await assertXtreamBackgroundRefreshActive(page);
    const activeBefore = true as const;
    const startEpochMs = await triggerAndWait();
    const endEpochMs = await waitForTwoRenderedFrames(page);
    await assertXtreamBackgroundRefreshActive(page);
    const activeAfter = true as const;
    if (
        !Number.isFinite(startEpochMs) ||
        !Number.isFinite(endEpochMs) ||
        endEpochMs < startEpochMs
    ) {
        throw new Error(`xtream-ui-action-invalid:${kind}`);
    }
    return Object.freeze({
        activeAfter,
        activeBefore,
        category,
        endEpochMs,
        kind,
        latencyMs: endEpochMs - startEpochMs,
        startEpochMs,
    });
}

/**
 * Another category of Films than the one shown, by its id: done once its
 * button is the selected one, the address ends with its id, the grid has
 * left its skeleton and shows cards other than the ones before the click
 * (each category holds its own titles; the grid may keep its card nodes).
 */
async function measureMoviesCategory(
    page: Page
): Promise<XtreamUiActionSample> {
    return measureAction(page, 'movies-category', 'action', async () => {
        const clicked = await page.evaluate((selector) => {
            const shown = (element: Element): boolean =>
                element instanceof HTMLElement &&
                element.getClientRects().length > 0;
            const target = Array.from(
                document.querySelectorAll(
                    'app-workspace-context-panel .category-item[data-category-id]'
                )
            ).filter(
                (element) =>
                    shown(element) &&
                    !element.classList.contains('category-item--selected')
            )[1];
            if (!(target instanceof HTMLElement)) {
                throw new Error('xtream-ui-action-option-unavailable');
            }
            const before = Array.from(document.querySelectorAll(selector))
                .filter(shown)
                .slice(0, 6)
                .map((card) => (card.textContent ?? '').trim())
                .join('|');
            const startedAt = performance.timeOrigin + performance.now();
            const pathBefore = location.pathname;
            target.click();
            return {
                before,
                categoryId: target.getAttribute('data-category-id') ?? '',
                pathBefore,
                startedAt,
            };
        }, GRID_CARD);
        await waitForUi(
            page,
            'movies-category',
            ({ before, card, categoryId, overlay, pathBefore }) => {
                const shown = (element: Element | null): boolean =>
                    element instanceof HTMLElement &&
                    element.getClientRects().length > 0;
                const cards = Array.from(
                    document.querySelectorAll(card)
                ).filter(shown);
                // The address names the category by its row id, the button
                // by the provider's (real smoke s44: /vod/82 for 92102).
                return (
                    location.pathname !== pathBefore &&
                    /\/vod\/[^/]+$/u.test(location.pathname) &&
                    document
                        .querySelector(
                            'app-workspace-context-panel .category-item--selected'
                        )
                        ?.getAttribute('data-category-id') === categoryId &&
                    document.querySelector('app-grid-list .grid-skeleton-card') ===
                        null &&
                    cards.length > 0 &&
                    cards
                        .slice(0, 6)
                        .map((element) => (element.textContent ?? '').trim())
                        .join('|') !== before &&
                    !shown(document.querySelector(overlay))
                );
            },
            { ...clicked, card: GRID_CARD, overlay: LOADING_OVERLAY }
        );
        return clicked.startedAt;
    });
}

/**
 * Waits for a gesture's painted state; on a timeout the error names the
 * gesture and what the page showed (its path, its cards, its selected
 * category, its overlay), never a title or an address of the provider.
 */
async function waitForUi<Arg>(
    page: Page,
    kind: XtreamUiActionKind,
    predicate: (arg: Arg) => boolean,
    arg: Arg
): Promise<void> {
    try {
        // The argument is plain JSON: Playwright hands it over unchanged.
        await page.waitForFunction(
            predicate as (value: unknown) => boolean,
            arg as unknown,
            { timeout: XTREAM_UI_ACTION_TIMEOUT_MS }
        );
    } catch (error) {
        const seen = await page
            .evaluate((overlay) => {
                const shown = (element: Element | null): boolean =>
                    element instanceof HTMLElement &&
                    element.getClientRects().length > 0;
                // The app loads from a file: only its route, from /workspace.
                const path = location.pathname;
                const route = path
                    .slice(Math.max(0, path.indexOf('/workspace')))
                    .replace(/\/xtreams\/[^/]+/u, '/xtreams/<id>');
                return [
                    `path=${route}`,
                    `q=${new URLSearchParams(location.search).has('q')}`,
                    `cards=${document.querySelectorAll('app-grid-list mat-card').length}`,
                    `skeleton=${document.querySelectorAll('app-grid-list .grid-skeleton-card').length}`,
                    `categories=${document.querySelectorAll('.category-item').length}`,
                    `selected=${document.querySelector('.category-item--selected')?.getAttribute('data-category-id') ?? 'none'}`,
                    `results=${document.querySelectorAll('app-search-results app-content-card').length}`,
                    `overlay=${shown(document.querySelector(overlay))}`,
                ].join(' ');
            }, LOADING_OVERLAY)
            .catch(() => 'page-unreadable');
        throw new Error(
            `xtream-ui-action-timeout:${kind} ${seen} (${
                error instanceof Error ? error.name : 'unknown'
            })`
        );
    }
}

async function clickSelector(page: Page, selector: string): Promise<number> {
    return page.evaluate((selector) => {
        const element = document.querySelector(selector);
        if (!(element instanceof HTMLElement)) {
            throw new Error('xtream-ui-action-target-unavailable');
        }
        const startedAt = performance.timeOrigin + performance.now();
        element.click();
        return startedAt;
    }, selector);
}

/**
 * The term typed in the header's box, then Enter: on the Accueil, typing only
 * filters the page; Enter opens the account's search with the term
 * (workspace-shell-search.service.ts, onSearchEnter, « advanced-only »).
 */
async function setSearchInput(page: Page, value: string): Promise<number> {
    return page.evaluate(
        ({ selector, value }) => {
            const input = document.querySelector(selector);
            if (!(input instanceof HTMLInputElement) || input.disabled) {
                throw new Error('xtream-ui-search-unavailable');
            }
            const startedAt = performance.timeOrigin + performance.now();
            const setter = Object.getOwnPropertyDescriptor(
                HTMLInputElement.prototype,
                'value'
            )?.set;
            setter?.call(input, value);
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(
                new KeyboardEvent('keydown', {
                    bubbles: true,
                    cancelable: true,
                    key: 'Enter',
                })
            );
            return startedAt;
        },
        { selector: SEARCH_INPUT, value }
    );
}

async function waitForTwoRenderedFrames(page: Page): Promise<number> {
    return page.evaluate(
        () =>
            new Promise<number>((resolve) => {
                requestAnimationFrame(() => {
                    requestAnimationFrame(() => {
                        resolve(performance.timeOrigin + performance.now());
                    });
                });
            })
    );
}

function assertExactActionOrder(
    samples: readonly XtreamUiActionSample[]
): void {
    if (
        samples.length !== XTREAM_UI_ACTION_ORDER.length ||
        samples.some(
            (sample, index) => sample.kind !== XTREAM_UI_ACTION_ORDER[index]
        )
    ) {
        throw new Error(
            `xtream-ui-action-order-invalid:${XTREAM_BACKGROUND_WINDOW}`
        );
    }
}
