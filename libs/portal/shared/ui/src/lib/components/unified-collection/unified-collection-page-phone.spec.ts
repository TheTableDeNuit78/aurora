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
            /'\.\/unified-collection-page\.component\.scss',[^\]]*'\.\/unified-collection-page-phone\.scss',?\s*\]/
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
        // Their 48px under the finger stick out of both rows, given back in
        // negative margins: above what follows, or it would cover them.
        for (const pills of [row, declarations(css, '.hist-chips')]) {
            expect(pills).toContain('position: relative');
            expect(pills).toContain('z-index: 1');
        }

        const sort = declarations(css, '.favorites-sort-button');
        expect(sort).toContain('height: 36px');
        expect(sort).toContain('border-radius: 14px');
        // Its icon 20px, in the middle: on the text line it sat 3px too high.
        expect(sort).toContain('display: inline-flex');
        expect(sort).toContain('align-items: center');
        expect(declarations(css, '.favorites-sort-button mat-icon')).toBe(
            'width: 20px; height: 20px;'
        );
    });

    // 3R-TEL-FAVORIS-VIDE-F5: the empty Favourites as `favoris-vide.html`.
    it('hides the field and the pills on an empty list, never the accounts’ switch (C470)', () => {
        for (const part of ['.collection-header-actions', '.fav-pills']) {
            expect(declarations(css, `:host(.is-fav-empty) ${part}`)).toBe(
                'display: none;'
            );
        }
        expect(css).not.toMatch(/is-fav-empty[^{]*scope-toggle/);
    });

    it('draws the empty screen as its mock-up: star, words, « Voir les films », « Par où commencer »', () => {
        const empty = declarations(css, '.fav-empty');
        expect(empty).toContain('--fav-empty-float: -5px');
        expect(empty).toContain('padding: 40px 0 24px');
        expect(empty).toContain('line-height: 1.35');

        const halo = declarations(css, '.fav-empty__halo');
        expect(halo).toContain('width: 72px');
        expect(halo).toContain('height: 72px');
        expect(halo).toContain('background: rgba(245, 185, 65, 0.16)');
        const star = declarations(css, '.fav-empty__halo mat-icon');
        expect(star).toContain('font-size: 32px');
        expect(star).toContain('color: #f5b941');

        const title = declarations(css, '.fav-empty__title');
        expect(title).toContain('font-size: 20px');
        expect(title).toContain('font-weight: 700');
        expect(title).toContain('margin: 12px 32px 0');
        const sentence = declarations(css, '.fav-empty__sentence');
        expect(sentence).toContain('max-width: 32ch');
        expect(sentence).toContain('font-size: 14px');
        expect(sentence).toContain('color: #a3a3b3');

        const button = declarations(css, '.fav-empty__see-movies');
        expect(button).toContain('display: inline-flex');
        expect(button).toContain('height: 46px');
        expect(button).toContain('border-radius: 14px');
        expect(button).toContain(
            'linear-gradient(135deg, #f7b0dc 0%, #ec92d2 55%, #d39cf7 100%)'
        );
        expect(button).toContain('color: #1c0f1c');
        expect(button).toContain('font-weight: 700');

        const start = declarations(css, '.fav-empty__start');
        expect(start).toContain('display: block');
        expect(start).toContain('padding: 48px 16px 8px');
        expect(start).toContain('font-weight: 650');
        expect(start).toContain('text-align: left');
    });

    it('lists the three ways in one framed list, each with its tinted icon, two lines of words and a chevron (C471)', () => {
        const list = declarations(css, '.fav-empty__gestures');
        expect(list).toContain('flex-direction: column');
        expect(list).toContain('margin: 0 16px 24px');
        expect(list).toContain('border-radius: 22px');
        expect(list).toContain('background: #16161f');
        expect(list).toContain('border: 1px solid #2a2a36');
        expect(list).toContain('overflow: hidden');

        const row = declarations(css, '.fav-empty__gesture');
        expect(row).toContain('flex-direction: row');
        expect(row).toContain('min-height: 54px');
        expect(row).toContain('padding: 10px 14px');
        expect(row).toContain('border-top: 1px solid #2a2a36');
        expect(declarations(css, '.fav-empty__gesture:first-child')).toBe(
            'border-top: 0;'
        );
        expect(declarations(css, '.fav-empty__dot')).toBe('display: none;');

        const icon = declarations(css, '.fav-empty__icon');
        expect(icon).toContain('width: 36px');
        expect(icon).toContain('border-radius: 8px');
        expect(icon).toContain(
            'background: color-mix(in srgb, var(--fav-empty-tint) 16%, transparent)'
        );
        expect(declarations(css, '.fav-empty__gesture--live')).toBe(
            '--fav-empty-tint: #4ea8f5;'
        );
        expect(declarations(css, '.fav-empty__gesture--movie')).toBe(
            '--fav-empty-tint: #b3a1ff;'
        );
        expect(declarations(css, '.fav-empty__gesture--series')).toBe(
            '--fav-empty-tint: #f5b941;'
        );

        expect(declarations(css, '.fav-empty__gesture-body')).toContain(
            'display: grid'
        );
        const detail = declarations(css, '.fav-empty__gesture-detail');
        expect(detail).toContain('font-size: 13px');
        // The app's words keep their second line, never cut by « … ».
        expect(detail).not.toMatch(/nowrap|ellipsis/);
        const chevron = declarations(css, '.fav-empty__chevron');
        expect(chevron).toContain('display: block');
        expect(chevron).toContain('width: 16px');
        expect(chevron).toContain('color: #6f6f7d');
    });

    it('keeps the PC as it was: the phone’s pieces hidden there, the star floating 6px', () => {
        const pc = read('unified-collection-page.component.scss');
        for (const piece of [
            '.fav-empty__see-movies',
            '.fav-empty__start',
            '.fav-empty__icon',
            '.fav-empty__chevron',
        ]) {
            expect(declarations(pc, piece)).toBe('display: none;');
        }
        expect(declarations(pc, '.fav-empty__gesture-body')).toBe(
            'display: contents;'
        );
        expect(pc).toMatch(
            /50%\s*\{\s*transform:\s*translateY\(var\(--fav-empty-float, -6px\)\);/
        );
        // Outside the phone's query, nothing sets the float's height.
        expect(pc).not.toContain('--fav-empty-float:');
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
