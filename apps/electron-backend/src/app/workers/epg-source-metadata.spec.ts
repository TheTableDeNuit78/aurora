import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Exercise worker SQL with Electron's native SQLite binding, including upgrades. */
function runDatabaseScenario(scenario: string): unknown {
    const moduleUrl = pathToFileURL(resolve(__dirname, 'epg-database.ts')).href;
    const connectionUrl = pathToFileURL(
        resolve(process.cwd(), 'libs/shared/database/src/lib/connection.ts')
    ).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { EpgDatabase, EpgDatabaseSourceClearOperation, EpgDatabaseClearOperation }
            = await import(${JSON.stringify(moduleUrl)});
        const { __databaseConnectionTestHooks } = await import(${JSON.stringify(connectionUrl)});
        const sqlite = new Database(':memory:');
        const statements = __databaseConnectionTestHooks.createTableStatements
            .filter(sql => /(?:TABLE|INDEX|TRIGGER) IF NOT EXISTS (?:idx_)?epg_/.test(sql));
        for (const sql of statements) sqlite.exec(sql);
        class SharedDatabase { constructor() { return sqlite; } }
        const worker = new EpgDatabase(SharedDatabase);
        const clear = new EpgDatabaseSourceClearOperation(SharedDatabase);
        const importSource = (source, programs = true, clearFirst = false) => {
            worker.insertChannels([{
                id: 'shared', displayName: [{ value: source + ' News' }],
                icon: [{ src: source + '.png' }], url: [source + '.website']
            }], source, clearFirst);
            if (programs) worker.insertPrograms([{
                channel: 'shared', start: '2099-01-01T00:00:00Z',
                stop: '2099-01-01T01:00:00Z', title: [{value: source}]
            }], source);
        };
        const channel = () => sqlite.prepare('SELECT * FROM epg_channels WHERE id = ?').get('shared');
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

describe('source-owned XMLTV channel metadata', () => {
    it.each(['A', 'B'])(
        'restores the survivor when removing %s, then removes the final owner',
        (removed) => {
            const survivor = removed === 'A' ? 'B' : 'A';
            const result = runDatabaseScenario(`
            importSource('A'); importSource('B');
            clear.run('${removed}');
            clear.run('${removed}');
            const surviving = channel();
            const programs = sqlite.prepare('SELECT source_url FROM epg_programs').all();
            clear.run('${survivor}');
            process.stdout.write(JSON.stringify({ surviving, programs, remaining: channel() ?? null }));
        `);
            expect(result).toEqual({
                surviving: expect.objectContaining({
                    display_name: `${survivor} News`,
                    icon_url: `${survivor}.png`,
                    url: `${survivor}.website`,
                    source_url: survivor,
                }),
                programs: [{ source_url: survivor }],
                remaining: null,
            });
        }
    );

    it.each(['same tick', 'clock rollback'])(
        'restores the latest surviving write across %s and source upserts',
        (clockMode) => {
            expect(
                runDatabaseScenario(`
            let timestamp = '2026-09-06T10:00:00.000Z';
            sqlite.function('strftime', { varargs: true }, () => timestamp);
            importSource('A');
            if ('${clockMode}' === 'clock rollback') timestamp = '2026-09-06T09:00:00.000Z';
            importSource('Z');
            importSource('M');
            clear.run('M');
            const first = channel();
            importSource('A');
            importSource('M');
            clear.run('M');
            const updated = channel();
            importSource('Z', true, true);
            importSource('M');
            clear.run('M');
            process.stdout.write(JSON.stringify({first, updated, refreshed: channel()}));
        `)
            ).toEqual({
                first: expect.objectContaining({
                    display_name: 'Z News',
                    icon_url: 'Z.png',
                    url: 'Z.website',
                    source_url: 'Z',
                }),
                updated: expect.objectContaining({
                    display_name: 'A News',
                    icon_url: 'A.png',
                    url: 'A.website',
                    source_url: 'A',
                }),
                refreshed: expect.objectContaining({
                    display_name: 'Z News',
                    icon_url: 'Z.png',
                    url: 'Z.website',
                    source_url: 'Z',
                }),
            });
        }
    );

    it('retains metadata-only owners during another source refresh and removal', () => {
        expect(
            runDatabaseScenario(`
            importSource('A', false); importSource('B', false);
            worker.insertChannels([], 'A', true);
            clear.run('A');
            const surviving = channel();
            clear.run('B');
            process.stdout.write(JSON.stringify({surviving, remaining: channel() ?? null}));
        `)
        ).toEqual({
            surviving: expect.objectContaining({
                display_name: 'B News',
                source_url: 'B',
            }),
            remaining: null,
        });
    });

    it('upgrades an existing ledger without losing snapshots and orders subsequent imports', () => {
        expect(
            runDatabaseScenario(`
            importSource('A'); importSource('Z');
            sqlite.exec('ALTER TABLE epg_channel_sources DROP COLUMN write_order');
            const migration = __databaseConnectionTestHooks.columnMigrationStatements
                .find(sql => sql.startsWith('ALTER TABLE epg_channel_sources'));
            sqlite.exec(migration);
            const snapshots = sqlite.prepare('SELECT source_url, write_order FROM epg_channel_sources ORDER BY source_url').all();
            importSource('Z'); importSource('M');
            clear.run('M');
            process.stdout.write(JSON.stringify({ snapshots, surviving: channel() }));
        `)
        ).toEqual({
            snapshots: [
                { source_url: 'A', write_order: 0 },
                { source_url: 'Z', write_order: 0 },
            ],
            surviving: expect.objectContaining({
                display_name: 'Z News',
                source_url: 'Z',
            }),
        });
    });

    it('removes an orphan whose original owner disappeared during refresh', () => {
        expect(
            runDatabaseScenario(`
            importSource('A', false); importSource('B', false);
            worker.insertChannels([], 'A', true);
            clear.run('B');
            process.stdout.write(JSON.stringify(channel() ?? null));
        `)
        ).toBeNull();
    });

    it('restores metadata before a refresh removes the last writer provenance', () => {
        expect(
            runDatabaseScenario(`
            importSource('A'); importSource('B');
            worker.insertChannels([], 'B', true);
            clear.run('B');
            process.stdout.write(JSON.stringify(channel()));
        `)
        ).toEqual(
            expect.objectContaining({
                display_name: 'A News',
                icon_url: 'A.png',
                source_url: 'A',
            })
        );
    });

    it('neutralizes ambiguous legacy metadata while preserving surviving programmes', () => {
        expect(
            runDatabaseScenario(`
            importSource('A'); importSource('B');
            sqlite.exec('DROP TABLE IF EXISTS epg_channel_sources');
            for (const sql of statements) sqlite.exec(sql);
            clear.run('B');
            process.stdout.write(JSON.stringify(channel()));
        `)
        ).toEqual(
            expect.objectContaining({
                display_name: 'shared',
                icon_url: null,
                url: null,
                source_url: 'A',
                updated_at: null,
            })
        );
    });

    it('clears all metadata and permits a clean reimport', () => {
        expect(
            runDatabaseScenario(`
            importSource('A'); importSource('B');
            new EpgDatabaseClearOperation(SharedDatabase).run();
            const count = sqlite.prepare('SELECT count(*) AS count FROM epg_channel_sources').get().count;
            importSource('C');
            clear.run('C');
            process.stdout.write(JSON.stringify({ count, remaining: channel() ?? null }));
        `)
        ).toEqual({ count: 0, remaining: null });
    });
});

// A transaction of the guide shuts every other writer out, and they give up
// after 5 s: a favourite or a resume point was lost
// (3R-GUIDE-PUBLICATION-TIENT-LA-BASE-F4, 3R-GUIDE-SOURCE-OTEE-BLOQUE-LANCEMENT-F4).
describe('a guide that leaves the base to the other writers', () => {
    const prelude = `
        const named = (id) => ({ id, displayName: [{ value: id }], icon: [], url: [] });
        const publish = (programmes, between = () => {}, channels = [named('shared')]) => {
            for (const { name } of sqlite.prepare("SELECT name FROM sqlite_temp_master WHERE name LIKE 'epg_import_%' AND type = 'table'").all())
                sqlite.exec('DROP TABLE temp.' + name);
            const next = worker.createImport('A');
            next.insertPrograms(programmes);
            if (channels.length) next.insertChannels(channels);
            const compare = next.compare.bind(next);
            next.compare = () => { compare(); between(); between = () => {}; };
            next.commit();
        };
        const programme = (title, start = '2099-01-01T00:00:00Z', stop = '2099-01-01T01:00:00Z', channel = 'shared') =>
            ({ channel, start, stop, title: [{ value: title }] });
        const yesterday = new Date(Date.now() - 86400000).toISOString();
        const rows = () => sqlite.prepare('SELECT title, stop FROM epg_programs ORDER BY title').all();
        const sound = () => sqlite.exec("INSERT INTO epg_programs_fts(epg_programs_fts, rank) VALUES ('integrity-check', 1)");
        // As the import sets it: changed later, it would drop every temp table.
        sqlite.pragma('temp_store = FILE');
        sqlite.exec('CREATE TEMP TABLE writes (kind, title)');
        for (const [kind, row] of [['INSERT', 'new'], ['UPDATE', 'new'], ['DELETE', 'old']])
            sqlite.exec("CREATE TEMP TRIGGER on_" + kind + " AFTER " + kind + " ON main.epg_programs BEGIN INSERT INTO writes VALUES ('" + kind + "', " + row + ".title); END");
        const writes = () => {
            const seen = sqlite.prepare('SELECT kind, title FROM writes ORDER BY kind, title').all().map(w => w.kind + ' ' + w.title);
            sqlite.exec('DELETE FROM writes');
            return seen;
        };
    `;

    it('writes only what a refresh changes, and ends on the same guide', () => {
        const result = runDatabaseScenario(`${prelude}
            publish([programme('Kept'), programme('Moved'), programme('Gone'), programme('Archive', yesterday)]);
            writes();
            publish([
                programme('Kept'), programme('Moved', undefined, '2099-01-01T01:30:00Z'), programme('New'),
                programme('Twice'), programme('Twice', undefined, '2099-01-01T03:00:00Z'),
                programme('Nowhere', undefined, undefined, 'undeclared')
            ]);
            sound();
            const seen = writes();
            publish([programme('Lost')], undefined, []);
            process.stdout.write(JSON.stringify({ guide: rows(), writes: seen, withoutChannel: writes() }));
        `) as {
            guide: { title: string; stop: string }[];
            writes: string[];
            withoutChannel: string[];
        };
        expect(result.withoutChannel).toEqual([]);
        expect(result.writes).toEqual([
            'DELETE Gone',
            'INSERT New',
            'INSERT Twice',
            'UPDATE Moved',
        ]);
        expect(result.guide.map(({ title }) => title)).toEqual([
            'Archive',
            'Kept',
            'Moved',
            'New',
            'Twice',
        ]);
        const stopOf = (name: string) =>
            result.guide.find(({ title }) => title === name)?.stop;
        expect(stopOf('Moved')).toBe('2099-01-01T01:30:00Z');
        expect(stopOf('Twice')).toBe('2099-01-01T03:00:00Z');
    });

    it('publishes the whole feed when the guide was emptied since the comparison', () => {
        const result = runDatabaseScenario(`${prelude}
            const feed = [programme('One'), programme('Two')];
            publish(feed);
            publish(feed, () => new EpgDatabaseClearOperation(SharedDatabase).run());
            sound();
            process.stdout.write(JSON.stringify(rows().map(row => row.title)));
        `);
        expect(result).toEqual(['One', 'Two']);
    });

    it('publishes a channel at a time, whole, its date last, and goes on after a cut', () => {
        const result = runDatabaseScenario(`${prelude}
            const ids = ['one', 'three', 'two'];
            const feed = (title, ids) => ids.map(id => programme(title + ' ' + id, undefined, undefined, id));
            publish(feed('Old', ids), undefined, ids.map(named));
            sqlite.exec("UPDATE epg_channel_sources SET updated_at = '2000-01-01T00:00:00Z'");
            const fresh = () => sqlite.prepare("SELECT count(*) AS n FROM epg_channel_sources WHERE updated_at > '2001'").get().n;
            let clock = 0;
            performance.now = () => (clock += 1000);
            const pauses = [];
            Atomics.wait = (_array, _index, _value, ms) => {
                pauses.push({ open: sqlite.inTransaction, long: ms > 100, guide: rows().map(row => row.title), fresh: fresh() });
                if (pauses.length === 2) throw new Error('cut');
                return 'timed-out';
            };
            const next = ['five', ...ids];
            const refresh = () => publish(feed('New', next), undefined, next.map(named));
            let cut = '';
            try { refresh(); } catch (error) { cut = error.message; }
            writes();
            Atomics.wait = () => 'timed-out';
            refresh();
            sound();
            process.stdout.write(JSON.stringify({ cut, pauses, left: writes(), guide: rows().map(row => row.title), fresh: fresh() }));
        `);
        const pause = { open: false, long: true, fresh: 0 };
        expect(result).toEqual({
            cut: 'cut',
            pauses: [
                {
                    ...pause,
                    guide: ['New five', 'Old one', 'Old three', 'Old two'],
                },
                {
                    ...pause,
                    guide: ['New five', 'New one', 'Old three', 'Old two'],
                },
            ],
            left: [
                'DELETE Old three',
                'DELETE Old two',
                'INSERT New three',
                'INSERT New two',
            ],
            guide: ['New five', 'New one', 'New three', 'New two'],
            fresh: 4,
        });
    });

    it('drops the only source at once, its search index and trigger sound', () => {
        const result = runDatabaseScenario(`${prelude}
            sqlite.exec('DROP TRIGGER on_DELETE');
            publish([programme('One'), programme('Two')]);
            const trigger = () => sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'epg_programs_ad'").get().sql;
            const sql = trigger();
            sqlite.exec('CREATE TABLE one_by_one (id)');
            sqlite.exec('DROP TRIGGER epg_programs_ad');
            sqlite.exec(sql.replace('BEGIN', 'BEGIN INSERT INTO one_by_one VALUES (old.id);'));
            const watched = trigger();
            // SQLite's own plan: « Clear » drops the table, a loop goes row by row.
            const exec = sqlite.exec.bind(sqlite);
            const atOnce = [];
            sqlite.exec = (sql) => {
                if (sql === 'DELETE FROM epg_programs')
                    atOnce.push(sqlite.prepare('EXPLAIN ' + sql).all().some(step => step.opcode === 'Clear'));
                return exec(sql);
            };
            const keys = () => sqlite.pragma('foreign_keys', { simple: true });
            clear.run('A');
            const left = { rows: rows(), channel: channel() ?? null };
            const oneByOne = sqlite.prepare('SELECT count(*) AS n FROM one_by_one').get().n;
            sound();
            const same = trigger() === watched;
            publish([programme('Three')]);
            sound();
            const found = sqlite.prepare("SELECT count(*) AS n FROM epg_programs_fts WHERE epg_programs_fts MATCH 'Three OR One'").get().n;
            const kept = keys();
            new EpgDatabaseClearOperation(SharedDatabase).run();
            sound();
            process.stdout.write(JSON.stringify({ left, oneByOne, same, found, atOnce, keys: [kept, keys()], cleared: rows() }));
        `);
        expect(result).toEqual({
            left: { rows: [], channel: null },
            oneByOne: 0,
            same: true,
            found: 1,
            atOnce: [true, true],
            keys: [1, 1],
            cleared: [],
        });
    });

    it('keeps the programmes without a source, asked without walking the guide', () => {
        const result = runDatabaseScenario(`${prelude}
            for (const sql of __databaseConnectionTestHooks.indexMigrationStatements)
                if (/ ON epg_/.test(sql)) sqlite.exec(sql);
            publish([programme('Mine')]);
            sqlite.exec("INSERT INTO epg_programs (channel_id, start, stop, title) VALUES ('shared', '2099-01-02', '2099-01-03', 'Before the sources')");
            const prepare = sqlite.prepare.bind(sqlite);
            let asked = [];
            sqlite.prepare = (sql) => {
                if (sql.startsWith('SELECT 1 WHERE'))
                    asked = prepare('EXPLAIN QUERY PLAN ' + sql).all({ sourceUrl: 'A' }).map(step => step.detail).filter(step => step.includes('epg_programs'));
                return prepare(sql);
            };
            clear.run('A');
            process.stdout.write(JSON.stringify({ asked: asked.map(step => step.split(' ')[0]), left: rows().map(row => row.title) }));
        `);
        expect(result).toEqual({
            asked: ['SEARCH', 'SEARCH', 'SEARCH'],
            left: ['Before the sources'],
        });
    });

    it('drops one source among others in short transactions, a pause between two, its ids in order', () => {
        const result = runDatabaseScenario(`${prelude}
            for (const sql of __databaseConnectionTestHooks.indexMigrationStatements)
                if (/ ON epg_/.test(sql)) sqlite.exec(sql);
            importSource('B');
            publish(Array.from({ length: 1200 }, (_, index) => programme('Row ' + index)));
            // The index of the sources gives them by date: the other way round.
            sqlite.exec("UPDATE epg_programs SET start = '2099-01-01 ' || (9999 - id) WHERE source_url = 'A'");
            const gone = [];
            sqlite.function('note_gone', (id) => void gone.push(id));
            sqlite.exec('CREATE TEMP TRIGGER gone AFTER DELETE ON epg_programs BEGIN SELECT note_gone(old.id); END');
            let clock = 0;
            performance.now = () => (clock += 1000);
            const pauses = [];
            Atomics.wait = (_array, _index, _value, ms) => {
                pauses.push({ open: sqlite.inTransaction, long: ms > 100, left: rows().length });
                return 'timed-out';
            };
            clear.run('A');
            sound();
            const inOrder = gone.length === 1200 && gone.every((id, index) => index === 0 || id > gone[index - 1]);
            process.stdout.write(JSON.stringify({ pauses, inOrder, left: rows().map(row => row.title), source: channel().source_url }));
        `);
        expect(result).toEqual({
            pauses: [
                { open: false, long: true, left: 701 },
                { open: false, long: true, left: 201 },
            ],
            inOrder: true,
            left: ['B'],
            source: 'B',
        });
    });
});
