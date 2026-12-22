import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { WorkspaceHeaderContextService } from '@iptvnator/portal/shared/util';
import {
    HISTORY_CLEAR_PHONE_ACTION_ID,
    setupHistoryClearPhoneAction,
} from './unified-collection-phone-bar';

// The head of Favourites and the history on a phone held upright
// (T-TEL-HISTORIQUE, T-TEL-FAVORIS: Hugo, 7 Dec 2026 at 19:53, #2170 : « fait
// les autres ecrans de telephone » ; 21:10, #2184): « Tout vider » in the bar
// (`historique.html:51`), the field and the pills as `favoris.html` and
// `historique.html`. Only inside the shell's phone query, in a sheet loaded
// last; compiled from the real stylesheets, as `grid-list-phone.spec.ts`.
const ROOT = process.cwd();
const DIR = resolve(
    ROOT,
    'libs/portal/shared/ui/src/lib/components/unified-collection'
);
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

/** The shell's `TOUCH_PHONE_MEDIA`, as Sass writes it. */
const PHONE_MEDIA =
    /@media\s*\(hover:\s*none\)\s*and\s*\(pointer:\s*coarse\)\s*and\s*\(max-width:\s*699px\)\s*\{/;

const read = (sheet: string) =>
    compile(resolve(DIR, sheet), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    }).css.replace(/\/\*[\s\S]*?\*\//g, '');

/** Every declaration of the rules of `css` whose selector ends with `tail`. */
function declarations(css: string, tail: string): string {
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, selectors]) =>
            selectors.split(',').some((s) => s.trim().endsWith(tail))
        )
        .map(([, , body]) => body.replace(/\s+/g, ' ').trim())
        .join(' ');
}

const css = read('unified-collection-page-phone.scss');

describe('UnifiedCollectionPage — the head of Favourites and the history on a phone', () => {
    it('is loaded last, all of it inside the phone query', () => {
        const component = readFileSync(
            resolve(DIR, 'unified-collection-page.component.ts'),
            'utf8'
        );
        expect(component).toMatch(
            /'\.\/unified-collection-page\.component\.scss',\s*'\.\/unified-collection-page-phone\.scss',?\s*\]/
        );
        expect(css.trim().search(PHONE_MEDIA)).toBe(0);
        expect(css.trim().endsWith('}')).toBe(true);
        expect(css.match(/@media/g)).toHaveLength(1);
    });

    it("hides the page's « Tout vider » (the bar draws it) and the empty rows", () => {
        expect(
            declarations(css, '.collection-header--favorites .hist-clear')
        ).toContain('display: none');
        expect(
            declarations(
                css,
                '.collection-header-actions:not(:has(> :not(.header-action-placeholder)))'
            )
        ).toContain('display: none');
        expect(
            declarations(
                css,
                '.collection-header-toggles:not(:has(> :not(.hist-clear)))'
            )
        ).toContain('display: none');
        // Neither the kind's clear nor the scope switch is hidden.
        expect(css).not.toMatch(/\.hist-clear-kind[^{]*\{[^}]*display:\s*none/);
        expect(css).not.toMatch(/\.scope-toggle[^{]*\{[^}]*display:\s*none/);
    });

    it('draws the field, the pills and the sort as the mock-ups', () => {
        const box = declarations(css, '.hist-search__box');
        expect(box).toContain('height: 46px');
        expect(box).toContain('width: 100%');
        expect(box).toContain('border-radius: 14px');
        expect(box).toContain('background: #16161f');

        const pill = declarations(css, '.fav-pill');
        expect(pill).toContain('height: 34px');
        expect(pill).toContain('padding: 0 14px');
        expect(declarations(css, '.hist-chip')).toBe(pill);
        const on = declarations(css, '.fav-pill.fav-pill--on');
        expect(on).toContain('background: rgba(124, 92, 255, 0.2)');
        expect(declarations(css, '.hist-chip.hist-chip--on')).toBe(on);

        const row = declarations(css, '.fav-pills');
        expect(row).toContain('flex-wrap: nowrap');
        expect(row).toContain('overflow-x: auto');
        expect(row).toContain('scrollbar-width: none');
        expect(row).toContain('background: none');

        const sort = declarations(css, '.favorites-sort-button');
        expect(sort).toContain('height: 36px');
        expect(sort).toContain('border-radius: 14px');
    });

    it('gives every part of the page the mock-up’s 16px gutter', () => {
        expect(declarations(css, ':host')).toBe(
            '--app-favorites-gutter: 16px;'
        );
        // The parts read it, with the PC's 24px at least as their fallback.
        for (const sheet of [
            'unified-history-days.component.scss',
            'unified-favorites-families.component.scss',
            'unified-grid-tab.component.scss',
        ]) {
            expect(read(sheet)).toMatch(
                /var\(--app-favorites-gutter, clamp\(24px, 4\.2vw, 100px\)\)/
            );
        }
    });
});

describe('setupHistoryClearPhoneAction', () => {
    function setUp(show: boolean) {
        TestBed.configureTestingModule({});
        const header = TestBed.inject(WorkspaceHeaderContextService);
        const rows = signal<readonly unknown[]>(show ? [{}] : []);
        const isHistory = signal(true);
        const clear = jest.fn();
        const injector = Injector.create({
            providers: [],
            parent: TestBed.inject(Injector),
        });
        runInInjectionContext(injector, () =>
            setupHistoryClearPhoneAction(
                { isHistory, clearHistory: clear },
                rows
            )
        );
        TestBed.tick();
        const shown = {
            set: (value: boolean) => rows.set(value ? [{}] : []),
        };
        return { header, shown, clear, injector, isHistory };
    }

    it('hands « Tout vider » to the bar while the history has rows, and takes it back', () => {
        const { header, shown, clear, isHistory } = setUp(true);

        const action = header.phoneAction();
        expect(action?.id).toBe(HISTORY_CLEAR_PHONE_ACTION_ID);
        expect(action?.labelKey).toBe('WORKSPACE.HISTORY.CLEAR_ALL');
        expect(action?.icon).toBe('delete');
        expect(action?.danger).toBe(true);
        action?.run();
        expect(clear).toHaveBeenCalledTimes(1);

        shown.set(false);
        TestBed.tick();
        expect(header.phoneAction()).toBeNull();

        shown.set(true);
        TestBed.tick();
        expect(header.phoneAction()?.id).toBe(HISTORY_CLEAR_PHONE_ACTION_ID);

        // The Favourites share the page: never « Tout vider » there.
        isHistory.set(false);
        TestBed.tick();
        expect(header.phoneAction()).toBeNull();
    });

    it('gives nothing without rows, and takes it back when the page goes', () => {
        const { header, shown, injector } = setUp(false);
        expect(header.phoneAction()).toBeNull();

        shown.set(true);
        TestBed.tick();
        expect(header.phoneAction()).not.toBeNull();
        (injector as unknown as { destroy(): void }).destroy();
        expect(header.phoneAction()).toBeNull();
    });

    it("never takes back another page's action", () => {
        const { header, shown } = setUp(false);
        const other = {
            id: 'other',
            icon: 'add',
            labelKey: 'OTHER',
            run: jest.fn(),
        };
        header.setPhoneAction(other);
        shown.set(true);
        TestBed.tick();
        shown.set(false);
        TestBed.tick();
        header.setPhoneAction(other);
        shown.set(true);
        shown.set(false);
        TestBed.tick();
        expect(header.phoneAction()).toBe(other);
    });
});
