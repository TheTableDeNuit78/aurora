import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
    BACKUP_CATALOG_MODULES,
    BACKUP_CATEGORY_MODULE,
    BACKUP_EPG_LINK_MODULE,
    BACKUP_PIN_MODULE,
} from './backup-kind-catalog';

/**
 * 3R-FIREBASE-TOUT-PETIT: the categories Hugo hid, the pinned sources and the
 * EPG links chosen by hand — what marks the outbox, what is read, what a
 * second PC writes back. Run on SQLite with the app's own tables, as the app
 * runs it (better-sqlite3 is built for Electron), like `backup-items.spec.ts`.
 * The outbox is laid by hand here: its own file is not this module's.
 */

type Out = Record<string, unknown>;

function runOnSqlite<T>(body: string): T {
    const url = (file: string) =>
        JSON.stringify(pathToFileURL(resolve(__dirname, file)).href);
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { __databaseConnectionTestHooks: hooks } = await import(${url('connection.ts')});
        const catalog = await import(${url('backup-kind-catalog.ts')});
        console.log = () => undefined;
        console.warn = () => undefined;
        const SEP = String.fromCharCode(31);
        const open = (modules) => {
            const sqlite = new Database(':memory:');
            sqlite.pragma('foreign_keys = ON');
            for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements, ...hooks.indexMigrationStatements]) {
                try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
            }
            sqlite.exec("CREATE TABLE backup_outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, item_key TEXT NOT NULL, op TEXT NOT NULL CHECK (op IN ('put','delete')), changed_at INTEGER NOT NULL, UNIQUE (kind, item_key))");
            for (const m of modules) for (const trigger of m.triggers) sqlite.exec(trigger);
            return sqlite;
        };
        const key = (...parts) => parts.join(SEP);
        const shown = (itemKey) => itemKey.split(SEP).join('|');
        const marks = (sqlite, kind) =>
            sqlite.prepare('SELECT item_key, op FROM backup_outbox WHERE kind = ? ORDER BY item_key').all(kind).map((m) => [shown(m.item_key), m.op]);
        const clear = (sqlite) => sqlite.exec('DELETE FROM backup_outbox');
        const source = (sqlite, m) =>
            sqlite.prepare('SELECT ' + m.source[0] + ' AS item_key FROM ' + m.source[1]).all().map((r) => shown(r.item_key)).sort();
        const AT = 1764705600000;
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

