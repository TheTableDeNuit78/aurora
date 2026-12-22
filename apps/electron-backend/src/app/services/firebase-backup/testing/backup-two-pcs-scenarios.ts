/**
 * 3R-FIREBASE-PC-NEUF-VERIF (Hugo, 3 Dec 2026 at 19:25: « j'ai pas de pc neuf
 * donc pas possible de test », and of « Restaurer depuis Firebase »: « faudrait
 * que tu essayes »): two PCs against the fake Firebase, each with its real
 * SQLite base and its backup file in its own data folder
 * (`IPTVNATOR_E2E_DATA_DIR`). Each step is one process — one session of the
 * app: its items written by the app's own operations, the service built as
 * `firebase-backup.events.ts` builds it (a sealing box in place of
 * `safeStorage`, the client sent to the fake's addresses, given in
 * `TWO_PCS_FIREBASE`), then stopped by `flushBeforeQuit` and the base closed.
 * It prints what it saw as JSON after `RESULT`; `backup-two-pcs.sqlite.spec.ts`
 * checks it. No log ever holds an address, a login or a password: the errors'
 * name and code only.
 */
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import {
    closeDatabase,
    getDatabase,
    initDatabase,
    readBackupLists,
    readBackupMarks,
    readMirroredAppSettings,
} from '@iptvnator/shared/database';
import { getIptvnatorDataRoot } from '@iptvnator/shared/database/path-utils';
import * as schema from '@iptvnator/shared/database/schema';
import {
    HEARD_FRENCH_PREFIX,
    Theme,
    type FirebaseBackupSignIn,
    type FirebaseBackupStatus,
} from '@iptvnator/shared/interfaces';
import {
    registerContentLanguageFunctions,
    reloadHeardFrenchOnNextRead,
    setFrenchContentOnlyFilter,
} from '../../../database/content-language-filter';
import type { AppDatabase } from '../../../database/database.types';
import { alsoInFrenchCategory } from '../../../database/operations/also-in-french';
import { updateCategoryVisibility } from '../../../database/operations/category.operations';
import { addFavorite } from '../../../database/operations/favorites.operations';
import { writeFrenchAudioVerdicts } from '../../../database/operations/french-audio-candidates.operations';
import { savePlaybackPosition } from '../../../database/operations/playback-position.operations';
import { createPlaylist } from '../../../database/operations/playlist.operations';
import {
    category,
    film,
} from '../../../database/operations/testing/xtream-catalog-sync-fixtures';
import { syncXtreamCatalog } from '../../../database/operations/xtream-catalog-sync';
import {
    onCatalogImported,
    signalCatalogImported,
} from '../../catalog-imported-signal';
import { backupBaseOfDrizzle } from '../backup-base';
import { BackupConfigStore } from '../backup-config';
import type { SecretBox } from '../backup-crypto';
import { keepListsForBackup } from '../backup-lists-mirror';
import { FirebaseBackupService } from '../backup-service';
import {
    keepAppSettingsForBackup,
    sqliteOfDrizzle,
} from '../backup-settings-mirror';
import {
    FirebaseRestClient,
    type FirebaseProjectConfig,
} from '../firebase-rest-client';

/** Before the JSON on stdout (the spec has the same). */
const RESULT = '@@two-pcs@@';
const BACKUP_FILE = 'firebase-backup.json';
const ACCOUNT = 'two-pcs-account';
const EMAIL = 'hugo.two.pcs@example.test';
const PASSWORD = 'Deux-PC-Sauvegarde-42';
const HEARD = 701;
const HIDDEN = 8;
const FAVORITE = 901;
const MUTED = { [`aurora-muted-titles-${ACCOUNT}-live`]: '[5001]' };
const HOME_HIDDEN = JSON.stringify([`${ACCOUNT}|movie|801|1764800000`]);
/** The account's catalog, as its provider gives it to both PCs. */
const CATEGORIES = [
    category(7, 'NL | Documentaire'),
    category(HIDDEN, 'FR | Horreur'),
    category(9, 'FR | Action'),
];
const FILMS = [
    film(HEARD, 7, 'NL - Synthetic Ghosts'),
    film(801, HIDDEN, 'FR - Synthetic Fear'),
    film(FAVORITE, 9, 'FR - Le Grand Voyage'),
];

