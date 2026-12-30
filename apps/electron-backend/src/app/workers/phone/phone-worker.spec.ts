import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import {
    closeDatabase,
    getDatabasePath,
    initDatabase,
    SCHEMA_GENERATION,
    setUpDatabaseSchema,
} from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import {
    databaseChannel,
    keptListsKey,
    phoneListsHeldKey,
    PHONE_DATABASE_REQUESTS,
    PHONE_KEEP_LISTS,
    type PhoneDatabaseMessage,
    type PhoneDatabaseQuestion,
} from '@iptvnator/shared/interfaces';
import { buildPhoneWorker } from '../../../../build-phone-worker';
import type { OperationControl } from '../../database/operations/operation-control';
import type {
    DbOperationEvent,
    DbWorkerIncomingMessage,
    DbWorkerMessage,
} from '../database-worker.types';
import { createParentPortHarness } from '../worker-performance-cancellation.test-helpers';
import { phoneBaseAsk } from './phone-base-ask';
import {
    type AskProviderList,
    updatePhoneCatalog,
} from './phone-catalog-update';
import { keepListsInBase, stopKeepingLists } from './phone-kept-lists';
import { readListRows } from '@iptvnator/shared/interfaces/phone-list-reader';
import { PhoneSqlite } from './phone-sqlite';

const SOURCE = 'http://provider.example synthetic';
const KEY = keptListsKey('b', 'movie');
const LISTS = { playlistId: 'b', type: 'movie', source: SOURCE } as const;
const DAMAGED = 'database disk image is malformed';

/**
 * 4.12: the worker of the phone's page, as build-phone-worker.js makes it, and
 * the PC's own are asked the same things, as the page asks them: same answers,
 * same tables. The phone's runs with the names of a browser's worker only — anything left of
 * Node falls here — on a stand-in of the app's server (PhoneBase.java).
 */
