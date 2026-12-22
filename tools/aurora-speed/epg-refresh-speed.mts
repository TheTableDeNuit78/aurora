// The guide refresh's speed lock (window 4, 12 Dec 2026, 4-17). Every refresh of a guide re-imports the programmes the database
// already holds — the past days the feed repeats, which the refresh keeps (epg-database.ts, deleteTodayAndFutureStmt) — through
// the import's upsert (ON CONFLICT … DO UPDATE SET stop, description, category, icon_url, rating, episode_num). Before 4-17 the
// guide's full-text index trigger (epg_programs_au) fired on every UPDATE and deleted then re-inserted each of those programmes
// in the index, though nothing it reads had changed; since 4-17 it fires only when a title, a description, a category or an id
// really changes (connection.ts, EPG_PROGRAMS_FTS_UPDATE_TRIGGER). Its cause is locked by epg-programs-fts-update-trigger.spec.ts;
// this is the ceiling, in ms: the re-import of a guide whose every programme is already there, through the app's own import
// (EpgDatabase.createImport: staged, then committed), each round on a fresh database file holding the guide imported once by the
// same code (not timed), one warm-up round first. Its witness runs none of the app's code: the same programmes upserted with the
// same columns into a plain table with the same unique key and no full-text index, in one transaction. The ceiling is on their
// ratio, round by round (epg-refresh-ceiling.mjs, the import lock's judgement).
// --avant puts the trigger every database had before 4-17 on the same rounds' databases and judges it on the same ceiling: it
// must fall.
// Usage: bash tools/aurora-speed/epg-refresh-speed.sh (Electron as node — better-sqlite3 is built for Electron —, refuses while
// Hugo plays), or by hand from the copy's root:
//   ELECTRON_RUN_AS_NODE=1 TSX_TSCONFIG_PATH=tsconfig.base.json node_modules/electron/dist/electron.exe
//     --import ./node_modules/tsx/dist/loader.mjs tools/aurora-speed/epg-refresh-speed.mts [ceilings.json|-] [rounds] [out.json] [--avant]
// Exit 0 passes, 1 falls, 3 the machine is loaded (run again); without a ceilings file (« - ») it only prints the times.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
    judgeEpgRefresh,
    median,
    roundRatios,
} from './epg-refresh-ceiling.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const url = (file: string) => pathToFileURL(resolve(ROOT, file)).href;
const { default: Database } = await import(
    url('node_modules/better-sqlite3/lib/index.js')
);
const { __databaseConnectionTestHooks: hooks } = await import(
    url('libs/shared/database/src/lib/connection.ts')
);
const { EpgDatabase } = await import(
    url('apps/electron-backend/src/app/workers/epg-database.ts')
);
// The import opens the database where the app keeps it (<IPTVNATOR_E2E_DATA_DIR>/databases/iptvnator.db): the bench asks the
// same function rather than writing the path again.
const { getIptvnatorDatabasePath } = await import(
    url('libs/shared/database/src/lib/path-utils.ts')
);

const CHANNELS = 400;
const DAYS = 3;
const PER_DAY = 24;
const COUNT = CHANNELS * DAYS * PER_DAY;
const SOURCE = 'https://guide.invalid/xmltv.php';
const args = process.argv.slice(2);
const AVANT = args.includes('--avant');
const [ceilingsFile, roundsArg = '7', outFile] = args.filter(
    (a) => !a.startsWith('--')
);
const ROUNDS = Number(roundsArg);

/** The trigger every database got before 4-17 (12 Dec 2026). */
const LEGACY_UPDATE_TRIGGER = `CREATE TRIGGER IF NOT EXISTS epg_programs_au AFTER UPDATE ON epg_programs BEGIN
      INSERT INTO epg_programs_fts(epg_programs_fts, rowid, title, description, category)
      VALUES ('delete', old.id, old.title, old.description, old.category);
      INSERT INTO epg_programs_fts(rowid, title, description, category)
      VALUES (new.id, new.title, new.description, new.category);
  END`;

const CATEGORIES = [
    'Film',
    'Série',
    'Documentaire',
    'Sport',
    'Actualités',
    'Jeunesse',
    'Musique',
    'Magazine',
];
const WORDS = (
    'une histoire de famille au bord de la mer pendant un été brûlant où chacun garde un secret que le retour ' +
    'd’un vieil ami va réveiller entre rires et larmes jusqu’à la dernière nuit'
).split(' ');
const text = (seed: number, length: number) =>
    Array.from(
        { length },
        (_, at) => WORDS[(seed * 7 + at * 13) % WORDS.length]
    ).join(' ');

