/**
 * The scenarios of `category-visibility.backup-echo.sqlite.spec.ts`
 * (3R-FIREBASE-PC-NEUF-VERIF, correction (a); 3R-FIREBASE-CLIC-CACHE-RETIRE,
 * the real sender with Firebase faked in memory): one Electron process each
 * (better-sqlite3 is built for Electron), on the real base of
 * `IPTVNATOR_E2E_DATA_DIR` — `initDatabase()`, its backup triggers included.
 * Each one writes the JSON of what it saw after `@@category-echo@@`.
 */
import type Database from 'better-sqlite3';
import { randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import {
    clearBackupMarks,
    closeDatabase,
    initDatabase,
    readBackupItem,
    readBackupMarks,
} from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import { xtreamCategoryVisibilityKey } from '@iptvnator/shared/interfaces/xtream-category-visibility';
import {
    backupPath,
    sendBackupMarks,
    type BackupSenderDeps,
} from '../../../services/firebase-backup/backup-sender';
import type { AppDatabase } from '../../database.types';
import {
    saveCategories,
    updateCategoryVisibility,
} from '../category.operations';
import { createPlaylist, deletePlaylist } from '../playlist.operations';
import { syncXtreamCatalog } from '../xtream-catalog-sync';
import { category, film } from './xtream-catalog-sync-fixtures';

const RESULT = '@@category-echo@@';
const ACCOUNT = 'echo-account';
const HIDDEN = 8;
const ALL = [
    category(7, 'FR | Drame'),
    category(HIDDEN, 'FR | Horreur'),
    category(9, 'FR | Action'),
];
const FILMS = [
    film(701, 7, 'FR - Le Premier'),
    film(801, HIDDEN, 'FR - La Peur'),
    film(901, 9, 'FR - Le Grand Voyage'),
];
/** The provider drops the hidden category for a day. */
const WITHOUT_HIDDEN = [ALL[0], ALL[2]];
const FILMS_WITHOUT_HIDDEN = [FILMS[0], FILMS[2]];
const LIVE = [
    category(1, 'FR | Info'),
    category(2, 'FR | Sport'),
    category(3, 'FR | Musique'),
];

interface Mark {
    key: string;
    op: string;
    at: number;
    seq: number;
}

/** The category marks queued, oldest first; a key shown `<account>/<type>/<id>`. */
function categoryMarks(db: AppDatabase): Mark[] {
    const rows = db.all<{
        seq: number;
        item_key: string;
        op: string;
        changed_at: number;
    }>(
        sql`SELECT seq, item_key, op, changed_at FROM backup_outbox WHERE kind = 'category' ORDER BY seq`
    );
    return rows.map((row) => ({
        key: row.item_key.split(String.fromCharCode(31)).join('/'),
        op: row.op,
        at: row.changed_at,
        seq: row.seq,
    }));
}

/** What the backup does once Firebase holds them: the marks cleared. */
function sent(db: AppDatabase): void {
    db.run(sql`DELETE FROM backup_outbox WHERE kind = 'category'`);
}

function categoryRow(
    db: AppDatabase,
    type: 'live' | 'movies',
    xtreamId: number
) {
    return db
        .select({
            id: schema.categories.id,
            hidden: schema.categories.hidden,
        })
        .from(schema.categories)
        .where(
            and(
                eq(schema.categories.playlistId, ACCOUNT),
                eq(schema.categories.type, type),
                eq(schema.categories.xtreamId, xtreamId)
            )
        )
        .get();
}

function categoryId(
    db: AppDatabase,
    type: 'live' | 'movies',
    xtreamId: number
): number {
    const row = categoryRow(db, type, xtreamId);
    if (row === undefined) throw new Error(`no category ${type} ${xtreamId}`);
    return row.id;
}

/** `true`/`false`, or `null` when the row is not there. */
function hiddenOf(
    db: AppDatabase,
    type: 'live' | 'movies',
    xtreamId: number
): boolean | null {
    const row = categoryRow(db, type, xtreamId);
    return row === undefined ? null : row.hidden === true;
}

/** A later millisecond: a mark posted now could not share the click's date. */
const later = () => new Promise((resolve) => setTimeout(resolve, 25));

async function account(db: AppDatabase): Promise<void> {
    await createPlaylist(db, {
        id: ACCOUNT,
        name: 'Echo TV',
        serverUrl: 'http://provider.test:8080',
        username: 'echo-user',
        password: 'echo-pass',
        type: 'xtream',
    });
}

/**
 * 3R-FIREBASE-CLIC-CACHE-RETIRE: the live categories 7, 8, 9 and a channel
 * each; the provider's update `without8` retires 8.
 */
const LIVE_789 = [
    category(7, 'FR | Info'),
    category(HIDDEN, 'FR | Sport'),
    category(9, 'FR | Musique'),
];
const CHANNELS = [
    film(701, 7, 'FR - Info'),
    film(801, HIDDEN, 'FR - Sport'),
    film(901, 9, 'FR - Musique'),
];
const LIVE_8 = [ACCOUNT, 'live', String(HIDDEN)].join(String.fromCharCode(31));

const MARK_8 = { kind: 'category', key: LIVE_8 } as const;
/** A choice for live 8 only, as the click writes it (essai 4b). */
const CHOICE_8 = JSON.stringify({
    version: 1,
    categories: [{ categoryType: 'live', xtreamId: HIDDEN, hidden: true }],
});

function liveCatalog(db: AppDatabase, without8 = false) {
    const keep = <T>(rows: T[]): T[] => (without8 ? [rows[0], rows[2]] : rows);
    const [groups, channels] = [keep(LIVE_789), keep(CHANNELS)];
    return syncXtreamCatalog(db, ACCOUNT, 'live', groups, channels);
}

/** Hugo's click « cacher » (`true`) or « montrer » (`false`) on a live category. */
function click(db: AppDatabase, xtreamId: number, hidden: boolean) {
    const id = categoryId(db, 'live', xtreamId);
    return updateCategoryVisibility(db, [id], hidden, true);
}

/** drizzle keeps the better-sqlite3 connection as `$client` (`backup-base.ts`). */
const sqliteOf = (db: AppDatabase) =>
    (db as unknown as { $client: Database.Database }).$client;

/** What the sender reads for live 8: `readBackupItem`, its error kept. */
function read8(db: AppDatabase): { value: unknown; thrown: string | null } {
    try {
        return { value: readBackupItem(sqliteOf(db), MARK_8), thrown: null };
    } catch (error) {
        return { value: null, thrown: String(error) };
    }
}

/** The account's explicit choice, written as is (essais 4b and 6). */
function writeChoice(db: AppDatabase, value: string): void {
    const key = xtreamCategoryVisibilityKey(ACCOUNT);
    const record = { key, value, updatedAt: new Date().toISOString() };
    db.insert(schema.appState)
        .values(record)
        .onConflictDoUpdate({ target: schema.appState.key, set: record })
        .run();
}

type Update = BackupSenderDeps['client']['update'];
const SESSION: BackupSenderDeps['session'] = {
    uid: 'uid-echo',
    email: 'echo@example.test',
    idToken: 'id-token',
    refreshToken: 'refresh-token',
    expiresAt: Date.now() + 3600 * 1000,
};

/**
 * The real sender on the real queue, Firebase faked in memory: its result,
 * the place of live 8 (`backupPath`, never written here) and each category
 * place patched, `<type>/<id>`.
 */
async function send(db: AppDatabase) {
    const sqlite = sqliteOf(db);
    const patched: Record<string, unknown> = {};
    const update: Update = (session, _base, changes) => {
        Object.assign(patched, changes);
        return Promise.resolve(session);
    };
    const result = await sendBackupMarks({
        client: { update },
        session: SESSION,
        key: randomBytes(32),
        deviceId: 'pc-echo',
        readMarks: (limit) => readBackupMarks(sqlite, limit),
        readItem: (mark) => readBackupItem(sqlite, mark),
        clearMarks: (marks) => clearBackupMarks(sqlite, marks),
    });
    const path8 = backupPath(MARK_8);
    return {
        sent: result.sent,
        skipped: result.skipped,
        error: result.error,
        place8: path8 === null ? null : (patched[path8] ?? null),
        // A segment is escaped (`backupPathSegment`: 8 is `%38`).
        categories: Object.keys(patched)
            .filter((path) => path.startsWith('categories/'))
            .map((path) =>
                path.split('/').slice(2).map(decodeURIComponent).join('/')
            ),
    };
}

/** The catalog imported, then category 8 hidden by a click. */
async function hiddenByClick(db: AppDatabase): Promise<Mark[]> {
    await account(db);
    await syncXtreamCatalog(db, ACCOUNT, 'movie', ALL, FILMS);
    await updateCategoryVisibility(
        db,
        [categoryId(db, 'movies', HIDDEN)],
        true,
        true
    );
    return categoryMarks(db);
}

const scenarios: Record<string, (db: AppDatabase) => Promise<unknown>> = {
    /** Essai 2: a click not sent yet, then the update that brings 8 back. */
    async 'click-kept'(db) {
        const click = await hiddenByClick(db);
        const gone = await syncXtreamCatalog(
            db,
            ACCOUNT,
            'movie',
            WITHOUT_HIDDEN,
            FILMS_WITHOUT_HIDDEN
        );
        const whileGone = categoryMarks(db);
        await later();
        await syncXtreamCatalog(db, ACCOUNT, 'movie', ALL, FILMS);
        return {
            click,
            goneRemoved: gone.categoriesRemoved,
            whileGone,
            after: categoryMarks(db),
            hidden: hiddenOf(db, 'movies', HIDDEN),
        };
    },

    /** Essais 3 and 4: the click already sent; 8 back twice; then shown. */
    async 'no-echo'(db) {
        const click = await hiddenByClick(db);
        sent(db);
        await syncXtreamCatalog(
            db,
            ACCOUNT,
            'movie',
            WITHOUT_HIDDEN,
            FILMS_WITHOUT_HIDDEN
        );
        await later();
        await syncXtreamCatalog(db, ACCOUNT, 'movie', ALL, FILMS);
        const afterImport = categoryMarks(db);
        await syncXtreamCatalog(db, ACCOUNT, 'movie', ALL, FILMS);
        const afterSecond = categoryMarks(db);
        const hidden = hiddenOf(db, 'movies', HIDDEN);
        await later();
        await updateCategoryVisibility(
            db,
            [categoryId(db, 'movies', HIDDEN)],
            false,
            true
        );
        return {
            click,
            afterImport,
            afterSecond,
            hidden,
            afterShow: categoryMarks(db),
            shownAfter: hiddenOf(db, 'movies', HIDDEN),
        };
    },

    /**
     * Essai 3 bis, `saveCategories` (the window's import): live 2 hidden by
     * a click already sent; the type emptied, then saved again with live 3
     * hidden by the window's own list (no choice for it).
     */
    async 'save-categories'(db) {
        await account(db);
        await saveCategories(db, ACCOUNT, LIVE, 'live');
        await updateCategoryVisibility(
            db,
            [categoryId(db, 'live', 2)],
            true,
            true
        );
        sent(db);
        db.delete(schema.categories)
            .where(
                and(
                    eq(schema.categories.playlistId, ACCOUNT),
                    eq(schema.categories.type, 'live')
                )
            )
            .run();
        await later();
        await saveCategories(db, ACCOUNT, LIVE, 'live', [3]);
        return {
            marks: categoryMarks(db),
            hidden: [1, 2, 3].map((id) => hiddenOf(db, 'live', id)),
        };
    },

    /**
     * 3R-FIREBASE-CLIC-CACHE-RETIRE, essais 1 and 3: « cacher » 8 not sent,
     * the provider retires 8; two sends; then 8 comes back.
     */
    async 'retired-hidden'(db) {
        await account(db);
        await liveCatalog(db);
        await click(db, HIDDEN, true);
        const click8 = categoryMarks(db);
        const goneRemoved = (await liveCatalog(db, true)).categoriesRemoved;
        const read = read8(db);
        const first = await send(db);
        const second = await send(db);
        await later();
        await liveCatalog(db);
        const after = categoryMarks(db);
        const hidden = hiddenOf(db, 'live', HIDDEN);
        return { click8, goneRemoved, read, first, second, after, hidden };
    },

    /** Essai 2: 8 hidden and sent; « montrer » 8 not sent; 8 retired. */
    async 'retired-shown'(db) {
        await account(db);
        await liveCatalog(db);
        await click(db, HIDDEN, true);
        const hideSent = await send(db);
        await later();
        await click(db, HIDDEN, false);
        const showQueued = categoryMarks(db);
        const goneRemoved = (await liveCatalog(db, true)).categoriesRemoved;
        return { hideSent, showQueued, goneRemoved, read: read8(db) };
    },

    /** Essai 4: a choice for 9 (and for movies 8), never for live 8. */
    async 'other-choice'(db) {
        await account(db);
        await liveCatalog(db, true);
        await click(db, 9, true);
        const only9 = read8(db);
        await syncXtreamCatalog(db, ACCOUNT, 'movie', ALL, FILMS);
        const id = categoryId(db, 'movies', HIDDEN);
        await updateCategoryVisibility(db, [id], true, true);
        return { only9, movies8: read8(db), live8: hiddenOf(db, 'live', 8) };
    },

    /**
     * Essai 4b: a choice for live 8 left by hand, no such account; then the
     * account created (the proof the choice itself reads).
     */
    async 'no-account'(db) {
        writeChoice(db, CHOICE_8);
        const read = read8(db);
        await account(db);
        return { read, withAccount: read8(db) };
    },

    /** Essai 5: « cacher » 8 not sent, then the account deleted. */
    async 'account-deleted'(db) {
        await account(db);
        await liveCatalog(db);
        await click(db, HIDDEN, true);
        const click8 = categoryMarks(db);
        await deletePlaylist(db, ACCOUNT);
        const read = read8(db);
        const sending = await send(db);
        return { click8, read, sending, after: categoryMarks(db) };
    },

    /**
     * Essai 6: « cacher » 7 and 8 not sent, 8 retired, then the choice
     * unreadable: 8 reads `null` without an error, 7 still goes.
     */
    async 'unreadable-choice'(db) {
        await account(db);
        await liveCatalog(db);
        await click(db, 7, true);
        await click(db, HIDDEN, true);
        await liveCatalog(db, true);
        writeChoice(db, '{pas du json');
        const read = read8(db);
        return { read, sending: await send(db), after: categoryMarks(db) };
    },

    /**
     * Essai 7: 8 hidden on its row while the choice says shown (« montrer »
     * clicked, then the row hidden without a choice): the row wins. Then 8
     * retired: the choice read (the proof it says shown).
     */
    async 'row-wins'(db) {
        await account(db);
        await liveCatalog(db);
        await click(db, HIDDEN, true);
        await click(db, HIDDEN, false);
        const id = categoryId(db, 'live', HIDDEN);
        await updateCategoryVisibility(db, [id], true);
        const row = hiddenOf(db, 'live', HIDDEN);
        const read = read8(db);
        await liveCatalog(db, true);
        return { row, read, retired: read8(db) };
    },
};

async function main(): Promise<void> {
    if (!process.env['IPTVNATOR_E2E_DATA_DIR'])
        throw new Error('IPTVNATOR_E2E_DATA_DIR is required.');
    console.log = () => undefined;
    const db = await initDatabase();
    const scenario = scenarios[process.argv[2] ?? ''];
    if (scenario === undefined)
        throw new Error(`unknown scenario ${process.argv[2]}`);
    const seen = await scenario(db);
    closeDatabase();
    process.stdout.write(`${RESULT}${JSON.stringify(seen)}`);
}

main().catch((error) => {
    console.error(error);
    closeDatabase();
    process.exitCode = 1;
});
