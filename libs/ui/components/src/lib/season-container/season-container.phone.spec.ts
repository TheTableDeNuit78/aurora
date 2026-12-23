import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// A series' sheet on a phone held upright (Hugo, 7 Dec 2026 at 19:53, #2170:
// « fait les autres ecrans de telephone »): its buttons above the episode
// search, four to a row with « Reprendre » across it, the search across the
// width. Only inside the shell's phone query (`TOUCH_PHONE_MEDIA`); the PC's
// rules stay as they are. Compiled from the real stylesheet, as
// `season-container-look.spec.ts`.
const ROOT = process.cwd();
const SHEET = resolve(
    ROOT,
    'libs/ui/components/src/lib/season-container/season-container.component.scss'
);
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

const css = compile(SHEET, {
    loadPaths: [resolve(ROOT, 'node_modules')],
    quietDeps: true,
})
    .css.replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ');

/** The shell's `TOUCH_PHONE_MEDIA`, as Sass writes it. */
const PHONE_MEDIA =
    '@media (hover: none) and (pointer: coarse) and (max-width: 699px) {';

/** The phone block's inside, and the rest of the sheet, by balanced braces. */
function split(): { phone: string; outside: string } {
    const start = css.indexOf(PHONE_MEDIA);
    if (start < 0) return { phone: '', outside: css };
    let depth = 1;
    let end = start + PHONE_MEDIA.length;
    for (; end < css.length && depth > 0; end++) {
        if (css[end] === '{') depth++;
        if (css[end] === '}') depth--;
    }
    return {
        phone: css.slice(start + PHONE_MEDIA.length, end - 1),
        outside: css.slice(0, start) + css.slice(end),
    };
}

/** Every declaration of the rules of `sheet` naming exactly `selector`. */
function declarations(sheet: string, selector: string): string {
    return [...sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, selectors]) =>
            selectors
                .split(',')
                .map((s) => s.trim())
                .includes(selector)
        )
        .map(([, , body]) => body.trim())
        .join(' ');
}

const { phone, outside } = split();

describe('SeasonContainerComponent — on a phone held upright', () => {
    it('puts the series’ buttons above the episode search, four to a row, « Reprendre » across it', () => {
        expect(declarations(phone, '.seasons-section')).toContain(
            'flex-direction: column;'
        );
        const actions = declarations(phone, '.season-actions');
        expect(actions).toContain('order: -1;');
        expect(actions).toContain(
            'grid-template-columns: repeat(4, minmax(0, 1fr));'
        );
        // The projected primary (its host's `data-variant`), reached through
        // the emulated encapsulation.
        expect(phone).toMatch(
            /\.season-actions ::ng-deep > \[data-variant=["']?primary["']?\] \{ grid-column: 1\/-1; \}/
        );
    });

    it('lays the episode search across the width', () => {
        expect(declarations(phone, '.episode-search')).toContain(
            'max-width: none;'
        );
    });

    // 3R-TEL-FICHE-SERIE-F5: fiche-serie.html and appareils.css, measured.
    it('draws the search as the mock-up’s field, 32 px under the buttons', () => {
        expect(declarations(phone, '.season-actions')).toContain(
            'margin: 0 0 32px;'
        );
        const field = declarations(phone, '.episode-search input');
        for (const rule of [
            'height: 46px;',
            'padding: 0 14px 0 46px;',
            'border-color: #2a2a36;',
            'border-radius: 14px;',
            'background: #16161f;',
            'color: #f1f1f5;',
            'font-size: 15px;',
        ]) {
            expect(field).toContain(rule);
        }
        expect(
            declarations(phone, '.episode-search input::placeholder')
        ).toContain('color: #6f6f7d;');
        expect(declarations(phone, '.episode-search input:focus')).toContain(
            'border-color: #7c5cff;'
        );
        const icon = declarations(
            phone,
            '.episode-search .episode-search__icon'
        );
        expect(icon).toContain('left: 15px;');
        expect(icon).toContain('width: 22px;');
        expect(icon).toContain('color: #a3a3b3;');
        // The PC's field stays the toolbar's.
        expect(declarations(outside, '.episode-search input')).toContain(
            'border-radius: 9px;'
        );
    });

    it('puts the first episode 24 px under the seasons, the episodes 24 px apart', () => {
        expect(declarations(phone, '.episodes-header')).toContain(
            'margin-bottom: 4px;'
        );
        expect(declarations(phone, '.episodes-header__tabs')).toContain(
            'flex: 1 1 100%;'
        );
        expect(declarations(phone, '.content-container')).toContain(
            'padding-top: 20px;'
        );
        expect(declarations(phone, '.season-description')).toContain(
            'margin: 8px 0 0;'
        );
        expect(declarations(phone, '.season-description')).toContain(
            'padding-left: 0;'
        );
        expect(
            declarations(phone, '.season-description + .content-container')
        ).toContain('padding-top: 24px;');
        // Its « Plus » as the head's: light violet, 13 px bold, no arrow.
        const more = declarations(
            phone,
            '.season-description ::ng-deep button.expandable-text__toggle'
        );
        expect(more).toContain('color: #b3a1ff;');
        expect(more).toContain('text-transform: none;');
        // Drawn 25 × 28, 48 px under the finger (the mobile app, 3.31).
        expect(more).toContain('position: relative;');
        const zone = declarations(
            phone,
            '.season-description ::ng-deep button.expandable-text__toggle::after'
        );
        expect(zone).toContain('width: max(100%, 48px);');
        expect(zone).toContain('height: max(100%, 48px);');
        expect(
            declarations(
                phone,
                '.season-description ::ng-deep button.expandable-text__toggle mat-icon'
            )
        ).toContain('display: none;');
        expect(
            declarations(phone, '.episodes-list:not(.episodes-list--bare)')
        ).toContain('gap: 24px;');
        // The PC's synopsis and list as they were.
        expect(declarations(outside, '.season-description')).toContain(
            'margin: 4px 0 24px;'
        );
        expect(declarations(outside, '.content-container')).toBe('');
    });

    it('keeps the PC’s order and row of buttons', () => {
        expect(declarations(outside, '.season-actions')).toContain(
            'display: flex;'
        );
        expect(declarations(outside, '.season-actions')).not.toContain(
            'order:'
        );
        expect(declarations(outside, '.episode-search')).toContain(
            'max-width: 320px;'
        );
    });

    it('still hides the buttons while a search lists every season', () => {
        expect(declarations(outside, '.season-actions[hidden]')).toContain(
            'display: none;'
        );
    });
});