/** PC 1 hides, shows, renames, retires; PC 2 gets the hidden flag back. */
const CATEGORY_BODY = `
    const cat = catalog.BACKUP_CATEGORY_MODULE;
    const a = open([cat]);
    a.exec("INSERT INTO playlists (id, name, type) VALUES ('p1', 'Compte 1', 'xtream'), ('p2', 'Compte 2', 'xtream')");
    a.exec("INSERT INTO categories (id, playlist_id, name, type, xtream_id) VALUES (1, 'p1', 'Films', 'movies', 10), (2, 'p1', 'Séries', 'series', 20)");
    out.visibleInsert = marks(a, 'category');
    a.exec("INSERT INTO categories (id, playlist_id, name, type, xtream_id, hidden) VALUES (3, 'p1', 'Adultes', 'live', 30, 1)");
    out.hiddenInsert = marks(a, 'category');
    const hiddenOnA = cat.read(a, key('p1', 'live', '30'));
    clear(a);
    a.exec("INSERT INTO categories (playlist_id, name, type, xtream_id, hidden) VALUES ('p1', 'Adultes bis', 'live', 30, 1) ON CONFLICT(playlist_id, type, xtream_id) DO NOTHING");
    out.conflictInsert = marks(a, 'category');
    a.exec('UPDATE categories SET hidden = 1 WHERE id = 1');
    out.hide = marks(a, 'category');
    clear(a);
    a.exec('UPDATE categories SET hidden = 1 WHERE id = 1');
    out.hideAgain = marks(a, 'category');
    a.exec("UPDATE categories SET name = 'Films FR' WHERE id = 1");
    a.exec("UPDATE categories SET name = 'Séries FR', hidden = 0 WHERE id = 2");
    out.rename = marks(a, 'category');
    a.exec('UPDATE categories SET locked = 1 WHERE id = 2');
    out.locked = marks(a, 'category');
    out.source = source(a, cat);
    out.readHidden = cat.read(a, key('p1', 'movies', '10'));
    a.exec('UPDATE categories SET hidden = 0 WHERE id = 1');
    out.show = marks(a, 'category');
    out.readShown = cat.read(a, key('p1', 'movies', '10'));
    clear(a);
    a.exec('DELETE FROM categories WHERE id = 3');
    out.retire = marks(a, 'category');
    out.readGone = cat.read(a, key('p1', 'live', '30'));
    a.exec("INSERT INTO categories (id, playlist_id, name, type, xtream_id, hidden) VALUES (4, 'p2', 'Direct', 'live', 1, 1)");
    clear(a);
    a.exec("DELETE FROM playlists WHERE id = 'p2'");
    out.cascade = marks(a, 'category');
    out.cascadeGone = a.prepare('SELECT count(*) AS n FROM categories WHERE id = 4').get().n;
    out.badReads = [key('p1', 'movies'), key('p1', 'films', '10'), key('p1', 'movies', 'dix'), key('', 'movies', '10'), 7].map((k) => cat.read(a, k));

    const b = open([cat]);
    b.exec("INSERT INTO playlists (id, name, type) VALUES ('p1', 'Compte 1', 'xtream')");
    b.exec("INSERT INTO categories (id, playlist_id, name, type, xtream_id, hidden) VALUES (7, 'p1', 'Direct', 'live', 30, 0), (8, 'p1', 'Films', 'movies', 10, 1)");
    const hiddenOf = (id) => b.prepare('SELECT hidden FROM categories WHERE id = ?').get(id).hidden;
    const item = (k, extra) => Object.assign({ kind: 'category', key: k, at: AT }, extra);
    out.applyValue = hiddenOnA;
    out.apply = cat.apply(b, item(key('p1', 'live', '30'), { value: hiddenOnA }));
    out.applyRow = hiddenOf(7);
    clear(b);
    out.applyAgain = cat.apply(b, item(key('p1', 'live', '30'), { value: hiddenOnA }));
    out.applyAgainMarks = marks(b, 'category');
    out.applyNoField = cat.apply(b, item(key('p1', 'movies', '10'), { value: { type: 'movies', xtream_id: 10 } }));
    out.applyNoFieldRow = hiddenOf(8);
    out.applyBoolean = cat.apply(b, item(key('p1', 'movies', '10'), { value: { hidden: true } }));
    out.applyBooleanRow = hiddenOf(8);
    const choices = (account) => {
        const row = b.prepare('SELECT value FROM app_state WHERE key = ?').get('xtream-category-visibility:' + account);
        return row === undefined ? null : JSON.parse(row.value);
    };
    out.choiceAfterApply = choices('p1');
    clear(b);
    out.waiting = [
        cat.apply(b, item(key('p1', 'series', '99'), { value: { hidden: 1 } })),
        cat.apply(b, item(key('p9', 'live', '30'), { value: { hidden: 1 } })),
        cat.apply(b, item(key('p1', 'series', '99'), { value: { hidden: 1 } })),
        cat.apply(b, item(key('p1', 'series', '99'), { deleted: true })),
    ];
    out.waitingChoices = [choices('p1'), choices('p9')];
    out.waitingMarks = marks(b, 'category');
    b.prepare("INSERT INTO app_state (key, value, updated_at) VALUES ('xtream-category-visibility:p1', '{abîmé', '') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
    out.broken = [
        cat.apply(b, item(key('p1', 'series', '98'), { value: { hidden: 1 } })),
        cat.apply(b, item(key('p1', 'movies', '10'), { value: { hidden: 0 } })),
    ];
    out.brokenRow = hiddenOf(8);
    out.brokenChoice = b.prepare("SELECT value FROM app_state WHERE key = 'xtream-category-visibility:p1'").get().value;
    b.prepare("DELETE FROM app_state WHERE key = 'xtream-category-visibility:p1'").run();
    b.exec('UPDATE categories SET hidden = 1 WHERE id = 8');
    clear(b);
    out.failed = [
        cat.apply(b, item(key('p1', 'live', '30'), { value: null })),
        cat.apply(b, item(key('p1', 'live', '30'), {})),
        cat.apply(b, item(key('p1', 'live', '30'), { value: { hidden: 'oui' } })),
        cat.apply(b, item(key('p1', 'live', '30'), { value: { hidden: 2 } })),
        cat.apply(b, item(key('p1', 'live', '30'), { value: [1] })),
        cat.apply(b, item(key('p1', 'live'), { value: { hidden: 1 } })),
        cat.apply(b, item(key('p1', 'live', 'trente'), { value: { hidden: 1 } })),
    ];
    out.failedRows = [hiddenOf(7), hiddenOf(8)];
    out.deleted = cat.apply(b, item(key('p1', 'live', '30'), { deleted: true }));
    out.deletedRow = hiddenOf(7);
    out.deletedAgain = cat.apply(b, item(key('p1', 'live', '30'), { deleted: true }));
`;

