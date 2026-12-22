import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/*
 * C570 (Hugo, 18 Dec 2026 at 02:09: « tous les écrans morts d'IPTV, le code
 * mort, on supprime. Vous avez l'autorisation, si c'est un code mort, une
 * fonction morte, un écran mort qui ne sert à rien pour nous, vous le
 * supprimez. ») — IPTVnator's browser « server mode » (unplugged by its
 * #2013: nothing started it), its sign-in page, its migration dialog, the
 * Stalker account-info service of the removed dialog, their texts and the
 * web app's unused TMDB logo are gone. None of them comes back.
 *
 * 3R-CODE-MORT-MODE-SERVEUR-BRANCHES-F5 (same words): what only showed that
 * mode's state, never started any more — the workspace's access guard, the
 * shell's server banner, the bar's server round (and its « lock » icon), the
 * warning of « Tout supprimer », and the last of their texts; then its state
 * itself, its stored token, and the capability the settings asked it for.
 *
 * 3R-C572A-PC-CLIENT-AUTRE-SERVEUR-F4 (Hugo, 18 Dec 2026 at 13:47: « 572A. »):
 * the PC no longer links to another computer's server. Its saved address, its
 * transport, and its SQLite copies of the shared activity, favorites and
 * history are gone; the phone keeps its own, in IndexedDB.
 */
// The web tests run as ES modules (no __dirname): from the workspace root, as
// Nx runs them, or from apps/web — as french-tu.spec.ts finds them.
const roots = [process.cwd(), resolve(process.cwd(), '../..')];
const root =
    roots.find((candidate) =>
        existsSync(join(candidate, 'tsconfig.base.json'))
    ) ?? roots[0];

const REMOVED_FILES = [
    'apps/web/src/app/server-storage/server-sign-in.component.ts',
    'apps/web/src/app/server-storage/server-instance-probe.ts',
    'apps/web/src/app/server-storage/server-storage-start.ts',
    'apps/web/src/app/server-storage/server-storage.providers.ts',
    'apps/web/src/app/server-storage/server-migration-dialog.component.ts',
    'apps/web/src/app/server-storage/server-migration-prompt.service.ts',
    'apps/web/src/app/server-storage/server-access.guard.ts',
    'libs/workspace/shell/feature/src/lib/workspace-shell/components/workspace-shell-server-banner',
    'apps/web/src/assets/images/tmdb-logo.svg',
    'libs/services/src/lib/server-storage',
    'libs/services/src/lib/server-slow-start.ts',
    'libs/services/src/lib/server-storage-status.service.ts',
    'libs/services/src/lib/server-access-token.ts',
    'libs/portal/stalker/data-access/src/lib/stalker-account-info.service.ts',
    'apps/electron-backend/src/app/events/source-server-transport.ts',
    'apps/electron-backend/src/app/events/source-sync.events.ts',
    'apps/electron-backend/src/app/services/source-server-config.ts',
    'apps/electron-backend/src/app/database/operations/activity-local.operations.ts',
    'apps/electron-backend/src/app/database/operations/favorites-local.operations.ts',
    'apps/electron-backend/src/app/database/operations/history-local.operations.ts',
    'apps/electron-backend/src/app/database/operations/standalone-sources.operations.ts',
    'libs/services/src/lib/activity-sync/electron-activity-local.ts',
    'libs/services/src/lib/favorites-sync/electron-favorites-local.ts',
    'libs/shared/database/src/lib/activity-sync/activity-sqlite-local.ts',
    'libs/shared/database/src/lib/favorites-sync/favorites-sqlite-local.ts',
];

/** Names that only the removed code declared or called. */
const REMOVED_NAMES = [
    'ServerSignInComponent',
    'serverSignInGuard',
    'provideServerStorage',
    'probeServerInstance',
    'resolveServerStorageStart',
    'ServerMigrationPrompt',
    'ServerMigrationDialogComponent',
    'ServerStorageSession',
    'SERVER_STORAGE_CONFIG',
    'ServerAccessTokenInterceptor',
    '@iptvnator/services/server-storage',
    'StalkerAccountInfoService',
    'refreshAccountProfile',
    'markSlowStart',
    'takeSlowStart',
    'serverAccessGuard',
    'WorkspaceShellServerBannerComponent',
    'app-workspace-shell-server-banner',
    'rail-server-status',
    'delete-all-server-warning',
    'ServerStorageStatusService',
    'SERVER_SIGN_IN_PATH',
    'readServerAccessToken',
    'writeServerAccessToken',
    'clearServerAccessToken',
    'isServerAccessChallenge',
    'supportsServerStorage',
    'useServerStore',
    "'server-storage'",
    'ElectronActivityLocalStore',
    'ElectronFavoriteLocalStore',
    'SqliteActivityLocalStore',
    'SqliteFavoriteLocalStore',
    'SqliteHistoryLocalStore',
    'activityLocalRequest',
    'favoritesLocalRequest',
    'historyLocalRequest',
    'sourceSyncConfigure',
    'sourceSyncDisconnect',
    'sourceSyncLocalSources',
    'supportsActivityStorage',
    'supportsFavoritesStorage',
    'supportsHistoryStorage',
    'supportsPortableFavorites',
    'supportsPortableHistory',
];

