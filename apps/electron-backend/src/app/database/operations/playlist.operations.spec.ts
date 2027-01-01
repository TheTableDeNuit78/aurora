import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
    getAppPlaylistFavoriteChannels,
    getAppPlaylistMetas,
    getPlaylist,
    parseAppPlaylist,
} from './playlist.operations';
import type { AppDatabase } from '../database.types';

function createPlaylistFavoriteChannelsDbMock(row: unknown | null) {
    const limit = jest.fn().mockResolvedValue(row ? [row] : []);
    const where = jest.fn().mockReturnValue({ limit });
    const from = jest.fn().mockReturnValue({ where });
    const select = jest.fn().mockReturnValue({ from });

    return {
        db: {
            select,
        } as unknown as AppDatabase,
        from,
        limit,
        select,
        where,
    };
}

/**
 * Runs `updatePlaylist` against Electron's native SQLite on the real
 * `playlists` and `downloads` tables (create + column migrations), the way the
 * database worker executes it; the scenario prints one JSON document.
 */
function runPlaylistUpdateScenario(scenario: string): unknown {
    const operationsUrl = pathToFileURL(
        resolve(__dirname, 'playlist.operations.ts')
    ).href;
    const timezoneOperationsUrl = pathToFileURL(
        resolve(__dirname, 'playlist-server-timezone.operations.ts')
    ).href;
    const connectionUrl = pathToFileURL(
        resolve(process.cwd(), 'libs/shared/database/src/lib/connection.ts')
    ).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { getAppPlaylist, getAppPlaylistMetas, updatePlaylist, upsertAppPlaylist, upsertAppPlaylists } = await import(${JSON.stringify(operationsUrl)});
        const { setPlaylistServerTimezone } = await import(${JSON.stringify(timezoneOperationsUrl)});
        const { __databaseConnectionTestHooks } = await import(${JSON.stringify(connectionUrl)});
        const sqlite = new Database(':memory:');
        const statements = [
            ...__databaseConnectionTestHooks.createTableStatements,
            ...__databaseConnectionTestHooks.columnMigrationStatements,
        ].filter((statement) => /TABLE IF NOT EXISTS (playlists|downloads|app_state)\\b|ALTER TABLE (playlists|downloads)\\b/.test(statement));
        for (const statement of statements) {
            try { sqlite.exec(statement); } catch { /* column already in the base table */ }
        }
        const db = drizzle(sqlite, { schema });
        ${scenario}
        sqlite.close();
    `;
    return JSON.parse(
        execFileSync(
            createRequire(__filename)('electron'),
            ['--import', 'tsx', '--eval', script],
            {
                cwd: process.cwd(),
                encoding: 'utf8',
                env: {
                    ...process.env,
                    ELECTRON_RUN_AS_NODE: '1',
                    TSX_TSCONFIG_PATH: resolve(
                        process.cwd(),
                        'tsconfig.base.json'
                    ),
                },
            }
        )
    );
}

interface PlaylistDeleteSnapshot {
    readonly account: number;
    readonly categories: number;
    readonly content: number;
    readonly favorites: number;
    readonly detachedFavorites: number;
    /** The xtream ids of the live history rows, sorted. */
    readonly history: readonly number[];
    readonly positions: number;
    /** The native history journal's identities, sorted; null without one. */
    readonly journal: readonly string[] | null;
}

interface PlaylistDeleteRun {
    readonly outcome: 'completed' | 'stopped';
    readonly progress: readonly {
        readonly phase: string;
        readonly current: number;
        readonly total: number;
    }[];
    /** Right after the delete returned or stopped. */
    readonly stopped: PlaylistDeleteSnapshot;
    readonly appStateBefore: number;
    readonly appState: number;
    /** The replay after Préparer; null when there was no account left. */
    readonly replayed: number | null;
    /** After Préparer (the same as `stopped` when it did not run). */
    readonly prepared: PlaylistDeleteSnapshot;
    readonly other: PlaylistDeleteSnapshot;
    readonly allContent: number;
}

type PlaylistDeleteScenarios = Record<
    'midContent' | 'afterCatalog' | 'afterAccountRow' | 'complete',
    PlaylistDeleteRun
> & {
    readonly downloaded: {
        /** Of a downloaded film, then of one that is not. */
        readonly left: readonly (number | null)[];
        readonly watched: readonly boolean[];
        readonly places: readonly unknown[];
        readonly accounts: readonly string[];
        /** The account written again, before the file's positions come. */
        readonly back: readonly unknown[];
        /** What leaves for the backup then: type, id, its own date (ms). */
        readonly backMarks: readonly unknown[];
        /** After the file's positions, then after the same file once more. */
        readonly restored: readonly unknown[];
        readonly again: readonly unknown[];
        /** The dates of the first, the last watched first. */
        readonly restoredDates: readonly unknown[];
        /** Of a film whose account another device deleted. */
        readonly elsewhere: number | null;
        /** Once every account is gone. */
        readonly kept: number;
    };
};

/**
 * Runs `deletePlaylist` against Electron's native SQLite with every table
 * and the connection's foreign keys on (`connection.ts` sets them: the
 * content cascade is what C184 is about), the way the database worker runs
 * it, with two content rows per transaction so each category is one group.
 * Four fresh databases: a stop mid-content, a stop after the catalogue, a
 * stop once the account row is gone, and a complete delete; a fifth has
 * downloads, watched once their account is gone. A stopped
 * account then goes through what Préparer does since R5: the missing rows
 * written back, the favorites relinked when the type completes, the kept
 * history replayed. One JSON document.
 */
function runPlaylistDeleteScenarios(): PlaylistDeleteScenarios {
    const moduleUrl = (file: string) =>
        JSON.stringify(pathToFileURL(resolve(__dirname, file)).href);
    // By file: a script run with --eval does not see what an index re-exports.
    const databaseUrl = (file: string) =>
        JSON.stringify(
            pathToFileURL(
                resolve(process.cwd(), 'libs/shared/database/src/lib', file)
            ).href
        );
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${databaseUrl('connection.ts')});
        const { BACKUP_KEY_SEPARATOR, ensureBackupOutbox, readBackupMarks } = await import(${databaseUrl('backup-outbox.ts')});
        const { applyBackupItems } = await import(${databaseUrl('backup-restore-items.ts')});
        const { deleteAllPlaylists, deletePlaylist, upsertAppPlaylist } = await import(${moduleUrl('playlist.operations.ts')});
        const { getAllPlaybackPositions, getPlaybackPosition, replaceAllPlaybackPositions, savePlaybackPosition } = await import(${moduleUrl('playback-position.operations.ts')});
        const { readHistoryRecovery, replayRecoveredHistory } = await import(${moduleUrl('xtream-history-recovery.ts')});
        const { reconcileCompletedFavoriteCatalog } = await import(${moduleUrl('favorite-catalog.ts')});
        // [category, watched film, favorite film]: three categories for the
        // deleted account, one for a neighbour that must never change.
        const ACCOUNTS = { p: [[1, 101, 102], [2, 201, 202], [3, 301, 302]], other: [[9, 901, 902]] };
        const open = () => {
            const sqlite = new Database(':memory:');
            sqlite.pragma('foreign_keys = ON');
            for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
                try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
            }
            const db = drizzle(sqlite, { schema });
            const count = (query, ...params) => sqlite.prepare(query).get(...params).n;
            const contentId = (account, xtreamId) => sqlite.prepare(
                'SELECT content.id AS id FROM content JOIN categories ON categories.id = content.category_id WHERE categories.playlist_id = ? AND content.xtream_id = ?'
            ).get(account, xtreamId).id;
            // What an update in place writes: the missing categories and titles.
            const fillCatalog = (account) => {
                for (const [category, ...films] of ACCOUNTS[account]) {
                    sqlite.prepare("INSERT OR IGNORE INTO categories (playlist_id, name, type, xtream_id) VALUES (?, ?, 'movies', ?)").run(account, 'Category ' + category, category);
                    for (const xtreamId of films)
                        sqlite.prepare("INSERT OR IGNORE INTO content (category_id, title, xtream_id, type) VALUES ((SELECT id FROM categories WHERE playlist_id = ? AND type = 'movies' AND xtream_id = ?), ?, ?, 'movie')").run(account, category, 'Film ' + xtreamId, xtreamId);
                }
            };
            for (const account of Object.keys(ACCOUNTS)) {
                sqlite.prepare("INSERT INTO playlists (id, name, serverUrl, type, payload) VALUES (?, ?, 'http://panel.example', 'xtream', '{}')").run(account, account);
                fillCatalog(account);
                for (const [, watched, favorite] of ACCOUNTS[account]) {
                    sqlite.prepare('INSERT INTO recently_viewed (content_id, playlist_id) VALUES (?, ?)').run(contentId(account, watched), account);
                    sqlite.prepare("INSERT INTO favorites (content_id, playlist_id, xtream_id, type, title) VALUES (?, ?, ?, 'movie', ?)").run(contentId(account, favorite), account, favorite, 'Film ' + favorite);
                    sqlite.prepare("INSERT INTO playback_positions (playlist_id, content_xtream_id, content_type, position_seconds, duration_seconds) VALUES (?, ?, 'vod', 1200, 7200)").run(account, watched);
                }
            }
            const snapshot = (account) => ({
                account: count('SELECT count(*) AS n FROM playlists WHERE id = ?', account),
                categories: count('SELECT count(*) AS n FROM categories WHERE playlist_id = ?', account),
                content: count('SELECT count(*) AS n FROM content JOIN categories ON categories.id = content.category_id WHERE categories.playlist_id = ?', account),
                favorites: count('SELECT count(*) AS n FROM favorites WHERE playlist_id = ?', account),
                detachedFavorites: count('SELECT count(*) AS n FROM favorites WHERE playlist_id = ? AND content_id IS NULL', account),
                history: sqlite.prepare('SELECT content.xtream_id AS id FROM recently_viewed JOIN content ON content.id = recently_viewed.content_id WHERE recently_viewed.playlist_id = ? ORDER BY content.xtream_id').all(account).map((row) => row.id),
                positions: count('SELECT count(*) AS n FROM playback_positions WHERE playlist_id = ?', account),
                journal: readHistoryRecovery(db, account)?.recentlyViewed.map((row) => row.contentType + ':' + row.xtreamId).sort() ?? null,
            });
            return { sqlite, db, count, fillCatalog, snapshot };
        };
        // Records every progress report; once the named phase has reported,
        // the next checkpoint stops the way « Arrêter la suppression » does
        // (null: never).
        const runDelete = async (db, stopAfterPhase) => {
            const progress = [];
            let stopping = false;
            const control = {
                checkpoint: () => {
                    if (!stopping) return;
                    const error = new Error('stopped');
                    error.name = 'AbortError';
                    throw error;
                },
                onProgress: (event) => {
                    progress.push({ phase: event.phase, current: event.current, total: event.total });
                    if (event.phase === stopAfterPhase) stopping = true;
                },
            };
            try {
                await deletePlaylist(db, 'p', control);
                return { outcome: 'completed', progress };
            } catch (error) {
                if (error?.name !== 'AbortError') throw error;
                return { outcome: 'stopped', progress };
            }
        };
        const prepare = async ({ db, fillCatalog }) => {
            fillCatalog('p');
            await reconcileCompletedFavoriteCatalog(db, 'xtream-import-status:p:movie', 'completed');
            return replayRecoveredHistory(db, 'p');
        };
        const results = {};
        for (const [name, stopAfterPhase] of [
            ['midContent', 'deleting-content'],
            ['afterCatalog', 'deleting-categories'],
            ['afterAccountRow', 'deleting-playlist'],
            ['complete', null],
        ]) {
            const base = open();
            const appStateBefore = base.count('SELECT count(*) AS n FROM app_state');
            const run = await runDelete(base.db, stopAfterPhase);
            const stopped = base.snapshot('p');
            const appState = base.count('SELECT count(*) AS n FROM app_state');
            const replayed = run.outcome === 'stopped' && stopped.account === 1 ? await prepare(base) : null;
            results[name] = {
                ...run,
                stopped,
                appStateBefore,
                appState,
                replayed,
                prepared: base.snapshot('p'),
                other: base.snapshot('other'),
                allContent: base.count('SELECT count(*) AS n FROM content'),
            };
            base.sqlite.close();
        }
        const { sqlite, db, count } = open();
        const download = sqlite.prepare("INSERT INTO downloads (playlist_id, xtream_id, content_type, series_xtream_id, season_number, episode_number, title, url, status) VALUES (?, ?, ?, ?, ?, ?, 'Title', 'http://panel.example/file', 'completed')");
        for (const [account, film] of [['p', 101], ['p', 201], ['other', 901]]) download.run(account, film, 'vod', null, null, null);
        // An episode of the same number as a film: each has its own place.
        download.run('p', 101, 'episode', 7, 1, 3);
        sqlite.exec("INSERT INTO playback_positions (playlist_id, content_xtream_id, content_type, series_xtream_id, season_number, episode_number, position_seconds) VALUES ('p', 101, 'episode', 7, 1, 3, 300)");
        const watch = async (contentXtreamId) => (await savePlaybackPosition(db, 'p', { contentXtreamId, contentType: 'vod', positionSeconds: 1500, durationSeconds: 7200 })).success;
        const placeOf = async (film) => (await getPlaybackPosition(db, 'p', film, 'vod'))?.positionSeconds ?? null;
        await deletePlaylist(db, 'p');
        const left = [await placeOf(101), await placeOf(301)];
        const watched = [await watch(201), await watch(301)];
        const places = (await getAllPlaybackPositions(db, 'p'))
            .map((row) => [row.contentType, row.contentXtreamId, row.positionSeconds, row.durationSeconds, row.seriesXtreamId, row.seasonNumber, row.episodeNumber])
            .sort((a, b) => a[2] - b[2]);
        const accounts = sqlite.prepare('SELECT id FROM playlists').all().map((row) => row.id);
        // A backup file brings it back: written before it left for one film
        // and the episode (which it does not date), after for the other film.
        ensureBackupOutbox(sqlite);
        const watchedOn = sqlite.prepare("UPDATE app_state SET updated_at = ? WHERE key = (SELECT 'download-place:' || id FROM downloads WHERE playlist_id = 'p' AND content_type = ? AND xtream_id = ?)");
        watchedOn.run('2026-12-20 20:00:00', 'vod', 101);
        watchedOn.run('2026-12-20 21:00:00', 'vod', 201);
        watchedOn.run('2026-12-20 22:00:00', 'episode', 101);
        const file = [
            { contentXtreamId: 101, contentType: 'vod', positionSeconds: 600, durationSeconds: 7200, audioCodec: 'ac3', updatedAt: '2026-12-19 20:00:00' },
            { contentXtreamId: 201, contentType: 'vod', positionSeconds: 2400, durationSeconds: 7200, updatedAt: '2026-12-21T10:00:00.000Z' },
            { contentXtreamId: 101, contentType: 'episode', seriesXtreamId: 7, seasonNumber: 1, episodeNumber: 3, positionSeconds: 100 },
            { contentXtreamId: 301, contentType: 'vod', positionSeconds: 900, durationSeconds: 7200, updatedAt: '2026-12-18 20:00:00' },
        ];
        const positions = async () => (await getAllPlaybackPositions(db, 'p'))
            .map((row) => [row.contentType, row.contentXtreamId, row.positionSeconds, row.audioCodec])
            .sort((a, b) => a[1] - b[1] || a[2] - b[2]);
        await upsertAppPlaylist(db, { _id: 'p', title: 'p', serverUrl: 'http://panel.example', username: 'u', password: 'w' });
        const back = await positions();
        const backMarks = readBackupMarks(sqlite, 100)
            .filter((mark) => mark.kind === 'position' && mark.key.startsWith('p' + BACKUP_KEY_SEPARATOR))
            .map((mark) => [...mark.key.split(BACKUP_KEY_SEPARATOR).slice(1), new Date(mark.changedAt).toISOString()])
            .sort();
        await replaceAllPlaybackPositions(db, 'p', file);
        const restored = await positions();
        const restoredDates = (await getAllPlaybackPositions(db, 'p')).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).map((row) => [row.contentType, row.contentXtreamId, row.updatedAt]);
        // The account never left since: the same file replaces everything.
        await replaceAllPlaybackPositions(db, 'p', file);
        const again = await positions();
        // The read-back of the backup deletes that account's row itself.
        sqlite.exec("INSERT INTO playlists (id, name, serverUrl, type, payload) VALUES ('away', 'away', 'http://panel.example', 'xtream', '{}')");
        sqlite.exec("INSERT INTO playback_positions (playlist_id, content_xtream_id, content_type, position_seconds) VALUES ('away', 101, 'vod', 1800)");
        download.run('away', 101, 'vod', null, null, null);
        applyBackupItems(sqlite, [{ kind: 'account', key: 'away', at: Date.now() + 60000, deleted: true }]);
        const elsewhere = (await getPlaybackPosition(db, 'away', 101, 'vod'))?.positionSeconds ?? null;
        await deleteAllPlaylists(db);
        const kept = count("SELECT count(*) AS n FROM app_state WHERE key LIKE 'download-place:%'");
        results.downloaded = { left, watched, places, accounts, back, backMarks, restored, restoredDates, again, elsewhere, kept };
        sqlite.close();
        process.stdout.write(JSON.stringify(results));
    `;
    return JSON.parse(
        execFileSync(
            createRequire(__filename)('electron'),
            ['--import', 'tsx', '--eval', script],
            {
                cwd: process.cwd(),
                encoding: 'utf8',
                env: {
                    ...process.env,
                    ELECTRON_RUN_AS_NODE: '1',
                    IPTVNATOR_DB_WORKER_ROWS_PER_TRANSACTION: '2',
                    TSX_TSCONFIG_PATH: resolve(
                        process.cwd(),
                        'tsconfig.base.json'
                    ),
                },
            }
        )
    ) as PlaylistDeleteScenarios;
}

