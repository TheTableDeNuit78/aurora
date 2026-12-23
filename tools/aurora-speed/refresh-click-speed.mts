// What a click waits for while « Actualiser » runs (window 3, 23 Dec 2026, 5-ACTUALISER-CATALOGUE-A-PART-F3). The update reads the
// provider's whole list, then every title kept, and compares them in one go: in the app's database worker, a sheet or a star asked
// meanwhile waited for its end. It now runs in a worker of its own, by short commits. This is the ceiling of that wait, in ms; its
// cause is locked by the specs (content.events.catalog-imported, database-worker-french-content-only, xtream-catalog-sync.sqlite).
// The catalog and the day's list are refresh-speed.mts's (106 522 movies, 1 % renamed, 0.5 % gone, as many new), in a database
// file of the temporary folder opened by the app's own code (getWorkerDatabase). Every 25 ms a gesture is made — a sheet looked up,
// a star put, the star taken back — and its time counts from the instant of the gesture, not from the one the base listens again.
// A round goes from the catalog to the day's list, the next one back: the same work each time, no import between two.
// The update apart is another process here (tsx starts no worker thread): the same two connections on the same file.
// --avant also times the way before (the update in the clicks' own process) and a day when every movie changed.
// Usage: bash tools/aurora-speed/refresh-click-speed.sh (Electron as node, refuses while Hugo plays).
//   refresh-click-speed.mts [ceilings.json|-] [rounds] [out.json] [--avant]   (IPTVNATOR_E2E_DATA_DIR: an empty folder)
// Exit 0 passes, 1 falls, 3 the machine is loaded (run again); without a ceilings file (« - ») it only prints the times.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { judgeClickDuringRefresh, median } from './refresh-ceiling.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const url = (file: string) => pathToFileURL(resolve(ROOT, file)).href;
const app = 'apps/electron-backend/src/app/';
const operations = app + 'database/operations/';
if (!process.env['IPTVNATOR_E2E_DATA_DIR'])
    throw new Error('IPTVNATOR_E2E_DATA_DIR: an empty folder, never the app’s');
const connection = await import(
    url(app + 'workers/database.worker-connection.ts')
);
const { besideTheClicks, syncXtreamCatalogAnswers } = await import(
    url(operations + 'xtream-catalog-answers.ts')
);

const COUNT = 106_522;
const CATEGORIES = 142;
const EVERY_MS = 25;
const args = process.argv.slice(2);
const option = (name: string) =>
    args.includes(name) ? args[args.indexOf(name) + 1] : undefined;

