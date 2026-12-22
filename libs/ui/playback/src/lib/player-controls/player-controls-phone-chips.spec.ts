import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { PHONE_TURNED_MEDIA } from '../portal-inline-player/inline-player-phone';
import {
    PHONE_TURNED_CHIPS_MIN_WIDTH,
    PHONE_TURNED_QUERY,
} from './controls-layout';

// 3R-TEL-LECTEUR-PASTILLES-PAYSAGE-F5 (the mock-up lecteur.html, « Paysage »):
// the template and the phone sheet read `ControlsLayout.chips`, which the
// turned phone sets from 844 px. Read as text, the way the phone sheets'
// specs read theirs: the e2e (aurora-telephone-lecteur) proves the screen.

const ROOT = process.cwd();
const DIR = resolve(ROOT, 'libs/ui/playback/src/lib/player-controls');
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

const template = readFileSync(
    resolve(DIR, 'player-controls.component.html'),
    'utf8'
);

/** The compiled phone sheet, split by media query: header → rules. */
function phoneBlocks(): { header: string; body: string }[] {
    const css = compile(resolve(DIR, 'player-controls-phone.scss'), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    }).css.replace(/\/\*[\s\S]*?\*\//g, '');
    return css
        .split('@media')
        .slice(1)
        .map((chunk) => ({
            header: chunk.slice(0, chunk.indexOf('{')),
            body: chunk.slice(chunk.indexOf('{')),
        }));
}

/** The declarations of `selector` in `body`, as `property: value` pairs. */
function declarations(body: string, selector: string): Record<string, string> {
    const start = body.indexOf(`${selector} {`);
    if (start < 0) {
        return {};
    }
    const block = body.slice(
        body.indexOf('{', start) + 1,
        body.indexOf('}', start)
    );
    const pairs: Record<string, string> = {};
    for (const line of block.split(';')) {
        const colon = line.indexOf(':');
        if (colon > 0) {
            pairs[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
        }
    }
    return pairs;
}

const CHIP = ':host-context(.player-shell--phone) .player-controls__chip';

/** The one media block of the phone sheet that styles the chips. */
function chipBlocks(): { header: string; body: string }[] {
    return phoneBlocks().filter((block) => block.body.includes(`${CHIP} {`));
}

describe('the subtitle and speed chips on a turned phone', () => {
    it('renders the chips, and hides tune’s dots, by `layout.chips()`', () => {
        expect(template).toMatch(
            /@if \(\s*settings\.available\(\) && layout\.chips\(\) && !settings\.isOpen\(\)\s*\)\s*\{[\s\S]*?player-controls-subtitle-chip/
        );
        expect(template).toMatch(
            /!layout\.chips\(\) &&\s*!settings\.isOpen\(\) &&\s*settings\.hasDots\(\)/
        );
    });

    it('keeps the settings panel on `layout.roomy()`: the phone’s bottom sheet', () => {
        expect(template).toContain(
            '[class.player-controls__settings--sheet]="!layout.roomy()"'
        );
        expect(template).toContain(
            "[mode]=\"layout.roomy() ? 'panel' : 'sheet'\""
        );
    });

    it('asks the turned phone the way the sheet and the inline player do', () => {
        const blocks = chipBlocks();
        expect(blocks).toHaveLength(1);
        expect(blocks[0].header.trim()).toBe(PHONE_TURNED_QUERY);
        expect(PHONE_TURNED_MEDIA).toBe(PHONE_TURNED_QUERY);
    });

    it('draws them at the finger’s 44 px, turned only, under the fiches’ player', () => {
        const blocks = chipBlocks();
        expect(blocks).toHaveLength(1);
        expect(blocks[0].header).toContain('max-height: 499px');
        expect(blocks[0].header).not.toContain('max-width: 699px');

        const chip = declarations(blocks[0].body, CHIP);
        expect(chip['box-sizing']).toBe('border-box');
        expect(chip['height']).toBe('44px');
        expect(chip['padding']).toBe('0 12px');
    });

    it('caps them so the widest row fits the threshold, « Désactivés » whole', () => {
        const [block] = chipBlocks();
        const cap = declarations(block.body, CHIP)['max-width'];
        const match = /^min\(150px,\s*(?:calc\()?100cqw - (\d+)px\)?\)$/.exec(
            cap
        );
        expect(match).not.toBeNull();
        // An episode's row besides the subtitle chip (insets, volume,
        // transport, tune/PiP/fullscreen, gaps: 628) and the speed chip
        // (« 0.75× », ~83) with a margin; ControlsLayout says why.
        const rest = Number(match?.[1]);
        expect(rest).toBeGreaterThanOrEqual(628 + 83);
        // At the threshold the subtitle chip still holds « Désactivés »:
        // 12 + icon 19 + 6 + ~67 + 12 px.
        expect(PHONE_TURNED_CHIPS_MIN_WIDTH - rest).toBeGreaterThanOrEqual(116);
    });
});