/** PC 1 pins, re-saves, changes, moves, unpins; PC 2 has other content ids. */
const PIN_BODY = `
    const pin = catalog.BACKUP_PIN_MODULE;
    const c = open([pin]);
    c.exec("INSERT INTO playlists (id, name, type) VALUES ('p1', 'Compte 1', 'xtream'), ('p2', 'Compte 2', 'xtream')");
    c.exec("INSERT INTO categories (id, playlist_id, name, type, xtream_id) VALUES (1, 'p1', 'Films', 'movies', 1)");
    c.exec("INSERT INTO content (id, category_id, title, xtream_id, type) VALUES (1, 1, 'Matrix', 501, 'movie')");
    const upsert = c.prepare("INSERT INTO vod_source_pins (match_key, playlist_id, content_id, portal_type, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(match_key) DO UPDATE SET playlist_id = excluded.playlist_id, content_id = excluded.content_id, portal_type = excluded.portal_type, updated_at = excluded.updated_at");
    upsert.run('tmdb:603', 'p1', 501, 'xtream', '2026-12-02T20:00:00.000Z');
    out.insert = marks(c, 'pin');
    const pinOnC = pin.read(c, 'tmdb:603');
    out.read = pinOnC;
    clear(c);
    upsert.run('tmdb:603', 'p1', 501, 'xtream', '2026-12-02T20:05:00.000Z');
    out.sameAgain = marks(c, 'pin');
    upsert.run('tmdb:603', 'p2', 777, 'xtream', '2026-12-02T20:10:00.000Z');
    out.change = marks(c, 'pin');
    out.readChanged = pin.read(c, 'tmdb:603');
    clear(c);
    c.exec("UPDATE vod_source_pins SET match_key = 'title:matrix:1999' WHERE match_key = 'tmdb:603'");
    out.move = marks(c, 'pin');
    clear(c);
    c.exec("DELETE FROM vod_source_pins WHERE match_key = 'title:matrix:1999'");
    out.unpin = marks(c, 'pin');
    out.readGone = pin.read(c, 'title:matrix:1999');
    c.exec("INSERT INTO vod_source_pins (match_key, playlist_id, content_id, portal_type) VALUES ('tmdb:1', 'p2', 5, 'stalker'), ('tmdb:2', 'p1', 6, 'm3u')");
    out.source = source(c, pin);
    out.readStalker = pin.read(c, 'tmdb:1');
    clear(c);
    c.exec("DELETE FROM playlists WHERE id = 'p2'");
    out.cascade = marks(c, 'pin');
    out.cascadeGone = c.prepare("SELECT count(*) AS n FROM vod_source_pins WHERE match_key = 'tmdb:1'").get().n;
    out.badReads = ['', 7, null].map((k) => pin.read(c, k));

    const d = open([pin]);
    d.exec("INSERT INTO playlists (id, name, type) VALUES ('p1', 'Compte 1', 'xtream')");
    d.exec("INSERT INTO categories (id, playlist_id, name, type, xtream_id) VALUES (50, 'p1', 'Films', 'movies', 1)");
    d.exec("INSERT INTO content (id, category_id, title, xtream_id, type) VALUES (501, 50, 'Autre film', 777, 'movie'), (9001, 50, 'Matrix', 501, 'movie')");
    const pinRow = (k) => d.prepare('SELECT playlist_id, content_id, portal_type, updated_at FROM vod_source_pins WHERE match_key = ?').get(k) ?? null;
    const item = (k, extra) => Object.assign({ kind: 'pin', key: k, at: AT }, extra);
    out.apply = pin.apply(d, item('tmdb:603', { value: pinOnC }));
    out.applyRow = pinRow('tmdb:603');
    out.applyTitle = d.prepare('SELECT c.title FROM vod_source_pins v JOIN categories g ON g.playlist_id = v.playlist_id JOIN content c ON c.category_id = g.id AND c.xtream_id = v.content_id WHERE v.match_key = ?').get('tmdb:603')?.title ?? null;
    clear(d);
    out.applyAgain = pin.apply(d, item('tmdb:603', { value: pinOnC }));
    out.applyAgainMarks = marks(d, 'pin');
    out.waiting = pin.apply(d, item('tmdb:9', { value: { playlist_id: 'p9', portal_type: 'xtream', content_id: 1 } }));
    out.waitingRow = pinRow('tmdb:9');
    out.failed = [
        pin.apply(d, item('tmdb:9', { value: null })),
        pin.apply(d, item('tmdb:9', {})),
        pin.apply(d, item('tmdb:9', { value: { playlist_id: 'p1', portal_type: 'xtream', content_id: '501' } })),
        pin.apply(d, item('tmdb:9', { value: { playlist_id: 'p1', portal_type: 'xtream', content_id: 1.5 } })),
        pin.apply(d, item('tmdb:9', { value: { playlist_id: 'p1', portal_type: 'xtream' } })),
        pin.apply(d, item('tmdb:9', { value: { playlist_id: 'p1', portal_type: 'ftp', content_id: 1 } })),
        pin.apply(d, item('tmdb:9', { value: { portal_type: 'xtream', content_id: 1 } })),
        pin.apply(d, item('', { value: pinOnC })),
    ];
    out.failedRow = pinRow('tmdb:9');
    out.deleted = pin.apply(d, item('tmdb:603', { deleted: true }));
    out.deletedRow = pinRow('tmdb:603');
    out.deletedAgain = pin.apply(d, item('tmdb:603', { deleted: true }));
`;

