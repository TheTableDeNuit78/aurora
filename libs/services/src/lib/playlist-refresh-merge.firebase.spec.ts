import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * 3R-FIREBASE-M3U-RAFRAICHI-RENVOIE-LISTE-F1 (21 Dec 2026): refreshing an M3U
 * list — by hand, or at each start for a list in auto-update — sent the whole
 * list to Firebase again even when nothing had changed: the refresh gave every
 * channel a new random id, set the import date and the last use to now, and
 * put its own date in the account's `payload`. A channel watched also kept the
 * id of a channel the refresh had thrown away.
 *
 * Run on SQLite with the app's own tables, as the Electron worker runs them:
 * the list read back (`getPlaylistById`), the refresh merged into it
 * (`mergeRefreshedPlaylist`), the whole document written again
 * (`upsertAppPlaylist`: the codec's row, then the conflict update).
 */

type Out = Record<string, unknown>;

/** Run once for both suites below. */
let ran: Out | undefined;
const results = (): Out => (ran ??= runOnSqlite());

function runOnSqlite(): Out {
    const url = (file: string) =>
        JSON.stringify(pathToFileURL(resolve(__dirname, file)).href);
    const db = (file: string) =>
        url(`../../../shared/database/src/lib/${file}`);
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        // A CommonJS module: under ESM its functions sit on the default export.
        const parser = await import('iptv-playlist-parser');
        const parse = parser.parse ?? parser.default.parse;
        const { __databaseConnectionTestHooks: hooks } = await import(${db('connection.ts')});
        const schema = await import(${db('schema.ts')});
        const codec = await import(${db('app-playlist-codec.ts')});
        const conflict = await import(${db('app-playlist-conflict.ts')});
        const outbox = await import(${db('backup-outbox.ts')});
        const items = await import(${db('backup-items.ts')});
        const restore = await import(${db('backup-restore-items.ts')});
        const { createPlaylistObject } = await import(${url('../../../shared/m3u-utils/src/lib/playlist.utils.ts')});
        const { preserveAutoUpdatedPlaylistFields } = await import(${url('../../../../apps/electron-backend/src/app/events/playlist-source.ts')});
        const { mergeRefreshedPlaylist } = await import(${url('playlist-refresh-merge.ts')});
        console.log = () => undefined;
        console.warn = () => undefined;
        const ID = 'm3u-1';
        const SOURCE = 'http://iptv.test:8080/get.php?u=hugo&p=secret';
        const base = () => {
            const db = new Database(':memory:');
            db.pragma('foreign_keys = ON');
            for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements, ...hooks.indexMigrationStatements]) {
                try { db.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
            }
            outbox.ensureBackupOutbox(db);
            return db;
        };
        const save = (db, doc) => {
            const row = codec.buildPlaylistRow(doc);
            drizzle(db).insert(schema.playlists).values(row).onConflictDoUpdate({ target: schema.playlists.id, set: conflict.playlistConflictUpdate(row, doc) }).run();
        };
        const load = (db, id) => {
            const row = drizzle(db).select().from(schema.playlists).all().find((r) => r.id === id);
            return row === undefined ? null : codec.parseAppPlaylist(row);
        };
        const rawRow = (db, id) => db.prepare('SELECT payload, update_date AS updateDate FROM playlists WHERE id = ?').get(id);
        const marks = (db) => outbox.readBackupMarks(db, 100000).map((m) => [m.kind, m.key, m.op]);
        const clear = (db) => db.prepare('DELETE FROM backup_outbox').run();
        const channelUrl = (n) => 'http://iptv.test:8080/live/hugo/secret/' + n + '.ts';
        const m3u = (channels) => '#EXTM3U\\n' + channels.map((c) => '#EXTINF:-1 tvg-id="t' + c.n + '" group-title="FR",' + c.name + '\\n' + c.url + '\\n').join('');
        const channels = (count) => Array.from({ length: count }, (_, n) => ({ n, name: 'Chaîne ' + n, url: channelUrl(n) }));
        // The download, parsed, as the refresh worker builds it (playlist-refresh.worker.ts).
        const downloaded = (list) => createPlaylistObject('Famille', parse(m3u(list)), SOURCE, 'URL');
        // The same, its header naming its guide.
        const GUIDE = 'http://epg.test/guide.xml';
        const guided = (list) => createPlaylistObject('Famille', parse(m3u(list).replace('#EXTM3U', '#EXTM3U x-tvg-url="' + GUIDE + '"')), SOURCE, 'URL');
        // A refresh by hand (PLAYLIST_REFRESH, then updatePlaylist) or at the start (autoUpdatePlaylists, then updateManyPlaylists).
        const refresh = (db, list, auto, download = downloaded) => {
            const current = load(db, ID);
            const fresh = download(list);
            save(db, mergeRefreshedPlaylist(current, auto ? preserveAutoUpdatedPlaylistFields(fresh, current) : fresh, ID));
        };
        const ids = (db) => load(db, ID).playlist.items.map((item) => item.id);
        const out = {};

        // PC 1: the list imported a while ago, in auto-update, a favourite and a channel watched.
        const pc1 = base();
        const imported = { ...downloaded(channels(300)), _id: ID, autoRefresh: true, importDate: '2026-12-01T00:00:00.000Z', lastUsage: '2026-12-02T00:00:00.000Z' };
        save(pc1, imported);
        const seen = load(pc1, ID);
        const watched = seen.playlist.items[9];
        seen.favorites = [seen.playlist.items[7].url];
        seen.recentlyViewed = [{ source: 'm3u', id: watched.url, url: watched.url, title: watched.name, channel_id: watched.id, viewedAt: '2026-12-21T08:00:00.000Z' }];
        save(pc1, seen);
        const before = ids(pc1);
        // Its first refresh since the import (the list moves to « updated »).
        refresh(pc1, channels(300), true);
        clear(pc1);

        // (1) The same list again, at the next start and then by hand: nothing to send.
        refresh(pc1, channels(300), true);
        out.sameAuto = marks(pc1);
        clear(pc1);
        refresh(pc1, channels(300), false);
        out.sameByHand = marks(pc1);
        clear(pc1);
        out.idsKept = ids(pc1).every((id, n) => id === before[n]);

        // (5) The import date and the last use are the list's; the refresh date lives in its column only.
        const after = load(pc1, ID);
        out.dates = { importDate: after.importDate, lastUsage: after.lastUsage, updateDate: typeof after.updateDate };
        const row = rawRow(pc1, ID);
        out.payloadHasUpdateDate = 'updateDate' in JSON.parse(row.payload);
        out.columnUpdateDate = typeof row.updateDate;

        // (2) A channel added: the account leaves; the 300 keep their ids, the new one gets its own.
        refresh(pc1, channels(301), true);
        out.added = marks(pc1);
        clear(pc1);
        const withNew = ids(pc1);
        out.addedKept = withNew.slice(0, 300).every((id, n) => id === before[n]);
        out.addedNew = typeof withNew[300] === 'string' && withNew[300].length > 0 && !before.includes(withNew[300]);

        // (3) A channel renamed by the provider (same address): its id stays, the channel watched still finds it.
        const renamed = channels(301).map((c) => (c.n === 9 ? { ...c, name: 'Chaîne 9 HD' } : c));
        refresh(pc1, renamed, false);
        out.renamed = marks(pc1);
        clear(pc1);
        const back = load(pc1, ID);
        const found = back.playlist.items.find((item) => item.id === back.recentlyViewed[0].channel_id);
        out.watchedFound = found ? found.name : null;
        out.favorites = back.favorites;

        // (4) The same address twice (two qualities of one stream): each keeps its own id, in order.
        const pc2 = base();
        const twice = [{ n: 0, name: 'A', url: channelUrl(0) }, { n: 1, name: 'A bis', url: channelUrl(0) }, { n: 2, name: 'B', url: channelUrl(2) }];
        save(pc2, { ...downloaded(twice), _id: ID, autoRefresh: true });
        const twiceBefore = ids(pc2);
        refresh(pc2, twice, true);
        clear(pc2);
        refresh(pc2, twice, false);
        out.twiceMarks = marks(pc2);
        out.twiceKept = ids(pc2).every((id, n) => id === twiceBefore[n]);
        out.twiceDistinct = new Set(ids(pc2)).size;

        // (6) A list just added by its address, as the app adds it (createPlaylistObject, written once:
        // no EPG list of its own, no refresh state) — its first favourite, then its first refresh.
        const firstWrites = (download, auto) => {
            const pc = base();
            save(pc, { ...download(channels(4)), _id: ID, autoRefresh: auto });
            clear(pc);
            const fav = load(pc, ID);
            fav.favorites = [channelUrl(1)];
            save(pc, fav);
            const favorite = marks(pc);
            clear(pc);
            refresh(pc, channels(4), auto, download);
            const refreshed = marks(pc);
            clear(pc);
            return { pc, favorite, refreshed };
        };
        const plain = firstWrites(downloaded, false);
        out.firstFavorite = plain.favorite;
        out.firstRefresh = plain.refreshed;
        const withGuide = firstWrites(guided, true);
        out.guidedFavorite = withGuide.favorite;
        out.guidedRefresh = withGuide.refreshed;
        // ... refreshed before anything else (at the next start, in auto-update).
        const pc3 = base();
        save(pc3, { ...downloaded(channels(4)), _id: ID, autoRefresh: true });
        clear(pc3);
        refresh(pc3, channels(4), true);
        out.refreshFirst = marks(pc3);

        // (7) The guide still leaves with the account, and comes back on a new PC.
        const account = items.readBackupItem(withGuide.pc, { kind: 'account', key: ID });
        const sent = JSON.parse(account.payload);
        out.guideSent = { epgUrls: sent.epgUrls, detectedEpgUrls: sent.detectedEpgUrls, column: account.epg_urls };
        const pc4 = base();
        out.guideRestored = restore.applyBackupItems(pc4, [{ kind: 'account', key: ID, at: 1700000000000, value: account }]);
        const back4 = load(pc4, ID);
        out.guideBack = { epgUrls: back4.epgUrls, detectedEpgUrls: back4.detectedEpgUrls };
        out.guideBackMarks = marks(pc4);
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

describe('an M3U list refreshed never sends the whole list again when nothing changed (3R-FIREBASE-M3U-RAFRAICHI-RENVOIE-LISTE-F1)', () => {
    let out: Out;

    beforeAll(() => {
        out = results();
    }, 60_000);

    it('the same list refreshed at the start or by hand marks nothing', () => {
        expect(out['sameAuto']).toEqual([]);
        expect(out['sameByHand']).toEqual([]);
    });

    it('every channel keeps its id across refreshes', () => {
        expect(out['idsKept']).toBe(true);
    });

    it('the import date and the last use stay the list’s; the refresh date lives in its column only', () => {
        expect(out['dates']).toEqual({
            importDate: '2026-12-01T00:00:00.000Z',
            lastUsage: '2026-12-02T00:00:00.000Z',
            updateDate: 'number',
        });
        expect(out['payloadHasUpdateDate']).toBe(false);
        expect(out['columnUpdateDate']).toBe('number');
    });

    it('a channel added sends the account; the others keep their ids, the new one gets its own', () => {
        expect(out['added']).toEqual([['account', 'm3u-1', 'put']]);
        expect(out['addedKept']).toBe(true);
        expect(out['addedNew']).toBe(true);
    });

    it('a channel renamed keeps its id: the channel watched still finds it, the favourite stays', () => {
        expect(out['renamed']).toEqual([['account', 'm3u-1', 'put']]);
        expect(out['watchedFound']).toBe('Chaîne 9 HD');
        expect(out['favorites']).toEqual([
            'http://iptv.test:8080/live/hugo/secret/7.ts',
        ]);
    });

    it('the same address twice: each channel keeps its own id, in order', () => {
        expect(out['twiceMarks']).toEqual([]);
        expect(out['twiceKept']).toBe(true);
        expect(out['twiceDistinct']).toBe(3);
    });
});

/**
 * 3R-FIREBASE-M3U-1ER-FAVORI-RENVOIE-COMPTE-F2 and
 * 3R-FIREBASE-M3U-1ER-RAFRAICHI-RENVOIE-COMPTE-F2 (seen in the app on 21 Dec
 * 2026, exe 4344582be): a list just added sent its whole content to Firebase
 * again at its first favourite (the four EPG lists, absent at the add, were
 * written back as `[]`, columns and payload) and at its first refresh
 * (`updateState` put in the payload), though nothing Hugo did had changed.
 */
describe('a list just added never sends the whole list again at its first favourite or its first refresh', () => {
    let out: Out;
    const ACCOUNT_LISTS = [['account-lists', 'm3u-1', 'put']];

    beforeAll(() => {
        out = results();
    }, 60_000);

    it('its first favourite marks its lists only, never the account', () => {
        expect(out['firstFavorite']).toEqual(ACCOUNT_LISTS);
        expect(out['guidedFavorite']).toEqual(ACCOUNT_LISTS);
    });

    it('its first refresh, nothing changed, marks nothing', () => {
        expect(out['firstRefresh']).toEqual([]);
        expect(out['guidedRefresh']).toEqual([]);
        expect(out['refreshFirst']).toEqual([]);
    });

    it('the guide named by its header still leaves with the account and comes back on a new PC', () => {
        const guide = ['http://epg.test/guide.xml'];
        expect(out['guideSent']).toEqual({
            epgUrls: guide,
            detectedEpgUrls: guide,
            column: JSON.stringify(guide),
        });
        expect(out['guideRestored']).toMatchObject({ applied: 1, failed: 0 });
        expect(out['guideBack']).toEqual({
            epgUrls: guide,
            detectedEpgUrls: guide,
        });
        expect(out['guideBackMarks']).toEqual([]);
    });
});
