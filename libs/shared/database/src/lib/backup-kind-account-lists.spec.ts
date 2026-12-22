import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * 3R-FIREBASE-M3U-FAVORI-RENVOIE-LISTE-F4 (seen on 21 Dec 2026 at 00:41): a
 * favourite added in an M3U list, or a channel watched, sent the whole list
 * to Firebase again — its favourites and history lived in the account's
 * `payload`, with every channel of the list, and any write of `payload`
 * marked the account, even with the same text. Hugo's rule (3R-FIREBASE,
 * 30 Nov 2026): « il ne faudrait vraiment pas créer d'erreur et rien
 * oublier » — so they must still reach every PC, small, on their own.
 *
 * Run on SQLite with the app's own tables and its own write of a whole
 * document (`upsertAppPlaylist`: the codec's row, then the conflict update),
 * as the Electron worker runs it; a new PC reads back what PC 1 sent.
 */

type Out = Record<string, unknown>;

function runOnSqlite(): Out {
    const url = (file: string) =>
        JSON.stringify(pathToFileURL(resolve(__dirname, file)).href);
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const { __databaseConnectionTestHooks: hooks } = await import(${url('connection.ts')});
        const schema = await import(${url('schema.ts')});
        const codec = await import(${url('app-playlist-codec.ts')});
        const conflict = await import(${url('app-playlist-conflict.ts')});
        const outbox = await import(${url('backup-outbox.ts')});
        const items = await import(${url('backup-items.ts')});
        const restore = await import(${url('backup-restore-items.ts')});
        console.log = () => undefined;
        console.warn = () => undefined;
        const AT = 1700000000000;
        const ID = 'm3u-1';
        const base = () => {
            const db = new Database(':memory:');
            db.pragma('foreign_keys = ON');
            for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements, ...hooks.indexMigrationStatements]) {
                try { db.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
            }
            outbox.ensureBackupOutbox(db);
            return db;
        };
        // The app's write of a whole document (playlist.operations.ts, upsertAppPlaylist).
        const save = (db, doc) => {
            const row = codec.buildPlaylistRow(doc);
            drizzle(db).insert(schema.playlists).values(row).onConflictDoUpdate({ target: schema.playlists.id, set: conflict.playlistConflictUpdate(row, doc) }).run();
        };
        // What the app reads back, then edits and saves again.
        const load = (db, id) => {
            const row = drizzle(db).select().from(schema.playlists).all().find((r) => r.id === id);
            return row === undefined ? null : codec.parseAppPlaylist(row);
        };
        const marks = (db) => outbox.readBackupMarks(db, 100000).map((m) => [m.kind, m.key, m.op]);
        const clear = (db) => db.prepare('DELETE FROM backup_outbox').run();
        const channel = (n) => ({ id: 'c' + n, url: 'http://iptv.test:8080/live/hugo/secret/' + n + '.ts', name: 'Chaîne ' + n, group: { title: 'FR' } });
        const out = {};

        // PC 1: an M3U list of 300 channels, saved, then read and saved once as the app does.
        const pc1 = base();
        save(pc1, {
            _id: ID, title: 'Famille', url: 'http://iptv.test:8080/get.php?u=hugo&p=secret', count: 300,
            importDate: '2026-12-01T00:00:00.000Z', lastUsage: '2026-12-02T00:00:00.000Z',
            favorites: [], recentlyViewed: [], autoRefresh: false,
            playlist: { header: { raw: '#EXTM3U' }, items: Array.from({ length: 300 }, (_, n) => channel(n)) },
        });
        save(pc1, load(pc1, ID));
        clear(pc1);

        // The same document written again, unchanged.
        save(pc1, load(pc1, ID));
        out.sameAgain = marks(pc1);
        clear(pc1);

        // A favourite added (favorites-events.ts: the whole document, read then written).
        const fav = load(pc1, ID);
        fav.favorites = [channel(7).url];
        save(pc1, fav);
        out.favorite = marks(pc1);
        clear(pc1);

        // A channel watched (playlists.service.ts, addM3uRecentlyViewed: the same way).
        const seen = load(pc1, ID);
        seen.recentlyViewed = [{ ...channel(9), viewedAt: '2026-12-21T08:00:00.000Z' }];
        save(pc1, seen);
        out.watched = marks(pc1);

        // What leaves for each mark: the account, without the lists; the lists, sealed.
        const accountValue = items.readBackupItem(pc1, { kind: 'account', key: ID });
        const payload = JSON.parse(accountValue.payload);
        out.accountPayloadHasLists = ['favorites', 'recentlyViewed'].filter((k) => k in payload);
        out.accountPayloadItems = payload.playlist.items.length;
        out.listsValue = items.readBackupItem(pc1, { kind: 'account-lists', key: ID });
        out.listsShape = outbox.backupKindModule('account-lists')?.shape ?? null;
        out.listsBytes = JSON.stringify(out.listsValue ?? {}).length;
        out.accountBytes = JSON.stringify(accountValue).length;
        clear(pc1);

        // The list renamed: the account leaves, the lists do not.
        const renamed = load(pc1, ID);
        renamed.title = 'Famille 2';
        save(pc1, renamed);
        out.renamed = marks(pc1);
        clear(pc1);

        // What PC 1 sent, as the read-back of another PC hands it.
        const remoteAccount = { kind: 'account', key: ID, at: AT, value: items.readBackupItem(pc1, { kind: 'account', key: ID }) };
        const remoteLists = { kind: 'account-lists', key: ID, at: AT, value: items.readBackupItem(pc1, { kind: 'account-lists', key: ID }) };

        // PC 2, a new PC: both read back.
        const pc2 = base();
        out.pc2Restored = restore.applyBackupItems(pc2, [remoteAccount, remoteLists]);
        const back = load(pc2, ID);
        out.pc2 = { title: back.title, favorites: back.favorites, recentlyViewed: back.recentlyViewed, items: back.playlist.items.length };
        out.pc2Marks = marks(pc2);
        out.pc2Again = restore.applyBackupItems(pc2, [remoteAccount, remoteLists]);

        // PC 3: a backup an older app sent — the lists inside the account's payload, no lists item.
        const pc3 = base();
        const oldPayload = { ...JSON.parse(remoteAccount.value.payload), favorites: [channel(7).url], recentlyViewed: [{ ...channel(9), viewedAt: '2026-12-21T08:00:00.000Z' }] };
        out.pc3Restored = restore.applyBackupItems(pc3, [{ ...remoteAccount, value: { ...remoteAccount.value, payload: JSON.stringify(oldPayload) } }]);
        const old = load(pc3, ID);
        out.pc3 = { favorites: old.favorites, recentlyViewed: old.recentlyViewed };

        // PC 4: the lists arrive before their account; then both.
        const pc4 = base();
        out.pc4Alone = restore.applyBackupItems(pc4, [remoteLists]);
        out.pc4Both = restore.applyBackupItems(pc4, [remoteAccount, remoteLists]);
        out.pc4Favorites = load(pc4, ID).favorites;

        // PC 1: both lists emptied, then the account deleted.
        const emptied = load(pc1, ID);
        emptied.favorites = [];
        emptied.recentlyViewed = [];
        save(pc1, emptied);
        out.emptied = marks(pc1);
        // ... read back on PC 2: its lists emptied too, nothing left to send.
        out.pc2Emptied = restore.applyBackupItems(pc2, [{ kind: 'account-lists', key: ID, at: AT + 10, deleted: true }]);
        out.pc2AfterEmpty = { favorites: load(pc2, ID).favorites, recentlyViewed: load(pc2, ID).recentlyViewed };
        out.pc2MarksAfterEmpty = marks(pc2);
        clear(pc1);
        const again = load(pc1, ID);
        again.favorites = [channel(3).url];
        save(pc1, again);
        clear(pc1);
        pc1.prepare('DELETE FROM playlists WHERE id = ?').run(ID);
        out.deleted = marks(pc1);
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

const FAVORITE = 'http://iptv.test:8080/live/hugo/secret/7.ts';

describe('an M3U list: a favourite or a channel watched never sends the whole list again (3R-FIREBASE-M3U-FAVORI-RENVOIE-LISTE-F4)', () => {
    let out: Out;

    beforeAll(() => {
        out = runOnSqlite();
    }, 60_000);

    it('the same document written again marks nothing', () => {
        expect(out['sameAgain']).toEqual([]);
    });

    it('a favourite added marks the lists only, never the account', () => {
        expect(out['favorite']).toEqual([['account-lists', 'm3u-1', 'put']]);
    });

    it('a channel watched marks the lists only, never the account', () => {
        expect(out['watched']).toEqual([['account-lists', 'm3u-1', 'put']]);
    });

    it('the account leaves without the lists; the lists leave alone, sealed and small', () => {
        expect(out['accountPayloadHasLists']).toEqual([]);
        expect(out['accountPayloadItems']).toBe(300);
        expect(out['listsShape']).toBe('sealed');
        expect(out['listsValue']).toEqual({
            favorites: JSON.stringify([FAVORITE]),
            recently_viewed: expect.stringContaining('/9.ts'),
        });
        // The 300 channels stay in the account: the lists weigh a hundredth of it.
        expect(out['listsBytes'] as number).toBeLessThan(
            (out['accountBytes'] as number) / 100
        );
    });

    it('the list renamed sends the account, not the lists', () => {
        expect(out['renamed']).toEqual([['account', 'm3u-1', 'put']]);
    });

    it('a new PC gets the list back with its favourites and its history', () => {
        expect(out['pc2Restored']).toMatchObject({ applied: 2, failed: 0 });
        expect(out['pc2']).toEqual({
            title: 'Famille 2',
            favorites: [FAVORITE],
            recentlyViewed: [
                expect.objectContaining({
                    id: 'c9',
                    viewedAt: '2026-12-21T08:00:00.000Z',
                }),
            ],
            items: 300,
        });
        expect(out['pc2Marks']).toEqual([]);
        expect(out['pc2Again']).toMatchObject({ applied: 0, unchanged: 2 });
    });

    it('a backup an older app sent (the lists in the payload) still brings them back', () => {
        expect(out['pc3Restored']).toMatchObject({ applied: 1, failed: 0 });
        expect(out['pc3']).toEqual({
            favorites: [FAVORITE],
            recentlyViewed: [expect.objectContaining({ id: 'c9' })],
        });
    });

    it('the lists wait for their account, then follow it', () => {
        expect(out['pc4Alone']).toMatchObject({ waiting: 1, applied: 0 });
        expect(out['pc4Both']).toMatchObject({ applied: 2, waiting: 0 });
        expect(out['pc4Favorites']).toEqual([FAVORITE]);
    });

    it('both lists emptied: deleted in Firebase, and emptied on the other PC', () => {
        expect(out['emptied']).toEqual([['account-lists', 'm3u-1', 'delete']]);
        expect(out['pc2Emptied']).toMatchObject({ applied: 1, failed: 0 });
        expect(out['pc2AfterEmpty']).toEqual({
            favorites: [],
            recentlyViewed: [],
        });
        expect(out['pc2MarksAfterEmpty']).toEqual([]);
    });

    it('the account deleted takes its lists out of Firebase too', () => {
        expect(out['deleted']).toEqual(
            expect.arrayContaining([
                ['account', 'm3u-1', 'delete'],
                ['account-lists', 'm3u-1', 'delete'],
            ])
        );
        expect((out['deleted'] as unknown[]).length).toBe(2);
    });
});
