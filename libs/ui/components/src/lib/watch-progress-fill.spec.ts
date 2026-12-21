import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Every watched-so-far bar reads the theme's `--app-progress-fill` first (Aurora
// paints them all with its prism, as on the dashboard cards), then its own
// colour, so every other theme keeps its look. Live programme bars keep the
// live accent and are not listed here.
// From the workspace root: the ESM runner has no `__dirname`.
const LIB = resolve(process.cwd(), 'libs/ui/components/src/lib');

function fillRule(file: string, selector: string, fill: RegExp): string {
    const source = readFileSync(resolve(LIB, file), 'utf8');
    const start = source.indexOf(`${selector} {`);
    expect(start).toBeGreaterThanOrEqual(0);
    return source.slice(start).match(fill)?.[1] ?? '';
}

const NESTED_I = /\bi\s*\{([^}]*)\}/;

describe("watched-so-far bars and the theme's fill", () => {
    it.each([
        [
            'progress-capsule/progress-capsule.component.ts',
            '&__fill',
            /&__fill\s*\{([^}]*)\}/,
            '--app-progress-color',
        ],
        [
            'season-container/episode-item.component.scss',
            '.episode-item__progress',
            NESTED_I,
            '--ep-accent',
        ],
        [
            'season-container/episode-item.component.scss',
            '.episode-item__inline-progress',
            NESTED_I,
            '--ep-accent',
        ],
        [
            'content-hero/content-hero.component.scss',
            '&__progress',
            NESTED_I,
            '--accent-color',
        ],
    ])('%s %s reads the fill first', (file, selector, fill, fallback) => {
        expect(fillRule(file, selector, fill)).toMatch(
            new RegExp(
                `background:\\s*var\\(\\s*--app-progress-fill,\\s*var\\(${fallback}\\)\\s*\\);`
            )
        );
    });
});
