// Aurora has no « Tester HTTPS et HTTP » button (Hugo, 18 Dec 2026 at 23:19: "Tester HTTPS et HTTP, est-ce que ça sert
// vraiment? Pour nous, je te parle."; at 23:29: "Enlève https et http aussi alors […] supprime les trucs que jai
// demande seulement"). The button of the two account forms tried the typed address, then the same one over plain
// HTTP, and wrote the one that answered into the form. Adding or saving an account never tested anything; the first
// screen keeps its own checks, on the typed address only.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
);
const read = (file) => readFileSync(path.join(root, file), 'utf8');

const ADD = 'libs/playlist/import/feature/src/lib';
const EDIT = 'libs/playlist/shared/ui/src/lib/recent-playlists';

test('neither account form shows a connection test', () => {
    for (const file of [
        `${ADD}/add-playlist-dialog/add-playlist-dialog.component.html`,
        `${ADD}/xtream-code-import/xtream-code-import.component.html`,
        `${EDIT}/playlist-info/playlist-info.component.html`,
    ]) {
        const template = read(file);
        assert.doesNotMatch(template, /http-test-notice/, file);
        assert.doesNotMatch(template, /CONNECTION_TEST/, file);
        assert.doesNotMatch(template, /connectionTest|testConnection/i, file);
    }
});

test('neither account form holds a test state', () => {
    for (const file of [
        `${ADD}/add-playlist-dialog/add-playlist-dialog.component.ts`,
        `${ADD}/xtream-code-import/xtream-code-import.component.ts`,
        `${EDIT}/playlist-info/playlist-info.component.ts`,
        `${EDIT}/playlist-info/playlist-info-saver.ts`,
    ]) {
        assert.doesNotMatch(
            read(file),
            /connectionTest|testConnection|isTestingConnection/i,
            file
        );
    }
});

test('the access test never tries the address over another protocol', () => {
    for (const file of [
        'libs/services/src/lib/xtream-connection-test.service.ts',
        'libs/services/src/lib/xtream-connection-test-state.ts',
        'libs/shared/interfaces/src/lib/xtream-connection-test.ts',
    ]) {
        assert.doesNotMatch(
            read(file),
            /allowHttpFallback|usedHttpFallback|xtreamHttpAlternative/,
            file
        );
    }
    // Nothing writes into the form that owns the test: the address stays the typed one.
    assert.doesNotMatch(
        read('libs/services/src/lib/xtream-connection-test-state.ts'),
        /\.setValue\(|\.patchValue\(/
    );
});

test('no answer carries a permission to try http', () => {
    for (const file of [
        'libs/shared/interfaces/src/lib/xtream-connection-test.ts',
        'libs/services/src/lib/xtream-connection-test.service.ts',
        'apps/electron-backend/src/app/events/xtream.events.ts',
        'apps/web-backend/src/app/web-backend-app.ts',
    ]) {
        assert.doesNotMatch(read(file), /canTryHttp/, file);
    }
});

test('its texts left the translations', () => {
    for (const language of ['en', 'fr']) {
        const texts = JSON.parse(
            read(`apps/web/src/assets/i18n/${language}.json`)
        );
        const group = texts.HOME?.XTREAM_PLAYLIST ?? {};
        assert.equal('CONNECTION_TEST' in group, false, language);
        assert.doesNotMatch(
            JSON.stringify(texts),
            /HTTPS (et|and) HTTP/i,
            language
        );
    }
});

test('the first screen keeps its own access test', () => {
    const checks = read(`${EDIT}/welcome-account/welcome-xtream-checks.ts`);
    assert.match(checks, /createXtreamConnectionTestState\(connection\)/);
    assert.match(checks, /await test\.test\(\)/);
});
