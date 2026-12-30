import { execFileSync } from 'node:child_process';
import {
    PHONE_KEEP_LISTS,
    PHONE_STOP_LISTS,
    type ElectronBridgeDbOperationEvent,
    type PhoneDatabaseMessage,
    type PhoneDatabaseQuestion,
} from '@iptvnator/shared/interfaces';
import { isDbAbortError } from './database-electron.service';
import { openPhoneDatabase } from './phone-database';

class FakeWorker {
    readonly heard: PhoneDatabaseQuestion[] = [];
    readonly terminate = jest.fn();
    onmessage?: (event: { data: PhoneDatabaseMessage }) => void;
    onerror?: (event: { message?: string }) => void;
    postMessage(question: PhoneDatabaseQuestion): void {
        this.heard.push(question);
    }
}

describe('the database of the phone, for its page', () => {
    const started: FakeWorker[] = [];
    const open = () =>
        openPhoneDatabase(() => {
            const worker = new FakeWorker();
            started.push(worker);
            return worker as unknown as Worker;
        });
    beforeEach(() => void started.splice(0));

    it('asks by the names of the PC, and gives each request its own answer', async () => {
        const database = open();
        expect(started).toEqual([]);

        const state = database.dbGetAppState('theme');
        const stopped = database.dbSaveContent('a', [], 'movie', 'import');
        void database.dbGetAppPlaylist('a', 'opened');
        void database.dbGetAppPlaylist('a', undefined, true);
        const lists = { playlistId: 'a', type: 'movie', source: 's' } as const;
        void database.keepLists(lists);
        void database.stopLists();
        const [worker] = started;
        expect(started).toHaveLength(1);
        expect(worker.heard).toEqual([
            { id: 1, channel: 'DB_GET_APP_STATE', args: ['theme'] },
            {
                id: 2,
                channel: 'DB_SAVE_CONTENT',
                args: ['a', [], 'movie', 'import'],
            },
            // The PC's bridge keeps the operation's name for itself.
            { id: 3, channel: 'DB_GET_APP_PLAYLIST', args: ['a'] },
            { id: 4, channel: 'DB_GET_APP_PLAYLIST', args: ['a', true] },
            // The phone's own.
            { id: 5, channel: PHONE_KEEP_LISTS, args: [lists] },
            { id: 6, channel: PHONE_STOP_LISTS, args: [] },
        ]);

        const error = { name: 'AbortError', message: 'Stopped' };
        worker.onmessage?.({ data: { id: 2, error } });
        worker.onmessage?.({ data: { id: 1, result: 'dark' } });
        await expect(state).resolves.toBe('dark');
        const refusal = await stopped.catch((reason: unknown) => reason);
        expect(refusal).toMatchObject(error);
        expect(isDbAbortError(refusal)).toBe(true);
    });

    it('tells the steps of a long operation until its listener leaves', () => {
        const database = open();
        const told: ElectronBridgeDbOperationEvent[] = [];
        const leave = database.onDbOperationEvent((step) => told.push(step));
        void database.dbCancelOperation('import');
        const event = {
            operationId: 'import',
            operation: 'save-content',
            status: 'progress',
        } as ElectronBridgeDbOperationEvent;

        started[0].onmessage?.({ data: { event } });
        leave();
        started[0].onmessage?.({ data: { event } });
        expect(told).toEqual([event]);
    });

    it('refuses what waited when its worker falls, and starts another', async () => {
        const database = open();
        const waited = Promise.allSettled([
            database.dbGetAppState('one'),
            database.dbGetAppState('two'),
        ]);
        started[0].onerror?.({ message: 'out of memory' });
        const fallen = { reason: { message: 'out of memory' } };
        expect(await waited).toMatchObject([fallen, fallen]);
        expect(started[0].terminate).toHaveBeenCalledTimes(1);

        const next = database.dbGetAppState('one');
        expect(started).toHaveLength(2);
        // A file that does not load says nothing.
        started[1].onerror?.({});
        await expect(next).rejects.toThrow('The database did not start');
    });

    /**
     * What only a browser says: the policy of the page lets the worker start,
     * a file that does not come is told, and « stop » is heard between two
     * batches while the worker waits for each of its statements; the worker
     * reads the lists the page keeps, and leaves the page to make their place.
     */
    it('writes, finds and stops in a real browser', () => {
        const told = execFileSync(
            process.execPath,
            ['--input-type=module', '-e', IN_A_BROWSER],
            { cwd: process.cwd(), encoding: 'utf8', timeout: 60_000 }
        );
        const { kept, ...rest } = JSON.parse(told);
        expect(rest).toEqual({
            missing: 'The database did not start',
            found: ['Été 1', 'Été 2', 'Été 3'],
            lists: {
                before: 'gone',
                made: 0,
                taken: 'written',
                again: 'held',
                found: ['Été 41', 'Été 42'],
            },
            end: 'AbortError',
            lastStep: 'cancelled',
            after: 'été ✓',
            leftOpen: false,
        });
        expect(kept).toBeLessThan(20_000);
    }, 65_000);
});