// The guide's days: the three days before yesterday, so the refresh keeps every programme (start < today, within 7 days) and
// re-imports each of them through the upsert — what it does to the past days of every real refresh.
const firstDay = new Date();
firstDay.setUTCHours(0, 0, 0, 0);
firstDay.setUTCDate(firstDay.getUTCDate() - (DAYS + 1));
const iso = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z');
const channels = Array.from({ length: CHANNELS }, (_, at) => ({
    id: 'channel-' + at + '.fr',
    displayName: [{ lang: 'fr', value: 'Chaîne ' + at }],
    icon: [{ src: 'https://img.invalid/logo/' + at + '.png' }],
    url: [],
}));
const programmes = channels.flatMap((channel, c) =>
    Array.from({ length: DAYS * PER_DAY }, (_, k) => {
        const start = firstDay.getTime() + k * 3_600_000;
        const seed = c * 1000 + k;
        return {
            start: iso(start),
            stop: iso(start + 3_600_000),
            channel: channel.id,
            title: [{ lang: 'fr', value: text(seed, 4) + ' ' + seed }],
            desc: [{ lang: 'fr', value: text(seed + 1, 28) }],
            category: [
                { lang: 'fr', value: CATEGORIES[seed % CATEGORIES.length] },
            ],
            date: '',
            episodeNum: [{ system: 'xmltv_ns', value: '1.' + (k % 20) + '.' }],
            icon: [{ src: 'https://img.invalid/p/' + seed + '.jpg' }],
            rating: [{ system: 'CSA', value: '-12' }],
        };
    })
);

function importOnce() {
    const epg = new EpgDatabase(Database);
    try {
        const staging = epg.createImport(SOURCE);
        staging.insertChannels(channels);
        staging.insertPrograms(programmes);
        staging.commit();
    } finally {
        epg.close();
    }
}

/** A fresh database file holding the guide imported once by the app's own code, as after a first refresh. */
function seeded(legacy: boolean): string {
    const directory = mkdtempSync(join(tmpdir(), 'aurora-epg-refresh-'));
    process.env.IPTVNATOR_E2E_DATA_DIR = directory;
    const file: string = getIptvnatorDatabasePath();
    if (!file.startsWith(directory))
        throw new Error(
            `the bench would open ${file}, outside its own folder ${directory}`
        );
    const sqlite = new Database(file);
    sqlite.pragma('journal_mode = WAL');
    for (const statement of [
        ...hooks.createTableStatements,
        ...hooks.columnMigrationStatements,
    ]) {
        try {
            sqlite.exec(
                legacy && statement.includes('epg_programs_au')
                    ? LEGACY_UPDATE_TRIGGER
                    : statement
            );
        } catch (error) {
            if (!String(error).includes('duplicate column name')) throw error;
        }
    }
    sqlite.close();
    importOnce();
    return directory;
}

const counts = (directory: string) => {
    const file: string = getIptvnatorDatabasePath();
    if (!file.startsWith(directory))
        throw new Error(`the bench would read ${file}, outside ${directory}`);
    const sqlite = new Database(file, { readonly: true });
    const programmesNow = (
        sqlite.prepare('SELECT count(*) AS n FROM epg_programs').get() as {
            n: number;
        }
    ).n;
    const indexed = (
        sqlite
            .prepare(
                "SELECT count(*) AS n FROM epg_programs_fts WHERE epg_programs_fts MATCH 'famille'"
            )
            .get() as { n: number }
    ).n;
    const trigger = (
        sqlite
            .prepare(
                "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'epg_programs_au'"
            )
            .get() as { sql: string }
    ).sql;
    sqlite.close();
    return { programmesNow, indexed, trigger };
};

/** The timed refresh: the same guide imported again, every programme already there. */
function refreshOnce(legacy: boolean): number {
    const directory = seeded(legacy);
    const before = counts(directory);
    const start = performance.now();
    importOnce();
    const took = performance.now() - start;
    const after = counts(directory);
    rmSync(directory, { recursive: true, force: true });
    // The same refresh every round: every programme kept and found, the trigger the one this round meant to time.
    if (
        before.programmesNow !== COUNT ||
        after.programmesNow !== COUNT ||
        after.indexed !== before.indexed ||
        after.indexed === 0 ||
        /\bWHEN\b/.test(after.trigger) === legacy
    )
        throw new Error(
            `the refresh did not keep the guide: ${JSON.stringify({ before: { ...before, trigger: '…' }, after: { ...after, trigger: after.trigger.slice(0, 80) }, COUNT })}`
        );
    return took;
}