/** PC 1 links by hand, re-saves, changes, removes; PC 2 writes them back. */
const LINK_BODY = `
    const link = catalog.BACKUP_EPG_LINK_MODULE;
    const e = open([link]);
    const setLink = e.prepare("INSERT INTO epg_channel_mappings (channel_key, epg_channel_id, playlist_id) VALUES (?, ?, ?) ON CONFLICT(channel_key) DO UPDATE SET epg_channel_id = excluded.epg_channel_id, playlist_id = excluded.playlist_id, updated_at = (datetime('now'))");
    setLink.run('tf1-key', 'TF1.fr', 'p1');
    setLink.run('m6-key', 'M6.fr', null);
    out.insert = marks(e, 'epg-link');
    out.read = link.read(e, 'tf1-key');
    const noPlaylist = link.read(e, 'm6-key');
    out.readNoPlaylist = noPlaylist;
    out.readNoPlaylistHasField = Object.keys(noPlaylist).indexOf('playlist_id') >= 0;
    clear(e);
    setLink.run('tf1-key', 'TF1.fr', 'p1');
    out.sameAgain = marks(e, 'epg-link');
    setLink.run('tf1-key', 'TF1HD.fr', 'p1');
    out.change = marks(e, 'epg-link');
    const tf1OnE = link.read(e, 'tf1-key');
    clear(e);
    e.exec("DELETE FROM epg_channel_mappings WHERE channel_key = 'm6-key'");
    out.remove = marks(e, 'epg-link');
    out.readGone = link.read(e, 'm6-key');
    out.source = source(e, link);
    out.badReads = ['', 7].map((k) => link.read(e, k));

    const f = open([link]);
    const linkRow = (k) => f.prepare('SELECT epg_channel_id, playlist_id FROM epg_channel_mappings WHERE channel_key = ?').get(k) ?? null;
    const item = (k, extra) => Object.assign({ kind: 'epg-link', key: k, at: AT }, extra);
    out.apply = link.apply(f, item('tf1-key', { value: tf1OnE }));
    out.applyRow = linkRow('tf1-key');
    clear(f);
    out.applyAgain = link.apply(f, item('tf1-key', { value: tf1OnE }));
    out.applyAgainMarks = marks(f, 'epg-link');
    out.applyNoPlaylist = link.apply(f, item('m6-key', { value: noPlaylist }));
    out.applyNoPlaylistRow = linkRow('m6-key');
    out.applyChange = link.apply(f, item('tf1-key', { value: { epg_channel_id: 'TF1.be' } }));
    out.applyChangeRow = linkRow('tf1-key');
    out.failed = [
        link.apply(f, item('tf1-key', { value: null })),
        link.apply(f, item('tf1-key', {})),
        link.apply(f, item('tf1-key', { value: { epg_channel_id: 5 } })),
        link.apply(f, item('tf1-key', { value: { epg_channel_id: '' } })),
        link.apply(f, item('tf1-key', { value: { epg_channel_id: 'X', playlist_id: 3 } })),
        link.apply(f, item('', { value: tf1OnE })),
    ];
    out.failedRow = linkRow('tf1-key');
    out.deleted = link.apply(f, item('tf1-key', { deleted: true }));
    out.deletedRow = linkRow('tf1-key');
    out.deletedAgain = link.apply(f, item('tf1-key', { deleted: true }));
`;

