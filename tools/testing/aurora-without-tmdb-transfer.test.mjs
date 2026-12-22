// Aurora copies no TMDB key from one device to another by hand (Hugo, 19 Dec 2026 at 01:06: « si l'option transférer une
// clé TMDB, on n'en a pas besoin, tu peux la supprimer aussi. Parce que normalement, la clé TMDB se transfère directement
// via Firebase. »). Its button, its dialog with a four-character code and its route on the PC's server left. What
// carries the key stays: the Firebase backup of the settings, and the PC asking TMDB for its phone.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
);
const read = (file) => readFileSync(path.join(root, file), 'utf8');
const SETTINGS = 'apps/web/src/app/settings';

test('the settings offer it no more, nor does their search', () => {
    for (const file of [
        `${SETTINGS}/settings-tmdb-section.component.html`,
        `${SETTINGS}/settings-tmdb-section.component.ts`,
        `${SETTINGS}/settings-form.facade.ts`,
        'libs/workspace/shell/util/src/lib/settings-search/settings-search-entries.ts',
    ]) {
        assert.doesNotMatch(read(file), /transfer/i, file);
    }
    // The key itself is still typed and checked there.
    assert.match(
        read(`${SETTINGS}/settings-tmdb-section.component.html`),
        /formControlName="apiKey"/
    );
});

test("the PC's server has no route for it, and no request asks for it", () => {
    for (const file of [
        'apps/web-backend/src/app/storage/mount-server-storage.ts',
        'libs/services/src/lib/source-sync/source-api.ts',
        'libs/services/src/lib/settings-storage.ts',
        'libs/shared/interfaces/src/lib/source-sync.interface.ts',
    ]) {
        assert.doesNotMatch(
            read(file),
            /tmdb-?transfer|TransferredTmdb/i,
            file
        );
    }
});

test('its files left', () => {
    for (const file of [
        `${SETTINGS}/settings-tmdb-transfer-dialog.component.ts`,
        `${SETTINGS}/settings-tmdb-transfer-storage.ts`,
        'apps/web-backend/src/app/tmdb-transfer/tmdb-transfer-router.ts',
    ]) {
        assert.equal(existsSync(path.join(root, file)), false, file);
    }
});

test('its texts left the translations', () => {
    for (const language of ['en', 'fr']) {
        const { SETTINGS: texts } = JSON.parse(
            read(`apps/web/src/assets/i18n/${language}.json`)
        );
        assert.equal(texts.TMDB_TRANSFER, undefined, language);
    }
});

test('the key still reaches the phone through its PC', () => {
    assert.match(
        read('apps/electron-backend/src/app/services/hosted-tmdb-key.ts'),
        /postMessage\(\{ tmdbKey: key \}\)/
    );
    assert.match(
        read('apps/web-backend/src/app/tmdb-proxy/tmdb-proxy-router.ts'),
        /options\.tmdbKey\(\)/
    );
});
