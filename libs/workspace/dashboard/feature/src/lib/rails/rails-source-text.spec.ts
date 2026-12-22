import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The rails' sources stay plain text. `dashboard-rail.component.ts` once joined its card ids with a raw NUL
 * character: it ran the same as '\u0000', but git and the code search took the whole file for a binary, so a search
 * found nothing in it and a diff showed nothing of it (18 Nov 2026). Escapes, never raw control characters.
 */
describe('the rails sources', () => {
    const folder = __dirname;
    const sources = readdirSync(folder).filter((name) =>
        /\.(ts|html|scss)$/.test(name)
    );

    it('are found', () => {
        expect(sources).toContain('dashboard-rail.component.ts');
    });

    it('hold no raw control character (tab, line feed and carriage return aside)', () => {
        const found = sources.flatMap((name) => {
            const text = readFileSync(join(folder, name), 'utf8');
            return [...text.matchAll(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g)].map(
                (match) => {
                    const line = text.slice(0, match.index).split('\n').length;
                    const code = match[0].charCodeAt(0).toString(16).padStart(4, '0');
                    return `${name}:${line} U+${code}`;
                }
            );
        });
        expect(found).toEqual([]);
    });
});
