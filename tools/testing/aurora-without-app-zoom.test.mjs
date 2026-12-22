// Aurora has no zoom of its own (Hugo, 18 Dec 2026 at 23:19: "Moi, c'est les fonctions qui me servent pas. […] le zoom de
// l'app."; his go at 23:29: "supprime les trucs que jai demande seulement"). Ctrl and +, − or 0 do nothing, no level is
// kept, and the application menu, which Windows never shows, holds no zoom role: each brings its own keys.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
);
const read = (file) => readFileSync(path.join(root, file), 'utf8');
const sources = execFileSync(
    'git',
    [
        '-C',
        root,
        'ls-files',
        '-co',
        '--exclude-standard',
        'apps/electron-backend/src',
        'apps/web/src',
        'libs',
    ],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
)
    .split('\n')
    .filter(
        (file) =>
            file.endsWith('.ts') &&
            !file.endsWith('.spec.ts') &&
            existsSync(path.join(root, file))
    );

// The level an Aurora of before kept is named once, to be deleted at the start.
const RETIRED = 'apps/electron-backend/src/app/services/retired-store-keys.ts';

test('no source reads, sets or keeps a zoom level', () => {
    assert.ok(sources.length > 500, `${sources.length} files`);
    const zooming =
        /[gs]etZoom(?:Level|Factor)|adjustZoomLevel|ZOOM_LEVEL\b(?!S)|ZoomShortcut|zoom-level/;
    assert.deepEqual(
        sources.filter((file) => file !== RETIRED && zooming.test(read(file))),
        []
    );
    assert.match(read(RETIRED), /'ZOOM_LEVEL'/);
});

test('the application menu holds no zoom role, and no text names one', () => {
    assert.doesNotMatch(
        read('apps/electron-backend/src/app/services/application-menu.ts'),
        /zoomIn|zoomOut|resetZoom/
    );
    for (const language of ['en', 'fr']) {
        const { APP_MENU } = JSON.parse(
            read(`apps/web/src/assets/i18n/${language}.json`)
        );
        for (const key of ['RESET_ZOOM', 'ZOOM_IN', 'ZOOM_OUT']) {
            assert.equal(key in APP_MENU, false, `${language} ${key}`);
        }
    }
});

test('the preload opens no zoom sub-entrypoint', () => {
    assert.doesNotMatch(
        read('tsconfig.base.json'),
        /shared\/interfaces\/zoom-level/
    );
});
