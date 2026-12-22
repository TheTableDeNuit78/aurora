// Aurora's in-place update speed lock (window 5, 30 Nov 2026, R5-mesure). Before R5 (1f4054351), « Actualiser » asked « efface
// tout », emptied the account's catalog and imported it again; since R5 it updates the catalog by difference (syncXtreamCatalog:
// a kept row keeps its id, a changed one gets the provider's columns, a gone one goes, a new one comes). This is the ceiling of
// that database work, in ms — its cause is locked by xtream-catalog-sync.sqlite.spec.ts and the refresh flow's specs (« Actualiser »
// calls the update, never the re-import). The catalog is the size of Hugo's movies (106 522 in 142 categories, the copy of his
// profile on 30 Nov 2026), the day's list changes 1 % of the titles, drops 0.5 % and adds as many; every round starts from a fresh
// in-memory database imported by the app's own code (not timed), one warm-up round first. Its witness runs none of the app's
// code: the same rows read from a plain SQLite table, compared with the day's list, and the same changes written, in one
// transaction. The ceiling is on their ratio, round by round (refresh-ceiling.mjs, the import lock's judgement).
// --avant also times the path before R5 on the same rounds — the catalog emptied (clearXtreamImportCache), then the day's list
// imported again (saveCategories, saveContent) — and judges it on the same ceiling: it must fall.
// Usage: bash tools/aurora-speed/refresh-speed.sh (Electron as node — better-sqlite3 is built for Electron —, refuses while Hugo
// plays), or by hand from the copy's root:
//   ELECTRON_RUN_AS_NODE=1 TSX_TSCONFIG_PATH=tsconfig.base.json node_modules/electron/dist/electron.exe
//     --import ./node_modules/tsx/dist/loader.mjs tools/aurora-speed/refresh-speed.mts [ceilings.json|-] [rounds] [out.json] [--avant]
// Exit 0 passes, 1 falls, 3 the machine is loaded (run again); without a ceilings file (« - ») it only prints the times.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { judgeRefresh, median, roundRatios } from './refresh-ceiling.mjs';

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
const operations = 'apps/electron-backend/src/app/database/operations/';
const { saveContent, clearXtreamImportCache } = await import(
    url(operations + 'content.operations.ts')
);
const { saveCategories } = await import(
    url(operations + 'category.operations.ts')
);
const { setAppState } = await import(url(operations + 'playlist.operations.ts'));
const { syncXtreamCatalog } = await import(
    url(operations + 'xtream-catalog-sync.ts')
);

const COUNT = 106_522;
const CATEGORIES = 142;
const args = process.argv.slice(2);
const AVANT = args.includes('--avant');
const [ceilingsFile, roundsArg = '7', outFile] = args.filter(
    (a) => !a.startsWith('--')
);
const ROUNDS = Number(roundsArg);

type Movie = {
    stream_id: number;
    name: string;
    category_id: string;
    stream_icon: string;
    rating: string;
    added: string;
};
const movie = (id: number): Movie => ({
    stream_id: id,
    name: 'Synthetic Movie ' + id,
    category_id: String(((id - 1) % CATEGORIES) + 1),
    stream_icon:
        'https://image.tmdb.org/t/p/w500/abcdefghijklmnopqrstuvwxyz' +
        id +
        '.jpg',
    rating: '7.1',
    added: '1732600000',
});
const categories = Array.from({ length: CATEGORIES }, (_, at) => ({
    category_id: String(at + 1),
    category_name: 'Cat ' + (at + 1),
}));
const catalog = Array.from({ length: COUNT }, (_, at) => movie(at + 1));
const renamed = (id: number) => id % 100 === 0;
const gone = (id: number) => id % 200 === 50;
const RENAMED = catalog.filter((m) => renamed(m.stream_id)).length;
const REMOVED = catalog.filter((m) => gone(m.stream_id)).length;
const ADDED = REMOVED;
/** The day's list: 1 % of the titles renamed, 0.5 % gone, as many new ones. */
const daily: Movie[] = [
    ...catalog
        .filter((m) => !gone(m.stream_id))
        .map((m) =>
            renamed(m.stream_id) ? { ...m, name: m.name + ' (version longue)' } : m
        ),
    ...Array.from({ length: ADDED }, (_, at) => movie(COUNT + at + 1)),
];

/** A fresh in-memory database holding the catalog, imported by the app's own code, as after a finished import. */
async function seeded() {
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
    await saveCategories(db, 'p', categories, 'movies');
    await saveContent(db, 'p', catalog, 'movie');
    await setAppState(db, 'xtream-import-status:p:movie', 'completed');
    return { sqlite, db };
}

const movieRows = (sqlite: InstanceType<typeof Database>) =>
    (
        sqlite
            .prepare("SELECT count(*) AS n FROM content WHERE type = 'movie'")
            .get() as { n: number }
    ).n;

async function inPlaceOnce(): Promise<number> {
    const { sqlite, db } = await seeded();
    const start = performance.now();
    const result = await syncXtreamCatalog(db, 'p', 'movie', categories, daily);
    const took = performance.now() - start;
    const rows = movieRows(sqlite);
    sqlite.close();
    // The same update every round: a faster one that skipped or missed a change would not be the same work.
    if (
        !result.applied ||
        result.added !== ADDED ||
        result.removed !== REMOVED ||
        result.updated !== RENAMED ||
        rows !== daily.length
    )
        throw new Error(
            `the update did not do the day's list: ${JSON.stringify(result)}, ${rows} rows for ${daily.length}`
        );
    return took;
}

