import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/*
 * 3R-SAUVEGARDE-DOSSIER-CHOISIR and 3R-TEL-ADRESSE-CHANGE (the 1st window,
 * 7 Dec. 2026): two screens shipped with their raw keys on screen
 * (« SETTINGS.BACKUP_DOWNLOAD_FOLDER_OFFER », « HOSTED_SERVER.ADDRESS_CHANGED »)
 * because their texts never reached the translation files. Every key written
 * as-is before `| translate`, in a template or a component of the app, has an
 * English and a French text.
 */
// The web tests run as ES modules (no __dirname): from the workspace root, as
// Nx runs them, or from apps/web — as french-no-break-spaces.spec.ts finds them.
const roots = [process.cwd(), resolve(process.cwd(), '../..')];
const root =
    roots.find((candidate) =>
        existsSync(join(candidate, 'apps/web/src/assets/i18n/fr.json'))
    ) ?? roots[0];

function translations(locale: 'en' | 'fr'): unknown {
    return JSON.parse(
        readFileSync(
            join(root, `apps/web/src/assets/i18n/${locale}.json`),
            'utf8'
        )
    );
}

function textAt(value: unknown, key: string): unknown {
    return key
        .split('.')
        .reduce<unknown>(
            (node, part) =>
                node !== null && typeof node === 'object'
                    ? (node as Record<string, unknown>)[part]
                    : undefined,
            value
        );
}

/** A quoted dotted key in capitals, then `| translate`. */
const KEY_BEFORE_TRANSLATE =
    /'([A-Z][A-Z0-9_]*(?:\.[A-Z0-9_]+)+)'\s*\|\s*translate\b/g;

/** Each key found, with the first file that writes it. */
function keysIn(dir: string, found: Map<string, string>): void {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (
            entry.name === 'node_modules' ||
            entry.name === 'dist' ||
            entry.name.startsWith('.')
        ) {
            continue;
        }
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
            keysIn(path, found);
        } else if (
            /\.(html|ts)$/.test(entry.name) &&
            !entry.name.endsWith('.spec.ts')
        ) {
            const source = readFileSync(path, 'utf8');
            for (const match of source.matchAll(KEY_BEFORE_TRANSLATE)) {
                if (!found.has(match[1])) {
                    found.set(
                        match[1],
                        relative(root, path).split('\\').join('/')
                    );
                }
            }
        }
    }
}

describe('every key written before | translate has its texts', () => {
    const found = new Map<string, string>();
    keysIn(join(root, 'apps/web/src'), found);
    keysIn(join(root, 'libs'), found);

    it('reads the keys of the whole app', () => {
        expect(found.size).toBeGreaterThan(1000);
        expect(found.get('SETTINGS.BACKUP_DOWNLOAD_FOLDER_OFFER')).toBe(
            'apps/web/src/app/settings/settings-backup-section.component.html'
        );
        expect(found.get('HOSTED_SERVER.ADDRESS_CHANGED')).toBe(
            'apps/web/src/app/settings/settings-hosted-server.component.html'
        );
    });

    it.each(['en', 'fr'] as const)('finds each one in %s.json', (locale) => {
        const texts = translations(locale);
        const missing = Array.from(found)
            .filter(([key]) => typeof textAt(texts, key) !== 'string')
            .map(([key, file]) => `${key} (${file})`);
        expect(missing).toEqual([]);
    });
});
