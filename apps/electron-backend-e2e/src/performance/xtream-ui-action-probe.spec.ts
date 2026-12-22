import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
    runXtreamBackgroundUiActions,
    summarizeXtreamUiActionSamples,
    XTREAM_BACKGROUND_SEARCH_TERM,
    XTREAM_UI_ACTION_ORDER,
} from './xtream-ui-action-probe';

const sourceUrl = new URL('./xtream-ui-action-probe.ts', import.meta.url);

// R5-e2e-banc-fond (30 Nov 2026): Aurora's gestures while the account
// updates, in place of IPTVnator's (sources filters, list sort, header
// search on the sources page), which left Aurora's pages.
test('plays the fixed sequence of Aurora gestures', () => {
    assert.deepEqual(XTREAM_UI_ACTION_ORDER, [
        'movies',
        'movies-category',
        'dashboard',
        'global-search',
    ]);
    // One title of the 100k catalog: six digits (performance.generator.ts).
    assert.match(XTREAM_BACKGROUND_SEARCH_TERM, /^Performance Movie \d{6}$/u);
});

test('requires the update under way before and after every gesture', () => {
    const source = readFileSync(sourceUrl, 'utf8');

    assert.match(source, /assertXtreamBackgroundRefreshActive/);
    assert.match(source, /refresh-lifecycle/);
    assert.doesNotMatch(source, /assertXtreamBackgroundDeleteActive/);
    assert.match(source, /activeBefore/);
    assert.match(source, /activeAfter/);
});

test("uses Aurora's own controls and two-frame paint gates, none of IPTVnator's", () => {
    const source = readFileSync(sourceUrl, 'utf8');

    for (const control of [
        'data-test-id="bar-tab-movies"',
        'data-test-id="bar-tab-home"',
        'category-item--selected',
        'category-item[data-category-id]',
        'grid-skeleton-card',
        'workspace/dashboard',
        'lib-workspace-dashboard-rails',
        'workspace-loading-overlay',
        'aurora-loading-screen',
        'app-workspace-shell-header .search-field input[type="search"]',
        'app-search-results',
        'requestAnimationFrame',
    ]) {
        assert.ok(source.includes(control), control);
    }
    for (const gone of [
        'app-workspace-sources-filters-panel',
        'workspace/sources',
        'Name (A-Z)',
        'sort-trigger',
    ]) {
        assert.equal(source.includes(gone), false, gone);
    }
});

test('waits for each painted screen, then two frames, in the fixed order', async () => {
    const page = new GesturePage();

    const result = await runXtreamBackgroundUiActions(page as never);

    assert.deepEqual(page.events, [
        'click:bar-tab-movies',
        'gate:movies',
        'frames',
        'click:category',
        'gate:movies-category',
        'frames',
        'click:bar-tab-home',
        'gate:dashboard',
        'frames',
        'type:Performance Movie 000042+Enter',
        'gate:global-search:Performance Movie 000042',
        'frames',
    ]);
    assert.deepEqual(
        result.samples.map(({ category, kind }) => [kind, category]),
        [
            ['movies', 'navigation'],
            ['movies-category', 'action'],
            ['dashboard', 'navigation'],
            ['global-search', 'search'],
        ]
    );
    assert.ok(result.samples.every(({ latencyMs }) => latencyMs > 0));
    assert.equal(result.dashboardPaintVisibility, 'visible-without-overlay');
});

test('names the gesture and what the page showed when a screen never paints', async () => {
    const page = new GesturePage('dashboard');

    await assert.rejects(
        runXtreamBackgroundUiActions(page as never),
        (error: unknown) =>
            error instanceof Error &&
            error.message.startsWith('xtream-ui-action-timeout:dashboard ') &&
            error.message.includes('path=/workspace/dashboard') &&
            error.message.includes('overlay=true')
    );
    assert.equal(page.events.includes('click:bar-tab-home'), true);
    assert.equal(
        page.events.some((event) => event.startsWith('type:')),
        false
    );
});

test('summarizes navigation, search and other actions separately', () => {
    const samples = [
        sample('navigation', 'movies', 20),
        sample('action', 'movies-category', 50),
        sample('navigation', 'dashboard', 40),
        sample('search', 'global-search', 30),
    ] as const;

    const summary = summarizeXtreamUiActionSamples(samples);

    assert.equal(summary.action.max, 50);
    assert.equal(summary.navigation.max, 40);
    assert.equal(summary.search.max, 30);
    assert.ok((summary.navigation.p95 ?? 0) >= 20);
});

function sample(
    category: 'action' | 'navigation' | 'search',
    kind: 'dashboard' | 'global-search' | 'movies' | 'movies-category',
    latencyMs: number
) {
    return {
        category,
        endEpochMs: 100 + latencyMs,
        kind,
        latencyMs,
        startEpochMs: 100,
    };
}

/**
 * A page that answers the probe's calls by their source: the clicks and the
 * typing return their start, each gate resolves (or times out for the one
 * named), and the two frames come after it.
 */
class GesturePage {
    readonly events: string[] = [];
    private epochMs = 1_000;

    constructor(private readonly neverPaints?: string) {}

    async evaluate(
        callback: (...args: never[]) => unknown,
        argument?: unknown
    ): Promise<unknown> {
        const source = callback.toString();
        this.epochMs += 5;
        if (source.includes('requestAnimationFrame')) {
            this.events.push('frames');
            return this.epochMs;
        }
        if (source.includes('category-item')) {
            if (source.includes('path=')) {
                return 'path=/workspace/dashboard cards=0 overlay=true';
            }
            this.events.push('click:category');
            return {
                before: 'Performance Movie 000001|Performance Movie 000021',
                categoryId: '92102',
                pathBefore: '/workspace/xtreams/p/vod',
                startedAt: this.epochMs,
            };
        }
        if (source.includes('dispatchEvent')) {
            const value = (argument as { readonly value: string }).value;
            // On the Accueil, typing alone only filters: Enter opens search.
            const enter =
                source.includes("'keydown'") || source.includes('"keydown"')
                    ? source.includes('Enter')
                    : false;
            this.events.push(`type:${value}${enter ? '+Enter' : ''}`);
            return this.epochMs;
        }
        if (source.includes('element.click()')) {
            const selector = String(argument);
            this.events.push(
                `click:${/bar-tab-[a-z]+/u.exec(selector)?.[0] ?? selector}`
            );
            return this.epochMs;
        }
        // assertXtreamBackgroundRefreshActive: the update stays under way.
        return undefined;
    }

    async waitForFunction(
        callback: (...args: never[]) => unknown,
        argument?: unknown
    ): Promise<void> {
        const source = callback.toString();
        const kind = source.includes('app-search-results')
            ? 'global-search'
            : source.includes('category-item--selected')
              ? 'movies-category'
              : source.includes('lib-workspace-dashboard-rails')
                ? 'dashboard'
                : 'movies';
        if (kind === this.neverPaints) {
            const timeout = new Error('Timeout 30000ms exceeded.');
            timeout.name = 'TimeoutError';
            throw timeout;
        }
        this.events.push(
            kind === 'global-search'
                ? `gate:${kind}:${String(argument)}`
                : `gate:${kind}`
        );
        this.epochMs += 20;
    }
}