describe("the phone's database worker", () => {
    let directory: string;
    let bundle: string;
    let phone: ReturnType<typeof phoneServer>;
    const others: (typeof phone)[] = [];
    const dataDirectory = process.env['IPTVNATOR_E2E_DATA_DIR'];

    beforeAll(async () => {
        directory = mkdtempSync(join(tmpdir(), 'aurora-phone-worker-'));
        const outfile = join(directory, 'phone-base.worker.js');
        await buildPhoneWorker(outfile);
        bundle = readFileSync(outfile, 'utf8');
        process.env['IPTVNATOR_E2E_DATA_DIR'] = join(directory, 'pc');
        // On the PC the main process makes the tables, before its worker.
        await initDatabase();
        closeDatabase();
        phone = phoneServer(join(directory, 'phone.db'));
    }, 60_000);

    afterAll(() => {
        timers.forEach((id) => clearTimeout(id));
        [phone, ...others].forEach((server) => server?.base.close());
        if (dataDirectory === undefined)
            delete process.env['IPTVNATOR_E2E_DATA_DIR'];
        else process.env['IPTVNATOR_E2E_DATA_DIR'] = dataDirectory;
        rmSync(directory, { recursive: true, force: true });
    });

    // A refused question is written to the console, on both sides; a step of
    // the tables that fails warns there, and the app runs on without it.
    let warned: jest.SpyInstance;
    beforeEach(() => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        warned = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
    });
    afterEach(() => {
        expect(warned).not.toHaveBeenCalled();
        jest.restoreAllMocks();
    });

    it('answers as the PC does, and holds nothing open once stopped', async () => {
        const pc = await pcApp();
        const page = phonePage(bundle, phone);
        try {
            for (const [channel, ...args] of ASKED) {
                const onThePc = comparable(await pc.ask(channel, ...args));
                const onThePhone = comparable(await page.ask(channel, ...args));
                // Left open, it would hold back the app's own writes.
                const open = phone.base.inTransaction;
                expect({ channel, open, ...onThePhone }).toEqual({
                    channel,
                    open: false,
                    ...onThePc,
                });
            }
            // A long operation tells its page the same steps.
            expect(page.told).toEqual(pc.told);
            expect(page.told.map(({ status }) => status)).toEqual(
                expect.arrayContaining(['started', 'progress', 'completed'])
            );
        } finally {
            pc.close();
        }

        // Stopped between two batches: nothing left open, and the next goes on.
        page.stopOnceStarted('long');
        expect(
            await page.ask(
                'DB_SAVE_CONTENT',
                'b',
                films(4000, 10_000),
                'movie',
                'long'
            )
        ).toMatchObject({ success: false, error: { name: 'AbortError' } });
        expect(page.told.at(-1)).toMatchObject({ status: 'cancelled' });
        expect(phone.base.inTransaction).toBe(false);
        await page.ask('DB_SET_APP_STATE', 'after', 'written');
        expect(await page.ask('DB_GET_APP_STATE', 'after')).toMatchObject({
            success: true,
            result: 'written',
        });
        const { result } = await page.ask('DB_COUNT_CONTENT_BY_TYPE', 'b');
        expect((result as { movie: number }).movie).toBeLessThan(4000);

        // What only the PC has is refused, never left without an answer.
        const pcOnly = [
            'DB_RECOVER_LEGACY_PLAYLISTS',
            'DB_SEARCH_PROGRAMMES',
            'XTREAM_UPDATE_CATALOG',
        ];
        for (const channel of [...pcOnly, 'DB_NOT_ONE'])
            expect(await page.ask(channel)).toMatchObject({ success: false });
        // The page is offered all the rest.
        const offered = PHONE_DATABASE_REQUESTS.map(databaseChannel);
        expect([...offered, ...pcOnly].sort()).toEqual(pc.channels.sort());

        const made = new Database(getDatabasePath(), { readonly: true });
        try {
            expect(tables(phone.base)).toEqual(tables(made));
            expect(receipts(phone.base)).toEqual(receipts(made));
            expect(receipts(made)).toHaveLength(1);
        } finally {
            made.close();
        }
    }, 60_000);

    it('makes its tables once, and leaves a newer base alone', async () => {
        await phonePage(bundle, phone).ask('DB_GET_APP_PLAYLIST_METAS');
        expect(phone.base.pragma('user_version', { simple: true })).toBe(
            SCHEMA_GENERATION
        );
        phone.asked.length = 0;
        await phonePage(bundle, phone).ask('DB_GET_APP_PLAYLIST_METAS');
        expect(phone.asked[0]).toBe('PRAGMA user_version');
        expect(phone.asked.join('\n')).not.toMatch(/^\s*(CREATE|ALTER|DROP)/im);

        phone.base.pragma(`user_version = ${SCHEMA_GENERATION + 1}`);
        phone.asked.length = 0;
        try {
            expect(
                await phonePage(bundle, phone).ask('DB_GET_APP_PLAYLIST_METAS')
            ).toMatchObject({
                success: false,
                error: { name: 'DatabaseTooRecentError' },
            });
            expect(new Set(phone.asked)).toEqual(
                new Set(['PRAGMA user_version'])
            );
            expect(phone.anew).toBe(0);
        } finally {
            phone.base.pragma(`user_version = ${SCHEMA_GENERATION}`);
        }
    }, 30_000);

    /** 4.17: an app of its own, its file as `made` leaves it. */
    const another = (
        name: string,
        made?: (file: string) => void,
        lists?: unknown
    ) => {
        const file = join(directory, `${name}.db`);
        made?.(file);
        const server = phoneServer(file);
        others.push(server);
        return { server, page: phonePage(bundle, server, lists) };
    };
    const noDatabase = (file: string) =>
        writeFileSync(file, 'a text long enough to look like one '.repeat(200));
    const state = (page: ReturnType<typeof phonePage>) =>
        page.ask('DB_GET_APP_STATE', 'after');
    const says = (message: string) => ({ success: false, error: { message } });

    it('makes a damaged base anew, once in the life of a page (4.17)', async () => {
        const { server, page } = another('damaged', noDatabase);
        await page.ask('DB_SET_APP_STATE', 'after', 'written');
        const written = { success: true, result: 'written' };
        expect(await state(page)).toMatchObject(written);
        expect(server.anew).toBe(1);
        expect(server.base.pragma('user_version', { simple: true })).toBe(
            SCHEMA_GENERATION
        );
        expect(console.error).toHaveBeenCalledWith(
            '[DB] The database was made anew:',
            expect.anything()
        );

        // Again: the phone's storage fails, nothing more is taken away.
        server.trouble = () => DAMAGED;
        for (let turn = 0; turn < 3; turn++)
            expect(await state(page)).toMatchObject(says(DAMAGED));
        server.trouble = () => undefined;
        expect(server.anew).toBe(1);
        expect(await state(phonePage(bundle, server))).toMatchObject(written);

        // An app from before cannot: it says why, as it did.
        const before = another('app-from-before', noDatabase);
        before.server.knowsAnew = false;
        expect(await state(before.page)).toMatchObject(
            says('file is not a database')
        );
        expect(before.server.anew).toBe(0);
    }, 30_000);

    it('takes again, whole, the lists a damage stopped, and refuses what else had begun (4.17)', async () => {
        const rows = films(6000);
        // Told to another request, in the midst of a long one; then made anew.
        const damagedMeanwhile = async ({
            server,
            page,
        }: ReturnType<typeof another>) => {
            const recent = () => page.ask('DB_GET_RECENT_ITEMS', 'b');
            server.trouble = (sql) =>
                !server.anew && /^select[^]*recently_viewed/i.test(sql)
                    ? DAMAGED
                    : undefined;
            expect(await recent()).toMatchObject(says(DAMAGED));
            expect(await recent()).toMatchObject({ success: true });
            expect(server.anew).toBe(1);
        };
        for (const told of ['the lists', 'another']) {
            const records = new Map<string, unknown>();
            keepInThePage(records, rows, 1);
            let meanwhile: Promise<void> | undefined;
            const app: ReturnType<typeof another> = another(
                `told-to-${told}`,
                undefined,
                pageLists(records, (key) => {
                    if (told === 'another' && key === `${KEY}:1`)
                        meanwhile ??= damagedMeanwhile(app);
                })
            );
            const { server, page } = app;
            if (told === 'the lists')
                server.trouble = (sql) =>
                    !server.anew && sql.includes('INSERT INTO content (')
                        ? DAMAGED
                        : undefined;
            expect(await page.ask(PHONE_KEEP_LISTS, LISTS)).toMatchObject({
                success: true,
                result: 'written',
            });
            await meanwhile;
            expect(server.anew).toBe(1);
            expect(
                server.base
                    .prepare('SELECT title FROM content ORDER BY id')
                    .pluck()
                    .all()
            ).toEqual(rows.map(({ name }) => name));
            expect(await page.ask(PHONE_KEEP_LISTS, LISTS)).toMatchObject({
                result: 'held',
            });
        }

        const app = another('import');
        await app.page.ask('DB_CREATE_PLAYLIST', account('b'));
        await app.page.ask('DB_SAVE_CATEGORIES', 'b', CATEGORIES, 'movies');
        const importing = app.page.ask(
            'DB_SAVE_CONTENT',
            'b',
            films(12_000),
            'movie',
            'long'
        );
        await damagedMeanwhile(app);
        expect(await importing).toMatchObject(
            says('The database was made anew')
        );
    }, 60_000);

    it('updates a base whatever it holds twice, keeps it when the disk is full, and makes anew the one it cannot (4.17)', async () => {
        const first = another('to-update');
        const fill = [
            'DB_CREATE_PLAYLIST',
            'DB_SAVE_CATEGORIES',
            'DB_SAVE_CONTENT',
            'DB_ADD_FAVORITE',
            'DB_ADD_RECENT_ITEM',
            'DB_SAVE_PLAYBACK_POSITION',
        ];
        for (const [channel, ...args] of ASKED)
            if (fill.includes(channel)) await first.page.ask(channel, ...args);
        // A table never takes again the rule it had not when it was made.
        const madeOf = (base: Database.Database) =>
            (tables(base) as { sql: string }[]).map((one) => ({
                ...one,
                sql: one.sql.replace(OWN_RULE, ''),
            }));
        const whole = madeOf(first.server.base);
        const ruled = first.server.base
            .prepare(
                `SELECT DISTINCT tbl_name FROM sqlite_master
                 WHERE type = 'index' AND sql LIKE 'CREATE UNIQUE%'`
            )
            .pluck()
            .all() as string[];
        const held = ruled.filter((table) =>
            first.server.base.prepare(`SELECT 1 FROM ${table}`).get()
        );
        // Left open: its page reads the names a search needs, once at rest.
        const filled = first.server.base.serialize();
        const older = (
            file: string,
            change?: (base: Database.Database) => void
        ) => {
            writeFileSync(file, filled);
            const base = new Database(file);
            change?.(base);
            base.pragma(`user_version = ${SCHEMA_GENERATION - 1}`);
            base.close();
        };
        const became = ({ base, anew }: typeof phone) => ({
            anew,
            generation: base.pragma('user_version', { simple: true }),
            films: base.prepare('SELECT count(*) FROM content').pluck().get(),
        });
        const updated = { anew: 0, generation: SCHEMA_GENERATION, films: 300 };
        const remade = { anew: 1, generation: SCHEMA_GENERATION, films: 0 };

        // A rule that a next version adds is tried here by itself.
        const twice: Record<string, unknown> = {};
        for (const table of held) {
            const { server, page } = another(`twice-${table}`, (file) =>
                older(file, (base) => holdTwice(base, table))
            );
            expect(await state(page)).toMatchObject({ success: true });
            expect(madeOf(server.base)).toEqual(whole);
            twice[table] = became(server);
        }
        expect(twice).toEqual({
            categories: updated,
            content: updated,
            favorites: remade,
            playback_positions: remade,
            recently_viewed: remade,
        });

        // One step fails, and the tables' setup goes past it.
        const stops = (sql: string) =>
            sql.includes('favorites_playlist_position_idx');
        const full = another('full', older);
        full.server.trouble = (sql) =>
            stops(sql) ? 'database or disk is full' : undefined;
        expect(await state(full.page)).toMatchObject(
            says('database or disk is full')
        );
        expect(became(full.server)).toEqual({
            ...updated,
            generation: SCHEMA_GENERATION - 1,
        });
        full.server.trouble = () => undefined;
        expect(await state(full.page)).toMatchObject({ success: true });
        expect(became(full.server)).toEqual(updated);

        const never = another('never', older);
        never.server.trouble = (sql) =>
            !never.server.anew && stops(sql)
                ? 'UNIQUE constraint failed: favorites.xtream_id'
                : undefined;
        expect(await state(never.page)).toMatchObject({ success: true });
        expect(became(never.server)).toEqual(remade);

        // An empty one: another would miss the same step.
        const empty = another('empty');
        empty.server.trouble = (sql) =>
            stops(sql) ? 'no such function: synthetic' : undefined;
        expect(await state(empty.page)).toMatchObject({ success: true });
        expect(became(empty.server)).toEqual({ ...remade, anew: 0 });

        expect(warned).toHaveBeenCalledTimes(3);
        warned.mockClear();
    }, 60_000);
});

