import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/*
 * The history page has one French name, « Historique » — the bar's and the
 * page's (WORKSPACE.SHELL.BAR.HISTORY, as the old app named it). The header
 * search, the rail's tooltip, the command palette, the shortcuts and the
 * card menu still called it « Récemment consultés » (crossed defect, found
 * by the 26 Nov 2026 clean-up in SUIVI-f4.md, never fixed). English names it
 * « Recently viewed » everywhere already.
 */
// The web tests run as ES modules (no __dirname): from the workspace root, as
// Nx runs them, or from apps/web — as french-tu.spec.ts finds them.
const candidates = [
    resolve(process.cwd(), 'apps/web/src/assets/i18n'),
    resolve(process.cwd(), 'src/assets/i18n'),
];
const directory =
    candidates.find((candidate) => existsSync(join(candidate, 'fr.json'))) ??
    candidates[0];

function textAt(json: unknown, key: string): string {
    const value = key
        .split('.')
        .reduce<unknown>(
            (node, part) => (node as Record<string, unknown>)?.[part],
            json
        );
    if (typeof value !== 'string') {
        throw new Error(`${key}: no text`);
    }
    return value;
}

describe('the history page is « Historique » in French', () => {
    const fr = JSON.parse(readFileSync(join(directory, 'fr.json'), 'utf8'));
    const en = JSON.parse(readFileSync(join(directory, 'en.json'), 'utf8'));

    /** The keys that name the history page itself. */
    const pageNames = [
        'PORTALS.RECENTLY_VIEWED',
        'WORKSPACE.SHELL.RAIL_GLOBAL_RECENT',
        'WORKSPACE.SHELL.RAIL_RECENT',
    ];
    /** The commands and the menu entry that lead to it. */
    const leadsToIt = [
        'PORTALS.REMOVE_FROM_RECENT',
        'WORKSPACE.SHELL.COMMANDS.OPEN_GLOBAL_RECENT_LABEL',
        'WORKSPACE.SHELL.COMMANDS.OPEN_GLOBAL_RECENT_DESCRIPTION',
        'WORKSPACE.SHORTCUTS.ITEMS.OPEN_RECENTLY_VIEWED',
    ];

    it('names the page as the bar does', () => {
        const name = textAt(fr, 'WORKSPACE.SHELL.BAR.HISTORY');
        expect(name).toBe('Historique');
        for (const key of pageNames) {
            expect([key, textAt(fr, key)]).toEqual([key, name]);
        }
    });

    it('leads to « l’historique », never to « récemment consultés »', () => {
        for (const key of leadsToIt) {
            const text = textAt(fr, key);
            expect([key, /historique/i.test(text)]).toEqual([key, true]);
            expect([key, /récemment consulté/i.test(text)]).toEqual([
                key,
                false,
            ]);
        }
    });

    it('leaves English as it was: « Recently viewed » everywhere', () => {
        for (const key of [...pageNames, 'WORKSPACE.SHELL.BAR.HISTORY']) {
            expect([key, textAt(en, key)]).toEqual([key, 'Recently viewed']);
        }
    });
});