/** The phases in the order they reported, each once. */
function phasesOf(run: PlaylistDeleteRun): string[] {
    return run.progress
        .map((event) => event.phase)
        .filter((phase, index, all) => phase !== all[index - 1]);
}

describe('playlist.operations', () => {
    it('hydrates updateDate from lastUpdated when payload is stale', async () => {
        const parsed = parseAppPlaylist({
            id: 'playlist-1',
            name: 'Refresh Xtream Source',
            serverUrl: 'http://localhost:8080',
            username: 'demo',
            password: 'secret',
            dateCreated: '2026-04-03T08:00:00.000Z',
            lastUpdated: '2026-04-03T11:15:00.000Z',
            type: 'xtream',
            autoRefresh: false,
            count: 0,
            importDate: '2026-04-03T08:00:00.000Z',
            payload: JSON.stringify({
                _id: 'playlist-1',
                title: 'Refresh Xtream Source',
                count: 0,
                importDate: '2026-04-03T08:00:00.000Z',
                autoRefresh: false,
                serverUrl: 'http://localhost:8080',
                username: 'demo',
                password: 'secret',
            }),
        } as any);

        expect(parsed).toEqual(
            expect.objectContaining({
                _id: 'playlist-1',
                updateDate: new Date('2026-04-03T11:15:00.000Z').getTime(),
            })
        );
    });

    it('projects the persisted server timezone from the payload onto DB_GET_PLAYLIST rows', async () => {
        const row = {
            id: 'playlist-1',
            name: 'Xtream Source',
            serverUrl: 'http://localhost:8080',
            username: 'demo',
            password: 'secret',
            type: 'xtream',
            payload: JSON.stringify({
                _id: 'playlist-1',
                title: 'Xtream Source',
                serverTimezone: 'Europe/London',
            }),
        };
        const { db } = createPlaylistFavoriteChannelsDbMock(row);

        await expect(getPlaylist(db, 'playlist-1')).resolves.toEqual({
            ...row,
            serverTimezone: 'Europe/London',
        });
    });

    it('returns DB_GET_PLAYLIST rows untouched when the payload carries no server timezone', async () => {
        const row = {
            id: 'playlist-1',
            name: 'Xtream Source',
            type: 'xtream',
            payload: JSON.stringify({ _id: 'playlist-1', serverTimezone: ' ' }),
        };
        const { db } = createPlaylistFavoriteChannelsDbMock(row);

        await expect(getPlaylist(db, 'playlist-1')).resolves.toBe(row);
        await expect(
            getPlaylist(createPlaylistFavoriteChannelsDbMock(null).db, 'gone')
        ).resolves.toBeNull();
    });

    it('drops the persisted server timezone atomically when DB_UPDATE_PLAYLIST moves the source to another server', () => {
        // Runs the real UPDATE against Electron's SQLite: the invalidation is
        // one CASE/json_remove expression inside the statement, never a
        // read-modify-write that could hand a concurrent upsert's newer
        // payload back to the past.
        const rows = runPlaylistUpdateScenario(`
            const seed = (id, serverUrl, payload) => sqlite.prepare(
                'INSERT INTO playlists (id, name, serverUrl, type, payload) VALUES (?, ?, ?, ?, ?)'
            ).run(id, id, serverUrl, 'xtream', payload);
            seed('moved', 'http://old.example', JSON.stringify({ _id: 'moved', serverTimezone: 'Europe/London', favorites: ['1'] }));
            seed('renamed', 'http://old.example', JSON.stringify({ _id: 'renamed', serverTimezone: 'Europe/London' }));
            seed('no-clock', 'http://old.example', JSON.stringify({ _id: 'no-clock' }));
            seed('broken', 'http://old.example', 'not json');
            seed('null-url', null, JSON.stringify({ _id: 'null-url', serverTimezone: 'UTC' }));
            seed('untouched', 'http://old.example', JSON.stringify({ _id: 'untouched', serverTimezone: 'UTC' }));
            await updatePlaylist(db, 'moved', { name: 'Moved', serverUrl: 'http://new.example' });
            await updatePlaylist(db, 'renamed', { name: 'Renamed', serverUrl: 'http://old.example' });
            await updatePlaylist(db, 'no-clock', { serverUrl: 'http://new.example' });
            await updatePlaylist(db, 'broken', { serverUrl: 'http://new.example' });
            await updatePlaylist(db, 'null-url', { serverUrl: 'http://new.example' });
            await updatePlaylist(db, 'untouched', { name: 'Only renamed' });
            const rows = Object.fromEntries(
                sqlite.prepare('SELECT id, name, serverUrl, payload FROM playlists').all().map((row) => [row.id, row])
            );
            process.stdout.write(JSON.stringify(rows));
        `);

        expect(rows).toEqual({
            moved: {
                id: 'moved',
                name: 'Moved',
                serverUrl: 'http://new.example',
                payload: JSON.stringify({ _id: 'moved', favorites: ['1'] }),
            },
            renamed: {
                id: 'renamed',
                name: 'Renamed',
                serverUrl: 'http://old.example',
                payload: JSON.stringify({
                    _id: 'renamed',
                    serverTimezone: 'Europe/London',
                }),
            },
            'no-clock': {
                id: 'no-clock',
                name: 'no-clock',
                serverUrl: 'http://new.example',
                payload: JSON.stringify({ _id: 'no-clock' }),
            },
            broken: {
                id: 'broken',
                name: 'broken',
                serverUrl: 'http://new.example',
                payload: 'not json',
            },
            'null-url': {
                id: 'null-url',
                name: 'null-url',
                serverUrl: 'http://new.example',
                payload: JSON.stringify({ _id: 'null-url' }),
            },
            untouched: {
                id: 'untouched',
                name: 'Only renamed',
                serverUrl: 'http://old.example',
                payload: JSON.stringify({
                    _id: 'untouched',
                    serverTimezone: 'UTC',
                }),
            },
        });
    });

    it('records the learned panel timezone with one conditional UPDATE guarded by the row connection (issue #1562)', () => {
        const result = runPlaylistUpdateScenario(`
            const conn = { serverUrl: 'http://panel.example', username: 'u', password: 'p' };
            const seed = (id, serverUrl, payload) => sqlite.prepare(
                'INSERT INTO playlists (id, name, serverUrl, username, password, type, payload) VALUES (?, ?, ?, ?, ?, ?, ?)'
            ).run(id, id, serverUrl, 'u', 'p', 'xtream', payload);
            seed('fresh', conn.serverUrl, JSON.stringify({ _id: 'fresh', favorites: ['1'] }));
            seed('same', conn.serverUrl, JSON.stringify({ _id: 'same', serverTimezone: 'Europe/London' }));
            seed('moved', 'http://other.example', JSON.stringify({ _id: 'moved' }));
            seed('legacy', conn.serverUrl, null);
            seed('broken', conn.serverUrl, 'not json');
            const results = {
                fresh: await setPlaylistServerTimezone(db, 'fresh', conn, 'Europe/London'),
                same: await setPlaylistServerTimezone(db, 'same', conn, 'Europe/London'),
                moved: await setPlaylistServerTimezone(db, 'moved', conn, 'Europe/London'),
                legacy: await setPlaylistServerTimezone(db, 'legacy', conn, 'UTC+03:00'),
                broken: await setPlaylistServerTimezone(db, 'broken', conn, 'Europe/London'),
                missing: await setPlaylistServerTimezone(db, 'missing', conn, 'Europe/London'),
            };
            const rows = Object.fromEntries(
                sqlite.prepare('SELECT id, payload FROM playlists').all().map((row) => [row.id, row.payload])
            );
            process.stdout.write(JSON.stringify({ results, rows }));
        `) as {
            results: Record<string, { updated: boolean }>;
            rows: Record<string, string | null>;
        };

        expect(result.results).toEqual({
            fresh: { updated: true },
            same: { updated: false },
            moved: { updated: false },
            legacy: { updated: true },
            broken: { updated: false },
            missing: { updated: false },
        });
        expect(result.rows).toEqual({
            fresh: JSON.stringify({
                _id: 'fresh',
                favorites: ['1'],
                serverTimezone: 'Europe/London',
            }),
            same: JSON.stringify({
                _id: 'same',
                serverTimezone: 'Europe/London',
            }),
            moved: JSON.stringify({ _id: 'moved' }),
            legacy: JSON.stringify({ serverTimezone: 'UTC+03:00' }),
            broken: 'not json',
        });
    });

    it('keeps the stored panel timezone when a clockless full upsert lands after it on the same connection (issue #1562)', () => {
        const result = runPlaylistUpdateScenario(`
            const conn = { serverUrl: 'http://panel.example', username: 'u', password: 'p' };
            const stale = (id, extra = {}) => ({ _id: id, title: id, ...conn, type: 'xtream', favorites: ['1'], ...extra });
            for (const id of ['kept', 'moved', 'own-clock', 'batch']) {
                await upsertAppPlaylist(db, stale(id));
                await setPlaylistServerTimezone(db, id, conn, 'Europe/London');
            }
            // Snapshots read BEFORE the clock landed, written after it.
            await upsertAppPlaylist(db, stale('kept', { favorites: ['1', '2'] }));
            await upsertAppPlaylist(db, stale('moved', { serverUrl: 'http://other.example' }));
            await upsertAppPlaylist(db, stale('own-clock', { serverTimezone: 'UTC+03:00' }));
            await upsertAppPlaylists(db, [stale('batch', { favorites: ['9'] })]);
            const rows = Object.fromEntries(
                sqlite.prepare('SELECT id, serverUrl, favorites, payload FROM playlists').all()
                    .map((row) => [row.id, { serverUrl: row.serverUrl, favorites: JSON.parse(row.favorites), payload: JSON.parse(row.payload) }])
            );
            process.stdout.write(JSON.stringify(rows));
        `) as Record<
            string,
            {
                serverUrl: string;
                favorites: unknown;
                payload: Record<string, unknown>;
            }
        >;

        // The favourites live in their column, never in the payload
        // (3R-FIREBASE-M3U-FAVORI-RENVOIE-LISTE-F4): the write landed, the
        // clock stayed.
        expect(result['kept'].favorites).toEqual(['1', '2']);
        expect(result['kept'].payload).toEqual(
            expect.objectContaining({ serverTimezone: 'Europe/London' })
        );
        expect(result['kept'].payload).not.toHaveProperty('favorites');
        expect(result['batch'].favorites).toEqual(['9']);
        expect(result['batch'].payload).toEqual(
            expect.objectContaining({ serverTimezone: 'Europe/London' })
        );
        expect(result['own-clock'].payload.serverTimezone).toBe('UTC+03:00');
        expect(result['moved'].serverUrl).toBe('http://other.example');
        expect(result['moved'].payload).not.toHaveProperty('serverTimezone');
    });

    it('moves the addresses of an account with it, so that a failed download is asked again at the new one', () => {
        // DEFAUT-TELECHARGEMENTS-ANCIENNE-ADRESSE: Retry and Resume read the
        // address of the row, which kept the former server and password.
        const rows = runPlaylistUpdateScenario(`
            const account = (id) => sqlite.prepare(
                'INSERT INTO playlists (id, name, type, serverUrl, username, password) VALUES (?, ?, ?, ?, ?, ?)'
            ).run(id, id, 'xtream', 'http://old.example:80/', ' me@home ', 'a/b');
            const download = (id, playlistId, type, url) => sqlite.prepare(
                "INSERT INTO downloads (id, playlist_id, xtream_id, content_type, title, url, resume_validator, status) VALUES (?, ?, ?, ?, 'Film', ?, 'etag', 'failed')"
            ).run(id, playlistId, id, type, url);
            const old = (kind, file) => 'http://old.example/' + kind + '/me%40home/a%2Fb/' + file;
            ['mine', 'moved-only', 'renamed', 'other', 'phone'].forEach(account);
            download(1, 'mine', 'vod', old('movie', '1.mkv'));
            download(2, 'mine', 'episode', old('series', '2.mp4'));
            download(3, 'mine', 'vod', 'http://cdn.example/movie/me%40home/a%2Fb/3.mkv');
            download(4, 'moved-only', 'vod', old('movie', '4.mkv'));
            download(5, 'renamed', 'vod', old('movie', '5.mkv'));
            download(6, 'other', 'vod', old('movie', '6.mkv'));
            download(7, 'phone', 'vod', old('movie', '7.mkv'));
            await updatePlaylist(db, 'mine', { serverUrl: 'https://new.example', username: 'me', password: 'é' });
            await updatePlaylist(db, 'moved-only', { serverUrl: 'https://new.example' });
            await updatePlaylist(db, 'renamed', { name: 'Renamed', serverUrl: 'http://old.example', username: 'me@home', password: 'a/b' });
            await upsertAppPlaylist(db, { _id: 'phone', title: 'Phone', serverUrl: 'https://new.example', username: 'me@home', password: 'new' });
            process.stdout.write(JSON.stringify(
                sqlite.prepare('SELECT url, resume_validator AS validator FROM downloads ORDER BY id').all()
            ));
        `);

        expect(rows).toEqual([
            {
                url: 'https://new.example/movie/me/%C3%A9/1.mkv',
                validator: null,
            },
            {
                url: 'https://new.example/series/me/%C3%A9/2.mp4',
                validator: null,
            },
            {
                url: 'http://cdn.example/movie/me%40home/a%2Fb/3.mkv',
                validator: 'etag',
            },
            {
                url: 'https://new.example/movie/me%40home/a%2Fb/4.mkv',
                validator: null,
            },
            {
                url: 'http://old.example/movie/me%40home/a%2Fb/5.mkv',
                validator: 'etag',
            },
            {
                url: 'http://old.example/movie/me%40home/a%2Fb/6.mkv',
                validator: 'etag',
            },
            {
                url: 'https://new.example/movie/me%40home/new/7.mkv',
                validator: null,
            },
        ]);
    });

    it('hands an Xtream account its saved backup addresses with the startup metadata, and keeps them through an edit (C96-2 B)', () => {
        const result = runPlaylistUpdateScenario(`
            await upsertAppPlaylist(db, {
                _id: 'xc',
                title: 'Fournisseur',
                serverUrl: 'http://main.example:8080',
                username: 'demo',
                password: 'secret',
                backupServerUrls: ['http://backup-1.example:8080', 'http://backup-2.example'],
                favorites: [],
            });
            await upsertAppPlaylist(db, {
                _id: 'xc-none',
                title: 'Sans secours',
                serverUrl: 'http://solo.example',
                username: 'demo',
                password: 'secret',
                favorites: [],
            });
            await upsertAppPlaylist(db, {
                _id: 'm3u',
                title: 'Liste',
                url: 'http://example.com/list.m3u',
                backupServerUrls: ['http://stray.example'],
                favorites: [],
            });
            const before = Object.fromEntries(
                (await getAppPlaylistMetas(db)).map((meta) => [meta._id, meta.backupServerUrls ?? null])
            );
            await updatePlaylist(db, 'xc', { name: 'Renamed', serverUrl: 'http://main.example:8080', xtreamContentTypes: ['live'] });
            const after = (await getAppPlaylistMetas(db)).find((meta) => meta._id === 'xc');
            process.stdout.write(JSON.stringify({ before, after: { title: after.title, backupServerUrls: after.backupServerUrls } }));
        `) as {
            before: Record<string, string[] | null>;
            after: { title: string; backupServerUrls: string[] };
        };

        expect(result.before).toEqual({
            xc: ['http://backup-1.example:8080', 'http://backup-2.example'],
            'xc-none': null,
            m3u: null,
        });
        expect(result.after).toEqual({
            title: 'Renamed',
            backupServerUrls: [
                'http://backup-1.example:8080',
                'http://backup-2.example',
            ],
        });
    });

    it('clears the optional columns a full upsert leaves empty, so a cleared field stays cleared', () => {
        // The codec maps an empty value to `undefined`, which ON CONFLICT DO
        // UPDATE skips; reads prefer the column, so the old value would come
        // back. Covers the single and batch writers and both conflict-update
        // shapes (a clockless document and one that carries its own clock).
        const ids = ['single', 'batch', 'with-clock'];
        const result = runPlaylistUpdateScenario(`
            const source = (id, extra = {}) => ({
                _id: id,
                title: id,
                type: 'm3u-url',
                url: 'http://example.com/list.m3u',
                userAgent: 'Agent/1',
                referrer: 'http://ref.example',
                origin: 'http://origin.example',
                username: 'demo',
                password: 'secret',
                filePath: '/playlists/list.m3u',
                manualEpgUrls: ['http://epg.example/manual.xml'],
                favorites: ['1'],
                ...(id === 'with-clock' ? { serverTimezone: 'UTC' } : {}),
                ...extra,
            });
            const cleared = {
                userAgent: '',
                referrer: '   ',
                origin: '',
                username: '',
                password: '',
                filePath: undefined,
                manualEpgUrls: undefined,
            };
            for (const id of ${JSON.stringify(ids)}) {
                await upsertAppPlaylist(db, source(id));
            }
            await upsertAppPlaylist(db, source('single', cleared));
            await upsertAppPlaylists(db, [source('batch', cleared)]);
            await upsertAppPlaylist(db, source('with-clock', cleared));
            const docs = {};
            for (const id of ${JSON.stringify(ids)}) {
                docs[id] = await getAppPlaylist(db, id);
            }
            const metas = Object.fromEntries(
                (await getAppPlaylistMetas(db)).map((meta) => [meta._id, meta])
            );
            const rows = Object.fromEntries(
                sqlite.prepare('SELECT id, date_created FROM playlists').all()
                    .map((row) => [row.id, row.date_created])
            );
            process.stdout.write(JSON.stringify({ docs, metas, rows }));
        `) as {
            docs: Record<string, Record<string, unknown>>;
            metas: Record<string, Record<string, unknown>>;
            rows: Record<string, string | null>;
        };

        for (const id of ids) {
            // Metadata reads see only the columns; the full read merges the
            // payload in. Both must lose every cleared field.
            for (const playlist of [result.docs[id], result.metas[id]]) {
                expect(playlist).toEqual(
                    expect.objectContaining({
                        _id: id,
                        title: id,
                        url: 'http://example.com/list.m3u',
                        favorites: ['1'],
                        manualEpgUrls: [],
                    })
                );
                for (const field of [
                    'userAgent',
                    'referrer',
                    'origin',
                    'username',
                    'password',
                    'filePath',
                ]) {
                    expect(playlist).not.toHaveProperty(field);
                }
            }
            expect(result.rows[id]).toEqual(expect.any(String));
        }
        expect(result.docs['with-clock']['serverTimezone']).toBe('UTC');
    });

    it('loads app playlist metadata without selecting the large payload column', async () => {
        const from = jest.fn().mockResolvedValue([
            {
                id: 'playlist-meta',
                name: 'Metadata Playlist',
                type: 'm3u-url',
                dateCreated: '2026-04-01T00:00:00.000Z',
                lastUpdated: null,
                count: 2,
                importDate: '2026-04-01T00:00:00.000Z',
                favorites: JSON.stringify(['channel-1']),
                recentlyViewed: JSON.stringify([{ id: 'recent-1' }]),
                epgUrls: JSON.stringify(['https://example.com/enabled.xml']),
                detectedEpgUrls: JSON.stringify([
                    'https://example.com/enabled.xml',
                    'https://example.com/detected-only.xml',
                ]),
                manualEpgUrls: JSON.stringify([
                    'https://example.com/manual.xml',
                ]),
                disabledEpgUrls: JSON.stringify([
                    'https://example.com/disabled.xml',
                ]),
                autoRefresh: false,
                url: 'https://example.com/list.m3u',
            },
        ]);
        const select = jest.fn().mockReturnValue({ from });
        const db = {
            select,
        } as unknown as AppDatabase;

        await expect(getAppPlaylistMetas(db)).resolves.toEqual([
            expect.objectContaining({
                _id: 'playlist-meta',
                title: 'Metadata Playlist',
                count: 2,
                favorites: ['channel-1'],
                recentlyViewed: [{ id: 'recent-1' }],
                epgUrls: ['https://example.com/enabled.xml'],
                detectedEpgUrls: [
                    'https://example.com/enabled.xml',
                    'https://example.com/detected-only.xml',
                ],
                manualEpgUrls: ['https://example.com/manual.xml'],
                disabledEpgUrls: ['https://example.com/disabled.xml'],
                url: 'https://example.com/list.m3u',
            }),
        ]);
        expect(select).toHaveBeenCalledWith(
            expect.not.objectContaining({
                payload: expect.anything(),
            })
        );
    });

    it('resolves M3U favorite channels in the worker without returning the full playlist payload', async () => {
        const firstChannel = {
            id: 'channel-1',
            name: 'Channel One',
            url: 'https://example.com/stream-1.m3u8',
            tvg: {
                id: 'tvg-1',
                name: 'Channel One',
                logo: 'https://example.com/logo-1.png',
            },
        };
        const secondChannel = {
            id: 'channel-2',
            name: 'Channel Two',
            url: 'https://example.com/stream-2.m3u8',
            tvg: {
                id: 'tvg-2',
                name: 'Channel Two',
                logo: 'https://example.com/logo-2.png',
            },
        };
        const { db } = createPlaylistFavoriteChannelsDbMock({
            id: 'playlist-1',
            favorites: JSON.stringify([
                'https://example.com/stream-2.m3u8',
                'channel-1',
                'missing-channel',
            ]),
            payload: JSON.stringify({
                playlist: {
                    items: [firstChannel, secondChannel],
                },
            }),
        });

        await expect(
            getAppPlaylistFavoriteChannels(db, 'playlist-1')
        ).resolves.toEqual([
            {
                favoriteId: 'https://example.com/stream-2.m3u8',
                favoriteIndex: 0,
                channel: secondChannel,
            },
            {
                favoriteId: 'channel-1',
                favoriteIndex: 1,
                channel: firstChannel,
            },
        ]);
    });
});

