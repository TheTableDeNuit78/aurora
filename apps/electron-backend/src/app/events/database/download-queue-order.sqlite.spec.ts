import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// 4-22 (C553 A, A, A): the queue's order on a real SQLite database — a row
// older than the order keeps its old place (by date added), a row entering
// the queue goes after every other, a move is written for all, and the
// runtime's next start reads the same order. The taskbar icon (idea 197)
// reads those under way, and the ones it follows, on the same base.
it('keeps the queue order on SQLite: old rows by date, new ones last, moves written', () => {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const { eq } = await import('drizzle-orm');
        const schema = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/schema.ts'))});
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const order = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/events/database/download-queue-order.ts'))});
        const icon = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/events/database/download-icon-progress.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        const db = drizzle(sqlite, { schema });
        db.insert(schema.playlists).values({ id: 'synthetic-a', name: 'Synthetic A', type: 'm3u-file' }).run();
        const row = (id, status, createdAt, extra = {}) => ({
            id, playlistId: 'synthetic-a', xtreamId: id, contentType: 'vod', status, createdAt,
            title: 'Synthetic ' + id,
            url: 'http://synthetic.invalid/' + id + '.mkv',
            ...extra,
        });
        // Written before the order: no place, read by date added.
        db.insert(schema.downloads).values([
            row(1, 'queued', '2026-12-01 08:00:00'),
            row(2, 'paused', '2026-12-01 07:00:00'),
            row(3, 'failed', '2026-12-01 06:00:00'),
            row(4, 'downloading', '2026-12-01 05:00:00', { bytesDownloaded: 30, totalBytes: 100 }),
        ]).run();
        const waiting = async () => (await order.readWaitingDownloads(db)).map((r) => r.id);
        const positions = () => Object.fromEntries(
            sqlite.prepare('SELECT id, queue_position AS p FROM downloads ORDER BY id').all().map((r) => [r.id, r.p])
        );
        const old = await waiting();
        // Added now, with an older date: still after the old ones, in order.
        db.insert(schema.downloads).values(row(5, 'queued', '2026-11-30 00:00:00', { queuePosition: order.NEXT_QUEUE_POSITION })).run();
        db.insert(schema.downloads).values(row(6, 'queued', '2026-11-29 00:00:00', { queuePosition: order.NEXT_QUEUE_POSITION })).run();
        const added = await waiting();
        const addedPositions = positions();
        // « Télécharger en premier » on 6.
        order.writeQueueOrder(db, order.placeInQueue(added, 6, { position: 'first' }));
        const first = await waiting();
        const firstPositions = positions();
        // ↓ on 2, past 1.
        order.writeQueueOrder(db, order.placeInQueue(first, 2, { position: 'after', targetId: 1 }));
        const down = await waiting();
        // The failed one retried: it goes last.
        db.update(schema.downloads).set({ queuePosition: order.NEXT_QUEUE_POSITION, status: 'queued' }).where(eq(schema.downloads.id, 3)).run();
        const retried = await waiting();
        // 4 finishes, 6 starts: it takes the place in front of the waiting ones.
        db.update(schema.downloads).set({ status: 'completed' }).where(eq(schema.downloads.id, 4)).run();
        db.update(schema.downloads).set({ queuePosition: order.RUNNING_QUEUE_POSITION, status: 'downloading' }).where(eq(schema.downloads.id, 6)).run();
        const startedPosition = positions()[6];
        // ↑ on 5 while 6 runs: the running one keeps its place in front.
        order.writeQueueOrder(db, order.placeInQueue(await waiting(), 5, { position: 'before', targetId: 2 }));
        const movedPositions = positions();
        // A restart pauses the running one: the order the list showed stays.
        db.update(schema.downloads).set({ status: 'paused' }).where(eq(schema.downloads.id, 6)).run();
        const restarted = await waiting();
        // Nothing waits: the one that starts still gets a place, in front.
        const empty = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { empty.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        const emptyDb = drizzle(empty, { schema });
        emptyDb.insert(schema.playlists).values({ id: 'synthetic-a', name: 'Synthetic A', type: 'm3u-file' }).run();
        emptyDb.insert(schema.downloads).values(row(9, 'queued', '2026-12-01 08:00:00')).run();
        emptyDb.update(schema.downloads).set({ queuePosition: order.RUNNING_QUEUE_POSITION, status: 'downloading' }).where(eq(schema.downloads.id, 9)).run();
        process.stdout.write(JSON.stringify({
            old,
            added,
            addedPositions,
            first,
            firstPositions,
            down,
            retried,
            runtime: await order.readQueueOrder(db, [5, 3, 6, 1]),
            none: await order.readQueueOrder(db, []),
            startedPosition,
            movedPositions,
            restarted,
            // The icon adds them up: they come in no given order.
            icon: (await icon.readIconDownloads(db, [4])).sort((a, b) => a.id - b.id),
            iconFollowingNone: (await icon.readIconDownloads(db, [])).map((r) => r.id).sort(),
            alone: empty.prepare('SELECT queue_position AS p FROM downloads WHERE id = 9').get().p,
        }));
    `;
    const result = JSON.parse(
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

    expect(result).toEqual({
        // The waiting ones only (queued, paused), oldest first: their old order.
        old: [2, 1],
        // New ones take MAX + 1, whatever their date.
        added: [2, 1, 5, 6],
        addedPositions: { 1: null, 2: null, 3: null, 4: null, 5: 1, 6: 2 },
        first: [6, 2, 1, 5],
        // Every waiting row gets its place, the running one (4) the place in
        // front of them; the failed one keeps none.
        firstPositions: { 1: 3, 2: 2, 3: null, 4: 0, 5: 4, 6: 1 },
        down: [6, 1, 2, 5],
        retried: [6, 1, 2, 5, 3],
        runtime: [6, 1, 5, 3],
        none: [],
        // The waiting ones were 6: 1, 1: 2, 2: 3, 5: 4, 3: 5.
        startedPosition: 0,
        movedPositions: { 1: 1, 2: 3, 3: 4, 4: 0, 5: 2, 6: 0 },
        restarted: [6, 1, 5, 2, 3],
        // Queued: 1, 3 and 5. Paused, not followed: 2 and 6. Followed: 4.
        icon: [
            { id: 1, status: 'queued', bytesDownloaded: 0, totalBytes: null },
            { id: 3, status: 'queued', bytesDownloaded: 0, totalBytes: null },
            {
                id: 4,
                status: 'completed',
                bytesDownloaded: 30,
                totalBytes: 100,
            },
            { id: 5, status: 'queued', bytesDownloaded: 0, totalBytes: null },
        ],
        iconFollowingNone: [1, 3, 5],
        alone: -1,
    });
});
