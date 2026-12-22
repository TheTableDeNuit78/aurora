import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/*
 * 3R-PALETTE-CTRL-K-SUPPRIMER-F1 (Hugo, 14 Dec 2026 at 13:28, C546:
 * « De commande, on peut le supprimer aussi »): the command palette left the
 * app with Ctrl/Cmd+K, each of its commands having its door elsewhere. Its
 * texts leave both catalogs with it — its title, groups and commands, the
 * bar's ⚡, the shortcut list's three rows — and no text still names it.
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

function keysOf(node: unknown, prefix = ''): string[] {
    return Object.entries(node as Record<string, unknown>).flatMap(
        ([key, value]) => {
            const path = prefix ? `${prefix}.${key}` : key;
            return value && typeof value === 'object'
                ? [path, ...keysOf(value, path)]
                : [path];
        }
    );
}

function textsOf(node: unknown): string[] {
    return Object.values(node as Record<string, unknown>).flatMap((value) =>
        value && typeof value === 'object' ? textsOf(value) : [String(value)]
    );
}

describe.each(['en', 'fr'])(
    'the %s catalog after the command palette',
    (lang) => {
        const catalog = JSON.parse(
            readFileSync(join(directory, `${lang}.json`), 'utf8')
        );

        it('keeps none of its keys', () => {
            const left = keysOf(catalog).filter(
                (key) =>
                    /COMMAND_PALETTE/.test(key) ||
                    key === 'WORKSPACE.SHELL.COMMANDS' ||
                    key.startsWith('WORKSPACE.SHELL.COMMANDS.')
            );

            expect(left).toEqual([]);
        });

        it('names it in no text, nor its Ctrl/Cmd+K', () => {
            const left = textsOf(catalog).filter((text) =>
                /command palette|palette de commandes|(Ctrl|Cmd)(\/Cmd)?\+K\b/i.test(
                    text
                )
            );

            expect(left).toEqual([]);
        });
    }
);
