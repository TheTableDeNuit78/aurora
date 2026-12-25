import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { TemplateRef, WritableSignal } from '@angular/core';

/**
 * The last of the old Films and Series pages (Hugo, 24 Nov 2026 at 14:50):
 * what a test of the page alone can see; their measures are in the e2e
 * `aurora-catalog-finish`.
 */
export function registerOldPageFinishCases({
    render,
    query,
    catalog,
    emptyTemplate,
}: {
    render: () => Promise<unknown>;
    query: (selector: string) => HTMLElement | null;
    catalog: {
        supportsWatchStateFilter: boolean;
        watchStateFilter: WritableSignal<string | null>;
        watchFilterLoadState: WritableSignal<string>;
    };
    emptyTemplate: () => unknown;
}): void {
    const read = (path: string) =>
        readFileSync(resolve(__dirname, path), 'utf8').replace(/\s+/g, ' ');

    // The old `.state` and `VideAilleurs`, in the empty grid's place.
    it('hands the grid the old page’s empty list', async () => {
        await render();
        expect(emptyTemplate()).not.toBeNull();
    });

    // The old page kept its showcase, its title and its toolbar whatever
    // stood in the cards' place.
    it('keeps the showcase, the title and the header above a status no title matches', async () => {
        const supported = catalog.supportsWatchStateFilter;
        catalog.supportsWatchStateFilter = true;
        const parts = () =>
            [
                'app-grid-list',
                'app-grid-list > .catalog-showcase-lead .test-showcase',
                'app-grid-list > .catalog-showcase-lead h1.catalog-page-title',
                'app-grid-list > .catalog-showcase-header .category-content-header',
            ].map(query);
        try {
            await render();
            const before = parts();
            expect(before).not.toContain(null);
            // The lock on the cause (5-FILMS-STATUT-VIDE-PAGE-REBATIE-F5):
            // the state is the empty grid's, nothing around it is built again.
            catalog.watchStateFilter.set('in-progress');
            await render();
            parts().forEach((part, at) => expect(part).toBe(before[at]));
            expect(query('.watch-filter-state')).toBeNull();
            const state = (
                emptyTemplate() as TemplateRef<unknown>
            ).createEmbeddedView({});
            state.detectChanges();
            const [shown] = (state.rootNodes as Node[]).filter(
                (node): node is HTMLElement => node instanceof HTMLElement
            );
            expect(shown.className).toBe('watch-filter-state');
            expect(shown.textContent).toContain(
                'WORKSPACE.REFINE_WATCH_EMPTY_TITLE'
            );
            state.destroy();
            catalog.watchStateFilter.set(null);
            await render();
            parts().forEach((part, at) => expect(part).toBe(before[at]));

            // In error, without a grid: the page's own box holds them.
            catalog.watchStateFilter.set('in-progress');
            catalog.watchFilterLoadState.set('error');
            await render();
            expect(query('app-grid-list')).toBeNull();
            const page = '.category-content-layout--showcase';
            expect(query(`${page} > .watch-filter-state`)).not.toBeNull();
            expect(
                query(`${page} > .catalog-showcase-lead .test-showcase`)
            ).not.toBeNull();
            expect(
                query(`${page} > .catalog-showcase-lead h1.catalog-page-title`)
            ).not.toBeNull();
            expect(
                query(
                    `${page} > .catalog-showcase-header .category-content-header`
                )
            ).not.toBeNull();
        } finally {
            catalog.watchStateFilter.set(null);
            catalog.watchFilterLoadState.set('ready');
            catalog.supportsWatchStateFilter = supported;
        }
        await render();
        expect(
            query('app-grid-list > .catalog-showcase-header')
        ).not.toBeNull();
        expect(
            query('.category-content-layout > .catalog-showcase-lead')
        ).toBeNull();
    });

    // Right of the categories column the header has less room than the page:
    // its narrow layout must measure the header itself.
    it('lays its header out on its own width, not the whole page’s', () => {
        const styles = readFileSync(
            resolve(__dirname, '../category-showcase.scss'),
            'utf8'
        );
        const rule =
            /\n\.catalog-showcase-header \{([\s\S]*?)\n\}/.exec(styles)?.[1] ??
            '';
        expect(rule).toMatch(/container: category-content \/ inline-size;/);
        expect(styles).toMatch(
            /@container category-content \(max-width: 640px\)/
        );
    });

    it('starts the old page’s 16px scrollbar under the bar', () => {
        const scrollbar = read(
            '../../../../../../../ui/styles/_page-scrollbar.scss'
        );
        expect(read('../category-showcase.scss')).toContain(
            'app-grid-list.category-content-grid--showcase, .category-content-layout--showcase:not(:has(> app-grid-list)) { @include scrollbar.page(var(--workspace-bar-band, 0px));'
        );
        for (const rule of [
            'scrollbar-color: auto; scrollbar-width: auto;',
            '&::-webkit-scrollbar-track { margin-top: $top; }',
            'border: 3px solid transparent; border-radius: 8px; background-color: var(--app-scroll-thumb, #75757f); background-clip: content-box;',
            '&:hover { border-width: 2px; background-color: var(--app-muted-color, #9494a4); }',
            '&:active { border-width: 2px; background-color: var( --app-iris-focus-ring, var(--app-selection-color, #7c5cff) ); }',
        ])
            expect(scrollbar).toContain(rule);
    });
}