const movie = (id: number) => ({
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
type Movie = ReturnType<typeof movie>;
const renamed = (id: number) => id % 100 === 0;
const gone = (id: number) => id % 200 === 50;
const catalog = Array.from({ length: COUNT }, (_, at) => movie(at + 1));
const RENAMED = catalog.filter((m) => renamed(m.stream_id)).length;
const GONE = catalog.filter((m) => gone(m.stream_id)).length;
const LISTS: Record<string, () => Movie[]> = {
    catalog: () => catalog,
    day: () => [
        ...catalog
            .filter((m) => !gone(m.stream_id))
            .map((m) =>
                renamed(m.stream_id)
                    ? { ...m, name: m.name + ' (version longue)' }
                    : m
            ),
        ...Array.from({ length: GONE }, (_, at) => movie(COUNT + at + 1)),
    ],
    rated: () => catalog.map((m) => ({ ...m, rating: '8.2' })),
};
const bytes = (value: unknown) =>
    new TextEncoder().encode(JSON.stringify(value));
const categories = bytes(
    Array.from({ length: CATEGORIES }, (_, at) => ({
        category_id: String(at + 1),
        category_name: 'Cat ' + (at + 1),
    }))
);
/** As the worker's own control: the requests waiting are served there. */
const control = {
    checkpoint: () => new Promise<void>((next) => setImmediate(next)),
};

/** The update, as the database worker runs it. */
async function update(streams: Uint8Array, apart: boolean) {
    const from = performance.now();
    const done = await syncXtreamCatalogAnswers(
        await connection.getWorkerDatabase(),
        'p',
        'movie',
        categories,
        streams,
        apart ? besideTheClicks(control) : control,
        { apart }
    );
    const { updated, added, removed } = done;
    return { ms: performance.now() - from, updated, added, removed };
}
type Done = Awaited<ReturnType<typeof update>>;

const apartList = option('--apart');
if (apartList) {
    const streams = bytes(LISTS[apartList]());
    await connection.getWorkerDatabase();
    const lines = createInterface({ input: process.stdin })[
        Symbol.asyncIterator
    ]();
    process.stdout.write('READY\n');
    await lines.next();
    const line = JSON.stringify(await update(streams, true)) + '\n';
    await new Promise<void>((sent) => process.stdout.write(line, () => sent()));
    connection.closeWorkerDatabase();
    process.exit(0);
}

const [ceilingsFile, roundsArg = '7', outFile] = args.filter(
    (a) => !a.startsWith('--')
);
const ROUNDS = Number(roundsArg);
const AVANT = args.includes('--avant');
const { __databaseConnectionTestHooks: hooks } = await import(
    url('libs/shared/database/src/lib/connection.ts')
);
const schema = await import(url('libs/shared/database/src/lib/schema.ts'));
const { addFavorite, removeFavorite } = await import(
    url(operations + 'favorites.operations.ts')
);
const { getContentByXtreamId } = await import(
    url(operations + 'content-identity-lookup.ts')
);

const db = await connection.getWorkerDatabase();
const sqlite = connection.getWorkerSqlite();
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
db.insert(schema.playlists)
    .values({ id: 'p', name: 'Synthetic source', type: 'xtream' })
    .run();
const LIST_BYTES = Object.fromEntries(
    Object.entries(LISTS).map(([name, list]) => [name, bytes(list())])
);
const imported = await update(LIST_BYTES.catalog, false);
if (imported.added !== COUNT)
    throw new Error(`the first import: ${JSON.stringify(imported)}`);

/** Movies every list keeps, with their row. */
const kept = (
    sqlite
        .prepare(
            "SELECT id, xtream_id AS xtreamId FROM content WHERE type = 'movie' AND xtream_id % 100 = 1 ORDER BY xtream_id"
        )
        .all() as { id: number; xtreamId: number }[]
).filter(({ xtreamId }) => !gone(xtreamId) && !renamed(xtreamId));
let gestures = 0;
/** A sheet, a star put, the same star taken back, on another movie each time. */
async function gesture(): Promise<void> {
    const at = gestures;
    gestures += 1;
    const film = kept[Math.floor(at / 3) % kept.length];
    if (at % 3 === 0) {
        const row = await getContentByXtreamId(db, film.xtreamId, 'p', 'movie');
        if (row?.id !== film.id) throw new Error('the sheet is not its movie');
    } else if (at % 3 === 1) {
        const { success } = await addFavorite(db, film.id, 'p');
        if (!success) throw new Error('the star was refused');
    } else await removeFavorite(db, film.id, 'p');
}

/** One gesture every 25 ms until `work` ends: what each one waited, in ms. */
async function clicksDuring<T>(
    work: () => Promise<T>
): Promise<{ waits: number[]; result: T }> {
    const waits: number[] = [];
    let ended = false;
    const from = performance.now();
    const result = work().finally(() => (ended = true));
    for (let at = 1; !ended; at += 1) {
        const instant = from + at * EVERY_MS;
        while (!ended && performance.now() < instant)
            await new Promise((next) => setImmediate(next));
        // Made while the update still ran, or it proves nothing.
        if (ended && performance.now() < instant) break;
        await gesture();
        waits.push(performance.now() - instant);
    }
    return { waits, result: await result };
}

async function apart(list: string): Promise<{ waits: number[]; result: Done }> {
    const child = spawn(
        process.execPath,
        [
            '--import',
            url('node_modules/tsx/dist/loader.mjs'),
            fileURLToPath(import.meta.url),
            '--apart',
            list,
        ],
        {
            env: process.env,
            stdio: ['pipe', 'pipe', 'inherit'],
            windowsHide: true,
        }
    );
    const lines = createInterface({ input: child.stdout })[
        Symbol.asyncIterator
    ]();
    if ((await lines.next()).value !== 'READY')
        throw new Error('the update apart does not start');
    const during = await clicksDuring(async () => {
        child.stdin.write('\n');
        const { value } = await lines.next();
        if (!value) throw new Error('the update apart fell');
        return JSON.parse(value) as Done;
    });
    child.stdin.end();
    return during;
}
const inTheClicks = (list: string) =>
    clicksDuring(() => update(LIST_BYTES[list], false));
const alone = () =>
    clicksDuring(() => new Promise<void>((end) => setTimeout(end, 1000)));

type Way = 'apart' | 'avant';
const measured: {
    day: string;
    way: Way;
    worst: number;
    middle: number;
    clicks: number;
    ms: number;
}[] = [];
const worstAlone: number[] = [];
let at = 'catalog';
async function round(day: 'day' | 'rated', way: Way): Promise<void> {
    const list = at === 'catalog' ? day : 'catalog';
    const { waits, result } = await (way === 'apart' ? apart : inTheClicks)(
        list
    );
    at = list;
    const expected = day === 'day' ? [RENAMED, GONE, GONE] : [COUNT, 0, 0];
    const did = [result.updated, result.added, result.removed];
    if (String(did) !== String(expected))
        throw new Error(`the ${day} update did ${did}, not ${expected}`);
    if (!waits.length) throw new Error('no gesture fell during the update');
    measured.push({
        day,
        way,
        worst: Math.max(...waits),
        middle: median(waits) as number,
        clicks: waits.length,
        ms: result.ms,
    });
}
const both = async (day: 'day' | 'rated', turn: number) => {
    const ways: Way[] = AVANT ? ['avant', 'apart'] : ['apart'];
    for (const way of turn % 2 ? ways.reverse() : ways) await round(day, way);
};

await both('day', 0); // warm-up, there and back
if (!AVANT) await both('day', 0);
await alone();
measured.length = 0;
for (let turn = 0; turn < ROUNDS; turn += 1) {
    worstAlone.push(Math.max(...(await alone()).waits));
    await both('day', turn);
}
if (AVANT && at === 'catalog')
    for (let turn = 0; turn < 2; turn += 1) await both('rated', turn);
connection.closeWorkerDatabase();

const list = (values: number[]) => values.map((v) => v.toFixed(0)).join(' ');
console.log(
    `alone, the slowest gesture of each round, ms: ${list(worstAlone)} (median ${median(worstAlone)?.toFixed(1)})`
);
for (const day of ['day', 'rated'])
    for (const way of ['avant', 'apart']) {
        const rounds = measured.filter((m) => m.day === day && m.way === way);
        if (!rounds.length) continue;
        console.log(
            `${day === 'day' ? 'the day’s list' : 'every movie changed'}, ${way === 'apart' ? 'the update apart' : 'the update in the clicks’ process'}: the slowest gesture, ms: ` +
                `${list(rounds.map((m) => m.worst))} (median ${median(rounds.map((m) => m.worst))?.toFixed(1)}) ; the middle one ${median(rounds.map((m) => m.middle))?.toFixed(1)} ; ` +
                `${list(rounds.map((m) => m.clicks))} gestures ; the update itself ${list(rounds.map((m) => m.ms))} ms`
        );
    }
const worst = measured
    .filter((m) => m.day === 'day' && m.way === 'apart')
    .map((m) => m.worst);
let code = 0;
let verdict: ReturnType<typeof judgeClickDuringRefresh> | null = null;
if (ceilingsFile && ceilingsFile !== '-') {
    verdict = judgeClickDuringRefresh(
        { during: worst, alone: worstAlone },
        JSON.parse(readFileSync(resolve(ceilingsFile), 'utf8'))
    );
    console.log(verdict.ligne);
    code = verdict.code;
}
if (outFile)
    writeFileSync(
        resolve(outFile),
        JSON.stringify(
            { rounds: ROUNDS, worstAlone, measured, verdict },
            null,
            2
        )
    );
process.exit(code);