/** 4.13: as the app's server answers (WebBackend.java, `/xtream`). */
describe("a provider's list, read as it comes", () => {
    const TITLES = [
        { name: 'FR - "L\'été" ]}, \\', stream_id: 1, tags: ['[a', ['b,']] },
        { name: '\\\\"', stream_id: 2, info: { cast: '},{', genre: null } },
        null,
        { name: '« Amélie » 🎬\t\u0000', stream_id: 3 },
        ['un', 2],
        7,
        {},
        { name: '', stream_id: 4 },
    ];
    const answered = (payload: unknown) =>
        JSON.stringify({ action: 'get_"vod"_streams', payload });

    async function read(text: string, size?: number) {
        const rows: unknown[] = [];
        for await (const some of readListRows(body(text, size)))
            rows.push(...some);
        return rows;
    }

    it('gives every row, wherever the answer is cut', async () => {
        const text = answered(TITLES);
        for (const size of [1, 2, 3, 5, 7, 64, 100_000])
            expect(await read(text, size)).toEqual(TITLES);
        // A lenient server's spaces, and an account without a film.
        const spaced = JSON.stringify(
            { action: null, payload: TITLES },
            null,
            2
        );
        for (const size of [1, 9, 100_000])
            expect(await read(spaced, size)).toEqual(TITLES);
        expect(await read(answered([]), 1)).toEqual([]);
    });

    it('asks for the next piece once the rows are taken', async () => {
        const answer = body(answered(films(50)), 300);
        const rows = readListRows(answer);
        await rows.next();
        const read = answer.seen.pieces;
        expect(read).toBeLessThan(3);
        await new Promise((resolve) => setTimeout(resolve));
        expect(answer.seen.pieces).toBe(read);
        // « Stop »: the provider sends nothing more.
        await rows.return();
        expect(answer.seen).toMatchObject({ pieces: read, cancelled: 1 });
    });

    it('never takes for a list what is not one, or not all of it', async () => {
        const whole = answered(TITLES);
        for (const size of [1, 40, 100_000]) {
            for (const [text, name] of [
                ['', 'NotAListError'],
                ['<html>403</html>', 'NotAListError'],
                [`<html>${'x'.repeat(2000)}`, 'NotAListError'],
                ['{"message":"Bad Gateway","status":502}', 'NotAListError'],
                [answered({ user_info: { auth: 0 } }), 'NotAListError'],
                [answered('[{"stream_id":1}]'), 'NotAListError'],
                [answered(null), 'NotAListError'],
                [whole.slice(0, -2), 'ListCutError'],
                [whole.slice(0, -20), 'ListCutError'],
                [whole.slice(0, whole.indexOf('[') + 1), 'ListCutError'],
            ])
                await expect(read(text, size)).rejects.toMatchObject({ name });
        }
        const refused = body(answered({ user_info: { auth: 0 } }), 4);
        await expect(readListRows(refused).next()).rejects.toThrow();
        expect(refused.seen.cancelled).toBe(1);
        expect(refused.seen.pieces).toBeLessThan(refused.seen.all);
    });
});