/** The three modules laid in one base, as the app lays them at each start. */
const TOGETHER_BODY = `
    try {
        const g = open(catalog.BACKUP_CATALOG_MODULES);
        out.laid = 'ok';
        out.names = g.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'backup_outbox_%' ORDER BY name").all().map((r) => r.name);
        g.exec("INSERT INTO playlists (id, name, type) VALUES ('p1', 'Compte 1', 'xtream')");
        g.exec("INSERT INTO categories (playlist_id, name, type, xtream_id, hidden) VALUES ('p1', 'Adultes', 'live', 30, 1)");
        g.exec("INSERT INTO vod_source_pins (match_key, playlist_id, content_id, portal_type) VALUES ('tmdb:603', 'p1', 501, 'xtream')");
        g.exec("INSERT INTO epg_channel_mappings (channel_key, epg_channel_id) VALUES ('tf1-key', 'TF1.fr')");
        out.kindsMarked = g.prepare('SELECT kind, count(*) AS n FROM backup_outbox GROUP BY kind ORDER BY kind').all().map((r) => [r.kind, r.n]);
    } catch (error) {
        out.laid = String(error);
    }
`;

const TAKEN = [
    'account',
    'favorite',
    'recent',
    'position',
    'setting',
    'accounts',
    'favorites',
    'recents',
    'positions',
    'settings',
];

