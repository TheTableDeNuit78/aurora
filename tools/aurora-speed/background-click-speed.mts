// What the background work costs a click (window 3, 23 Dec 2026, 5-PLAFONDS-TRAVAUX-DE-FOND-F3). Four works read the whole catalog or
// every title heard in one go: the choice of the titles to listen to (a minute after the start, each hour, after an import), the
// choice of the files to read, the choice of the titles TMDB is asked to name (5-NOMS-TMDB-CHOIX-BLOQUE-LA-BASE-F6; a minute after the
// start, each hour, then every 200 titles), and the weekly read-back of the titles heard. A sheet or a star asked meanwhile waited for their end;
// each now runs in a process of its own (5-BASE-TRAVAUX-DE-FOND-A-PART-F3, 5-RELECTURE-TITRES-ECOUTES-F3). A batch of 25 verdicts is
// still written where the clicks are answered, without reading every title again (5-ECOUTE-LOT-RELIT-TOUT-F3): ten of them count, one
// alone (0.9 ms, 10.9 before) would pass under the 20 ms a ceiling leaves, the way before too.
// These are their ceilings, in ms; their causes are locked by the specs (french-audio-listening.instance,
// database-worker-french-content-only, worker-ipc-contract, backup-heard-apart.sqlite, heard-french-store).
// A synthetic catalog the size of Hugo's movies (106 522, 100 000 of another language already heard, 740 shown), in a database file
// of the temporary folder made and opened by the app's own code. Every 25 ms a gesture is made — a sheet looked up, a star put, the
// star taken back — and its time counts from the instant of the gesture, not from the one the base listens again. The works run in
// another process (tsx starts no worker thread): the same two connections on the same file.
// --avant also times the way before: each work in the clicks' own process, every title read again after the batch.
// Usage: bash tools/aurora-speed/background-click-speed.sh (Electron as node, refuses while Hugo plays).
//   background-click-speed.mts [ceilings.json|-] [rounds] [out.json] [--avant]   (IPTVNATOR_E2E_DATA_DIR: an empty folder)
// Exit 0 passes, 1 falls, 3 the machine is loaded (run again); without a ceilings file (« - ») it only prints the times.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { judgeBackgroundClicks } from './background-click-ceiling.mjs';
import { median } from './import-ceiling.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const url = (file: string) => pathToFileURL(resolve(ROOT, file)).href;
const app = 'apps/electron-backend/src/app/';
const operations = app + 'database/operations/';
const DATA = process.env['IPTVNATOR_E2E_DATA_DIR'];
if (!DATA)
    throw new Error('IPTVNATOR_E2E_DATA_DIR: an empty folder, never the app’s');
const connection = await import(
    url(app + 'workers/database.worker-connection.ts')
);
const { setFrenchContentOnlyFilter } = await import(
    url(app + 'database/content-language-filter.ts')
);
const { getFrenchAudioCandidates, writeFrenchAudioVerdicts } = await import(
    url(operations + 'french-audio-candidates.operations.ts')
);
const { soundTracksToRead } = await import(
    url(operations + 'sound-tracks.operations.ts')
);
const { getTmdbCardTitleCandidates } = await import(
    url(operations + 'tmdb-card-titles.operations.ts')
);
const { readBackHeard } = await import(
    url(app + 'services/firebase-backup/backup-heard-apart.ts')
);
const { accountSegment, backupPath } = await import(
    url(app + 'services/firebase-backup/backup-sender.ts')
);

const COUNT = 106_522;
const HEARD = 100_000;
const SHOWN = 740;
const CATEGORIES = 142;
const FRENCH_CATEGORIES = 8;
const BATCH = 25;
const BATCHES = 10;
const EVERY_MS = 25;
const SEP = String.fromCharCode(0x1f);
const HEARD_FILE = join(DATA, 'heard.json');
const args = process.argv.slice(2);
const option = (name: string) =>
    args.includes(name) ? args[args.indexOf(name) + 1] : undefined;

