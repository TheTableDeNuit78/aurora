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
    it('renders the chips, and hides tune’s dot, by `layout.chips()`', () => {
        expect(template).toMatch(
            /@if \(\s*settings\.available\(\) && layout\.chips\(\) && !settings\.isOpen\(\)\s*\)\s*\{[\s\S]*?player-controls-subtitle-chip/
        );
        expect(template).toMatch(
            /!layout\.chips\(\) &&\s*!settings\.isOpen\(\) &&\s*settings\.hasDot\(\)/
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
        expect(chip['width']).toBe('44px');
        expect(chip['height']).toBe('44px');
        expect(chip['padding']).toBe('0');
        // The mobile app, 3.31: 48 px under the finger.
        const zone = declarations(blocks[0].body, `${CHIP}::after`);
        expect(chip['position']).toBe('relative');
        expect(zone['width']).toBe('max(100%, 48px)');
        expect(zone['height']).toBe('max(100%, 48px)');
    });

    // 3R-TEL-LIRE-AU-MILIEU-COUCHE-F4 (C627 B): their word pushed Play off
    // the middle. Hidden, it stays the buttons' name for a screen reader.
    it('hides their word, kept in the name, so a film’s Play stays in the middle', () => {
        const [block] = chipBlocks();
        expect(declarations(block.body, `${CHIP}-label`)['display']).toBe(
            'none'
        );
        for (const [name, value] of [
            ['SUBTITLES_TOOLTIP', 'subtitles: subtitleValue'],
            ['SPEED_TOOLTIP', 'speed: settings.speedLabel()'],
        ]) {
            const label = template
                .split('[attr.aria-label]="')
                .find((part) =>
                    part.trimStart().startsWith(`'EMBEDDED_MPV.PLAYER.${name}'`)
                );
            expect(label?.slice(0, label.indexOf('"'))).toContain(value);
        }
        // At the threshold: the dock's 32 px insets, a film's transport (172)
        // and its 8 px gaps leave each side what the six buttons on the
        // right (subtitles, speed, format, tune, PiP, fullscreen) take.
        const side = (PHONE_TURNED_CHIPS_MIN_WIDTH - 2 * 32 - 172) / 2 - 8;
        const button = parseInt(declarations(block.body, CHIP)['width'], 10);
        expect(6 * button + 5 * 4).toBeLessThanOrEqual(side);
    });
});
