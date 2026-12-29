import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BACKUP_ACCOUNT_COLUMNS } from './backup-outbox';

/**
 * 3R-FIREBASE: the value each mark of the outbox stands for, read as the
 * sender will read it. Run on SQLite with the app's own tables, as the app
 * runs it (better-sqlite3 is built for Electron), like `backup-outbox.spec.ts`.
 */

type Row = Record<string, unknown> | null;

interface Out {
    account: Row;
    accountUnknown: Row;
    favorite: Row;
    favoriteOtherAccount: Row;
    recent: Row;
    recentSeries: Row;
    position: Row;
    kindsMarked: string[];
    unreadablePuts: string[];
    favoriteDeleteOp: string | null;
    favoriteGone: Row;
    cascadeOp: string | null;
    cascadeItem: Row;
    accountGone: Row;
    malformed: Row;
    unknownKind: Row;
    /** Statements prepared to read forty favorites, then forty positions. */
    prepared: number;
    readAgain: number;
}

function runOnSqlite<T>(body: string): T {
    const url = (file: string) =>
        JSON.stringify(pathToFileURL(resolve(__dirname, file)).href);
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { __databaseConnectionTestHooks: hooks } = await import(${url('connection.ts')});
        const outbox = await import(${url('backup-outbox.ts')});
        const items = await import(${url('backup-items.ts')});
        console.log = () => undefined;
        console.warn = () => undefined;
        const open = () => {
            const sqlite = new Database(':memory:');
            sqlite.pragma('foreign_keys = ON');
            for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements, ...hooks.indexMigrationStatements]) {
                try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
            }
            outbox.ensureBackupOutbox(sqlite);
            return sqlite;
        };
        const key = (...parts) => parts.join(outbox.BACKUP_KEY_SEPARATOR);
        const read = (sqlite, kind, itemKey) => items.readBackupItem(sqlite, { kind, key: itemKey });
        const markOf = (sqlite, kind, itemKey) =>
            outbox.readBackupMarks(sqlite, 100000).find((m) => m.kind === kind && m.key === itemKey) ?? null;
        const out = {};
        ${body}
        process.stdout.write(JSON.stringify(out));
    `;
    return JSON.parse(
        execFileSync(
            createRequire(__filename)('electron') as string,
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

/**
 * Two accounts; a title (xtream 101) in two categories of the first, so two
 * history rows stand for one key; a series; an episode position.
 */
const BODY = `
    const sqlite = open();
    sqlite.prepare("INSERT INTO playlists (id, name, type, serverUrl, username, password, userAgent, epg_urls, detected_epg_urls, auto_import_epg, autoRefresh, count, import_date, update_date, last_usage, last_updated, position, favorites, recently_viewed, payload) VALUES ('p1', 'Compte 1', 'xtream', 'http://provider.test:8080', 'hugo-user', 'secret-pass', 'VLC', '[\\"http://epg.test\\"]', '[\\"http://detected.test\\"]', 1, 0, 4242, '2026-11-30', 1764500000, '2026-12-01', '2026-12-01', 2, '[]', '[]', '{\\"a\\":1}')").run();
    sqlite.exec("INSERT INTO playlists (id, name, type) VALUES ('p2', 'Compte 2', 'xtream')");
    sqlite.exec("INSERT INTO categories (id, playlist_id, name, type, xtream_id) VALUES (1, 'p1', 'Films', 'movies', 1), (2, 'p1', 'Séries', 'series', 2), (3, 'p2', 'Films', 'movies', 1), (4, 'p1', 'Films 2', 'movies', 3)");
    const content = sqlite.prepare('INSERT INTO content (id, category_id, title, xtream_id, type, added, tmdb_id, release_year, original_title) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    content.run(1, 1, 'Alien', 101, 'movie', '1700000000', 348, 1979, 'Alien');
    content.run(2, 2, 'Dark', 202, 'series', '1700000000', 70523, 2017, 'Dark');
    content.run(3, 3, 'Alien (p2)', 101, 'movie', '1700000000', 348, 1979, 'Alien');
    content.run(4, 4, 'Alien', 101, 'movie', '1700000000', 348, 1979, 'Alien');
    const favorite = sqlite.prepare('INSERT INTO favorites (content_id, playlist_id, xtream_id, type, title, poster_url, tmdb_id, release_year, original_title, identity_conflict, added_at, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    favorite.run(1, 'p1', 101, 'movie', 'Alien', 'http://img.test/alien.jpg', 348, 1979, 'Alien', 0, '2026-11-30 20:00:00', 3);
    favorite.run(3, 'p2', 101, 'movie', 'Alien (p2)', null, null, null, null, 0, '2026-11-30 20:05:00', 0);
    const recent = sqlite.prepare('INSERT INTO recently_viewed (content_id, playlist_id, viewed_at) VALUES (?, ?, ?)');
    recent.run(1, 'p1', '2026-11-30 20:00:00');
    recent.run(4, 'p1', '2026-11-30 21:00:00');
    recent.run(2, 'p1', '2026-11-29 10:00:00');
    const position = sqlite.prepare('INSERT INTO playback_positions (playlist_id, content_xtream_id, content_type, series_xtream_id, season_number, episode_number, position_seconds, duration_seconds, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    position.run('p1', 555, 'episode', 202, 1, 3, 1234, 2600, '2026-12-01 10:00:00');
    position.run('p2', 777, 'vod', null, null, null, 50, 6000, '2026-12-01 11:00:00');

    out.account = read(sqlite, 'account', 'p1');
    out.accountUnknown = read(sqlite, 'account', 'nope');
    out.favorite = read(sqlite, 'favorite', key('p1', 'movie', '101'));
    out.favoriteOtherAccount = read(sqlite, 'favorite', key('p2', 'movie', '101'));
    out.recent = read(sqlite, 'recent', key('p1', 'movie', '101'));
    out.recentSeries = read(sqlite, 'recent', key('p1', 'series', '202'));
    out.position = read(sqlite, 'position', key('p1', 'episode', '555'));

    // Every put the base itself marked can be read back.
    const puts = outbox.readBackupMarks(sqlite, 100000).filter((m) => m.op === 'put');
    out.kindsMarked = [...new Set(puts.map((m) => m.kind))].sort();
    out.unreadablePuts = puts
        .filter((m) => items.readBackupItem(sqlite, m) === null)
        .map((m) => m.kind + ':' + outbox.backupKeyParts(m.key).join('|'));

    // A favorite removed: its own delete mark, and no value any more.
    sqlite.prepare("DELETE FROM favorites WHERE playlist_id = 'p1' AND xtream_id = 101").run();
    out.favoriteDeleteOp = markOf(sqlite, 'favorite', key('p1', 'movie', '101'))?.op ?? null;
    out.favoriteGone = read(sqlite, 'favorite', key('p1', 'movie', '101'));

    // An account removed: its position goes by cascade, its put mark stays.
    sqlite.prepare("DELETE FROM playlists WHERE id = 'p2'").run();
    out.cascadeOp = markOf(sqlite, 'position', key('p2', 'vod', '777'))?.op ?? null;
    out.cascadeItem = read(sqlite, 'position', key('p2', 'vod', '777'));
    out.accountGone = read(sqlite, 'account', 'p2');

    out.malformed = read(sqlite, 'favorite', key('p1', 'movie'));
    out.unknownKind = read(sqlite, 'setting', 'x');

    const other = open();
    other.exec("INSERT INTO playlists (id, name, type) VALUES ('p1', 'Compte 1', 'xtream')");
    const liked = other.prepare("INSERT INTO favorites (playlist_id, xtream_id, type, title) VALUES ('p1', ?, 'movie', ?)");
    const watched = other.prepare("INSERT INTO playback_positions (playlist_id, content_xtream_id, content_type, position_seconds) VALUES ('p1', ?, 'vod', ?)");
    for (let id = 1; id <= 40; id += 1) { liked.run(id, 'Titre ' + id); watched.run(id, id); }
    const prepare = other.prepare.bind(other);
    out.prepared = 0;
    other.prepare = (sql) => { out.prepared += 1; return prepare(sql); };
    out.readAgain = 0;
    for (let id = 1; id <= 40; id += 1) {
        if (read(other, 'favorite', key('p1', 'movie', String(id)))?.title === 'Titre ' + id) out.readAgain += 1;
        if (read(other, 'position', key('p1', 'vod', String(id)))?.position_seconds === id) out.readAgain += 1;
    }
`;

describe('readBackupItem (3R-FIREBASE)', () => {
    let out: Out;

    beforeAll(() => {
        out = runOnSqlite<Out>(BODY);
    }, 120_000);

    // Prepared again for each, 500 of them held the process that answers the
    // clicks for 24 ms (5-SAUVEGARDE-ENVOI-UN-PAR-UN-F1).
    it('prepares one request a kind, however many it reads', () => {
        expect(out.readAgain).toBe(80);
        expect(out.prepared).toBe(2);
    });

    it("reads an account's own columns only, never its counters or dates", () => {
        expect(Object.keys(out.account ?? {}).sort()).toEqual(
            [...BACKUP_ACCOUNT_COLUMNS].sort()
        );
        expect(out.account).toEqual({
            name: 'Compte 1',
            serverUrl: 'http://provider.test:8080',
            username: 'hugo-user',
            password: 'secret-pass',
            type: 'xtream',
            userAgent: 'VLC',
            origin: null,
            referrer: null,
            filePath: null,
            epg_urls: '["http://epg.test"]',
            manual_epg_urls: null,
            disabled_epg_urls: null,
            auto_import_epg: 1,
            autoRefresh: 0,
            macAddress: null,
            url: null,
            portal_url: null,
            position: 2,
            payload: '{"a":1}',
        });
        for (const counter of [
            'id',
            'count',
            'update_date',
            'last_usage',
            'last_updated',
            'import_date',
            'date_created',
            'detected_epg_urls',
            'favorites',
            'recently_viewed',
        ])
            expect(out.account).not.toHaveProperty(counter);
    });

    it('reads a favorite without its auto ids or its account id', () => {
        expect(out.favorite).toEqual({
            type: 'movie',
            xtream_id: 101,
            title: 'Alien',
            poster_url: 'http://img.test/alien.jpg',
            backdrop_url: null,
            tmdb_id: 348,
            release_year: 1979,
            original_title: 'Alien',
            identity_conflict: 0,
            added_at: '2026-11-30 20:00:00',
            position: 3,
        });
        // The same title in the other account is that account's row.
        expect(out.favoriteOtherAccount).toMatchObject({
            title: 'Alien (p2)',
            added_at: '2026-11-30 20:05:00',
        });
    });

    it('reads the latest history row of a title kept in two categories', () => {
        expect(out.recent).toEqual({
            type: 'movie',
            xtream_id: 101,
            title: 'Alien',
            original_title: 'Alien',
            release_year: 1979,
            tmdb_id: 348,
            viewed_at: '2026-11-30 21:00:00',
        });
        expect(out.recentSeries).toMatchObject({
            type: 'series',
            xtream_id: 202,
            title: 'Dark',
            viewed_at: '2026-11-29 10:00:00',
        });
    });

    it('reads an episode position, exact to the second', () => {
        expect(out.position).toEqual({
            content_type: 'episode',
            content_xtream_id: 555,
            series_xtream_id: 202,
            season_number: 1,
            episode_number: 3,
            position_seconds: 1234,
            duration_seconds: 2600,
            updated_at: '2026-12-01 10:00:00',
        });
    });

    it('reads back every put the base marks, of the four kinds', () => {
        expect(out.kindsMarked).toEqual([
            'account',
            'favorite',
            'position',
            'recent',
        ]);
        expect(out.unreadablePuts).toEqual([]);
    });

    it('gives null for a row that is gone, whatever took it', () => {
        expect(out.accountUnknown).toBeNull();
        expect(out.favoriteDeleteOp).toBe('delete');
        expect(out.favoriteGone).toBeNull();
        // A cascade marks nothing: the put stays, and reads as gone.
        expect(out.cascadeOp).toBe('put');
        expect(out.cascadeItem).toBeNull();
        expect(out.accountGone).toBeNull();
    });

    it('gives null for a key it cannot read', () => {
        expect(out.malformed).toBeNull();
        expect(out.unknownKind).toBeNull();
    });
});