type Work = 'choix' | 'pistes' | 'noms' | 'relecture';
const db = await connection.getWorkerDatabase();
const sqlite = connection.getWorkerSqlite();
setFrenchContentOnlyFilter(true);

/** Each work as the app runs it: what it answers, the same in both processes. */
const WORK: Record<Work, () => Promise<unknown>> = {
    choix: () => getFrenchAudioCandidates(db),
    pistes: async () => soundTracksToRead(db, 30, []),
    noms: () => getTmdbCardTitleCandidates(db, 'fr-FR', 200),
    relecture: async () =>
        (
            await readBackHeard(sqlite, {
                json: new Uint8Array(readFileSync(HEARD_FILE)),
                ties: {
                    accounts: new Map([[accountSegment('p'), 'p']]),
                    goneAt: new Map(),
                    linked: new Map(),
                },
                localClockOffsetMs: 0,
            })
        ).result,
};
const printOf = (answer: unknown) =>
    createHash('sha256').update(JSON.stringify(answer)).digest('hex');
async function timed(work: Work) {
    const from = performance.now();
    const answer = await WORK[work]();
    return { ms: performance.now() - from, print: printOf(answer), answer };
}
type Done = Pick<Awaited<ReturnType<typeof timed>>, 'ms' | 'print'>;

const apartWork = option('--apart') as Work | undefined;
if (apartWork) {
    const lines = createInterface({ input: process.stdin })[
        Symbol.asyncIterator
    ]();
    process.stdout.write('READY\n');
    await lines.next();
    const { ms, print } = await timed(apartWork);
    const line = JSON.stringify({ ms, print }) + '\n';
    await new Promise<void>((sent) => process.stdout.write(line, () => sent()));
    connection.closeWorkerDatabase();
    process.exit(0);
}

const [ceilingsFile, roundsArg = '7', outFile] = args.filter(
    (a) => !a.startsWith('--')
);
const ROUNDS = Number(roundsArg);
const AVANT = args.includes('--avant');
const { __databaseConnectionTestHooks: hooks, refreshShownHeardFrench } =
    await import(url('libs/shared/database/src/index.ts'));
const { addFavorite, removeFavorite } = await import(
    url(operations + 'favorites.operations.ts')
);
const { getContentByXtreamId } = await import(
    url(operations + 'content-identity-lookup.ts')
);

hooks.createTables(sqlite);
hooks.runMigrations(sqlite);
sqlite
    .prepare(
        "INSERT INTO playlists (id, name, type, serverUrl, username, password) VALUES ('p', 'Synthetic source', 'xtream', 'http://provider.test', 'user', 'secret')"
    )
    .run();
const french = (id: number) => id > HEARD;
const title = (id: number) =>
    french(id) ? `Synthetic Movie ${id} (FR)` : `EN - Synthetic Movie ${id}`;
