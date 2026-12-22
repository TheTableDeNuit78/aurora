// Aurora has no Ctrl/Cmd+R shortcut (Hugo, 18 Dec 2026 at 23:19: "Moi, c'est les fonctions qui me servent pas.: […]
// CTRL R."; his go at 23:29: "supprime les trucs que jai demande seulement"). The keys opened the history, whose tab
// stays. They must not come back, and must not fall to Electron's native reload either: it would reload the renderer
// and cut playback (F5 is the app's own reload, choice C60).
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
// A file that leaves with a later removal takes its shortcut with it.
const readIfThere = (file) =>
    existsSync(path.join(root, file)) ? read(file) : '';

test('no shortcut is matched on Ctrl/Cmd+R', () => {
    const shortcuts = read(
        'libs/portal/shared/util/src/lib/keyboard-shortcuts.ts'
    );
    assert.doesNotMatch(shortcuts, /['"]r['"]|['"]KeyR['"]/i);
});

test('the app component takes no R key from the page', () => {
    const app = read('apps/web/src/app/app.component.ts');
    assert.doesNotMatch(app, /\.key(\.toLowerCase\(\))?\s*===?\s*['"]r['"]/i);
    assert.doesNotMatch(app, /openGlobalRecent/);
});

test('the shell action that opened the history left: its tab is the way in', () => {
    for (const file of [
        'libs/workspace/shell/util/src/lib/workspace-shell-actions.ts',
        'apps/web/src/app/services/workspace-shell-actions.service.ts',
    ]) {
        assert.doesNotMatch(read(file), /openGlobalRecent/, file);
    }
});

test('its label left the translations', () => {
    for (const language of ['en', 'fr']) {
        const texts = JSON.parse(
            read(`apps/web/src/assets/i18n/${language}.json`)
        );
        const items = texts.WORKSPACE?.SHORTCUTS?.ITEMS ?? {};
        assert.equal('OPEN_RECENTLY_VIEWED' in items, false, language);
    }
});

test('the keys do not fall to a native reload', () => {
    const menu = read(
        'apps/electron-backend/src/app/services/application-menu.ts'
    );
    assert.doesNotMatch(menu, /role:\s*['"](reload|forceReload)['"]/i);
});

test('the shortcuts doc lists no Ctrl/Cmd+R', () => {
    assert.doesNotMatch(
        readIfThere('docs/keyboard-shortcuts.md'),
        /Ctrl\/Cmd\+R\b/
    );
});
