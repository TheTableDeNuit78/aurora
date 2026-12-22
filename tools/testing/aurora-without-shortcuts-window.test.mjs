// Aurora shows no list of its keyboard shortcuts and offers no choice of keys (Hugo, 18 Dec 2026 at 23:19: "Moi, c'est
// les fonctions qui me servent pas.: La fenêtre raccourci clavier. ou en même temps choisir mes touches."; his go at
// 23:29: "supprime les trucs que jai demande seulement"). The window « ? » and « ⋯ » opened, the sheet « Tes touches »
// above it and the setting that kept the keys left. The shortcuts themselves stay: the player's keys, Back, F11, F5.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
);
const read = (file) => readFileSync(path.join(root, file), 'utf8');
const SHELL = 'libs/workspace/shell/feature/src/lib';
const PORTAL = 'libs/portal/shared/util/src/lib';

test('neither the window nor the sheet is left beside the keyboard service', () => {
    assert.deepEqual(
        readdirSync(
            path.join(root, SHELL, 'workspace-keyboard-shortcuts')
        ).sort(),
        [
            'workspace-keyboard-shortcuts.service.spec.ts',
            'workspace-keyboard-shortcuts.service.ts',
        ]
    );
    for (const file of [
        'keyboard-shortcut-bindings.ts',
        'keyboard-shortcut-definitions.ts',
    ]) {
        assert.equal(existsSync(path.join(root, PORTAL, file)), false, file);
    }
});

test('the keyboard service opens nothing', () => {
    const service = read(
        `${SHELL}/workspace-keyboard-shortcuts/workspace-keyboard-shortcuts.service.ts`
    );
    assert.doesNotMatch(service, /MatDialog|dialog\.open|['"]\?['"]/);
    // What it listens for stays.
    assert.match(service, /isWorkspaceBackShortcut/);
    assert.match(service, /F11/);
});

test('« ⋯ » holds links only, and no entry asks for the shortcuts', () => {
    const rail = `${SHELL}/workspace-shell/components/workspace-shell-rail/workspace-shell-rail.component`;
    const template = read(`${rail}.html`);
    const panel = template.slice(
        template.indexOf('id="rail-more-panel"'),
        template.indexOf('data-test-id="bar-favorites"')
    );
    assert.match(panel, /rail-more-link/);
    assert.doesNotMatch(panel, /<button|SHORTCUTS/);
    assert.doesNotMatch(read(`${rail}.ts`), /shortcutsRequested/);
});

test("the player's keys are fixed, and no setting keeps others", () => {
    assert.match(read(`${PORTAL}/player-keys.ts`), /'play-pause'/);
    for (const file of [
        'libs/shared/interfaces/src/lib/settings.interface.ts',
        'libs/services/src/lib/settings-store.defaults.ts',
        'libs/services/src/lib/playlist-backup-settings.ts',
        'libs/ui/playback/src/lib/player-controls/controls-shortcuts.ts',
        `${PORTAL}/player-keys.ts`,
    ]) {
        assert.doesNotMatch(
            read(file),
            /playerKeyBindings|PlayerKeyBindings/,
            file
        );
    }
});

test('its texts left the translations: only the key names the guide shows stay', () => {
    for (const language of ['en', 'fr']) {
        const { SHORTCUTS } = JSON.parse(
            read(`apps/web/src/assets/i18n/${language}.json`)
        ).WORKSPACE;
        assert.deepEqual(Object.keys(SHORTCUTS), ['KEY_NAMES'], language);
    }
});

test('the shortcuts doc names no in-app list', () => {
    assert.doesNotMatch(
        read('docs/keyboard-shortcuts.md'),
        /in-app shortcuts list|Shift\+\//
    );
});