/** The answer in pieces of `size` bytes, as a network cuts it. */
function body(text: string, size = 5) {
    const bytes = new TextEncoder().encode(text);
    const seen = { pieces: 0, cancelled: 0, all: bytes.length / size };
    const reader = {
        read: async () => {
            const at = size * seen.pieces;
            if (at >= bytes.length) return { done: true };
            seen.pieces++;
            return { done: false, value: bytes.subarray(at, at + size) };
        },
        cancel: async () => void seen.cancelled++,
    };
    return { seen, getReader: () => reader };
}

/**
 * 4.13. That the phone follows the PC's rules is checked against the PC itself
 * (`xtream-catalog-sync.sqlite.spec.ts`); here, what only the phone promises.
 */
describe("a provider's catalog, kept up to date on the phone", () => {
    const FILMS = 12_000;
    const listed = (payload: unknown) =>
        JSON.stringify({ action: 'a list', payload });
    const lists =
        (titles: string): AskProviderList =>
        async (list) =>
            body(list === 'titles' ? titles : listed(CATEGORIES), 65_536);

    let phone: ReturnType<typeof phoneDatabase>;
    beforeEach(() => (phone = phoneDatabase()));
    afterEach(() => phone.base.close());
    const update = (titles: string, control?: OperationControl) =>
        updatePhoneCatalog(phone.db, 'a', 'movie', lists(titles), control);

    it('never holds more than a few titles at once', async () => {
        const all = films(FILMS);
        const list = listed(all);
        expect(await update(list)).toMatchObject({
            applied: true,
            added: FILMS,
            categoriesAdded: 2,
        });
        phone.base.exec(
            `INSERT INTO favorites (playlist_id, xtream_id, type, title, content_id)
             SELECT 'a', xtream_id, type, title, id FROM content WHERE xtream_id <= 2`
        );

        // The next day, a title of his gone and the other under a new number.
        phone.seen.questions = 0;
        const next = [
            { ...all[0], stream_id: FILMS + 1 },
            ...all.slice(2, -10),
            ...all
                .slice(-10)
                .map((film) => ({ ...film, name: `${film.name} 4K` })),
            ...films(5, FILMS + 2),
            // Without a number, it names nothing.
            { ...all[5], stream_id: 'none' },
        ];
        expect(await update(listed(next))).toMatchObject({
            applied: true,
            added: 6,
            removed: 2,
            updated: 10,
        });
        expect(
            phone.base
                .prepare('SELECT xtream_id FROM favorites ORDER BY xtream_id')
                .pluck()
                .all()
        ).toEqual([2, FILMS + 1]);

        expect(list.length).toBeGreaterThan(2_000_000);
        expect(phone.seen.largest).toBeLessThan(150_000);
        // The titles that did not change are never asked for one by one.
        expect(phone.seen.questions).toBeLessThan(150);
    }, 60_000);

    it('changes nothing when the list stops midway, is not one, or is stopped', async () => {
        await update(listed(films(1000)));
        // What an app killed during an update left behind.
        phone.base.exec('CREATE TABLE catalog_waiting (id)');
        const kept = () =>
            phone.base.prepare('SELECT * FROM content ORDER BY id').all();
        const before = kept();
        const fewer = listed(films(990));

        await expect(update(fewer.slice(0, -40))).rejects.toMatchObject({
            name: 'ListCutError',
        });
        for (const page of ['<html>502</html>', listed({ auth: 0 })])
            expect(await update(page)).toMatchObject({
                applied: false,
                skipped: 'invalid',
            });
        let steps = 0;
        const checkpoint = () => {
            if (++steps > 2) throw new Error('Stopped');
        };
        await expect(update(fewer, { checkpoint })).rejects.toThrow('Stopped');
        expect(kept()).toEqual(before);
        expect(phone.waiting()).toEqual([]);

        expect(await update(fewer)).toMatchObject({ removed: 10, added: 0 });
        expect(phone.waiting()).toEqual([]);
    });

    it('asks the provider for one list at a time', async () => {
        const seen: string[] = [];
        const ask =
            (name: string, titles: string): AskProviderList =>
            async (list) => {
                seen.push(`${name} ${list}`);
                return lists(titles)(list);
            };
        const [cut, next] = await Promise.allSettled([
            updatePhoneCatalog(
                phone.db,
                'a',
                'movie',
                ask('cut', '{"action":null,"payload":[')
            ),
            updatePhoneCatalog(
                phone.db,
                'a',
                'movie',
                ask('next', listed(films(3)))
            ).then((result) => (seen.push('next written'), result)),
            updatePhoneCatalog(phone.db, 'a', 'live', ask('last', listed([]))),
        ]);
        expect(cut).toMatchObject({ reason: { name: 'ListCutError' } });
        expect(next).toMatchObject({ value: { added: 3 } });
        expect(seen).toEqual([
            'cut categories',
            'cut titles',
            'next categories',
            'next titles',
            'next written',
            'last categories',
            'last titles',
        ]);
    });
});