describe('deletePlaylist: the user rows go last (C184)', () => {
    const JOURNAL = ['movie:101', 'movie:201', 'movie:301'];
    const NEIGHBOUR: PlaylistDeleteSnapshot = {
        account: 1,
        categories: 1,
        content: 2,
        favorites: 1,
        detachedFavorites: 0,
        history: [901],
        positions: 1,
        journal: null,
    };
    let scenarios: PlaylistDeleteScenarios;

    beforeAll(() => {
        scenarios = runPlaylistDeleteScenarios();
    }, 120000);

    it('a stop mid-content keeps every favorite, position and history entry, and Préparer gives them all back', () => {
        const run = scenarios.midContent;

        expect(run.outcome).toBe('stopped');
        // Nothing of the user's went before the content (the old order
        // deleted favorites, history and positions first).
        expect(phasesOf(run)).toEqual(['deleting-content']);
        // One category of the three went: its favorite stays, detached;
        // its watched film left the live history but not the journal.
        expect(run.stopped).toEqual({
            account: 1,
            categories: 3,
            content: 4,
            favorites: 3,
            detachedFavorites: 1,
            history: expect.any(Array),
            positions: 3,
            journal: JOURNAL,
        });
        expect(run.stopped.history).toHaveLength(2);
        expect([101, 201, 301]).toEqual(
            expect.arrayContaining([...run.stopped.history])
        );

        expect(run.replayed).toBe(3);
        expect(run.prepared).toEqual({
            account: 1,
            categories: 3,
            content: 6,
            favorites: 3,
            detachedFavorites: 0,
            history: [101, 201, 301],
            positions: 3,
            journal: JOURNAL,
        });
        expect(run.other).toEqual(NEIGHBOUR);
    });

    it('a stop after the catalogue, before the user rows, still keeps them all, and Préparer relinks them', () => {
        const run = scenarios.afterCatalog;

        expect(run.outcome).toBe('stopped');
        expect(phasesOf(run)).toEqual([
            'deleting-content',
            'deleting-categories',
        ]);
        expect(run.stopped).toEqual({
            account: 1,
            categories: 0,
            content: 0,
            favorites: 3,
            detachedFavorites: 3,
            history: [],
            positions: 3,
            journal: JOURNAL,
        });

        expect(run.replayed).toBe(3);
        expect(run.prepared).toEqual({
            account: 1,
            categories: 3,
            content: 6,
            favorites: 3,
            detachedFavorites: 0,
            history: [101, 201, 301],
            positions: 3,
            journal: JOURNAL,
        });
        expect(run.other).toEqual(NEIGHBOUR);
    });

    it('a complete delete removes every row of the account and its journal, the user rows last, each phase ending at 100 %', () => {
        const run = scenarios.complete;

        expect(run.outcome).toBe('completed');
        expect(phasesOf(run)).toEqual([
            'deleting-content',
            'deleting-categories',
            'deleting-favorites',
            'deleting-recently-viewed',
            'deleting-playback-positions',
            'deleting-playlist',
        ]);
        for (const event of run.progress) {
            expect(event.total).toBeGreaterThan(0);
            expect(event.current).toBeLessThanOrEqual(event.total);
        }
        // The history the content cascade took is not left at 0 %.
        for (const phase of new Set(run.progress.map((event) => event.phase))) {
            const last = run.progress
                .filter((event) => event.phase === phase)
                .slice(-1)[0];
            expect({ phase, current: last?.current }).toEqual({
                phase,
                current: last?.total,
            });
        }
        expect(run.stopped).toEqual({
            account: 0,
            categories: 0,
            content: 0,
            favorites: 0,
            detachedFavorites: 0,
            history: [],
            positions: 0,
            journal: null,
        });
        expect(run.appState).toBe(run.appStateBefore);
        expect(run.allContent).toBe(NEIGHBOUR.content);
        expect(run.replayed).toBeNull();
        expect(run.other).toEqual(NEIGHBOUR);
    });

    it('a stop that lands once the account row is gone leaves no journal behind', () => {
        const run = scenarios.afterAccountRow;

        expect(run.outcome).toBe('stopped');
        expect(run.progress.slice(-1)[0]?.phase).toBe('deleting-playlist');
        expect(run.stopped.account).toBe(0);
        expect(run.stopped.journal).toBeNull();
        expect(run.appState).toBe(run.appStateBefore);
        expect(run.replayed).toBeNull();
        expect(run.other).toEqual(NEIGHBOUR);
    });

    // DEFAUT-PLACE-FILM-TELECHARGE-SANS-COMPTE-F3: the film stays on the disk
    // and played from its start each time once its account was removed.
    it('a downloaded title keeps its place without its account, and goes on from it; nothing else is kept, no account comes back', () => {
        expect(scenarios.downloaded).toMatchObject({
            left: [1200, null],
            watched: [true, false],
            places: [
                ['episode', 101, 300, null, 7, 1, 3],
                ['vod', 101, 1200, 7200, null, null, null],
                ['vod', 201, 1500, 7200, null, null, null],
            ],
            accounts: ['other'],
            elsewhere: 1800,
            kept: 5,
        });
    });

    // DEFAUT-PLACE-TELECHARGEE-COMPTE-REMIS-F3: the film watched on without its
    // account lost its place once a backup file brought the account back.
    it('an account brought back by a backup file gives its downloads their places, and the newest stays; one that never left takes the file whole', () => {
        const { back, backMarks, restored, restoredDates, again } =
            scenarios.downloaded;
        expect(back).toEqual([
            ['episode', 101, 300, null],
            ['vod', 101, 1200, null],
            ['vod', 201, 1500, null],
        ]);
        expect(backMarks).toEqual([
            ['episode', '101', '2026-12-20T22:00:00.000Z'],
            ['vod', '101', '2026-12-20T20:00:00.000Z'],
            ['vod', '201', '2026-12-20T21:00:00.000Z'],
        ]);
        // The film's sound is the file's: the place kept says none.
        expect(restored).toEqual([
            ['episode', 101, 300, null],
            ['vod', 101, 1200, 'ac3'],
            ['vod', 201, 2400, null],
            ['vod', 301, 900, null],
        ]);
        expect(restoredDates).toEqual([
            ['vod', 201, '2026-12-21 10:00:00'],
            ['episode', 101, '2026-12-20 22:00:00'],
            ['vod', 101, '2026-12-20 20:00:00'],
            ['vod', 301, '2026-12-18 20:00:00'],
        ]);
        expect(again).toEqual([
            ['episode', 101, 100, null],
            ['vod', 101, 600, 'ac3'],
            ['vod', 201, 2400, null],
            ['vod', 301, 900, null],
        ]);
    });
});