/** Before R5: the catalog emptied, then the day's list imported again. */
async function reimportOnce(): Promise<number> {
    const { sqlite, db } = await seeded();
    const start = performance.now();
    await clearXtreamImportCache(db, 'p', 'movie');
    await saveCategories(db, 'p', categories, 'movies');
    await saveContent(db, 'p', daily, 'movie');
    await setAppState(db, 'xtream-import-status:p:movie', 'completed');
    const took = performance.now() - start;
    const rows = movieRows(sqlite);
    sqlite.close();
    if (rows !== daily.length)
        throw new Error(`the re-import left ${rows} rows for ${daily.length}`);
    return took;
}

/** The witness: the same reading, comparing and writing, none of the app's code — what the machine gives SQLite and V8 now. */
function witnessOnce(): number {
    const sqlite = new Database(':memory:');
    sqlite.exec(
        'CREATE TABLE t (id INTEGER PRIMARY KEY, category TEXT, name TEXT, icon TEXT, rating TEXT, added TEXT)'
    );
    const insert = sqlite.prepare(
        'INSERT INTO t (id, category, name, icon, rating, added) VALUES (?, ?, ?, ?, ?, ?)'
    );
    const write = (m: Movie) =>
        insert.run(m.stream_id, m.category_id, m.name, m.stream_icon, m.rating, m.added);
    sqlite.transaction(() => catalog.forEach(write))();
    const start = performance.now();
    const kept = new Map(
        (sqlite.prepare('SELECT id, name FROM t').all() as { id: number; name: string }[]).map(
            (row) => [row.id, row.name]
        )
    );
    const update = sqlite.prepare('UPDATE t SET name = ? WHERE id = ?');
    const remove = sqlite.prepare('DELETE FROM t WHERE id = ?');
    sqlite.transaction(() => {
        const listed = new Set<number>();
        for (const m of daily) {
            listed.add(m.stream_id);
            const name = kept.get(m.stream_id);
            if (name === undefined) write(m);
            else if (name !== m.name) update.run(m.name, m.stream_id);
        }
        for (const id of kept.keys()) if (!listed.has(id)) remove.run(id);
    })();
    const took = performance.now() - start;
    sqlite.close();
    return took;
}

await inPlaceOnce(); // warm-up
if (AVANT) await reimportOnce();
witnessOnce();
const times = {
    enPlace: [] as number[],
    temoin: [] as number[],
    avant: [] as number[],
};
for (let round = 0; round < ROUNDS; round += 1) {
    if (round % 2 === 0) {
        times.temoin.push(witnessOnce());
        times.enPlace.push(await inPlaceOnce());
        if (AVANT) times.avant.push(await reimportOnce());
    } else {
        if (AVANT) times.avant.push(await reimportOnce());
        times.enPlace.push(await inPlaceOnce());
        times.temoin.push(witnessOnce());
    }
}
const list = (values: number[], digits: number) =>
    values.map((t) => t.toFixed(digits)).join(' ');
const ratios = roundRatios({ import: times.enPlace, temoin: times.temoin });
console.log(
    `in-place update of ${COUNT} movies (${RENAMED} renamed, ${REMOVED} gone, ${ADDED} new), ms: ${list(times.enPlace, 0)} (median ${median(times.enPlace)?.toFixed(0)})`
);
console.log(
    `witness, ms: ${list(times.temoin, 1)} (median ${median(times.temoin)?.toFixed(1)})`
);
console.log(
    `ratio, round by round: ${list(ratios, 2)} (median ${median(ratios)?.toFixed(2)})`
);
if (AVANT) {
    const before = roundRatios({ import: times.avant, temoin: times.temoin });
    console.log(
        `before R5 (emptied, then imported again), ms: ${list(times.avant, 0)} (median ${median(times.avant)?.toFixed(0)}) ; ratio ${list(before, 2)} (median ${median(before)?.toFixed(2)})`
    );
}
let code = 0;
let verdict: ReturnType<typeof judgeRefresh> | null = null;
let avantVerdict: ReturnType<typeof judgeRefresh> | null = null;
if (ceilingsFile && ceilingsFile !== '-') {
    const ceilings = JSON.parse(readFileSync(resolve(ceilingsFile), 'utf8'));
    verdict = judgeRefresh(times, ceilings);
    console.log(verdict.ligne);
    code = verdict.code;
    if (AVANT) {
        avantVerdict = judgeRefresh(
            { enPlace: times.avant, temoin: times.temoin },
            ceilings
        );
        console.log(`le chemin d'avant R5, sur le même plafond — ${avantVerdict.ligne}`);
    }
}
if (outFile)
    writeFileSync(
        resolve(outFile),
        JSON.stringify(
            {
                count: COUNT,
                renamed: RENAMED,
                removed: REMOVED,
                added: ADDED,
                rounds: ROUNDS,
                times,
                verdict,
                avantVerdict,
            },
            null,
            2
        )
    );
process.exit(code);
