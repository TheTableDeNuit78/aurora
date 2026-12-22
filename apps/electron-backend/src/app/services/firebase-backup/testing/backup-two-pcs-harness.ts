/**
 * The harness of the two-PC scenarios (`backup-two-pcs-scenarios.ts`,
 * `backup-two-pcs-hidden-categories-scenarios.ts`): one PC session per
 * process, its real SQLite base and its backup file in its own data folder
 * (`IPTVNATOR_E2E_DATA_DIR`), the service built as `firebase-backup.events.ts`
 * builds it (a sealing box in place of `safeStorage`, the client sent to the
 * fake's addresses, given in `TWO_PCS_FIREBASE`), then stopped by
 * `flushBeforeQuit` and the base closed. What the step saw is printed as JSON
 * after `RESULT`. No log ever holds an address, a login or a password: the
 * errors' name and code only.
 */
import { join } from 'node:path';
import {
    closeDatabase,
    getDatabase,
    initDatabase,
    readBackupMarks,
} from '@iptvnator/shared/database';
import { getIptvnatorDataRoot } from '@iptvnator/shared/database/path-utils';
import type {
    FirebaseBackupSignIn,
    FirebaseBackupStatus,
} from '@iptvnator/shared/interfaces';
import {
    registerContentLanguageFunctions,
    reloadHeardFrenchOnNextRead,
} from '../../../database/content-language-filter';
import type { AppDatabase } from '../../../database/database.types';
import { onCatalogImported } from '../../catalog-imported-signal';
import { backupBaseOfDrizzle } from '../backup-base';
import { BackupConfigStore } from '../backup-config';
import type { SecretBox } from '../backup-crypto';
import type { BackupRunnerDeps } from '../backup-runner-types';
import { FirebaseBackupService } from '../backup-service';
import { FirebaseStreamClient } from '../firebase-stream-client';
import { sqliteOfDrizzle } from '../backup-settings-mirror';
import {
    FirebaseRestClient,
    type FirebaseProjectConfig,
} from '../firebase-rest-client';

/** Before the JSON on stdout (the specs have the same). */
const RESULT = '@@two-pcs@@';
const BACKUP_FILE = 'firebase-backup.json';
const EMAIL = 'hugo.two.pcs@example.test';
const PASSWORD = 'Deux-PC-Sauvegarde-42';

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
export function log(message: string, error?: unknown): void {
    const code =
        typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code: unknown }).code)
            : '';
    const name = error instanceof Error ? error.name : '';
    process.stderr.write(`[two-pcs] ${message} ${name} ${code}\n`);
}

/**
 * 3R-FIREBASE-HORLOGE: how late this PC's clock is (`TWO_PCS_CLOCK_LAG_MS`,
 * 0 by default) — its engine's `now`; its base's dates are moved back by the
 * step itself (SQLite's `now` cannot be set).
 */
export function clockLagMs(): number {
    const lag = Number(process.env['TWO_PCS_CLOCK_LAG_MS'] ?? '0');
    return Number.isFinite(lag) && lag > 0 ? lag : 0;
}

/** What the mirrors of the settings and the lists are given. */
export const mirror = { database: getDatabase, log };
export const pause = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));

function fakeFirebase(): FirebaseProjectConfig {
    const raw = process.env['TWO_PCS_FIREBASE'];
    if (!raw) throw new Error('no fake Firebase');
    return JSON.parse(raw) as FirebaseProjectConfig;
}

/** Hugo's backup: `create` on the first PC only. */
export const signIn = (create: boolean): FirebaseBackupSignIn => {
    const { apiKey, databaseUrl } = fakeFirebase();
    return { apiKey, databaseUrl, email: EMAIL, password: PASSWORD, create };
};

export interface Pc {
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
    // The worker's filter: what « Aussi en français » and « Français seul » read.
    registerContentLanguageFunctions(sqlite);
    const { identityUrl, tokenUrl } = fakeFirebase();
    // 3R-FIREBASE-ECOUTE-DIRECT: listening only when a scenario asks for it
    // (`TWO_PCS_LISTEN=1`, with the relay's addresses): the others unchanged.
    // Passed through the service's `runner` (spread into the engine's deps).
    const listening: Partial<BackupRunnerDeps> =
        process.env['TWO_PCS_LISTEN'] === '1'
            ? {
                  createListenClient: (project) =>
                      new FirebaseStreamClient({
                          ...project,
                          identityUrl,
                          tokenUrl,
                      }),
              }
            : {};
    const lag = clockLagMs();
    const runner: Partial<BackupRunnerDeps> =
        lag > 0 ? { ...listening, now: () => Date.now() - lag } : listening;
    const service = new FirebaseBackupService({
        store: new BackupConfigStore({
            filePath: join(getIptvnatorDataRoot(), BACKUP_FILE),
            box: BOX,
        }),
        createClient: (project) =>
            new FirebaseRestClient({ ...project, identityUrl, tokenUrl }),
        runner,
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
export async function settled(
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

export const count = (pc: Pc, table: string): number =>
    (
        pc.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get() as {
            n: number;
        }
    ).n;

/** The kinds waiting in the PC's queue, oldest first. */
export const markKinds = (pc: Pc): string[] =>
    readBackupMarks(pc.sqlite, 10_000).map((mark) => mark.kind);

/** One session: the step named by `argv[2]`, on this PC, then what it saw. */
export function runTwoPcsStep(
    steps: Record<string, (pc: Pc) => Promise<unknown>>
): void {
    const main = async (): Promise<void> => {
        if (!process.env['IPTVNATOR_E2E_DATA_DIR'])
            throw new Error('no data dir');
        console.log = () => undefined;
        const step = steps[process.argv[2] ?? ''];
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
    };
    main().catch((error: unknown) => {
        log('the step failed', error);
        process.stderr.write(
            `${error instanceof Error ? error.message : ''}\n`
        );
        closeDatabase();
        process.exit(1);
    });
}