const HEAD = Buffer.from('sealed:');
const flip = (data: Buffer): Buffer =>
    Buffer.from(data.map((byte) => byte ^ 0x5a));
/** `safeStorage` as `firebase-backup.events.spec.ts` stands it in. */
const BOX: SecretBox = {
    isEncryptionAvailable: () => true,
    encryptString: (text) =>
        Buffer.concat([HEAD, flip(Buffer.from(text, 'utf8'))]),
    decryptString: (data) => {
        if (!data.subarray(0, HEAD.length).equals(HEAD))
            throw new Error('Error while decrypting the ciphertext');
        return flip(data.subarray(HEAD.length)).toString('utf8');
    },
};

/** Never a token, a key or a password: the error's name and code only. */
function log(message: string, error?: unknown): void {
    const code =
        typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code: unknown }).code)
            : '';
    const name = error instanceof Error ? error.name : '';
    process.stderr.write(`[two-pcs] ${message} ${name} ${code}\n`);
}

const mirror = { database: getDatabase, log };
const pause = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));

function fakeFirebase(): FirebaseProjectConfig {
    const raw = process.env['TWO_PCS_FIREBASE'];
    if (!raw) throw new Error('no fake Firebase');
    return JSON.parse(raw) as FirebaseProjectConfig;
}

const signIn = (create: boolean): FirebaseBackupSignIn => {
    const { apiKey, databaseUrl } = fakeFirebase();
    return { apiKey, databaseUrl, email: EMAIL, password: PASSWORD, create };
};

interface Pc {
    readonly db: AppDatabase;
    readonly sqlite: NonNullable<ReturnType<typeof sqliteOfDrizzle>>;
    readonly service: FirebaseBackupService;
    readonly unlisten: () => void;
}

/** The base, then the service as the app builds it (`firebase-backup.events.ts:115-133`). */
async function openPc(): Promise<Pc> {
    const db = (await initDatabase()) as AppDatabase;
    const sqlite = sqliteOfDrizzle(db);
    if (sqlite === null) throw new Error('no SQLite connection');
    // The worker's filter: what « Aussi en français » reads.
    registerContentLanguageFunctions(sqlite);
    const { identityUrl, tokenUrl } = fakeFirebase();
    const service = new FirebaseBackupService({
        store: new BackupConfigStore({
            filePath: join(getIptvnatorDataRoot(), BACKUP_FILE),
            box: BOX,
        }),
        createClient: (project) =>
            new FirebaseRestClient({ ...project, identityUrl, tokenUrl }),
        base: async () =>
            backupBaseOfDrizzle(await getDatabase(), undefined, () =>
                // What the worker does on `DB_RELOAD_HEARD_FRENCH`.
                reloadHeardFrenchOnNextRead()
            ),
        log,
    });
    const unlisten = onCatalogImported(() => service.catalogImported());
    return { db, sqlite, service, unlisten };
}

/** The app's quit: the last send, the engine stopped, the base closed. */
async function closePc(pc: Pc): Promise<void> {
    try {
        await (pc.service.flushBeforeQuit() ?? Promise.resolve());
    } finally {
        pc.service.stop();
        pc.unlisten();
        closeDatabase();
    }
}

/** Until the engine is `ready` (its read-back and check done, no send running). */
async function settled(
    pc: Pc,
    limitMs = 60_000
): Promise<FirebaseBackupStatus> {
    const end = Date.now() + limitMs;
    for (;;) {
        const status = pc.service.status();
        if (status.state === 'ready') return status;
        if (Date.now() > end)
            throw new Error(`not ready: ${status.state} ${status.lastError}`);
        await pause(50);
    }
}

const count = (pc: Pc, table: string): number =>
    (
        pc.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get() as {
            n: number;
        }
    ).n;