/** A page under the real one's policy, its worker, and PhoneBase.java's part. */
const IN_A_BROWSER = `
    import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
    import { createServer } from 'node:http';
    import { tmpdir } from 'node:os';
    import { join } from 'node:path';
    import { DatabaseSync } from 'node:sqlite';
    import { chromium } from '@playwright/test';
    import { build } from 'esbuild';
    import phoneWorker from './apps/electron-backend/build-phone-worker.js';

    const directory = mkdtempSync(join(tmpdir(), 'aurora-phone-page-'));
    const outfile = join(directory, 'phone-base.worker.js');
    await phoneWorker.buildPhoneWorker(outfile);
    const worker = readFileSync(outfile, 'utf8');
    rmSync(directory, { recursive: true, force: true });
    const { outputFiles } = await build({
        stdin: {
            contents: "import { openPhoneDatabase } from './phone-database'; globalThis.phoneBase = openPhoneDatabase();",
            resolveDir: 'libs/services/src/lib',
        },
        bundle: true,
        write: false,
        tsconfig: 'tsconfig.base.json',
    });

    const base = new DatabaseSync(':memory:');
    const run = ({ s, p }) => {
        const statement = base.prepare(s);
        const values = p.map((value) => Number.isSafeInteger(value) ? BigInt(value) : value);
        const c = statement.columns().map(({ name }) => name);
        if (c.length > 0) {
            statement.setReturnArrays(true);
            return { c, r: statement.all(...values), n: 0, i: 0 };
        }
        const { changes, lastInsertRowid } = statement.run(...values);
        return { c, r: [], n: changes, i: lastInsertRowid };
    };
    const [policy] = readFileSync('apps/web/src/index.html', 'utf8').match(/<meta[^>]*Content-Security-Policy[^>]*>/);
    const files = new Map([
        ['/', '<!doctype html>' + policy + '<script src="/page.js"></script>'],
        ['/page.js', outputFiles[0].text],
    ]);
    const server = createServer(async (request, response) => {
        if (request.url === '/api/base') {
            request.setEncoding('utf8');
            let asked = '';
            for await (const part of request) asked += part;
            try {
                response.end(JSON.stringify(run(JSON.parse(asked))));
            } catch ({ message }) {
                response.writeHead(500).end(JSON.stringify({ message }));
            }
            return;
        }
        const file = files.get(request.url);
        const type = request.url === '/' ? 'text/html' : 'text/javascript';
        response.writeHead(file ? 200 : 404, { 'content-type': type + '; charset=utf-8' }).end(file);
    });
    await new Promise((ready) => server.listen(0, '127.0.0.1', ready));

    const films = (count, from) => Array.from({ length: count }, (_, at) => ({
        name: 'Été ' + (from + at), stream_id: from + at, category_id: '1', stream_icon: '',
        rating: '5', added: String(1700000000 + at), container_extension: 'mkv',
    }));
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.goto('http://127.0.0.1:' + server.address().port);
        const missing = await page.evaluate(() => phoneBase.dbGetAppState('any').catch(({ message }) => message));
        files.set('/phone-base.worker.js', worker);
        const found = await page.evaluate(async (films) => {
            for (const id of ['a', 'b']) {
                await phoneBase.dbCreatePlaylist({
                    id, name: 'Synthetic', serverUrl: 'http://' + id + '.example',
                    username: 'synthetic', password: 'synthetic', type: 'xtream',
                });
                await phoneBase.dbSaveCategories(id, [{ category_name: 'Films', category_id: '1' }], 'movies');
            }
            await phoneBase.dbSaveContent('a', films, 'movie');
            const rows = await phoneBase.dbSearchContent('a', 'ete', ['movie']);
            return rows.map(({ title }) => title).sort();
        }, films(3, 1));
        const lists = await page.evaluate(async (films) => {
            const asked = { playlistId: 'kept', type: 'movie', source: 'synthetic' };
            const before = await phoneBase.keepLists(asked);
            const made = (await indexedDB.databases()).length;
            // As the page keeps them (provider-catalog-parts.ts).
            const opening = indexedDB.open('aurora-catalog', 1);
            opening.onupgradeneeded = () => opening.result.createObjectStore('catalogs');
            await new Promise((opened) => (opening.onsuccess = opened));
            const writing = opening.result.transaction('catalogs', 'readwrite');
            const store = writing.objectStore('catalogs');
            const categories = [{ category_name: 'Films', category_id: '1', parent_id: 0 }];
            store.put(films, 'provider:kept:movie:0');
            store.put({ savedAt: 1, source: 'synthetic', categories, parts: 1 }, 'provider:kept:movie');
            await new Promise((written) => (writing.oncomplete = written));
            const taken = await phoneBase.keepLists(asked);
            const again = await phoneBase.keepLists(asked);
            const rows = await phoneBase.dbSearchContent('kept', 'ete', ['movie']);
            return { before, made, taken, again, found: rows.map(({ title }) => title).sort() };
        }, films(2, 41));
        const stopped = await page.evaluate(async (films) => {
            const steps = [];
            phoneBase.onDbOperationEvent(({ status }) => {
                if (steps.push(status) === 1) void phoneBase.dbCancelOperation('long');
            });
            const end = await phoneBase.dbSaveContent('b', films, 'movie', 'long')
                .then(() => 'went on to its end', ({ name }) => name);
            await phoneBase.dbSetAppState('after', 'été ✓');
            return {
                end,
                lastStep: steps.at(-1),
                after: await phoneBase.dbGetAppState('after'),
                kept: (await phoneBase.dbCountContentByType('b')).movie,
            };
        }, films(20000, 1));
        process.stdout.write(JSON.stringify({ missing, found, lists, ...stopped, leftOpen: base.isTransaction }));
    } finally {
        await browser.close();
        server.close();
    }
`;