const REMOVED_KEYS = [
    'SERVER_STORAGE',
    ...[
        'WRITE_FAILED',
        'TOO_LARGE',
        'MIGRATION_TITLE',
        'MIGRATION_DESCRIPTION',
        'MIGRATION_LATER_HINT',
        'MIGRATION_NOT_NOW',
        'MIGRATION_MOVE',
        'MIGRATION_DONE',
        'MIGRATION_FAILED',
        'MIGRATION_RELOAD',
        'SIGN_IN_TITLE',
        'SIGN_IN_DESCRIPTION',
        'SIGN_IN_TOKEN_LABEL',
        'SIGN_IN_HINT',
        'SIGN_IN_REJECTED',
        'SIGN_IN_UNREACHABLE',
        'SIGN_IN_STORAGE',
        'SIGN_IN_CONTINUE',
    ].map((key) => `SERVER_STORAGE.${key}`),
    ...[
        'SERVER_DESCRIPTION',
        'SERVER_CONNECTION',
        'SERVER_CONNECTION_DESCRIPTION',
        'SERVER_CONNECTED',
        'SERVER_OFFLINE',
        'SERVER_STORAGE',
        'SERVER_STORAGE_DESCRIPTION',
        'SERVER_STORAGE_SUMMARY',
        'SERVER_EXPORT_BACKUP',
        'SERVER_IMPORT_BROWSER',
        'SERVER_IMPORT_BROWSER_DESCRIPTION',
        'SERVER_IMPORT_BROWSER_COUNT',
        'SERVER_ACCESS',
        'SERVER_ACCESS_DESCRIPTION',
        'SERVER_ACCESS_OPEN',
        'SERVER_ACCESS_TOKEN',
        'SERVER_SIGN_OUT',
    ].map((key) => `SETTINGS.${key}`),
];

const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'out-tsc', '.angular']);

function sourceFiles(directory: string, found: string[] = []): string[] {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (SKIPPED_DIRS.has(entry.name)) continue;
        const path = join(directory, entry.name);
        if (entry.isDirectory()) sourceFiles(path, found);
        else if (/\.(ts|html)$/.test(entry.name)) found.push(path);
    }
    return found;
}

function valueAt(texts: unknown, dotted: string): unknown {
    return dotted
        .split('.')
        .reduce<unknown>(
            (node, part) =>
                node && typeof node === 'object'
                    ? (node as Record<string, unknown>)[part]
                    : undefined,
            texts
        );
}

describe('C570, C572 A: the removed server mode, account-info service and PC link', () => {
    it('keeps every removed file gone', () => {
        const back = REMOVED_FILES.filter((file) =>
            existsSync(join(root, file))
        );
        expect(back).toEqual([]);
    });

    it('drops the server-storage alias from the workspace paths', () => {
        const paths = JSON.parse(
            readFileSync(join(root, 'tsconfig.base.json'), 'utf8')
        ).compilerOptions.paths as Record<string, unknown>;
        expect(Object.keys(paths)).not.toContain(
            '@iptvnator/services/server-storage'
        );
    });

    it('leaves none of their texts in either language', () => {
        for (const language of ['fr', 'en']) {
            const texts = JSON.parse(
                readFileSync(
                    join(root, `apps/web/src/assets/i18n/${language}.json`),
                    'utf8'
                )
            );
            const back = REMOVED_KEYS.filter(
                (key) => valueAt(texts, key) !== undefined
            );
            expect({ language, back }).toEqual({ language, back: [] });
        }
    });

    it('names none of them in the web app or the libraries', () => {
        const self = join(
            root,
            'apps/web/src/app/removed-server-storage.spec.ts'
        );
        const files = [
            ...sourceFiles(join(root, 'apps/web/src')),
            ...sourceFiles(join(root, 'libs')),
        ].filter((file) => file !== self);
        expect(files.length).toBeGreaterThan(1000);

        // A word-like name as a whole word; the alias (« @… ») as written.
        const mentions = (text: string, name: string) =>
            /^\w.*\w$/.test(name)
                ? new RegExp(`\\b${name}\\b`).test(text)
                : text.includes(name);
        const back: string[] = [];
        for (const file of files) {
            const text = readFileSync(file, 'utf8');
            for (const name of REMOVED_NAMES) {
                if (mentions(text, name))
                    back.push(`${file.slice(root.length + 1)}: ${name}`);
            }
        }
        expect(back).toEqual([]);
    });
});
