import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// 3R-COQUILLE-RANGEE-EN-TROP-PAGE-APLATIE-F4 (19 Dec 2026): the server's
// banner left the content frame, its grid row stayed. The page took the
// banner's `auto` row: no definite height any more, so the player of Direct
// was 0px high, and the TV guide's rows fell under the window. The frame has
// one row for each of its children, the page's alone taking what is left.
const read = (file: string): string =>
    readFileSync(resolve(__dirname, file), 'utf8');

/** The frame's children, as the browser lays them in its grid. */
function frameChildren(): string[] {
    // An HTML parser ignores Angular's self-closing tags: close them.
    const html = read('workspace-shell.component.html').replace(
        /<([\w-]+)([^<>]*)\/>/g,
        '<$1$2></$1>'
    );
    const frame = new DOMParser()
        .parseFromString(html, 'text/html')
        .querySelector('.workspace-content-frame');
    return [...(frame?.children ?? [])].map((child) => child.localName);
}

/** The frame's own rows, in its stylesheet. */
function frameRows(): string[] {
    const scss = read('workspace-shell.component.scss');
    const rule = scss.slice(scss.indexOf('\n.workspace-content-frame {'));
    const rows = /grid-template-rows: ([^;]+);/.exec(rule)?.[1] ?? '';
    return rows.match(/minmax\([^)]*\)|\S+/g) ?? [];
}

describe('WorkspaceShellComponent — the content frame’s rows', () => {
    it('holds the offline banner, then the page', () => {
        expect(frameChildren()).toEqual([
            'app-workspace-shell-offline-banner',
            'main',
        ]);
    });

    it('gives each child its row, the page the one that fills the window', () => {
        const rows = frameRows();
        expect(rows).toHaveLength(frameChildren().length);
        expect(rows.at(-1)).toBe('minmax(0, 1fr)');
        expect(new Set(rows.slice(0, -1))).toEqual(new Set(['auto']));
    });
});