/** The verdict of a title heard: the first ones are French, as the app shows them. */
const heard = (id: number, t = 1_764_000_000_000) => ({
    type: 'movie',
    xtream_id: id,
    f: id <= SHOWN ? 1 : 0,
    v: id <= SHOWN ? 'french' : 'other',
    n: title(id),
    t,
});
sqlite.transaction(() => {
    const category = sqlite.prepare(
        "INSERT INTO categories (id, playlist_id, name, type, xtream_id) VALUES (?, 'p', ?, 'movies', ?)"
    );
    for (let at = 1; at <= CATEGORIES; at += 1)
        category.run(
            at,
            at <= FRENCH_CATEGORIES ? `FR | FILMS ${at}` : `EN | MOVIES ${at}`,
            at
        );
    const movie = sqlite.prepare(
        "INSERT INTO content (category_id, title, rating, added, poster_url, xtream_id, type) VALUES (?, ?, '7.1', '1732600000', ?, ?, 'movie')"
    );
    const verdict = sqlite.prepare(
        "INSERT INTO heard_french (playlist_id, type, xtream_id, f, v, n, t) VALUES ('p', ?, ?, ?, ?, ?, ?)"
    );
    for (let id = 1; id <= COUNT; id += 1) {
        const at = french(id)
            ? (id % FRENCH_CATEGORIES) + 1
            : FRENCH_CATEGORIES + 1 + (id % (CATEGORIES - FRENCH_CATEGORIES));
        const poster = `https://image.tmdb.org/t/p/w500/abcdefghijklmnopqrstuvwxyz${id}.jpg`;
        movie.run(at, title(id), poster, id);
        if (french(id)) continue;
        const { type, xtream_id, f, v, n, t } = heard(id);
        verdict.run(type, xtream_id, f, v, n, t);
    }
    // All sent already: no mark is left of them.
    sqlite.exec('DELETE FROM backup_outbox');
})();
refreshShownHeardFrench(sqlite, 'p');
// The branch as Firebase holds it: users/<uid>/heard/<account>/<type>/<id>.
const branch: Record<string, Record<string, Record<string, unknown>>> = {};
for (let id = 1; id <= HEARD; id += 1) {
    const path = backupPath({
        kind: 'heard',
        key: ['p', 'movie', String(id)].join(SEP),
    });
    const [, account, type, place] = String(path).split('/');
    ((branch[account] ??= {})[type] ??= {})[place] = {
        v: heard(id),
        at: 1_764_705_600_000,
        by: 'pc-2',
    };
}
writeFileSync(HEARD_FILE, JSON.stringify(branch));

/** What each work must answer, here or apart; and the base is what the bench says it is. */
const expected = {} as Record<Work, string>;
for (const work of Object.keys(WORK) as Work[]) {
    await timed(work); // it writes its own rows the first time
    const { answer, print } = await timed(work);
    expected[work] = print;
    if (work === 'pistes') {
        const [account] = answer as { titles?: unknown[] }[];
        if (account?.titles?.length !== 30)
            throw new Error(
                `the files to read: ${account?.titles?.length}, not 30`
            );
    }
    if (work === 'noms' && (answer as unknown[]).length !== 200)
        throw new Error(
            `the titles to name: ${(answer as unknown[]).length}, not 200`
        );
    // Not a list: the read-back answers one object, its counts.
    if (
        work === 'relecture' &&
        (answer as { unchanged: number }).unchanged !== HEARD
    )
        throw new Error(`the read-back: ${JSON.stringify(answer)}`);
}

/** Movies of the French categories, with their row. */
const kept = sqlite
    .prepare(
        'SELECT id, xtream_id AS xtreamId FROM content WHERE xtream_id > ? ORDER BY xtream_id'
    )
    .all(HEARD) as { id: number; xtreamId: number }[];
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
        // Made while the work still ran, or it proves nothing.
        if (ended && performance.now() < instant) break;
        await gesture();
        waits.push(performance.now() - instant);
    }
    return { waits, result: await result };
}

