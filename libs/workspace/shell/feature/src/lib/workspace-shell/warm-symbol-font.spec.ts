import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { NavigationEnd, NavigationStart, type Router } from '@angular/router';
import { Subject } from 'rxjs';
import {
    SHEET_SYMBOL_FACES,
    SHEET_SYMBOL_GLYPHS,
    warmSheetSymbols,
    warmSymbolFont,
} from './warm-symbol-font';

/**
 * The templates of a sheet and of what it holds (its head, its chips, its
 * actions, its seasons and episodes), for each source: a symbol they write
 * is one the first sheet may lay out.
 */
const SHEET_TEMPLATE_DIRS = [
    'libs/ui/components/src/lib/content-hero',
    'libs/ui/components/src/lib/detail-ui',
    'libs/ui/components/src/lib/portal-detail-shell',
    'libs/ui/components/src/lib/season-container',
    'libs/portal/xtream/feature/src/lib/vod-details',
    'libs/portal/xtream/feature/src/lib/serial-details',
    'libs/ui/playback/src/lib/vod-details',
    'libs/portal/stalker/feature/src/lib/stalker-series-view',
    'libs/portal/stalker/feature/src/lib/stalker-favorites-button',
    'libs/playlist/m3u/feature-player/src/lib/m3u-vod-detail',
];

function workspaceRoot(): string {
    let dir = process.cwd();
    while (!existsSync(join(dir, 'apps/web/src/styles.scss'))) {
        const up = resolve(dir, '..');
        if (up === dir) throw new Error('workspace root not found');
        dir = up;
    }
    return dir;
}

/** The code points Familjen Grotesk's faces carry (their unicode-range). */
function familjenRanges(root: string): Array<[number, number]> {
    const css = readFileSync(join(root, 'apps/web/src/styles.scss'), 'utf8');
    const ranges: Array<[number, number]> = [];
    for (const face of css.split('@font-face').slice(1)) {
        if (!face.includes("'Familjen Grotesk'")) continue;
        const range = /unicode-range:([^;]+);/.exec(face)?.[1] ?? '';
        for (const part of range.split(',')) {
            const [from, to] = part.trim().replace(/^U\+/i, '').split('-');
            ranges.push([parseInt(from, 16), parseInt(to ?? from, 16)]);
        }
    }
    return ranges;
}

function templatesUnder(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) return templatesUnder(path);
        return entry.name.endsWith('.html') ? [path] : [];
    });
}

/** What a template draws: its comments draw nothing. */
function drawnText(template: string): string {
    return template.replace(/<!--[\s\S]*?-->/g, '');
}

describe('warmSymbolFont', () => {
    it('lays the symbol out once in each face, out of sight, and leaves nothing behind', () => {
        const before = document.body.childElementCount;
        const append = jest.spyOn(document.body, 'appendChild');
        const width = jest.spyOn(HTMLElement.prototype, 'offsetWidth', 'get');
        try {
            warmSymbolFont(document);

            expect(append).toHaveBeenCalledTimes(1);
            const probe = append.mock.calls[0][0] as HTMLElement;
            expect(probe.getAttribute('aria-hidden')).toBe('true');
            expect(probe.style.position).toBe('fixed');
            expect(probe.style.left).toBe('-9999px');
            const parts = [...probe.children] as HTMLElement[];
            expect(
                parts.map((part) => [
                    part.textContent,
                    part.style.fontSize,
                    part.style.fontWeight,
                ])
            ).toEqual([
                ['★', '12px', '400'],
                ['★', '12px', '600'],
            ]);
            expect(width).toHaveBeenCalledTimes(1);
            expect(probe.isConnected).toBe(false);
            expect(document.body.childElementCount).toBe(before);
        } finally {
            append.mockRestore();
            width.mockRestore();
        }
    });

    it('waits for the first screen, then lays it out when the page is idle', () => {
        const events = new Subject<unknown>();
        const scheduled: Array<() => void> = [];
        const append = jest.spyOn(document.body, 'appendChild');
        try {
            warmSheetSymbols(
                { events, navigated: false } as unknown as Pick<
                    Router,
                    'events' | 'navigated'
                >,
                document,
                (run) => scheduled.push(run)
            );
            events.next(new NavigationStart(1, '/workspace'));
            expect(scheduled).toHaveLength(0);

            events.next(new NavigationEnd(1, '/', '/workspace/dashboard'));
            events.next(
                new NavigationEnd(2, '/workspace/vods', '/workspace/vods')
            );
            expect(scheduled).toHaveLength(1);
            expect(append).not.toHaveBeenCalled();

            scheduled[0]();
            expect(append).toHaveBeenCalledTimes(1);
        } finally {
            append.mockRestore();
        }
    });

    // The locks of 4-6's cause (H26, 27 Nov 2026): the first sheet after a
    // start waited, inside its first layout, for the system font of « ★ »
    // (three FontDataService replies). A symbol the sheets draw that
    // Familjen Grotesk lacks, or a face of the rating chip, that is not laid
    // out ahead brings that wait back: these tests name it.
    it('lays out ahead exactly the symbols the sheets draw that Familjen Grotesk lacks', () => {
        const root = workspaceRoot();
        const ranges = familjenRanges(root);
        expect(ranges.length).toBeGreaterThan(30);
        const covered = (code: number) =>
            code < 0x20 ||
            ranges.some(([from, to]) => code >= from && code <= to);

        const found = new Map<string, string>();
        for (const dir of SHEET_TEMPLATE_DIRS) {
            expect(existsSync(join(root, dir))).toBe(true);
            for (const file of templatesUnder(join(root, dir))) {
                for (const glyph of drawnText(readFileSync(file, 'utf8'))) {
                    const code = glyph.codePointAt(0) ?? 0;
                    if (!covered(code) && !found.has(glyph)) {
                        found.set(glyph, file.slice(root.length + 1));
                    }
                }
            }
        }

        const notWarmed = [...found]
            .filter(([glyph]) => !SHEET_SYMBOL_GLYPHS.includes(glyph))
            .map(([glyph, file]) => `${glyph} (${file})`);
        expect(notWarmed).toEqual([]);
        // Nothing laid out for a symbol no sheet draws any more.
        expect([...SHEET_SYMBOL_GLYPHS].sort()).toEqual(
            [...found.keys()].sort()
        );
        expect(found.has('★')).toBe(true);
    });

    it("lays it out in each face of the rating chip, its sheet head's first", () => {
        const root = workspaceRoot();
        const read = (file: string) => readFileSync(join(root, file), 'utf8');
        const chip = read(
            'libs/ui/components/src/lib/detail-ui/meta-chip.component.scss'
        );
        const head = read(
            'libs/ui/components/src/lib/content-hero/content-hero.component.scss'
        );
        const size = Number(
            /:host\s*\{[^}]*?font-size:\s*(\d+)px/.exec(chip)?.[1]
        );
        const own = Number(
            /font-weight:\s*var\(--meta-chip-rating-weight,\s*(\d+)\)/.exec(
                chip
            )?.[1]
        );
        const inHead = Number(
            /--meta-chip-rating-weight:\s*(\d+)/.exec(head)?.[1]
        );
        expect([size, own, inHead].every(Number.isFinite)).toBe(true);

        const faces = SHEET_SYMBOL_FACES.map(
            (face) => `${face.size}px ${face.weight}`
        );
        expect(faces).toEqual(
            expect.arrayContaining([`${size}px ${inHead}`, `${size}px ${own}`])
        );
    });
});
