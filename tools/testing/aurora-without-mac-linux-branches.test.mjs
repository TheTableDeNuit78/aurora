/**
 * The PC app is built for Windows only (C571 A, Hugo, 18 Dec 2026 at 13:48):
 * no branch for macOS or Linux is left in its main process or in the tests
 * that drive it, and no text shows a Mac's key
 * (3R-RESTES-MAC-LINUX-ESSAIS-TEXTES-F4). The page itself still answers a
 * Mac's browser (Cmd+[ goes back): it asks the browser, never the process.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** IPTVnator's benchmarks write the system they ran on in their reports. */
const BENCHMARKS = 'apps/electron-backend-e2e/src/performance/';

function sourcesBelow(folder) {
    return readdirSync(join(root, folder), { withFileTypes: true }).flatMap(
        (entry) => {
            const path = join(root, folder, entry.name);
            const name = relative(root, path).split(sep).join('/');
            if (entry.isDirectory()) return sourcesBelow(name);
            return name.endsWith('.ts') && !name.startsWith(BENCHMARKS)
                ? [name]
                : [];
        }
    );
}

const read = (name) => readFileSync(join(root, name), 'utf8');

const OTHER_SYSTEM =
    /\bplatform(?:\(\))?\s*[!=]==?\s*['"](?:darwin|linux|freebsd)['"]/;

function branches(names) {
    return names.flatMap((name) =>
        read(name)
            .split(/\r?\n/)
            .flatMap((line, index) =>
                OTHER_SYSTEM.test(line)
                    ? [`${name}:${index + 1} ${line.trim()}`]
                    : []
            )
    );
}

describe('an app for Windows', () => {
    test('has no macOS or Linux branch in its main process', () => {
        const names = sourcesBelow('apps/electron-backend/src').filter(
            (name) => !name.endsWith('.spec.ts')
        );
        assert.ok(names.length > 200, `${names.length} files read`);
        assert.deepEqual(branches(names), []);
    });

    test('has no macOS or Linux branch in the tests that drive it', () => {
        const names = [
            ...sourcesBelow('apps/electron-backend-e2e/src'),
            ...sourcesBelow('apps/web-e2e/src'),
        ];
        assert.ok(names.length > 200, `${names.length} files read`);
        assert.deepEqual(branches(names), []);
    });

    test("names the PC's keys in its texts", () => {
        for (const language of ['fr', 'en']) {
            const page = `apps/web/src/assets/i18n/${language}.json`;
            const macKeys = read(page)
                .split(/\r?\n/)
                .filter((line) => /[⌘⌥⌃]|\bCmd\b/.test(line))
                .map((line) => line.trim());
            assert.deepEqual(macKeys, [], page);
        }
    });
});