async function apart(work: Work): Promise<{ waits: number[]; result: Done }> {
    const child = spawn(
        process.execPath,
        [
            '--import',
            url('node_modules/tsx/dist/loader.mjs'),
            fileURLToPath(import.meta.url),
            '--apart',
            work,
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
        throw new Error('the work apart does not start');
    const during = await clicksDuring(async () => {
        child.stdin.write('\n');
        const { value } = await lines.next();
        if (!value) throw new Error('the work apart fell');
        return JSON.parse(value) as Done;
    });
    child.stdin.end();
    return during;
}

type Way = 'apart' | 'avant';
const measured: {
    work: Work | 'lot';
    way: Way;
    worst: number;
    clicks: number;
    ms: number;
}[] = [];
const alone: number[] = [];
async function round(work: Work, way: Way): Promise<void> {
    const { waits, result } =
        way === 'apart'
            ? await apart(work)
            : await clicksDuring<Done>(() => timed(work));
    if (result.print !== expected[work])
        throw new Error(`${work}, ${way}: another answer than expected`);
    if (!waits.length) throw new Error(`no gesture fell during ${work}`);
    measured.push({
        work,
        way,
        worst: Math.max(...waits),
        clicks: waits.length,
        ms: result.ms,
    });
}
/** The read-back lasts seconds, hundreds of gestures: fewer rounds hold its median. */
const roundsOf = (work: Work) =>
    work === 'relecture' ? Math.min(3, ROUNDS) : ROUNDS;

await clicksDuring(() => new Promise<void>((end) => setTimeout(end, 500)));
for (let turn = 0; turn < ROUNDS; turn += 1) {
    const { waits } = await clicksDuring(
        () => new Promise<void>((end) => setTimeout(end, 1000))
    );
    alone.push(Math.max(...waits));
    for (const work of Object.keys(WORK) as Work[]) {
        if (turn >= roundsOf(work)) continue;
        await round(work, 'apart');
        // The way before only says how far the ceiling is from it: twice is enough.
        if (AVANT && turn < 2) await round(work, 'avant');
    }
}
// Last: a verdict changed here would no longer be Firebase's.
for (let turn = 0; turn <= ROUNDS; turn += 1)
    for (const way of (AVANT ? ['apart', 'avant'] : ['apart']) as Way[]) {
        // Titles of its own, each way: written twice, they would be the same.
        const from =
            SHOWN +
            1 +
            (2 * turn + (way === 'avant' ? 1 : 0)) * BATCHES * BATCH;
        const batches = Array.from({ length: BATCHES }, (_, nth) =>
            Array.from({ length: BATCH }, (_, at) => {
                const id = from + nth * BATCH + at;
                const { v, n } = heard(id);
                return [
                    `movie:${id}`,
                    { f: false, v, n, t: Date.now() + turn },
                ] as const;
            })
        );
        let changed = false;
        const start = performance.now();
        for (const batch of batches) {
            if (writeFrenchAudioVerdicts(db, 'p', batch)) changed = true;
            if (way === 'avant') refreshShownHeardFrench(sqlite, 'p');
        }
        const ms = performance.now() - start;
        if (changed && turn > 0)
            throw new Error('the batches changed what is shown');
        // The first batch of a connection makes the row again: once a start.
        if (turn > 0)
            measured.push({ work: 'lot', way, worst: ms, clicks: 0, ms });
    }
connection.closeWorkerDatabase();

const list = (values: number[]) => values.map((v) => v.toFixed(1)).join(' ');
const worstOf = (work: Work | 'lot', way: Way) =>
    measured
        .filter((m) => m.work === work && m.way === way)
        .map((m) => m.worst);
console.log(
    `alone, the slowest gesture of each round, ms: ${list(alone)} (median ${median(alone)?.toFixed(1)})`
);
const times: Record<string, number[]> = { alone };
for (const work of [...(Object.keys(WORK) as Work[]), 'lot'] as const) {
    times[work] = worstOf(work, 'apart');
    for (const way of ['avant', 'apart'] as const) {
        const rounds = measured.filter((m) => m.work === work && m.way === way);
        if (!rounds.length) continue;
        console.log(
            `${work}, ${way}: ${work === 'lot' ? 'the ten batches' : 'the slowest gesture'}, ms: ${list(rounds.map((m) => m.worst))} ` +
                `(median ${median(rounds.map((m) => m.worst))?.toFixed(1)}) ; ` +
                `${rounds.map((m) => m.clicks).join(' ')} gestures ; the work itself ${list(rounds.map((m) => m.ms))} ms`
        );
    }
}
let code = 0;
let verdict: ReturnType<typeof judgeBackgroundClicks> | null = null;
if (ceilingsFile && ceilingsFile !== '-') {
    verdict = judgeBackgroundClicks(
        times,
        JSON.parse(readFileSync(resolve(ceilingsFile), 'utf8'))
    );
    console.log(verdict.ligne);
    code = verdict.code;
}
if (outFile)
    writeFileSync(
        resolve(outFile),
        JSON.stringify({ rounds: ROUNDS, alone, measured, verdict }, null, 2)
    );
process.exit(code);
