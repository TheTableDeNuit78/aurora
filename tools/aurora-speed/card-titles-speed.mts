// The card names' speed lock (window 8, 22 Dec 2026, 5-NOMS-DES-CARTES-PLAFOND-25; Hugo, 22 Dec 2026 at 17:54: « nous des cartes
// au lancement, on est entre 13 à 20, faudrait pas monter au-dessus de 25 par exemple »). Every start first reads the French names
// of the cards (getTmdbCardTitles), and Home waits behind it in the database worker. That read used to walk the whole table; since
// 5-LANCEMENT-F4 it has an index of its own, a cause locked by tmdb-card-titles.operations.sqlite.spec.ts (the query's plan). This
// is its ceiling, in ms: the app's own function, on a database file with a tmdb_metadata table the size and shape of Hugo's
// (counted on 22 Dec 2026: 153 862 French rows for 12 076 names), through a connection opened for the round with the worker's
// settings — nothing in SQLite's cache, as at a start; the file itself stays in Windows's. Opening is not timed. One warm-up round
// first. Its witness runs none of the app's code: the same names read from a plain table of the same file, the same way.
// The ceiling is on the ms, as Hugo said it, not on the ratio: the witness only tells a loaded machine from a slower read
// (card-titles-ceiling.mjs).
// --avant also times the same read without its index, on the same rounds, and judges it on the same ceiling: it must fall.
// Usage: bash tools/aurora-speed/card-titles-speed.sh (Electron as node — better-sqlite3 is built for Electron —, refuses while
// Hugo plays), or by hand from the copy's root:
//   ELECTRON_RUN_AS_NODE=1 TSX_TSCONFIG_PATH=tsconfig.base.json node_modules/electron/dist/electron.exe
//     --import ./node_modules/tsx/dist/loader.mjs tools/aurora-speed/card-titles-speed.mts [ceilings.json|-] [rounds] [out.json] [--avant]
// Exit 0 passes, 1 falls, 3 the machine is loaded (run again); without a ceilings file (« - ») it only prints the times.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { judgeCardTitles } from './card-titles-ceiling.mjs';
import { median } from './import-ceiling.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const url = (file: string) => pathToFileURL(resolve(ROOT, file)).href;
const { default: Database } = await import(
    url('node_modules/better-sqlite3/lib/index.js')
);
const { drizzle } = await import(
    url('node_modules/drizzle-orm/better-sqlite3/index.js')
);
const schema = await import(url('libs/shared/database/src/lib/schema.ts'));
const { __databaseConnectionTestHooks: hooks } = await import(
    url('libs/shared/database/src/lib/connection.ts')
);
const { getTmdbCardTitles } = await import(
    url(
        'apps/electron-backend/src/app/database/operations/tmdb-card-titles.operations.ts'
    )
);

const args = process.argv.slice(2);
const AVANT = args.includes('--avant');
const [ceilingsFile, roundsArg = '15', outFile] = args.filter(
    (a) => !a.startsWith('--')
);
const ROUNDS = Number(roundsArg);
const INDEX = 'tmdb_metadata_card_titles';
/** The French rows of Hugo's table: [media type, key, rows, rows with a payload]. */
const SHAPE: ReadonlyArray<readonly [string, string, number, number]> = [
    ['movie', 'cardTitle:', 38_235, 9_013],
    ['movie', 'cardOriginal:', 38_233, 3_616],
    ['movie', 'cardPoster:', 31_492, 31_352],
    ['tv', 'cardTitle:', 16_196, 3_063],
    ['tv', 'cardOriginal:', 16_194, 1_912],
    ['tv', 'cardPoster:', 13_512, 13_469],
];
const COUNT = SHAPE.reduce((sum, [, , rows]) => sum + rows, 0);
const NAMES = SHAPE.filter(([, key]) => key === 'cardTitle:').reduce(
    (sum, [, , , filled]) => sum + filled,
    0
);

