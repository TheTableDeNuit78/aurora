import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// C531 A (A6, 19 Dec 2026): the fullscreen panel of the channels and of the
// episodes still had IPTVnator's drawing (a midnight-blue glass, a cyan row).
// Its cause was one class: `dark-theme` on the panel declared IPTVnator's dark
// palette again over Aurora's, even on our own channel list. The frame is now
// the app's dialogs', the rows the series sheet's episodes
// (`season-container/episode-item.component.scss`).
// Compiled from the real stylesheets, as `epg-channel-panel.spec.ts`.
const ROOT = process.cwd();
const DIR = resolve(ROOT, 'libs/ui/playback/src/lib');
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

const SHEETS = {
    frame: 'fullscreen-channel-panel/fullscreen-channel-panel.component.scss',
    episodes:
        'fullscreen-episode-panel/fullscreen-episode-panel.component.scss',
    views: '../../../../playlist/m3u/feature-player/src/lib/video-player/fullscreen-channel-list/m3u-fullscreen-channel-list.component.scss',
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

/** Every declaration of the rules that name exactly this selector, at-rules left out. */
function declarations(sheet: Sheet, selector: string): string {
    const outside = css[sheet].replace(
        /@(?:media|container)[^{]*\{(?:[^{}]|\{[^{}]*\})*\}/g,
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

describe('The fullscreen panel wears the app’s drawing', () => {
    it.each(Object.keys(SHEETS) as Sheet[])(
        'has no glass, cyan nor green of IPTVnator left (%s)',
        (sheet) => {
            expect(css[sheet]).not.toMatch(/rgba\(12, 16, 23/);
            expect(css[sheet]).not.toMatch(/#5cd6ff|rgba\(92, 214, 255/i);
            expect(css[sheet]).not.toMatch(/#4ade80/i);
            expect(css[sheet]).not.toContain('backdrop-filter');
            expect(css[sheet]).not.toContain('scrollbar-width: thin');
        }
    );

    it('never declares another palette over the one the app wears', () => {
        const template = readFileSync(
            resolve(
                DIR,
                'fullscreen-channel-panel/fullscreen-channel-panel.component.html'
            ),
            'utf8'
        );
        expect(template).not.toContain('dark-theme');
        expect(css.frame).not.toContain('dark-theme');
    });

    it("takes the ground, the line, the corners and the shadow of the app's dialogs", () => {
        const frame = declarations('frame', '.fullscreen-channel-panel');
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
    });

    it("keeps the header as high with the title as with our lists' search field", () => {
        const field =
            '.fullscreen-channel-panel .fullscreen-channel-panel__search';
        const input = declarations('frame', `${field} input`);
        expect(input).toContain('font-size: 14px;');
        expect(input).toContain('line-height: 1.5;');
        expect(input).toContain('padding: 8px 10px 8px 30px;');
        // 14 × 1.5 + 8 + 8 + the two 1px lines.
        expect(
            declarations('frame', '.fullscreen-channel-panel__title')
        ).toContain('line-height: 39px;');
        // Nothing of the field passes under the clear button (26 + 6).
        expect(input).toContain('padding-right: 36px;');
        expect(declarations('frame', `${field}__icon`)).toContain(
            'width: 15px;'
        );
    });

    it("draws an episode as the series sheet's row: square, on its line, the picture at 112px", () => {
        const row = declarations('episodes', '.episode-panel__item');
        expect(row).toContain(
            'grid-template-columns: 112px auto minmax(0, 1fr);'
        );
        expect(row).toContain('padding: 8px 12px;');
        expect(row).toContain('border-radius: 0;');
        expect(row).toContain(
            'border-bottom: 1px solid var(--app-series-episode-line, var(--app-separator));'
        );
        const hovered = declarations('episodes', '.episode-panel__item:hover');
        expect(hovered).toContain('background: var(--app-card-hover-bg);');
        expect(hovered).toContain('padding-left: 16px;');
        expect(declarations('episodes', '.episode-panel__thumb')).toContain(
            'border-radius: 8px;'
        );
    });

    it('marks the episode that plays with the 3px line and the 7% tint, and never slides it', () => {
        const playing = declarations(
            'episodes',
            '.episode-panel__item--playing'
        );
        expect(playing).toContain(
            '--episode-on: var( --app-series-episode-next-line, var(--app-selection-color) );'
        );
        expect(playing).toContain(
            'background: color-mix(in srgb, var(--episode-on) 7%, transparent);'
        );
        expect(playing).toContain(
            'box-shadow: inset 3px 0 0 var(--episode-on);'
        );
        expect(
            declarations('episodes', '.episode-panel__item--playing:hover')
        ).toContain('padding-left: 12px;');
        expect(
            declarations('episodes', '.episode-panel__now-playing')
        ).toContain('color: var(--app-series-episode-next,');
    });

    it("puts the sheet's round check on the picture and its 4px bar under it", () => {
        const check = declarations('episodes', '.episode-panel__watched');
        expect(check).toContain('width: 20px;');
        expect(check).toContain('border-radius: 50%;');
        expect(check).toContain('color: var(--app-series-episode-watched,');
        const bar = declarations('episodes', '.episode-panel__progress');
        expect(bar).toContain('height: 4px;');
        expect(bar).toContain('background: rgba(255, 255, 255, 0.18);');
    });

    it("scrolls with the app's 16px bar, and shows its small states when there is nothing to list", () => {
        expect(
            declarations('episodes', '.episode-panel__list::-webkit-scrollbar')
        ).toBe('width: 16px; height: 16px;');
        expect(declarations('episodes', '.episode-panel__state')).toContain(
            'min-height: 220px;'
        );
        expect(
            declarations('episodes', '.episode-panel__state--failed')
        ).toContain('color: var(--app-danger-text,');
        expect(declarations('episodes', '.episode-panel__retry')).toContain(
            'border-radius: 9px;'
        );
    });

    it('stays still for whoever asks for less motion', () => {
        const still = (sheet: Sheet) =>
            [
                ...css[sheet].matchAll(
                    /@media \(prefers-reduced-motion: reduce\) \{((?:[^{}]|\{[^{}]*\})*)\}/g
                ),
            ]
                .map(([, body]) => body.replace(/\s+/g, ' ').trim())
                .join(' ');
        expect(still('frame')).toBe(
            '.fullscreen-channel-panel, .fullscreen-channel-panel__edge-hint { transition: none; }'
        );
        expect(still('episodes')).toBe(
            '.episode-panel__item, .episode-panel__play { transition: none; }'
        );
    });
});