/** 4.12: neither downloaded again, nor copied by the page. */
describe('the lists the page keeps, taken into the base', () => {
    const HELD = phoneListsHeldKey('b', 'movie');
    const global = globalThis as { indexedDB?: unknown };

    let phone: ReturnType<typeof phoneDatabase>;
    let records: Map<string, unknown>;
    /** What happens as the worker reads a part. */
    let onRead: (key: string) => void;
    beforeEach(() => {
        phone = phoneDatabase();
        records = new Map();
        onRead = () => undefined;
        global.indexedDB = pageLists(records, (key) => onRead(key));
    });
    afterEach(() => {
        phone.base.close();
        delete global.indexedDB;
    });

    const pageKeeps = (rows: object[], savedAt: number, more = {}) =>
        keepInThePage(records, rows, savedAt, more);
    const keep = (more = {}) =>
        keepListsInBase(phone.db, { ...LISTS, ...more });
    const pluck = (sql: string) => phone.base.prepare(sql).pluck().all();
    const titles = () => pluck('SELECT title FROM content ORDER BY id');
    const held = () =>
        pluck(`SELECT value FROM app_state WHERE key = '${HELD}'`)[0];

    it('writes them whole, once, then only what changed', async () => {
        const all = films(2500);
        pageKeeps(all, 1);
        expect(await keep()).toBe('written');
        expect(titles()).toEqual(all.map(({ name }) => name));
        // The account's number, and nothing of what opens it.
        expect(
            phone.base.prepare("SELECT * FROM playlists WHERE id = 'b'").get()
        ).toMatchObject({
            name: 'b',
            type: 'xtream',
            serverUrl: null,
            username: null,
            password: null,
        });

        // The same ones, a day later: nothing to write.
        pageKeeps(all, 86_400_001, { written: 1 });
        phone.seen.questions = 0;
        expect(await keep()).toBe('held');
        expect(phone.seen.questions).toBe(1);

        // Much shorter, and taken by the page: the base says the same as it.
        const fewer = [...films(900), ...films(3, 9_001)];
        pageKeeps(fewer, 90_000_000);
        expect(await keep()).toBe('written');
        expect(titles()).toEqual(fewer.map(({ name }) => name));
        expect(phone.waiting()).toEqual([]);
    }, 30_000);

    it('changes nothing for lists that left, have a hole, change or are stopped meanwhile', async () => {
        pageKeeps(films(1500), 1);
        await keep();
        const before = titles();
        const mark = held();
        // Another address under the same account.
        expect(await keep({ source: 'http://other.example synthetic' })).toBe(
            'gone'
        );
        expect(held()).toBe(mark);

        const next = films(2500, 2);
        const interrupted = async (when: () => void) => {
            pageKeeps(next, 2);
            onRead = (key) => key === `${KEY}:1` && when();
            const end = await keep();
            onRead = () => undefined;
            // Not believed whole until a next one is.
            expect({ held: held(), titles: titles() }).toEqual({
                held: '',
                titles: before,
            });
            expect(phone.waiting()).toEqual([]);
            return end;
        };
        expect(await interrupted(() => records.delete(`${KEY}:2`))).toBe(
            'gone'
        );
        expect(
            await interrupted(() =>
                records.set(KEY, {
                    ...(records.get(KEY) as object),
                    savedAt: 3,
                })
            )
        ).toBe('gone');
        expect(await interrupted(stopKeepingLists)).toBe('stopped');

        pageKeeps(next, 2);
        expect(await keep()).toBe('written');
        expect(titles()).toHaveLength(2500);
        records.clear();
        expect(await keep()).toBe('gone');
    }, 30_000);
});

