// Aurora's series backdrop fill speed lock (window 4, 27 Nov 2026, C158 a; Hugo, 16:16: « C158A »): once per account, the
// database worker writes the series list's backdrops where a row has none. c9f8a27c6 wrote 1 000 rows a transaction, by
// xtream_id, which held the worker 60 to 90 ms a batch (notes/fenetre-4-travail/h26/4-8/mesure-lots.mts); 5295b2967 reads the
// rows to fill first, in steps, then writes them by id, 100 a batch. Its cause is locked by
// xtream-series-backdrop-fill.sqlite.spec.ts; this is its ceiling in ms (backdrop-fill-ceiling.mjs). Each round: a fresh
// in-memory database the size of Hugo's account (25 520 series without a backdrop, 60 000 films and 20 000 channels whose ids
// overlap the series'), the list as the provider sends it (bytes, 70 % of the series with a backdrop), and the worker's
// checkpoint timed — every block from one checkpoint to the next is a time the worker answers nobody. Its witness runs none of
// the app's code: the same backdrops written by id into a plain table, in one transaction, beside the fill in each round.
// Usage: bash tools/aurora-speed/backdrop-fill-speed.sh (Electron as node — better-sqlite3 is built for Electron —, refuses
// while Hugo plays), or by hand from the copy's root:
//   ELECTRON_RUN_AS_NODE=1 TSX_TSCONFIG_PATH=tsconfig.base.json node_modules/electron/dist/electron.exe
//     --import ./node_modules/tsx/dist/loader.mjs tools/aurora-speed/backdrop-fill-speed.mts [ceilings.json] [rounds] [out.json]
// Without a ceilings file (or with « - ») it only prints the times. BACKDROP_FILL_MODULE=<file> measures another version of
// xtream-series-backdrop-fill.ts (its imports written absolute); BACKDROP_FILL_SCHEMA_SQL=<file> runs its SQL on each fresh
// schema, to measure the database another version left (until 27 Nov 2026, the title index trigger re-indexed a title on
// every UPDATE of content: 16 to 21 ms for one row of the fill — connection.ts, CONTENT_TITLE_FTS_UPDATE_TRIGGER).
// Exit 0 passes, 1 falls, 3 the machine is loaded (run again).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { setImmediate as yieldNow } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { judgeBackdropFill } from './backdrop-fill-ceiling.mjs';
import { median, roundRatios } from './import-ceiling.mjs';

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
const { setAppState } = await import(
    url(
        'apps/electron-backend/src/app/database/operations/playlist.operations.ts'
    )
);
const fill = await import(
    process.env.BACKDROP_FILL_MODULE
        ? pathToFileURL(resolve(process.env.BACKDROP_FILL_MODULE)).href
        : url(
              'apps/electron-backend/src/app/database/operations/xtream-series-backdrop-fill.ts'
          )
);

const SERIES = 25_520;
const [ceilingsFile, roundsArg = '7', outFile] = process.argv
    .slice(2)
    .filter((a) => !a.startsWith('--'));
const ROUNDS = Number(roundsArg);

const filler = (n: number) => 'x'.repeat(n);
const items = Array.from({ length: SERIES }, (_, i) => ({
    num: i + 1,
    name: `Synthetic Series ${i}`,
    series_id: i + 1,
    cover: `https://image.tmdb.org/t/p/w500/abcdefghijklmnopqrstuvwxyz${i}.jpg`,
    plot: filler(420),
    cast: filler(120),
    director: filler(30),
    genre: 'Drama / Crime',
    releaseDate: '2019-01-01',
    last_modified: '1732600000',
    rating: '7.4',
    backdrop_path:
        i % 10 < 7
            ? [
                  `https://image.tmdb.org/t/p/w1280/abcdefghijklmnopqrstuvwxyz0123${i}.jpg`,
              ]
            : [],
    episode_run_time: '45',
    category_id: String(1 + (i % 80)),
}));
const bytes = new Uint8Array(Buffer.from(JSON.stringify(items), 'utf8'));
const pairs = items
    .filter((s) => s.backdrop_path.length)
    .map((s) => [s.series_id, s.backdrop_path[0]] as const);

function freshDatabase() {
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
    if (process.env.BACKDROP_FILL_SCHEMA_SQL)
        sqlite.exec(
            readFileSync(resolve(process.env.BACKDROP_FILL_SCHEMA_SQL), 'utf8')
        );
    sqlite
        .prepare(
            "INSERT INTO playlists (id, name, type, serverUrl, username, password) VALUES ('p', 'p', 'xtream', 'http://x.invalid', 'u', 'p')"
        )
        .run();
    const category = sqlite.prepare(
        "INSERT INTO categories (playlist_id, name, type, xtream_id) VALUES ('p', ?, ?, ?)"
    );
    const row = sqlite.prepare(
        'INSERT INTO content (category_id, title, xtream_id, type, poster_url) VALUES (?, ?, ?, ?, ?)'
    );
    sqlite.transaction(() => {
        const ids: Record<string, number[]> = {
            series: [],
            movies: [],
            live: [],
        };
        for (const type of ['series', 'movies', 'live'] as const)
            for (let c = 1; c <= 80; c += 1)
                ids[type].push(
                    Number(
                        category.run(`${type} ${c}`, type, c).lastInsertRowid
                    )
                );
        for (let i = 0; i < SERIES; i += 1)
            row.run(ids.series[i % 80], `Series ${i}`, i + 1, 'series', null);
        for (let i = 0; i < 60_000; i += 1)
            row.run(ids.movies[i % 80], `Film ${i}`, i + 1, 'movie', null);
        for (let i = 0; i < 20_000; i += 1)
            row.run(ids.live[i % 80], `Channel ${i}`, i + 1, 'live', null);
    })();
    return sqlite;
}