/** The kinds waiting in the PC's queue, oldest first. */
const markKinds = (pc: Pc): string[] =>
    readBackupMarks(pc.sqlite, 10_000).map((mark) => mark.kind);

async function rowId(
    db: AppDatabase,
    table: 'content' | 'categories',
    xtreamId: number
): Promise<number> {
    const rows =
        table === 'content'
            ? await db
                  .select({ id: schema.content.id })
                  .from(schema.content)
                  .innerJoin(
                      schema.categories,
                      eq(schema.categories.id, schema.content.categoryId)
                  )
                  .where(
                      and(
                          eq(schema.categories.playlistId, ACCOUNT),
                          eq(schema.content.xtreamId, xtreamId)
                      )
                  )
            : await db
                  .select({ id: schema.categories.id })
                  .from(schema.categories)
                  .where(
                      and(
                          eq(schema.categories.playlistId, ACCOUNT),
                          eq(schema.categories.xtreamId, xtreamId)
                      )
                  );
    if (rows.length !== 1) throw new Error(`no ${table} ${xtreamId}`);
    return rows[0].id;
}

/** PC A's things, each by the operation the app runs for it. */
async function keepOnA(pc: Pc): Promise<void> {
    await createPlaylist(pc.db, {
        id: ACCOUNT,
        name: 'Hugo TV',
        serverUrl: 'http://provider.test:8080',
        username: 'hugo-user',
        password: 'pw-secret',
        type: 'xtream',
    });
    await syncXtreamCatalog(pc.db, ACCOUNT, 'movie', CATEGORIES, FILMS);
    await addFavorite(pc.db, await rowId(pc.db, 'content', FAVORITE), ACCOUNT);
    await savePlaybackPosition(pc.db, ACCOUNT, {
        contentXtreamId: FAVORITE,
        contentType: 'vod',
        positionSeconds: 1234,
        durationSeconds: 7000,
    });
    writeFrenchAudioVerdicts(pc.db, ACCOUNT, [
        [
            `movie:${HEARD}`,
            { f: true, v: 'french', n: 'NL - Synthetic Ghosts', t: Date.now() },
        ],
    ]);
    // Hugo hides it by hand: the explicit choice (`category-visibility.ts`).
    await updateCategoryVisibility(
        pc.db,
        [await rowId(pc.db, 'categories', HIDDEN)],
        true,
        true
    );
    await keepAppSettingsForBackup(mirror, { theme: Theme.DarkTheme });
    await keepListsForBackup(mirror, { muted: MUTED, homeHidden: HOME_HIDDEN });
}

/** What the PC shows of the items, as the windows read them. */
async function stateOf(pc: Pc) {
    const { db, sqlite } = pc;
    const accounts = await db
        .select({
            id: schema.playlists.id,
            serverUrl: schema.playlists.serverUrl,
            username: schema.playlists.username,
        })
        .from(schema.playlists);
    const favorites = await db
        .select({
            type: schema.favorites.type,
            xtreamId: schema.favorites.xtreamId,
        })
        .from(schema.favorites);
    const positions = await db
        .select({ seconds: schema.playbackPositions.positionSeconds })
        .from(schema.playbackPositions)
        .where(eq(schema.playbackPositions.contentXtreamId, FAVORITE));
    const heard = sqlite
        .prepare(
            'SELECT type, xtream_id AS xtreamId, v FROM heard_french WHERE playlist_id = ?'
        )
        .all(ACCOUNT);
    const shown = sqlite
        .prepare('SELECT value FROM app_state WHERE key = ?')
        .get(`${HEARD_FRENCH_PREFIX}${ACCOUNT}`) as
        { value: string } | undefined;
    const hidden = await db
        .select({ xtreamId: schema.categories.xtreamId })
        .from(schema.categories)
        .where(
            and(
                eq(schema.categories.playlistId, ACCOUNT),
                eq(schema.categories.hidden, true)
            )
        );
    const lists = readBackupLists(sqlite);
    setFrenchContentOnlyFilter(true);
    reloadHeardFrenchOnNextRead();
    const also = await alsoInFrenchCategory(db, ACCOUNT, 'movies');
    return {
        accounts,
        favorites,
        position: positions.length === 1 ? positions[0].seconds : null,
        heard,
        heardShown:
            shown === undefined
                ? []
                : Object.keys(JSON.parse(shown.value) as object),
        theme: readMirroredAppSettings(sqlite)['theme'] ?? null,
        muted: lists.muted ?? null,
        homeHidden: lists.homeHidden ?? null,
        hiddenCategories: hidden.map((row) => row.xtreamId),
        alsoInFrench: also === null ? null : also.name,
        content: count(pc, 'content'),
        pending: readBackupMarks(sqlite, 10_000).length,
    };
}

