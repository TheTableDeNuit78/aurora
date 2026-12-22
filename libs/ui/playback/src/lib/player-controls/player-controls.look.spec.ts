import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// 3R-ECRANS-IPTVNATOR (Hugo, 19 Dec 2026 at 01:12): the player's controls wear
// the old player's look (`.phOsd` to `.phTune` of its `styles.css`, dark
// theme) and the validated mock-up's (`mini.html`), no longer IPTVnator's
// blue, cyan and blurred glass. Compiled from the real sheets.
const ROOT = process.cwd();
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};
const LIB = 'libs/ui/playback/src/lib';
const compiled = (path: string): string =>
    compile(resolve(ROOT, LIB, path), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    }).css.replace(/\/\*[\s\S]*?\*\//g, '');

const SHEETS = {
    controls: compiled('player-controls/player-controls.component.scss'),
    controlsPhone: compiled('player-controls/player-controls-phone.scss'),
    timeline: compiled('player-controls/player-timeline.component.scss'),
    timelinePhone: compiled('player-controls/player-timeline-phone.scss'),
    settings: compiled('player-controls/player-settings-panel.component.scss'),
    card: compiled('player-controls/player-up-next-card.component.scss'),
    offer: compiled('player-controls/player-resume-offer.component.scss'),
    inlinePhone: compiled(
        'portal-inline-player/portal-inline-player-phone.scss'
    ),
    livePhone: compiled('live-player-phone/live-player-phone.scss'),
};

/** The declarations of the first rule of `css` that names `selector`. */
function rule(css: string, selector: string): string {
    const found = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, names]) =>
        names
            .split(',')
            .map((name) => name.replace(/\s+/g, ' ').trim())
            .includes(selector)
    );
    if (!found) {
        throw new Error(`no rule for ${selector}`);
    }
    return found[2].replace(/\s+/g, ' ');
}

describe('the player’s controls, the old player’s look', () => {
    it('keeps none of IPTVnator’s colours, glass and mono digits', () => {
        for (const [name, css] of Object.entries(SHEETS)) {
            const found = css.match(
                /#4f8eff|#3474e8|#2a66d6|#5cd6ff|#b599ff|#e7ecf3|#9aa3b2|#6b7384|rgba\((?:12, 16, 23|79, 142, 255|92, 214, 255|181, 153, 255)|monospace|text-transform: uppercase|saturate\(/gi
            );
            expect([name, found]).toEqual([name, null]);
        }
    });

    it('draws the large white round of `.phPlay`, no ring nor glow', () => {
        const play = rule(SHEETS.controls, '.player-controls__play');
        expect(play).toContain('width: 54px; height: 54px;');
        expect(play).toContain('color: #0e0e12; background: #f4f4f6;');
        expect(play).not.toContain('box-shadow');
        expect(
            rule(SHEETS.controls, '.player-controls__play:hover:not(:disabled)')
        ).toContain('background: #ffffff; transform: scale(1.06);');
    });

    it('draws white buttons with the 9 px corner and the hover of `.phIconBtn`', () => {
        const button = rule(
            SHEETS.controls,
            ':host :is(button[mat-icon-button])'
        );
        expect(button).toContain('color: #ffffff;');
        expect(button).toContain('border-radius: 9px;');
        expect(SHEETS.controls).toContain(
            '--pc-hover: rgba(255, 255, 255, 0.15);'
        );
    });

    it('opens the menus of `.phMenuList`: one dark glass, one border, one shadow', () => {
        expect(SHEETS.controls).toContain(
            '--pc-glass-bg: rgba(20, 20, 28, 0.96);'
        );
        expect(SHEETS.controls).toContain('--pc-glass-border: #3a3a47;');
        const surfaces = [
            rule(SHEETS.controls, '.player-controls__panel'),
            rule(SHEETS.settings, ':host'),
            rule(SHEETS.card, '.player-up-next__button'),
        ];
        for (const surface of surfaces) {
            expect(surface).toContain('background: var(--pc-glass-bg);');
            expect(surface).toContain(
                'border: 1px solid var(--pc-glass-border);'
            );
            expect(surface).toContain('border-radius: 14px;');
            expect(surface).toContain(
                'box-shadow: 0 18px 50px rgba(0, 0, 0, 0.6);'
            );
        }
        // « Reprise à … » already wore them, as literals.
        const offer = rule(SHEETS.offer, ':host');
        expect(offer).toContain('background: rgba(20, 20, 28, 0.96);');
        expect(offer).toContain('border: 1px solid #3a3a47;');
    });

    it('says what is chosen as `.phMenuList button.active`: violet and bold, no fill', () => {
        const chosen = rule(
            SHEETS.settings,
            '.player-settings__option--selected'
        );
        expect(chosen.trim()).toBe(
            'color: var(--pc-accent); font-weight: 700;'
        );
        expect(SHEETS.controls).toContain('--pc-accent: #957bff;');
    });

    // The mock-up's active round (mini.html:34) in the app's violet alone: its
    // old end, #9d5cff, gave the white wheel only 3.88:1 (Hugo, 18 Dec 2026,
    // 3R-AURORA-VIOLET-SEUL-CONTRASTE-F4; `aurora-violet-words.spec.ts`).
    it('gives the open settings wheel the mock-up’s active round, in the violet alone', () => {
        expect(
            rule(SHEETS.controls, ':host :is(.player-controls__tune--active)')
        ).toContain('background: linear-gradient(120deg, #6a5cff, #914ff1);');
    });

    it('writes the times in the app’s own face, digits of one width', () => {
        const time = rule(SHEETS.timeline, '.player-controls__time');
        expect(time).not.toContain('font-family');
        expect(time).toContain('font-variant-numeric: tabular-nums;');
    });
});
