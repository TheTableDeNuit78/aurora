/**
 * Aurora never sends anyone to IPTVnator's site: its page carried, for link
 * previews, IPTVnator's address and one of its screenshots
 * (3R-INDEX-HTML-ADRESSES-IPTVNATOR-F4). Aurora has no public address: the PC
 * opens the page from its disk, the phone from the PC. TRADEMARK.md: its name
 * and logo are not ours to use. LICENSE.md keeps its notice.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (name) => readFileSync(join(root, name), 'utf8');

const IPTVNATOR = /4gray|iptvnator/i;
const IPTVNATOR_SITE = /4gray\.github\.io|github\.com\/4gray/i;

/** The screens' templates, styles, code and texts; their tests left out. */
function screensBelow(folder) {
    return readdirSync(join(root, folder), { withFileTypes: true }).flatMap(
        (entry) => {
            const name = relative(root, join(root, folder, entry.name))
                .split(sep)
                .join('/');
            if (entry.isDirectory()) return screensBelow(name);
            return /\.(html|scss|ts|json)$/.test(name) &&
                !name.endsWith('.spec.ts')
                ? [name]
                : [];
        }
    );
}

describe('the addresses Aurora gives', () => {
    test('are never IPTVnator’s in the page and its manifest', () => {
        for (const name of [
            'apps/web/src/index.html',
            'apps/web/src/manifest.webmanifest',
        ]) {
            const naming = read(name)
                .split(/\r?\n/)
                .filter((line) => IPTVNATOR.test(line))
                .map((line) => line.trim());
            assert.deepEqual(naming, [], name);
        }
    });

    // Settings › Backup, on the phone: « Voir ici », to IPTVnator's
    // downloads (3R-LIEN-IPTVNATOR-SAUVEGARDE-TEL-F4).
    test('are never IPTVnator’s in a screen', () => {
        const names = [
            ...screensBelow('apps/web/src'),
            ...screensBelow('libs'),
        ];
        assert.ok(names.length > 1000, `${names.length} files read`);
        assert.deepEqual(
            names.filter((name) => IPTVNATOR_SITE.test(read(name))),
            []
        );
    });

    test('leave no link preview: the page has no public address', () => {
        assert.doesNotMatch(read('apps/web/src/index.html'), /property="og:/);
    });

    test('come with words in French, as the page says it is', () => {
        const html = read('apps/web/src/index.html');
        const manifest = JSON.parse(read('apps/web/src/manifest.webmanifest'));
        assert.match(html, /<html lang="fr">/);
        assert.match(html, /aria-label="Chargement d’Aurora"/);
        assert.equal(manifest.lang, 'fr');
        assert.match(manifest.description, /^Regarde /);
    });
});