const STEPS: Record<string, (pc: Pc) => Promise<unknown>> = {
    /** A keeps its things, makes the backup, sends. */
    'a-keeps': async (pc) => {
        await keepOnA(pc);
        const connect = await pc.service.connect(signIn(true));
        await settled(pc);
        const sent = await pc.service.sendNow();
        return {
            connect: connect.error,
            sent: sent.error,
            ...(await stateOf(pc)),
        };
    },
    /** B, empty, signs in; then its catalog comes, as on a new PC. */
    'b-joins': async (pc) => {
        const empty = await stateOf(pc);
        const connect = await pc.service.connect(signIn(false));
        await settled(pc);
        const beforeCatalog = await stateOf(pc);
        const marksBeforeCatalog = markKinds(pc);
        // `XTREAM_UPDATE_CATALOG` → `syncXtreamCatalog`, then the signal
        // (`content.events.ts:116-154`), heard by the service (`:132`).
        await syncXtreamCatalog(pc.db, ACCOUNT, 'movie', CATEGORIES, FILMS);
        // What the import itself queued to be sent (none of it is B's).
        const marksAfterCatalog = markKinds(pc);
        signalCatalogImported();
        const end = Date.now() + 20_000;
        while (count(pc, 'favorites') === 0 && Date.now() < end)
            await pause(50);
        await settled(pc);
        const ready = await stateOf(pc);
        const sent = await pc.service.sendNow();
        return {
            connect: connect.error,
            empty: { accounts: empty.accounts.length, content: empty.content },
            beforeCatalog: {
                accounts: beforeCatalog.accounts.length,
                favorites: beforeCatalog.favorites.length,
                position: beforeCatalog.position,
            },
            marksBeforeCatalog,
            marksAfterCatalog,
            ...ready,
            sent: sent.error,
            pendingAfterSend: readBackupMarks(pc.sqlite, 10_000).length,
        };
    },
    /** A's theme changed here after the send, then « Restaurer ». */
    'a-restores': async (pc) => {
        await keepAppSettingsForBackup(mirror, { theme: Theme.LightTheme });
        const pendingBefore = readBackupMarks(pc.sqlite, 10_000).length;
        const restore = await pc.service.restore();
        await settled(pc);
        return {
            restore: restore.error,
            pendingBefore,
            ...(await stateOf(pc)),
        };
    },
    /** « Restaurer » twice on B. */
    'b-restores-twice': async (pc) => {
        const first = await pc.service.restore();
        await settled(pc);
        const second = await pc.service.restore();
        await settled(pc);
        return {
            restores: [first.error, second.error],
            ...(await stateOf(pc)),
        };
    },
};

async function main(): Promise<void> {
    if (!process.env['IPTVNATOR_E2E_DATA_DIR']) throw new Error('no data dir');
    console.log = () => undefined;
    const step = STEPS[process.argv[2] ?? ''];
    if (!step) throw new Error(`unknown step ${process.argv[2]}`);
    const pc = await openPc();
    let seen: unknown;
    try {
        seen = await step(pc);
    } finally {
        await closePc(pc);
    }
    // Ended at once: no socket the fetches kept open holds the process.
    process.stdout.write(`${RESULT}${JSON.stringify(seen)}\n`, () =>
        process.exit(0)
    );
}

main().catch((error: unknown) => {
    log('the step failed', error);
    process.stderr.write(`${error instanceof Error ? error.message : ''}\n`);
    closeDatabase();
    process.exit(1);
});
