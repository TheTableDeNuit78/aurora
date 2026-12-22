import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// C531 A (A2, 19 Dec 2026): the guide under Direct's player still had
// IPTVnator's drawing (a machine font, spaced capitals, bordered cards, a red
// line and its ball). It now has the Guide TV's (`epg-guide/`, the validated
// `guide-tv.html`, « Idée 2 ») and, for what is on, the old app's `NowNext`.
// Compiled from the real stylesheets, as `epg-timeline-scrollbar.spec.ts`.
const ROOT = process.cwd();
const DIR = resolve(ROOT, 'libs/ui/epg/src/lib');
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

const SHEETS = {
    ribbon: 'epg-timeline/epg-timeline.component.scss',
    track: 'epg-timeline/epg-timeline-track.component.scss',
    empty: 'epg-timeline/epg-timeline-empty-state.component.scss',
    list: 'epg-list-view/epg-list-view.component.scss',
    row: 'epg-list-view/epg-list-view-row/epg-list-view-row.component.scss',
    dialog: 'epg-item-description/epg-item-description.component.scss',
} as const;
type Sheet = keyof typeof SHEETS;

const css = Object.fromEntries(
    Object.entries(SHEETS).map(([name, path]) => [
        name,
        compile(resolve(DIR, path), {
            loadPaths: [resolve(ROOT, 'node_modules')],
            quietDeps: true,
        }).css.replace(/@charset[^;]*;|\/\*[\s\S]*?\*\//g, ''),
    ])
) as Record<Sheet, string>;

/** Every declaration of the rules that name exactly this selector, media queries left out. */
function declarations(sheet: Sheet, selector: string): string {
    const outside = css[sheet].replace(
        /@media[^{]*\{(?:[^{}]|\{[^{}]*\})*\}/g,
        ''
    );
    return [...outside.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, selectors]) =>
            selectors
                .split(',')
                .map((part) => part.trim())
                .includes(selector)
        )
        .map(([, , body]) => body.replace(/\s+/g, ' ').trim())
        .join(' ');
}

const PANEL = 'background: var(--app-guide-panel, var(--app-content-bg));';
const CHIP = 'background: var(--app-widget-bg);';
const WATCHED_BG =
    'background: var(--app-guide-watched-bg, var(--app-selection-surface-strong));';
const WATCHED_RING =
    'box-shadow: inset 0 0 0 1px var(--app-guide-watched-ring, var(--app-selection-color));';
const IRIS =
    'background: var(--app-iris-focus-ring, var(--app-selection-color));';