/** As `writeKept` leaves them. */
function keepInThePage(
    records: Map<string, unknown>,
    rows: object[],
    savedAt: number,
    more = {}
): void {
    const parts = Math.ceil(rows.length / 1000);
    for (let part = 0; part < parts; part++)
        records.set(
            `${KEY}:${part}`,
            rows.slice(part * 1000, (part + 1) * 1000)
        );
    const head = { savedAt, source: SOURCE, categories: CATEGORIES };
    records.set(KEY, { ...head, parts, rows: rows.length, ...more });
}

/** The rule that some tables hold in themselves, beside their index. */
const OWN_RULE = /\n\s*UNIQUE\([^)]*\),/;

/**
 * The first row of a table twice: the table is made again as it was before its
 * rules, its indexes gone with it, its triggers kept.
 */
function holdTwice(base: Database.Database, table: string): void {
    const written = (type: string) =>
        base
            .prepare(
                'SELECT sql FROM sqlite_master WHERE type = ? AND tbl_name = ?'
            )
            .pluck()
            .all(type, table) as string[];
    const [made] = written('table');
    const triggers = written('trigger').map((sql) => `${sql};`);
    const columns = (
        base.pragma(`table_info(${table})`) as { name: string; pk: number }[]
    )
        .filter(({ pk }) => !pk)
        .map(({ name }) => name)
        .join();
    // What points at its rows finds them again.
    base.pragma('foreign_keys = OFF');
    base.exec(`
        CREATE TABLE as_it_was AS SELECT * FROM ${table};
        DROP TABLE ${table};
        ${made.replace(OWN_RULE, '')};
        INSERT INTO ${table} SELECT * FROM as_it_was;
        ${triggers.join('\n')}
        INSERT INTO ${table} (${columns})
            SELECT ${columns} FROM as_it_was LIMIT 1;
        DROP TABLE as_it_was;`);
}

/** The page's IndexedDB, as the worker reads it; each answer comes later. */
function pageLists(
    records: Map<string, unknown>,
    onRead: (key: string) => void
) {
    const later = (result: () => unknown) => {
        const request: { result?: unknown; onsuccess?: () => void } = {};
        setImmediate(() => {
            request.result = result();
            request.onsuccess?.();
        });
        return request;
    };
    const get = (key: string) => {
        onRead(key);
        return later(() => structuredClone(records.get(key)));
    };
    const transaction = () => ({ objectStore: () => ({ get }) });
    return {
        open: () => later(() => ({ transaction, close: () => undefined })),
    };
}

/** The worker's own connection, and how much it carries at once. */
function phoneDatabase() {
    const { base, answer } = phoneServer(':memory:');
    const seen = { questions: 0, largest: 0 };
    class WaitedRequest {
        status = 0;
        responseText = '';
        open(): void {
            seen.questions++;
        }
        send(question: string): void {
            [this.status, this.responseText] = answer(question);
            seen.largest = Math.max(
                seen.largest,
                question.length,
                this.responseText.length
            );
        }
    }
    const sqlite = new PhoneSqlite(
        phoneBaseAsk('the worker', WaitedRequest)
    ) as unknown as Database.Database;
    setUpDatabaseSchema(sqlite);
    base.exec(
        `INSERT INTO playlists (id, name, type) VALUES ('a', 'Account', 'xtream')`
    );
    const waiting = () =>
        base
            .prepare(
                `SELECT name FROM sqlite_master WHERE name LIKE 'catalog_%'`
            )
            .all();
    return { db: drizzle(sqlite, { schema }), base, seen, waiting };
}

const films = (count: number, from = 1) =>
    Array.from({ length: count }, (_, at) => ({
        name: `FR - Synthetic ${from + at} ${at % 3 ? 'é' : 'Été'} (${1990 + (at % 30)})`,
        stream_id: from + at,
        category_id: String(1 + (at % 2)),
        stream_icon: `http://provider.example/${from + at}.jpg`,
        rating: String(at % 10),
        added: String(1_700_000_000 + at),
        container_extension: 'mkv',
    }));

const account = (id: string) => ({
    id,
    name: `Synthetic ${id}`,
    serverUrl: `http://${id}.example`,
    username: 'synthetic',
    password: 'synthetic',
    type: 'xtream',
});

const CATEGORIES = [
    { category_name: 'Films', category_id: '1' },
    { category_name: 'Été', category_id: '2' },
];

