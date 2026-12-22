import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (path: string) =>
    readFileSync(join(__dirname, path), 'utf8')
        .split(/\r?\n/)
        .filter((line) => !line.trim().startsWith('//'))
        .join('\n');
const ring = read('download-progress-ring.component.scss');
const queue = read('../download-queue.component.scss');
const palettes = read('../../../../../../../apps/web/src/_theme-palettes.scss');

type Tokens = Record<string, string>;

/** The declarations of the first rule opened by `selector`, nested rules out. */
function declarations(sheet: string, selector: string): Tokens {
    const start = sheet.indexOf(`${selector} {`);
    expect(start).toBeGreaterThan(-1);
    const body = sheet.slice(start + selector.length + 2);
    const end = body.search(/\n\s*(\}|[&.][^\n;]*\{)/);
    return Object.fromEntries(
        [...body.slice(0, end).matchAll(/([\w-]+):\s*([^;]+);/g)].map(
            ([, name, value]) => [name, value.replace(/\s+/g, ' ').trim()]
        )
    );
}

/** What `value` paints: each `var()` read in `tokens`, else its fallback. */
function painted(value: string, tokens: Tokens): string {
    const parts = /^var\( ?(--[\w-]+)(?:, ?(.+?))? ?\)$/.exec(value);
    return parts ? painted(tokens[parts[1]] ?? parts[2], tokens) : value;
}

/**
 * 3R-TELECHARGEMENTS-ROND-DISPARAIT-AU-SURVOL-F4: the row under the mouse took
 * the very grey of the ring's track (#24242e), and a download just starting
 * had no ring left to show.
 */
describe('the ring of a download, on its row', () => {
    const aurora: Tokens = Object.fromEntries(
        [...palettes.matchAll(/(--app-downloads-[\w-]+): (#\w+);/g)].map(
            ([, name, value]) => [name, value]
        )
    );
    const track = declarations(ring, '.download-ring__track')['stroke'];
    const atRest = declarations(queue, '.download-queue__item');
    const underTheMouse = declarations(queue, '&:hover');

    it('keeps its track at rest', () => {
        expect(painted(track, { ...aurora, ...atRest })).toBe('#24242e');
        expect(painted(atRest['background'], aurora)).toBe('#1a1a22');
    });

    it('keeps its track under the mouse, one grey above the lit row', () => {
        expect(painted(underTheMouse['background'], aurora)).toBe('#24242e');
        expect(painted(track, { ...aurora, ...underTheMouse })).toBe('#3a3a47');
    });

    it("takes the theme's own strong line outside Aurora", () => {
        const theme = { '--app-line-strong': 'rgba(255, 255, 255, 0.1)' };
        expect(painted(track, { ...theme, ...underTheMouse })).toBe(
            theme['--app-line-strong']
        );
        expect(painted(track, theme)).toContain('color-mix(');
    });
});