describe('backup kinds of the catalog (3R-FIREBASE-TOUT-PETIT)', () => {
    it('lists the three, in this order, each with its own name and branch', () => {
        expect(BACKUP_CATALOG_MODULES).toEqual([
            BACKUP_CATEGORY_MODULE,
            BACKUP_PIN_MODULE,
            BACKUP_EPG_LINK_MODULE,
        ]);
        expect(BACKUP_CATALOG_MODULES.map((m) => [m.kind, m.branch, m.shape])).toEqual([
            ['category', 'categories', 'account'],
            ['pin', 'pins', 'sealed'],
            ['epg-link', 'epg-links', 'sealed'],
        ]);
        expect(BACKUP_CATEGORY_MODULE.keyFields).toEqual(['type', 'xtream_id']);
        const names = BACKUP_CATALOG_MODULES.reduce<string[]>(
            (all, m) => all.concat([m.kind, m.branch]),
            []
        );
        for (const name of names) expect(name).toMatch(/^[a-z-]+$/);
        expect(new Set(names).size).toBe(names.length);
        expect(names.filter((name) => TAKEN.indexOf(name) >= 0)).toEqual([]);
    });

    it('names each trigger after its own kind, never twice', () => {
        const prefix: Record<string, string> = {
            category: 'category_',
            pin: 'pin_',
            'epg-link': 'epg_link_',
        };
        const names: string[] = [];
        for (const m of BACKUP_CATALOG_MODULES)
            for (const trigger of m.triggers) {
                const name = /^CREATE TRIGGER (\S+) /.exec(trigger)?.[1] ?? '';
                expect(name.startsWith(`backup_outbox_${prefix[m.kind]}`)).toBe(true);
                names.push(name);
            }
        expect(names).toHaveLength(8);
        expect(new Set(names).size).toBe(names.length);
    });

    describe('on SQLite', () => {
        let category: Out;
        let pin: Out;
        let link: Out;
        let together: Out;

        beforeAll(() => {
            category = runOnSqlite<Out>(CATEGORY_BODY);
            pin = runOnSqlite<Out>(PIN_BODY);
            link = runOnSqlite<Out>(LINK_BODY);
            together = runOnSqlite<Out>(TOGETHER_BODY);
        }, 120000);

        it('category: marks a hide or a show, once, and nothing else', () => {
            expect(category['visibleInsert']).toEqual([]);
            expect(category['hiddenInsert']).toEqual([['p1|live|30', 'put']]);
            expect(category['conflictInsert']).toEqual([]);
            expect(category['hide']).toEqual([['p1|movies|10', 'put']]);
            expect(category['hideAgain']).toEqual([]);
            expect(category['rename']).toEqual([]);
            expect(category['locked']).toEqual([]);
            expect(category['show']).toEqual([['p1|movies|10', 'put']]);
            expect(category['retire']).toEqual([]);
            expect(category['cascade']).toEqual([]);
            expect(category['cascadeGone']).toBe(0);
        });

        it('category: lists only the hidden ones, and reads type, id and flag', () => {
            expect(category['source']).toEqual(['p1|live|30', 'p1|movies|10']);
            expect(category['readHidden']).toEqual({ type: 'movies', xtream_id: 10, hidden: 1 });
            expect(category['readShown']).toEqual({ type: 'movies', xtream_id: 10, hidden: 0 });
            expect(category['readGone']).toBeNull();
            expect(category['badReads']).toEqual([null, null, null, null, null]);
        });

        it('category: a second PC hides it once, waits for what it lacks, refuses junk', () => {
            expect(category['applyValue']).toEqual({ type: 'live', xtream_id: 30, hidden: 1 });
            expect(category['apply']).toBe('applied');
            expect(category['applyRow']).toBe(1);
            expect(category['applyAgain']).toBe('unchanged');
            expect(category['applyAgainMarks']).toEqual([]);
            expect(category['applyNoField']).toBe('applied');
            expect(category['applyNoFieldRow']).toBe(0);
            expect(category['applyBoolean']).toBe('applied');
            expect(category['applyBooleanRow']).toBe(1);
            // The account's choice, written as the app writes it (it hides
            // the category when the catalog inserts it), one entry each.
            expect(category['choiceAfterApply']).toEqual({
                version: 1,
                categories: [
                    { categoryType: 'live', xtreamId: 30, hidden: true },
                    { categoryType: 'movies', xtreamId: 10, hidden: true },
                ],
            });
            // No category yet: its choice waits for the catalog; no account:
            // nothing written, tried again at the next start.
            expect(category['waiting']).toEqual([
                'applied',
                'waiting',
                'unchanged',
                'applied',
            ]);
            expect(category['waitingChoices']).toEqual([
                {
                    version: 1,
                    categories: [
                        { categoryType: 'live', xtreamId: 30, hidden: true },
                        { categoryType: 'movies', xtreamId: 10, hidden: true },
                        { categoryType: 'series', xtreamId: 99, hidden: false },
                    ],
                },
                null,
            ]);
            expect(category['waitingMarks']).toEqual([]);
            // A choice line it cannot read: left as it is, the row still set.
            expect(category['broken']).toEqual(['waiting', 'applied']);
            expect(category['brokenRow']).toBe(0);
            expect(category['brokenChoice']).toBe('{abîmé');
            expect(category['failed']).toEqual(Array(7).fill('failed'));
            expect(category['failedRows']).toEqual([1, 1]);
            expect(category['deleted']).toBe('applied');
            expect(category['deletedRow']).toBe(0);
            expect(category['deletedAgain']).toBe('unchanged');
        });

        it('pin: marks a pin, a change, a move and an unpin; never a re-save or a cascade', () => {
            expect(pin['insert']).toEqual([['tmdb:603', 'put']]);
            expect(pin['sameAgain']).toEqual([]);
            expect(pin['change']).toEqual([['tmdb:603', 'put']]);
            expect(pin['move']).toEqual([
                ['title:matrix:1999', 'put'],
                ['tmdb:603', 'delete'],
            ]);
            expect(pin['unpin']).toEqual([['title:matrix:1999', 'delete']]);
            expect(pin['cascade']).toEqual([]);
            expect(pin['cascadeGone']).toBe(0);
        });

        it("pin: reads the account, the portal and the provider's id of the title", () => {
            expect(pin['read']).toEqual({ playlist_id: 'p1', portal_type: 'xtream', content_id: 501 });
            expect(pin['readChanged']).toEqual({ playlist_id: 'p2', portal_type: 'xtream', content_id: 777 });
            expect(pin['readStalker']).toEqual({ playlist_id: 'p2', portal_type: 'stalker', content_id: 5 });
            expect(pin['readGone']).toBeNull();
            expect(pin['source']).toEqual(['tmdb:1', 'tmdb:2']);
            expect(pin['badReads']).toEqual([null, null, null]);
        });

        it('pin: a second PC with other content ids pins the same film', () => {
            expect(pin['apply']).toBe('applied');
            expect(pin['applyRow']).toEqual({
                playlist_id: 'p1',
                content_id: 501,
                portal_type: 'xtream',
                updated_at: new Date(1764705600000).toISOString(),
            });
            expect(pin['applyTitle']).toBe('Matrix');
            expect(pin['applyAgain']).toBe('unchanged');
            expect(pin['applyAgainMarks']).toEqual([]);
            expect(pin['waiting']).toBe('waiting');
            expect(pin['waitingRow']).toBeNull();
            expect(pin['failed']).toEqual(Array(8).fill('failed'));
            expect(pin['failedRow']).toBeNull();
            expect(pin['deleted']).toBe('applied');
            expect(pin['deletedRow']).toBeNull();
            expect(pin['deletedAgain']).toBe('unchanged');
        });

        it('epg-link: marks a link, a change and a removal; never a re-save', () => {
            expect(link['insert']).toEqual([
                ['m6-key', 'put'],
                ['tf1-key', 'put'],
            ]);
            expect(link['sameAgain']).toEqual([]);
            expect(link['change']).toEqual([['tf1-key', 'put']]);
            expect(link['remove']).toEqual([['m6-key', 'delete']]);
            expect(link['source']).toEqual(['tf1-key']);
        });

        it('epg-link: reads the channel, and the account only when there is one', () => {
            expect(link['read']).toEqual({ epg_channel_id: 'TF1.fr', playlist_id: 'p1' });
            expect(link['readNoPlaylist']).toEqual({ epg_channel_id: 'M6.fr' });
            expect(link['readNoPlaylistHasField']).toBe(false);
            expect(link['readGone']).toBeNull();
            expect(link['badReads']).toEqual([null, null]);
        });

        it('epg-link: a second PC writes it once, and removes it', () => {
            expect(link['apply']).toBe('applied');
            expect(link['applyRow']).toEqual({ epg_channel_id: 'TF1HD.fr', playlist_id: 'p1' });
            expect(link['applyAgain']).toBe('unchanged');
            expect(link['applyAgainMarks']).toEqual([]);
            expect(link['applyNoPlaylist']).toBe('applied');
            expect(link['applyNoPlaylistRow']).toEqual({ epg_channel_id: 'M6.fr', playlist_id: null });
            expect(link['applyChange']).toBe('applied');
            expect(link['applyChangeRow']).toEqual({ epg_channel_id: 'TF1.be', playlist_id: null });
            expect(link['failed']).toEqual(Array(6).fill('failed'));
            expect(link['failedRow']).toEqual({ epg_channel_id: 'TF1.be', playlist_id: null });
            expect(link['deleted']).toBe('applied');
            expect(link['deletedRow']).toBeNull();
            expect(link['deletedAgain']).toBe('unchanged');
        });

        it('lays the three in one base, each marking only its own kind', () => {
            expect(together['laid']).toBe('ok');
            expect(together['names']).toEqual([
                'backup_outbox_category_ins',
                'backup_outbox_category_upd',
                'backup_outbox_epg_link_del',
                'backup_outbox_epg_link_ins',
                'backup_outbox_epg_link_upd',
                'backup_outbox_pin_del',
                'backup_outbox_pin_ins',
                'backup_outbox_pin_upd',
            ]);
            expect(together['kindsMarked']).toEqual([
                ['category', 1],
                ['epg-link', 1],
                ['pin', 1],
            ]);
        });
    });
});