const ASKED: [channel: string, ...args: unknown[]][] = [
    ['DB_GET_APP_PLAYLIST_METAS'],
    ['DB_CREATE_PLAYLIST', account('a')],
    ['DB_CREATE_PLAYLIST', account('b')],
    ['DB_GET_PLAYLIST', 'a'],
    ['DB_SAVE_CATEGORIES', 'a', CATEGORIES, 'movies'],
    ['DB_SAVE_CATEGORIES', 'b', CATEGORIES, 'movies'],
    ['DB_GET_CATEGORIES', 'a', 'movies'],
    ['DB_SAVE_CONTENT', 'a', films(300), 'movie', 'saved'],
    ['DB_GET_CONTENT', 'a', 'movie'],
    ['DB_GET_CONTENT', 'a', 'movie', 'columns'],
    // The folded index of the titles: « ete » finds « Été ».
    ['DB_SEARCH_CONTENT', 'a', 'ete', ['movie']],
    ['DB_GET_GLOBAL_RECENTLY_ADDED', 'vod', 20],
    ['DB_ADD_FAVORITE', 3, 'a'],
    ['DB_GET_FAVORITES', 'a'],
    // Refused by the base, in the same words.
    ['DB_ADD_FAVORITE', 999_999, 'a'],
    ['DB_ADD_RECENT_ITEM', 9, 'a'],
    ['DB_GET_RECENT_ITEMS', 'a'],
    [
        'DB_SAVE_PLAYBACK_POSITION',
        'a',
        {
            contentXtreamId: 12,
            contentType: 'vod',
            positionSeconds: 61.5,
            durationSeconds: 5400,
        },
    ],
    // Refused by SQLite after a first row was written: neither is kept.
    [
        'DB_SAVE_PLAYBACK_POSITIONS_BATCH',
        'a',
        [70, null].map((contentXtreamId) => ({
            contentXtreamId,
            contentType: 'vod',
            positionSeconds: 30,
        })),
    ],
    ['DB_GET_ALL_PLAYBACK_POSITIONS', 'a'],
    // Its receipt is named by a hash (`receipts`).
    [
        'DB_RESTORE_XTREAM_FAVORITES',
        'a',
        [
            {
                xtreamId: 20,
                contentType: 'movie',
                addedAt: '2026-12-01T10:00:00.000Z',
            },
        ],
    ],
    ['DB_GET_FAVORITES', 'a'],
    ['DB_SET_APP_STATE', 'synthetic', 'été ✓'],
    ['DB_GET_APP_STATE', 'synthetic'],
    ['DB_GET_XTREAM_DETAIL_ANSWERS', 'a'],
    ['DB_UPDATE_CATEGORY_VISIBILITY', [1], true],
    ['DB_GET_CATEGORIES', 'a', 'movies'],
    ['DB_GET_ALL_CATEGORIES', 'a', 'movies'],
    ['DB_DELETE_XTREAM_CONTENT', 'a', 'emptied', ['vod']],
    ['DB_COUNT_CONTENT_BY_TYPE', 'a'],
];

interface Answer {
    readonly success: boolean;
    readonly result?: unknown;
    readonly error?: { readonly name?: string; readonly message?: string };
}

/** Each side writes its own « now »: only that one was written is compared. */
function comparable({ success, result, error }: Answer) {
    const today = new Date().toISOString().slice(0, 10);
    const same = JSON.stringify(
        { result, error: error?.message },
        (_, value) =>
            typeof value === 'string' && value.startsWith(today) ? 'now' : value
    );
    return { success, ...JSON.parse(same) };
}

function tables(base: Database.Database): unknown[] {
    return base
        .prepare(
            "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name"
        )
        .all();
}

function receipts(base: Database.Database): unknown[] {
    return base
        .prepare("SELECT key FROM app_state WHERE key LIKE '%-restore:%'")
        .all();
}

const answered = (result: unknown): Answer => ({ success: true, result });
const refused = ({ name, message }: Error): Answer => ({
    success: false,
    error: { name, message },
});

/**
 * better-sqlite3 keeps the error class of the first spec that loaded it in this
 * Jest process. Loaded by another one before, what it throws is not an `Error`
 * here: the worker sends its text alone, « SqliteError: » first and no name.
 * The app has a single `Error`, and never sends that.
 */
const asInTheApp = ({ name, message }: Error): Error =>
    name
        ? { name, message }
        : {
              name: 'SqliteError',
              message: message.replace(/^SqliteError: /, ''),
          };

/** The PC's handlers and its worker as they are, in this process. */
async function pcApp() {
    type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>;
    const handlers = new Map<string, Handler>();
    const told: DbOperationEvent[] = [];
    const port = createParentPortHarness<
        DbWorkerIncomingMessage,
        DbWorkerMessage
    >();
    const waiting = new Map<string, (message: DbWorkerMessage) => void>();
    port.postMessage.mockImplementation((message) => {
        if ('requestId' in message) waiting.get(message.requestId)?.(message);
    });
    jest.doMock('worker_threads', () => ({
        ...jest.requireActual('worker_threads'),
        parentPort: port.parentPort,
        workerData: {},
    }));
    jest.doMock('electron', () => ({
        ipcMain: {
            handle: (channel: string, handler: Handler) =>
                handlers.set(channel, handler),
        },
    }));
    // Its tables are made (`beforeAll`).
    jest.doMock('../../database/connection', () => ({
        getDatabase: async () => undefined,
    }));
    jest.doMock('../../services/database-worker-client', () => ({
        databaseWorkerClient: {
            request: (
                operation: never,
                payload: unknown,
                options?: { onEvent?: (event: DbOperationEvent) => void }
            ) =>
                new Promise((resolve, reject) => {
                    const requestId = `request-${waiting.size}`;
                    waiting.set(requestId, (message) => {
                        if (message.type === 'event')
                            options?.onEvent?.(message.event);
                        if (message.type !== 'response') return;
                        if (message.success) resolve(message.result);
                        else reject(message.error);
                    });
                    void port.getMessageHandler()({
                        type: 'request',
                        requestId,
                        operation,
                        payload,
                    });
                }),
        },
    }));
    await import('../database.worker');
    await import('../../events/database/category.events');
    await import('../../events/database/content.events');
    await import('../../events/database/favorites.events');
    await import('../../events/database/playback-position.events');
    await import('../../events/database/playlist.events');
    await import('../../events/database/recently-viewed.events');
    await import('../../events/database/xtream.events');
    const { closeWorkerDatabase } =
        await import('../database.worker-connection');
    const event = {
        sender: {
            isDestroyed: () => false,
            send: (_channel: string, step: DbOperationEvent) => told.push(step),
            session: { flushStorageData: () => undefined },
        },
    };
    const ask = (channel: string, ...args: unknown[]): Promise<Answer> =>
        (handlers.get(channel) as Handler)(event, ...args).then(
            answered,
            (error: Error) => refused(asInTheApp(error))
        );
    const channels = [...handlers.keys()];
    return { ask, told, channels, close: closeWorkerDatabase };
}