/** The witness: the same programmes upserted the same way, none of the app's code and no full-text index. */
function witnessOnce(): number {
    const sqlite = new Database(':memory:');
    sqlite.exec(`CREATE TABLE t (id INTEGER PRIMARY KEY AUTOINCREMENT, channel_id TEXT, start TEXT, stop TEXT, title TEXT,
        description TEXT, category TEXT, icon_url TEXT, rating TEXT, episode_num TEXT, source_url TEXT);
        CREATE UNIQUE INDEX t_key ON t (channel_id, start, title, source_url)`);
    const upsert =
        sqlite.prepare(`INSERT INTO t (channel_id, start, stop, title, description, category, icon_url, rating,
        episode_num, source_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(channel_id, start, title, source_url) DO UPDATE SET stop = excluded.stop, description = excluded.description,
        category = excluded.category, icon_url = excluded.icon_url, rating = excluded.rating, episode_num = excluded.episode_num`);
    const write = () =>
        sqlite.transaction(() => {
            for (const p of programmes)
                upsert.run(
                    p.channel,
                    p.start,
                    p.stop,
                    p.title[0].value,
                    p.desc[0].value,
                    p.category[0].value,
                    p.icon[0].src,
                    p.rating[0].value,
                    p.episodeNum[0].value,
                    SOURCE
                );
        })();
    write();
    const start = performance.now();
    write();
    const took = performance.now() - start;
    sqlite.close();
    return took;
}

refreshOnce(false); // warm-up
if (AVANT) refreshOnce(true);
witnessOnce();
const times = {
    refresh: [] as number[],
    temoin: [] as number[],
    avant: [] as number[],
};
for (let round = 0; round < ROUNDS; round += 1) {
    if (round % 2 === 0) {
        times.temoin.push(witnessOnce());
        times.refresh.push(refreshOnce(false));
        if (AVANT) times.avant.push(refreshOnce(true));
    } else {
        if (AVANT) times.avant.push(refreshOnce(true));
        times.refresh.push(refreshOnce(false));
        times.temoin.push(witnessOnce());
    }
}
const list = (values: number[], digits: number) =>
    values.map((t) => t.toFixed(digits)).join(' ');
const ratios = roundRatios({ import: times.refresh, temoin: times.temoin });
console.log(
    `guide refresh of ${COUNT} programmes already held (${CHANNELS} channels, ${DAYS} past days), ms: ${list(times.refresh, 0)} (median ${median(times.refresh)?.toFixed(0)})`
);
console.log(
    `witness, ms: ${list(times.temoin, 1)} (median ${median(times.temoin)?.toFixed(1)})`
);
console.log(
    `ratio, round by round: ${list(ratios, 2)} (median ${median(ratios)?.toFixed(2)})`
);
let code = 0;
const verdicts: Record<string, unknown> = {};
if (ceilingsFile && ceilingsFile !== '-') {
    const ceilings = JSON.parse(readFileSync(ceilingsFile, 'utf8'));
    const judged = judgeEpgRefresh(
        { refresh: times.refresh, temoin: times.temoin },
        ceilings
    );
    console.log(judged.ligne);
    verdicts.refresh = judged;
    code = judged.code;
    if (AVANT) {
        const before = judgeEpgRefresh(
            { refresh: times.avant, temoin: times.temoin },
            ceilings
        );
        console.log(`avant 4-17 : ${before.ligne}`);
        verdicts.avant = before;
    }
}
if (AVANT) {
    const before = roundRatios({ import: times.avant, temoin: times.temoin });
    console.log(
        `before 4-17 (the old trigger), ms: ${list(times.avant, 0)} (median ${median(times.avant)?.toFixed(0)}), ratio: ${list(before, 2)} (median ${median(before)?.toFixed(2)})`
    );
}
if (outFile)
    writeFileSync(
        outFile,
        JSON.stringify(
            { count: COUNT, rounds: ROUNDS, times, ratios, verdicts },
            null,
            2
        )
    );
process.exit(code);