/** One database file: Hugo's table, and the witness's plain one. `withIndex` false: the table as it was before 5-LANCEMENT-F4. */
function build(directory: string, withIndex: boolean): string {
    const file = join(directory, withIndex ? 'names.db' : 'before.db');
    const sqlite = new Database(file);
    sqlite.pragma('journal_mode = WAL');
    for (const statement of [
        ...hooks.createTableStatements,
        ...hooks.columnMigrationStatements,
    ]) {
        try {
            sqlite.exec(statement);
        } catch (error) {
            if (!String(error).includes('duplicate column name')) throw error;
        }
    }
    if (!withIndex) sqlite.exec(`DROP INDEX ${INDEX}`);
    sqlite.exec('CREATE TABLE witness (title TEXT, name TEXT)');
    const row = sqlite.prepare(
        "INSERT INTO tmdb_metadata (media_type, lookup_key, language, tmdb_id, payload, fetched_at) VALUES (?, ?, 'fr-FR', ?, ?, '2026-12-22T10:00:00.000Z')"
    );
    const plain = sqlite.prepare(
        'INSERT INTO witness (title, name) VALUES (?, ?)'
    );
    sqlite.transaction(() => {
        for (const [type, key, rows, filled] of SHAPE)
            for (let at = 0; at < rows; at += 1) {
                const title = `FR - Synthetic ${type} ${at} (2024)`;
                // The filled rows spread evenly over the others, as in a real table.
                const has =
                    Math.floor(((at + 1) * filled) / rows) >
                    Math.floor((at * filled) / rows);
                const payload = has ? `Le nom français ${type} ${at}` : null;
                row.run(type, key + title, at + 1, payload);
                if (has && key === 'cardTitle:') plain.run(title, payload);
            }
    })();
    sqlite.pragma('wal_checkpoint(TRUNCATE)');
    sqlite.close();
    return file;
}

/** A connection opened as the database worker opens its own (database.worker-connection.ts). */
function open(file: string) {
    const sqlite = new Database(file);
    sqlite.pragma('foreign_keys = ON');
    sqlite.pragma('journal_mode = WAL');
    sqlite.pragma('busy_timeout = 5000');
    sqlite.pragma('synchronous = NORMAL');
    sqlite.pragma('cache_size = -64000');
    sqlite.pragma('temp_store = MEMORY');
    sqlite.pragma('mmap_size = 268435456');
    return sqlite;
}

function complete(names: unknown[]): void {
    // The same read every round: a faster one that lost names would not be the same read.
    if (names.length !== NAMES)
        throw new Error(`names read: ${names.length} of ${NAMES}`);
}

async function readOnce(file: string): Promise<number> {
    const sqlite = open(file);
    try {
        const db = drizzle(sqlite, { schema });
        const start = performance.now();
        const names = await getTmdbCardTitles(db, 'fr-FR');
        const took = performance.now() - start;
        complete(names);
        return took;
    } finally {
        sqlite.close();
    }
}

/** The witness: the same names from a plain table, none of the app's code — what the machine gives SQLite right now. */
function witnessOnce(file: string): number {
    const sqlite = open(file);
    try {
        const start = performance.now();
        const names = sqlite.prepare('SELECT title, name FROM witness').all();
        const took = performance.now() - start;
        complete(names);
        return took;
    } finally {
        sqlite.close();
    }
}

const directory = mkdtempSync(join(tmpdir(), 'aurora-card-titles-'));
const times = {
    noms: [] as number[],
    temoin: [] as number[],
    avant: [] as number[],
};
try {
    const file = build(directory, true);
    const before = AVANT ? build(directory, false) : null;
    await readOnce(file); // warm-up
    if (before) await readOnce(before);
    witnessOnce(file);
    for (let round = 0; round < ROUNDS; round += 1) {
        if (round % 2 === 0) {
            times.temoin.push(witnessOnce(file));
            times.noms.push(await readOnce(file));
            if (before) times.avant.push(await readOnce(before));
        } else {
            if (before) times.avant.push(await readOnce(before));
            times.noms.push(await readOnce(file));
            times.temoin.push(witnessOnce(file));
        }
    }
} finally {
    rmSync(directory, { recursive: true, force: true });
}

const list = (values: number[]) =>
    `${values.map((t) => t.toFixed(1)).join(' ')} (median ${median(values)?.toFixed(1)})`;
console.log(
    `${NAMES} card names read out of ${COUNT} rows, ms: ${list(times.noms)}`
);
console.log(`witness, ms: ${list(times.temoin)}`);
if (AVANT)
    console.log(`the same read without its index, ms: ${list(times.avant)}`);
let code = 0;
const verdicts: Record<string, unknown> = {};
if (ceilingsFile && ceilingsFile !== '-') {
    const ceilings = JSON.parse(readFileSync(resolve(ceilingsFile), 'utf8'));
    const judged = judgeCardTitles(times, ceilings);
    console.log(judged.ligne);
    verdicts.noms = judged;
    code = judged.code;
    if (AVANT) {
        const before = judgeCardTitles(
            { noms: times.avant, temoin: times.temoin },
            ceilings
        );
        console.log(`sans son index : ${before.ligne}`);
        verdicts.avant = before;
    }
}
if (outFile)
    writeFileSync(
        resolve(outFile),
        JSON.stringify(
            { rows: COUNT, names: NAMES, rounds: ROUNDS, times, verdicts },
            null,
            2
        )
    );
process.exit(code);