/** One fill: the blocks between two checkpoints, the first (decoding and parsing the list) apart. */
async function fillOnce() {
    const sqlite = freshDatabase();
    const db = drizzle(sqlite, { schema });
    await setAppState(db, 'xtream-import-status:p:series', 'completed');
    const marks: { entered: number; resumed: number }[] = [];
    const start = performance.now();
    const result = await fill.fillSeriesBackdrops(db, 'p', bytes, {
        checkpoint: async () => {
            const entered = performance.now();
            await yieldNow();
            marks.push({ entered, resumed: performance.now() });
        },
    });
    const end = performance.now();
    sqlite.close();
    // The whole list filled: a faster fill that wrote fewer rows would not be the same fill.
    if (result.filled !== pairs.length || !result.done)
        throw new Error(
            `filled ${result.filled} of ${pairs.length}, done: ${result.done}`
        );
    const blocks = marks.map(
        (mark, at) =>
            (at + 1 < marks.length ? marks[at + 1].entered : end) - mark.resumed
    );
    // Which blocks are the longest (their rank after the first checkpoint): the reads come first, then the writes.
    const top = blocks
        .map((ms, at) => [at, ms] as const)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3);
    return {
        parse: marks[0].entered - start,
        longest: Math.max(...blocks),
        blocks: blocks.length,
        top,
        total: end - start,
    };
}

/** The witness: the same backdrops written by id into a plain table — what the machine gives SQLite right now. */
function witnessOnce(): number {
    const sqlite = new Database(':memory:');
    sqlite.exec(
        'CREATE TABLE t (id INTEGER PRIMARY KEY, xtream INTEGER, backdrop TEXT)'
    );
    const insert = sqlite.prepare('INSERT INTO t (xtream) VALUES (?)');
    sqlite.transaction(() => {
        for (let i = 0; i < SERIES; i += 1) insert.run(i + 1);
    })();
    const update = sqlite.prepare('UPDATE t SET backdrop = ? WHERE id = ?');
    const start = performance.now();
    sqlite.transaction(() => {
        for (const [id, backdrop] of pairs) update.run(backdrop, id);
    })();
    const took = performance.now() - start;
    sqlite.close();
    return took;
}

await fillOnce(); // warm-up
witnessOnce();
const times = { lot: [] as number[], temoin: [] as number[] };
const parse: number[] = [];
const totals: number[] = [];
const tops: string[] = [];
let blockCount = 0;
for (let round = 0; round < ROUNDS; round += 1) {
    const order = round % 2 === 0 ? ['temoin', 'lot'] : ['lot', 'temoin'];
    for (const which of order) {
        if (which === 'temoin') times.temoin.push(witnessOnce());
        else {
            const r = await fillOnce();
            times.lot.push(r.longest);
            parse.push(r.parse);
            totals.push(r.total);
            tops.push(
                r.top.map(([at, ms]) => `#${at} ${ms.toFixed(1)}`).join(', ')
            );
            blockCount = r.blocks;
        }
    }
}
const list = (values: number[], digits: number) =>
    values.map((t) => t.toFixed(digits)).join(' ');
const ratios = roundRatios({ import: times.lot, temoin: times.temoin });
console.log(
    `fill of ${pairs.length} backdrops (${blockCount} blocks after the first checkpoint), the longest block, ms: ${list(times.lot, 1)} (median ${median(times.lot)?.toFixed(1)})`
);
console.log(
    `  before the first checkpoint (the list decoded and parsed, not judged), ms: ${list(parse, 0)} (median ${median(parse)?.toFixed(0)}); the whole fill: median ${median(totals)?.toFixed(0)} ms`
);
console.log(
    `  the three longest blocks of each round (#rank after the first checkpoint, ms): ${tops.join(' | ')}`
);
console.log(
    `witness, ms: ${list(times.temoin, 1)} (median ${median(times.temoin)?.toFixed(1)})`
);
console.log(
    `ratio, round by round: ${list(ratios, 2)} (median ${median(ratios)?.toFixed(2)})`
);
let code = 0;
let verdict: ReturnType<typeof judgeBackdropFill> | null = null;
if (ceilingsFile && ceilingsFile !== '-') {
    verdict = judgeBackdropFill(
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
            {
                backdrops: pairs.length,
                rounds: ROUNDS,
                times,
                parse,
                totals,
                verdict,
            },
            null,
            2
        )
    );
process.exit(code);
