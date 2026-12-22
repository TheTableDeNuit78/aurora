import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// `_skeleton.scss` emits the poster-card skeleton and the channel-row one.
// Component styles are encapsulated, so the two poster grids that never draw
// a row themselves load it with `$list: false`: 1.3 kB of dead rules each,
// and the collections page back under its 12.5 kB budget (window 1, 1-f,
// 27 Nov 2026). Compiled from the real stylesheets, as the build does.
const ROOT = resolve(__dirname, '../../../../../../..');
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean; style: string }
    ): { css: string };
};

function css(path: string): string {
    return compile(resolve(ROOT, path), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
        style: 'compressed',
    }).css;
}

const POSTER_GRIDS = [
    'libs/portal/shared/ui/src/lib/components/unified-collection/unified-collection-page.component.scss',
    'libs/portal/shared/ui/src/lib/components/grid-list/grid-list.component.scss',
];
const CHANNEL_ROWS = [
    'libs/ui/components/src/lib/channel-list-container/channel-list-item-skeleton/channel-list-item-skeleton.component.scss',
    'libs/ui/components/src/lib/channel-list-loading-state/channel-list-loading-state.component.scss',
];

describe('the shared skeleton: rows only where rows are drawn', () => {
    it.each(POSTER_GRIDS)(
        '%s keeps the poster skeleton and its shimmer, without the row one',
        (path) => {
            const sheet = css(path);
            expect(sheet).not.toContain('.list-skeleton');
            expect(sheet).toContain(
                '.grid-skeleton-thumb,.grid-skeleton-badge,.grid-skeleton-line{position:relative;overflow:hidden}'
            );
            expect(sheet).toContain(
                '.grid-skeleton-thumb::after,.grid-skeleton-badge::after,.grid-skeleton-line::after{content:"";'
            );
            expect(sheet).toContain(
                'animation:skeleton-shimmer 1.2s ease-in-out infinite'
            );
            expect(sheet).toMatch(
                /@media\(prefers-reduced-motion: reduce\)\{\.grid-skeleton-thumb::after,\.grid-skeleton-badge::after,\.grid-skeleton-line::after\{animation:none;transform:none;background:none\}\}/
            );
        }
    );

    it.each(CHANNEL_ROWS)(
        '%s still gets the row skeleton and its shimmer',
        (path) => {
            const sheet = css(path);
            expect(sheet).toContain(
                '.list-skeleton-avatar{width:40px;height:40px;border-radius:6px;flex-shrink:0;'
            );
            expect(sheet).toContain(
                '.grid-skeleton-thumb,.grid-skeleton-badge,.grid-skeleton-line,.list-skeleton-handle,.list-skeleton-avatar,.list-skeleton-star,.list-skeleton-text .grid-skeleton-line{position:relative;overflow:hidden}'
            );
        }
    );
});