/** PhoneBase.java's part: one statement asked, one answer, all in JSON. */
function phoneServer(file: string) {
    const open = () => {
        const opened = new Database(file);
        opened.pragma('foreign_keys = ON');
        return opened;
    };
    const server = {
        base: open(),
        asked: [] as string[],
        answer,
        /** 4.17: how many times the page had the file taken away. */
        anew: 0,
        /** An app from before does not know how. */
        knowsAnew: true,
        /** What SQLite says of a statement, in place of running it. */
        trouble: (() => undefined) as (sql: string) => string | undefined,
    };
    let last: string | undefined;
    const run = (sql: string, values: unknown[]) => {
        const trouble = server.trouble(sql);
        if (trouble) throw new Error(trouble);
        const statement = server.base.prepare(sql);
        if (!statement.reader) {
            const { changes, lastInsertRowid } = statement.run(...values);
            return { c: [], r: [], n: changes, i: Number(lastInsertRowid) };
        }
        const c = statement.columns().map(({ name }) => name);
        return { c, r: statement.raw().all(...values), n: 0, i: 0 };
    };
    function answer(body: string): [status: number, text: string] {
        const { w, t, s, p, anew } = JSON.parse(body) as {
            w: string;
            t: boolean;
            s: string;
            p: unknown[];
            anew?: boolean;
        };
        const { base } = server;
        if (anew) {
            if (!server.knowsAnew)
                return [400, '{"message":"Not a question for the database"}'];
            base.close();
            for (const beside of ['-wal', '-shm', ''])
                rmSync(`${file}${beside}`, { force: true });
            server.base = open();
            server.anew++;
            return [200, '{}'];
        }
        server.asked.push(s);
        // Only the worker that opened a transaction goes on with it; anyone
        // who starts anew undoes what was left open.
        if (t && !(base.inTransaction && w === last)) return [409, '{}'];
        if (!t && base.inTransaction) base.exec('ROLLBACK');
        last = w;
        // JSON has one kind of number: a whole one is bound as an integer.
        const values = p.map((value) =>
            Number.isSafeInteger(value) ? BigInt(value as number) : value
        );
        try {
            return [200, JSON.stringify(run(s, values))];
        } catch (error) {
            const { message } = error as Error;
            return [500, JSON.stringify({ message })];
        }
    }
    return server;
}

/**
 * A browser serves a worker's messages in the order they come, whoever sent
 * them; Node empties a MessageChannel in one go: a « cancel » would wait.
 */
class OneQueueChannel {
    readonly port1: { onmessage?: () => void } = {};
    readonly port2 = {
        postMessage: () => void setImmediate(() => this.port1.onmessage?.()),
    };
}

/** What the pages' workers left for later. */
const timers: number[] = [];

function phonePage(
    bundle: string,
    server: ReturnType<typeof phoneServer>,
    indexedDB?: unknown
) {
    let toWorker: (event: { data: unknown }) => void = () => undefined;
    const waiting = new Map<number, (answer: Answer) => void>();
    const told: DbOperationEvent[] = [];
    let toStop: string | undefined;
    const ask = (channel: string, ...args: unknown[]): Promise<Answer> => {
        const question: PhoneDatabaseQuestion = {
            id: waiting.size,
            channel,
            args,
        };
        return new Promise((resolve) => {
            waiting.set(question.id, resolve);
            setImmediate(() => toWorker({ data: structuredClone(question) }));
        });
    };
    const heard = (message: PhoneDatabaseMessage): void => {
        if ('event' in message) {
            const step = message.event as DbOperationEvent;
            told.push(step);
            if (toStop && step.operationId === toStop) {
                void ask('DB_CANCEL_OPERATION', toStop);
                toStop = undefined;
            }
            return;
        }
        waiting.get(message.id)?.(
            'error' in message
                ? refused(message.error)
                : answered(message.result)
        );
    };
    class WaitedRequest {
        status = 0;
        responseText = '';
        open(method: string, url: string, later: boolean): void {
            expect([method, url, later]).toEqual(['POST', '/api/base', false]);
        }
        send(body: string): void {
            [this.status, this.responseText] = server.answer(body);
        }
    }
    const scope: Record<string, unknown> = {
        XMLHttpRequest: WaitedRequest,
        MessageChannel: OneQueueChannel,
        MessagePort,
        TextEncoder,
        TextDecoder,
        crypto: globalThis.crypto,
        performance: globalThis.performance,
        console,
        // A browser's timer is a number, without Node's `unref` and `refresh`.
        setTimeout: (work: () => void, delay?: number) => {
            timers.push(Number(setTimeout(work, delay)));
            return timers.at(-1);
        },
        clearTimeout: (id: number) => clearTimeout(id),
        structuredClone,
        indexedDB,
        addEventListener: (_kind: string, heard: typeof toWorker) => {
            toWorker = heard;
        },
        postMessage: (message: PhoneDatabaseMessage) =>
            heard(structuredClone(message)),
    };
    scope['self'] = scope;
    runInContext(bundle, createContext(scope));
    const stopOnceStarted = (operationId: string) => (toStop = operationId);
    return { ask, told, stopOnceStarted };
}
