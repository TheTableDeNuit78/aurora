// IPTVnator's « Sources » screen left the app (C577 B ; Hugo, 19 Dec 2026 at 01:13: « Écran de source, faut le supprimer.
// On n'a pas besoin. »): its column of type and status filters and its counted title. « Comptes » shows the account's
// poster, and « Playlists M3U » while there is none. Playlists, accounts and their deletion stay where they were.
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
const SHELL = 'libs/workspace/shell/feature/src/lib';

test('its filters column left, and the shell opens none beside the page', () => {
    assert.equal(
        existsSync(
            path.join(
                root,
                SHELL,
                'workspace-sources-filters-panel/workspace-sources-filters-panel.component.ts'
            )
        ),
        false
    );
    const COLUMN = `${SHELL}/workspace-shell/components/workspace-shell-context-sidebar/workspace-shell-context-sidebar.component`;
    for (const extension of ['html', 'ts', 'scss']) {
        assert.doesNotMatch(
            read(`${COLUMN}.${extension}`),
            /sources/i,
            extension
        );
    }
    assert.match(
        read(
            'libs/workspace/shell/util/src/lib/navigation/workspace-shell-route.utils.ts'
        ),
        /WorkspaceShellContextPanel = 'none' \| 'category';/
    );
});

test('the card is the only look of a playlist', () => {
    const ROW = 'libs/playlist/shared/ui/src/lib/source-row';
    for (const gone of [
        'source-tile.component.ts',
        'source-tile.component.scss',
        'source-row.card.scss',
    ]) {
        assert.equal(existsSync(path.join(root, ROW, gone)), false, gone);
    }
    assert.doesNotMatch(read(`${ROW}/source-row.component.ts`), /\blook\b/);
    const styles = read(`${ROW}/source-row.component.scss`);
    assert.doesNotMatch(styles, /source-row--card/);
    // The buttons never hide until a hover, and a disabled one stays dimmed
    // by the shared ghost button, as the old `.btn:disabled`.
    assert.deepEqual(styles.match(/opacity: [\d.]+/g), ['opacity: 0']);
    assert.match(styles, /\.cdk-drag-placeholder \{\s+opacity: 0;/);
});

test('its texts left the translations', () => {
    for (const language of ['en', 'fr']) {
        const { SOURCES, SHELL: shell } = JSON.parse(
            read(`apps/web/src/assets/i18n/${language}.json`)
        ).WORKSPACE;
        for (const key of ['ALL_PLAYLISTS', 'STATUS', 'RESET_FILTERS']) {
            assert.equal(SOURCES[key], undefined, `${language} ${key}`);
        }
        assert.equal(shell.CONTEXT_DRAWER_FILTERS_TOGGLE, undefined, language);
        for (const key of ['TYPE_M3U_FILE', 'ADDED']) {
            assert.equal(SOURCES.ROW[key], undefined, `${language} ${key}`);
        }
    }
});

test('the page still offers what is its own', () => {
    const page = read(
        `${SHELL}/workspace-sources/workspace-sources.component.html`
    );
    for (const kept of [
        /<app-account-poster/,
        /<app-recent-playlists/,
        /class="sources-action cleanup-trigger"/,
        /class="sources-action sort-trigger"/,
        /data-test-id="m3u-add-card"/,
    ]) {
        assert.match(page, kept);
    }
});