describe('The guide under the player wears the drawing of the Guide TV', () => {
    it.each(Object.keys(SHEETS) as Sheet[])(
        'has no machine font, spaced capitals nor hard-coded colour of IPTVnator left (%s)',
        (sheet) => {
            expect(css[sheet]).not.toMatch(/ui-monospace|SF Mono/);
            expect(css[sheet]).not.toContain('text-transform: uppercase');
            expect(css[sheet]).not.toMatch(/letter-spacing: 0\.0/);
            expect(css[sheet]).not.toMatch(
                /rgba\((79, 142, 255|255, 91, 110|255, 210, 74)/
            );
        }
    );

    it('lays the ribbon, the list and the empty state on the guide panel', () => {
        for (const sheet of ['ribbon', 'list', 'empty'] as const) {
            expect(declarations(sheet, ':host')).toContain(PANEL);
        }
    });

    it('draws a programme as a borderless 9px chip, in the ribbon and in the list', () => {
        for (const [sheet, selector] of [
            ['track', '.epg-timeline__block'],
            ['row', ':host'],
        ] as const) {
            const chip = declarations(sheet, selector);
            expect(chip).toContain('border-radius: 9px;');
            expect(chip).toContain(CHIP);
            expect(chip).not.toMatch(/\bborder: 1px/);
        }
    });

    it('half hides what is past, and rings what is on the screen', () => {
        expect(declarations('track', '.epg-timeline__block.is-past')).toContain(
            'opacity: 0.5;'
        );
        expect(declarations('row', ':host([data-when=past]) .body')).toContain(
            'opacity: 0.5;'
        );
        expect(declarations('track', '.epg-timeline__block.is-now')).toContain(
            WATCHED_BG
        );
        expect(declarations('row', ':host([data-when=now])')).toContain(
            WATCHED_BG
        );
        expect(
            declarations('track', '.epg-timeline__block.is-watched')
        ).toContain(WATCHED_RING);
        expect(declarations('row', ':host(.watched)')).toContain(WATCHED_RING);
    });

    it('marks now with the badge and the line of the Guide TV', () => {
        const line = declarations('track', '.epg-timeline__playhead');
        expect(line).toContain('background: var(--app-guide-now-line,');
        expect(line).toContain('box-shadow: var(--app-guide-now-glow,');
        const badge = declarations('track', '.epg-timeline__playhead span');
        expect(badge).toContain('background: var(--app-guide-now-badge,');
        expect(badge).toContain('height: 20px;');
        expect(badge).toContain('border-radius: 999px;');
    });

    it("shows what is on with the old app's beating dot and 3px iris bar", () => {
        for (const [sheet, dot, bar] of [
            [
                'track',
                '.epg-timeline__tag.is-now::before',
                '.epg-timeline__fill--live::after',
            ],
            [
                'ribbon',
                '.epg-timeline__summary-tag.is-live::before',
                '.epg-timeline__summary-bar i',
            ],
            ['list', '.cn-tag.live::before', '.cn-bar > i'],
            ['row', '.time-now::before', '.g-now-bar > i'],
        ] as const) {
            expect(declarations(sheet, dot)).toContain('width: 7px;');
            expect(declarations(sheet, dot)).toContain(
                'animation: epg-live-pulse 1.6s ease-in-out infinite;'
            );
            expect(css[sheet]).toContain('@keyframes epg-live-pulse');
            expect(declarations(sheet, bar)).toContain(IRIS);
        }
        expect(
            declarations('track', '.epg-timeline__fill--live::after')
        ).toContain('height: 3px;');
    });

    it('stays still for whoever asks for less motion', () => {
        for (const [sheet, dot] of [
            ['track', '.epg-timeline__tag.is-now::before'],
            ['ribbon', '.epg-timeline__summary-tag.is-live::before'],
            ['list', '.ns-dot'],
            ['row', '.time-now::before'],
        ] as const) {
            const still = [
                ...css[sheet].matchAll(
                    /@media \(prefers-reduced-motion: reduce\) \{((?:[^{}]|\{[^{}]*\})*)\}/g
                ),
            ].map(([, body]) => body.replace(/\s+/g, ' '));
            expect(
                still.some(
                    (body) =>
                        body.includes(`${dot} {`) &&
                        body.includes('animation: none;')
                )
            ).toBe(true);
        }
    });

    it("scrolls the list with Direct's 16px bar, not the thin one", () => {
        const template = readFileSync(
            resolve(DIR, 'epg-list-view/epg-list-view.component.html'),
            'utf8'
        );
        expect(/<div\s+#list\s+class="([^"]*)"/.exec(template)?.[1]).toBe(
            'g-list'
        );
        expect(declarations('list', 'div.g-list::-webkit-scrollbar')).toBe(
            'width: 16px; height: 16px;'
        );
    });

    it('keeps the bar at the 56px the hosts leave a collapsed panel', () => {
        for (const [sheet, bar, button] of [
            ['ribbon', '.epg-timeline__toolbar', '.epg-timeline__iconbtn'],
            ['list', '.g-head', '.g-iconbtn'],
        ] as const) {
            expect(declarations(sheet, bar)).toContain('min-height: 56px;');
            expect(declarations(sheet, bar)).toContain('padding: 9px 12px;');
            expect(declarations(sheet, button)).toContain('height: 36px;');
        }
    });

    it('never lets the empty state push its buttons out of a low panel', () => {
        expect(declarations('empty', '.epg-empty')).toMatch(
            /min-height: 220px;.*min-height: 0;/
        );
    });
});

// A3, 19 Dec 2026: the sheet those two open on a programme. It had a 132px
// band with a grey TV, and framed boxes in a machine font.
describe("A programme's sheet wears the Guide TV's drawing in the app's dialog frame", () => {
    it("takes the ground, the line, the corners and the shadow of the app's dialogs", () => {
        const frame = declarations('dialog', '.epg-dialog');
        expect(frame).toContain(
            'background: var(--app-dialog-bg, var(--app-widget-bg));'
        );
        expect(frame).toContain(
            'border: 1px solid var(--app-dialog-edge, var(--app-separator));'
        );
        expect(frame).toContain(
            'border-radius: var(--app-dialog-radius, 14px);'
        );
        expect(frame).toContain(
            'box-shadow: var(--app-dialog-shadow, var(--app-widget-shadow));'
        );
        // The corner Material clips is the same one.
        expect(css.dialog).toContain(
            'border-radius: var(--app-dialog-radius, 14px) !important;'
        );
    });

    it('draws the line, its 28px logo and the 30px pills of the tall sheet', () => {
        expect(
            declarations('dialog', '.epg-dialog__meta > span + span::before')
        ).toContain('content: "·";');
        const logo = declarations('dialog', '.epg-dialog__logo');
        expect(logo).toContain('width: 28px;');
        expect(logo).toContain('height: 28px;');
        const pill = declarations('dialog', '.epg-dialog__tag');
        expect(pill).toContain('min-height: 30px;');
        expect(pill).toContain('border-radius: 999px;');
        expect(pill).not.toMatch(/\bborder:/);
    });

    it("dresses its buttons as the old app's, the main one with the accent", () => {
        expect(declarations('dialog', '.epg-dialog__btn')).toContain(
            'border-radius: 9px;'
        );
        expect(declarations('dialog', '.epg-dialog__btn--primary')).toContain(
            'background: var(--app-toolbar-on-bg, var(--app-cta-bg, #6a5cff));'
        );
    });
});
