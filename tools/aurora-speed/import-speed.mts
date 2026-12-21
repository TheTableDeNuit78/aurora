// Aurora's import speed lock (window 4, 27 Nov 2026, 4-R4): H26 4-8 keeps a series' list backdrop at import (one more column,
// ~64 bytes a row), which made the import of 25 435 series — the size of Hugo's account — 612 → 632 ms (+3.3 %, measured with
// notes/fenetre-4-travail/h26/4-8/import-ab.mts, creneau-4g). Its cause is locked by content-identity-lookup.spec.ts (12 bound
// parameters a series row, never one more); this is its ceiling in ms. The same list every time, every row with a backdrop (the
// worst case), each round on a fresh in-memory database, one warm-up round first. Its witness runs none of the app's code: the
// same rows written straight into a plain SQLite table by one prepared statement, beside the import in each round. The ceiling is
// on their ratio, round by round (4-R4b: a machine a few % slower slows both), and a ratio over it while the witness is over its
// own says « machine chargée » instead of « tombé » (import-ceiling.mjs).
// Usage: bash tools/aurora-speed/import-speed.sh (Electron as node — better-sqlite3 is built for Electron —, refuses while Hugo
// plays), or by hand from the copy's root:
//   ELECTRON_RUN_AS_NODE=1 TSX_TSCONFIG_PATH=tsconfig.base.json node_modules/electron/dist/electron.exe
//     --import ./node_modules/tsx/dist/loader.mjs tools/aurora-speed/import-speed.mts [ceilings.json] [rounds] [out.json]
// Without a ceilings file (or with « - ») it only prints the times. Exit 0 passes, 1 falls, 3 the machine is loaded (run again).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { judgeImport, median, roundRatios } from './import-ceiling.mjs';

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
const { saveContent } = await import(
    url(
        'apps/electron-backend/src/app/database/operations/content.operations.ts'
    )
);
const { saveCategories } = await import(
    url(
        'apps/electron-backend/src/app/database/operations/category.operations.ts'
    )
);

const COUNT = 25_435;
const [ceilingsFile, roundsArg = '7', outFile] = process.argv
    .slice(2)
    .filter((a) => !a.startsWith('--'));
const ROUNDS = Number(roundsArg);

function series() {
    return Array.from({ length: COUNT }, (_, at) => ({
        category_id: String((at % 40) + 1),
        series_id: at + 1,
        name: 'Synthetic Series ' + (at + 1),
        cover:
            'https://image.tmdb.org/t/p/w500/abcdefghijklmnopqrstuvwxyz' +
            (at + 1) +
            '.jpg',
        last_modified: '1732600000',
        rating: '7.1',
        backdrop_path: [
            'https://image.tmdb.org/t/p/w1280/abcdefghijklmnopqrstuvwxyz0123' +
                (at + 1) +
                '.jpg',
        ],
    }));
}

async function importOnce(): Promise<number> {
    const sqlite = new Database(':memory:');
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
    const db = drizzle(sqlite, { schema });
    db.insert(schema.playlists)
        .values({ id: 'p', name: 'Synthetic source', type: 'xtream' })
        .run();
    await saveCategories(
        db,
        'p',
        Array.from({ length: 40 }, (_, at) => ({
            category_id: String(at + 1),
            category_name: 'Cat ' + (at + 1),
        })),
        'series'
    );
    const streams = series();
    const start = performance.now();
    await saveContent(db, 'p', streams, 'series');
    const took = performance.now() - start;
    const kept = sqlite
        .prepare(
            "SELECT count(*) AS n FROM content WHERE backdrop_url IS NOT NULL AND backdrop_url != ''"
        )
        .get() as { n: number };
    sqlite.close();
    // The list was imported whole, backdrops and all: a faster import that dropped them would not be the same import.
    if (kept.n !== COUNT)
        throw new Error(`backdrops kept: ${kept.n} of ${COUNT}`);
    return took;
}

/** The witness: the same rows, none of the app's code — what the machine gives SQLite and V8 right now. */
function witnessOnce(): number {
    const sqlite = new Database(':memory:');
    sqlite.exec(
        'CREATE TABLE t (id INTEGER PRIMARY KEY, category TEXT, series INTEGER, name TEXT, cover TEXT, modified TEXT, rating TEXT, backdrop TEXT)'
    );
    const insert = sqlite.prepare(
        'INSERT INTO t (category, series, name, cover, modified, rating, backdrop) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    const rows = series();
    const start = performance.now();
    sqlite.transaction(() => {
        for (const row of rows)
            insert.run(
                row.category_id,
                row.series_id,
                row.name,
                row.cover,
                row.last_modified,
                row.rating,
                row.backdrop_path[0]
            );
    })();
    const took = performance.now() - start;
    sqlite.close();
    return took;
}

await importOnce(); // warm-up
witnessOnce();
const times = { import: [] as number[], temoin: [] as number[] };
for (let round = 0; round < ROUNDS; round += 1) {
    if (round % 2 === 0) {
        times.temoin.push(witnessOnce());
        times.import.push(await importOnce());
    } else {
        times.import.push(await importOnce());
        times.temoin.push(witnessOnce());
    }
}
const list = (values: number[], digits: number) =>
    values.map((t) => t.toFixed(digits)).join(' ');
const ratios = roundRatios(times);
console.log(
    `import of ${COUNT} series, ms: ${list(times.import, 0)} (median ${median(times.import)?.toFixed(0)})`
);
console.log(
    `witness, ms: ${list(times.temoin, 1)} (median ${median(times.temoin)?.toFixed(1)})`
);
console.log(
    `ratio, round by round: ${list(ratios, 2)} (median ${median(ratios)?.toFixed(2)})`
);
let code = 0;
let verdict: ReturnType<typeof judgeImport> | null = null;
if (ceilingsFile && ceilingsFile !== '-') {
    verdict = judgeImport(
        times,
        JSON.parse(readFileSync(resolve(ceilingsFile), 'utf8'))
    );
    console.log(verdict.ligne);
    code = verdict.code;
}
if (outFile)
    writeFileSync(
        resolve(outFile),
        JSON.stringify(
            { count: COUNT, rounds: ROUNDS, times, verdict },
            null,
            2
        )
    );
process.exit(code);
