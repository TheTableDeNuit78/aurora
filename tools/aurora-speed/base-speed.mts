// Seven requests of the database worker, timed (window 6, 23 Dec 2026). The worker answers one request at a time: each of these held it, and
// every click behind it, far longer than its answer needed. Their causes are locked by the specs beside the operations; these are their
// ceilings, in ms:
//   recherche  a search answered by the French names (5-RECHERCHE-NOMS-FRANCAIS-TOUS-LES-TITRES-F6)
//   tele       « À la télé », the programmes a search finds (5-RECHERCHE-PROGRAMMES-TOUTES-LES-CHAINES-F6)
//   pays       the titles a country tells apart, for Home's cards (5-ACCUEIL-PAYS-DES-TITRES-TOUT-LE-CATALOGUE-F6)
//   lot        a batch of 25 TMDB names written, the searches' names read again (5-LANCEMENT-NOMS-RECHERCHE-TOUTE-LA-TABLE-F6)
//   compte     does the account hold films, asked of his and of one that holds none (5-COMPTE-A-DES-TITRES-LES-COMPTE-TOUS-F6)
//   titres     200 TMDB titles looked for in the accounts, ten at a time as a sheet asks (5-TITRES-TMDB-FILTRE-PESE-A-CHAQUE-TITRE-F6)
//   filtre     « French only » put on 100 reads in a row, nothing written between them (5-FILTRE-FRANCAIS-REDEMANDE-A-CHAQUE-LECTURE-F1)
// The app's own functions, on a database file of the temporary folder made and opened by the app's own code, the size and shape of Hugo's
// base (counted on 23 Dec 2026: 107 285 films, 25 763 series, 21 850 channels; 153 861 French rows of TMDB, 12 076 names; 100 000 titles
// heard, 740 of them in French, with 487 French copies), « Show French content only » on, as his. Every answer is checked, and the same at
// each round: a faster request that lost a title would not be the same request. The witness runs none of the app's code: a plain table of
// the same file, read whole.
// Usage: bash tools/aurora-speed/base-speed.sh (Electron as node, refuses while Hugo plays).
//   base-speed.mts [ceilings.json|-] [rounds] [out.json]
//   BASE_SPEED_ROOT=<another copy of the repository>: that copy's code is timed (the way before).
// Exit 0 passes, 1 falls, 3 the machine is loaded (run again); without a ceilings file (« - ») it only prints the times.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { DEMANDS, judgeBase } from './base-ceiling.mjs';
import { median } from './import-ceiling.mjs';

// Where the app's own code looks for its base, set before any of it loads: never the app's folder.
const DATA = mkdtempSync(join(tmpdir(), 'aurora-base-speed-'));
process.env['IPTVNATOR_E2E_DATA_DIR'] = DATA;
const ROOT =
    process.env['BASE_SPEED_ROOT'] ??
    resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const load = (file: string) => import(pathToFileURL(resolve(ROOT, file)).href);
const app = 'apps/electron-backend/src/app/';
const operations = app + 'database/operations/';
const connection = await load(app + 'workers/database.worker-connection.ts');
process.on('exit', () => {
    connection.closeWorkerDatabase();
    rmSync(DATA, { recursive: true, force: true });
});
const { frenchContentCondition, leftOutXtreamIds, setFrenchContentOnlyFilter } =
    await load(app + 'database/content-language-filter.ts');
const {
    __databaseConnectionTestHooks: hooks,
    refreshShownHeardFrench,
    writeHeardFrenchCopies,
} = await load('libs/shared/database/src/index.ts');
const { searchContent, hasContent } = await load(
    operations + 'content.operations.ts'
);
const { searchProgrammes } = await load(
    operations + 'programme-search.operations.ts'
);
const { titlesToldApartByCountryInPlaylist } = await load(
    operations + 'title-countries.operations.ts'
);
const { readFrenchNamesAgain, setTmdbCardTitles } = await load(
    operations + 'tmdb-card-titles.operations.ts'
);
const { matchTitles } = await load(operations + 'title-match.operations.ts');

const [ceilingsFile, roundsArg = '7', outFile] = process.argv.slice(2);
const ROUNDS = Number(roundsArg);

const FILMS = 107_285;
const SERIES = 25_763;
const CHANNELS = 21_850;
/** The films before this one are of another language, and heard. */
const HEARD = 100_000;
const HEARD_FRENCH = 740;
const HEARD_COPIES = 487;
const TMDB_TITLES = 51_287;
const TMDB_NAMES = 12_076;
const GUIDES = 2_000;
const PROGRAMMES = 40_000;

const db = await connection.getWorkerDatabase();
const sqlite = connection.getWorkerSqlite();
hooks.createTables(sqlite);
hooks.runMigrations(sqlite);
setFrenchContentOnlyFilter(true);

const FIRST =
    'Silver Golden Broken Hidden Frozen Burning Silent Crimson Lost Last'.split(
        ' '
    );
const SECOND =
    'Harbor River Mountain Empire Garden Winter Shadow Kingdom Island Bridge'.split(
        ' '
    );
const THIRD =
    'Night Story Return Promise Legacy Secret Journey Dream Escape Trial'.split(
        ' '
    );
/** A name no other film nor series wears, its words worn by many. */
const name = (id: number) =>
    `${FIRST[id % 10]} ${SECOND[Math.floor(id / 10) % 10]} ${THIRD[Math.floor(id / 100) % 10]} ${id}`;
const frenchFilm = (id: number) => id > HEARD;
const film = (id: number) =>
    `${frenchFilm(id) ? 'FR' : 'EN'} - ${name(id)} (${1970 + (id % 55)})`;
/** Two series of France's list wear one name, told apart by their country. */
const frenchSeries = (id: number) => id > SERIES - 1_800;
const series = (id: number) =>
    frenchSeries(id) && id > SERIES - 6
        ? `FR - Twin Story ${Math.floor(id / 2)} (${id % 2 ? 'US' : 'GB'})`
        : `${frenchSeries(id) ? 'FR' : 'EN'} - ${name(FILMS + id)} (2020)`;
const now = Date.now();
const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString();

sqlite.transaction(() => {
    const playlist = sqlite.prepare(
        "INSERT INTO playlists (id, name, type, serverUrl, username, password) VALUES (?, ?, 'xtream', 'http://provider.test', 'user', 'secret')"
    );
    playlist.run('p', 'Synthetic source');
    playlist.run('none', 'Synthetic source without a title');
    const category = sqlite.prepare(
        'INSERT INTO categories (id, playlist_id, name, type, xtream_id) VALUES (?, ?, ?, ?, ?)'
    );
    const content = sqlite.prepare(
        "INSERT INTO content (category_id, title, rating, added, poster_url, xtream_id, type, epg_channel_id) VALUES (?, ?, '7.1', '1732600000', ?, ?, ?, ?)"
    );
    let categories = 0;
    /** One type of the account: its categories, the French ones first, then its titles. */
    const fill = (
        kind: 'movies' | 'series' | 'live',
        type: 'movie' | 'series' | 'live',
        count: number,
        [french, others]: readonly [number, number],
        isFrench: (id: number) => boolean,
        title: (id: number) => string,
        guide: (id: number) => string | null
    ) => {
        const first = categories + 1;
        for (let n = 0; n < french + others; n += 1) {
            categories += 1;
            const label = `${n < french ? 'FR' : 'EN'} | ${kind.toUpperCase()} ${n}`;
            category.run(categories, 'p', label, kind, n + 1);
        }
        for (let id = 1; id <= count; id += 1) {
            const place = isFrench(id) ? id % french : french + (id % others);
            const poster = `https://image.tmdb.org/t/p/w500/abcdefghijklmnopqrstuvwxyz${id}.jpg`;
            content.run(first + place, title(id), poster, id, type, guide(id));
        }
    };
    fill('movies', 'movie', FILMS, [8, 134], frenchFilm, film, () => null);
    fill(
        'series',
        'series',
        SERIES,
        [8, 112],
        frenchSeries,
        series,
        () => null
    );
    fill(
        'live',
        'live',
        CHANNELS,
        [20, 180],
        (id) => id <= GUIDES,
        (id) => `${id <= GUIDES ? 'FR' : 'EN'} - CHANNEL ${id} HD`,
        (id) => `guide-${id}`
    );
    category.run(categories + 1, 'none', 'FR | FILMS', 'movies', 1);
    // His import is over, as every day but the first.
    sqlite.exec(
        "INSERT INTO app_state (key, value) VALUES ('xtream-import-status:p:movie', 'completed')"
    );

    const heard = sqlite.prepare(
        "INSERT INTO heard_french (playlist_id, type, xtream_id, f, v, n, t) VALUES ('p', 'movie', ?, ?, ?, ?, 1764000000000)"
    );
    for (let id = 1; id <= HEARD; id += 1) {
        const f = id <= HEARD_FRENCH;
        heard.run(id, f ? 1 : 0, f ? 'french' : 'other', film(id));
    }

    // The films from the last one down: the French ones have their names.
    const tmdb = sqlite.prepare(
        "INSERT INTO tmdb_metadata (media_type, lookup_key, language, tmdb_id, payload, fetched_at) VALUES ('movie', ?, 'fr-FR', ?, ?, '2026-12-22T10:00:00.000Z')"
    );
    for (let n = 0; n < TMDB_TITLES; n += 1) {
        const title = film(FILMS - n);
        const french =
            n % 120 === 0 ? `Le Port d’argent ${n}` : `Le nom français ${n}`;
        const named = n < TMDB_NAMES;
        tmdb.run(`cardTitle:${title}`, n + 1, named ? french : null);
        tmdb.run(
            `cardOriginal:${title}`,
            n + 1,
            n < 5_528 ? `Nome ${n}` : null
        );
        tmdb.run(`cardPoster:${title}`, n + 1, `/poster${n}.jpg`);
    }

    const channel = sqlite.prepare(
        "INSERT INTO epg_channels (id, display_name, source_url) VALUES (?, ?, 'http://guide.test')"
    );
    for (let id = 1; id <= GUIDES; id += 1)
        channel.run(`guide-${id}`, `Channel ${id}`);
    const programme = sqlite.prepare(
        "INSERT INTO epg_programs (channel_id, start, stop, title, description, source_url) VALUES (?, ?, ?, ?, ?, 'http://guide.test')"
    );
    for (let n = 0; n < PROGRAMMES; n += 1) {
        const hour = Math.floor(n / GUIDES);
        const title = n % 39 === 0 ? `Journal ${n}` : `Une émission ${n}`;
        const id = `guide-${(n % GUIDES) + 1}`;
        programme.run(id, at(hour), at(hour + 1), title, `Le détail ${n}.`);
    }

    sqlite.exec('CREATE TABLE witness (title TEXT, name TEXT)');
    const plain = sqlite.prepare('INSERT INTO witness VALUES (?, ?)');
    for (let id = 1; id <= HEARD; id += 1) plain.run(film(id), name(id));
    // All sent already: no mark is left of them.
    sqlite.exec('DELETE FROM backup_outbox');
})();
refreshShownHeardFrench(sqlite, 'p');
// After a write, the first filtered request asks the base which of these
// copies are listed.
writeHeardFrenchCopies(
    sqlite,
    'p',
    Object.fromEntries(
        Array.from({ length: HEARD_COPIES }, (_, n) => {
            const copy = HEARD + 1 + n * 14;
            return [
                `movie:${n + 1}`,
                { n: film(n + 1), c: [[copy, film(copy)]] },
            ];
        })
    )
);
const leftOut = leftOutXtreamIds('p', 'movie').length;
if (leftOut !== HEARD_COPIES)
    throw new Error(`the French copies: ${leftOut} listed`);
sqlite.pragma('wal_checkpoint(TRUNCATE)');

/**
 * What TMDB calls 200 films: 60 of his list, 20 that only another language
 * has, 120 no account has, as most of what a sheet asks.
 */
const asked = Array.from({ length: 200 }, (_, n) => {
    if (n % 10 < 3) return name(HEARD + 1 + n * 30);
    return n % 10 === 3 ? name(20_000 + n * 300) : `Nowhere Unheard ${n}`;
});
let batches = 0;
type Demand = keyof typeof DEMANDS;
/** Each request as the worker makes it, and what its answer must hold. */
const ASK: Record<Demand, () => Promise<unknown>> = {
    recherche: () =>
        searchContent(
            db,
            'p',
            'port d’argent',
            ['movie', 'series', 'live'],
            true
        ),
    tele: () =>
        searchProgrammes(db, {
            playlistId: 'p',
            term: 'journal',
            nowMs: now,
            excludeHidden: true,
        }),
    pays: () => titlesToldApartByCountryInPlaylist(db, 'p'),
    lot: () => {
        batches += 1;
        // Films whose names the table holds without a word: their first ones.
        const from = FILMS - TMDB_NAMES - batches * 25;
        return setTmdbCardTitles(
            db,
            'fr-FR',
            Array.from({ length: 25 }, (_, n) => ({
                type: 'movie',
                title: film(from + n),
                tmdbId: from + n,
                name: `Un nom trouvé ${from + n}`,
                original: null,
            }))
        );
    },
    compte: async () => [
        await hasContent(db, 'p', 'movie'),
        await hasContent(db, 'none', 'movie'),
    ],
    titres: async () => {
        const matches: unknown[] = [];
        // TITLE_MATCH_REQUEST_SIZE (catalog-title-match.service.ts)
        for (let from = 0; from < asked.length; from += 10)
            matches.push(
                ...(await matchTitles(db, asked.slice(from, from + 10)))
            );
        return matches;
    },
    filtre: async () => {
        for (let read = 0; read < 100; read += 1) frenchContentCondition();
        return leftOutXtreamIds('p', 'movie').length;
    },
};
const HOLDS: Record<Demand, (answer: never) => boolean> = {
    recherche: (rows: unknown[]) => rows.length === 50,
    tele: (hits: unknown[]) => hits.length === 20,
    pays: ({ movie, series }: { movie: unknown[]; series: unknown[] }) =>
        movie.length === 0 && series.length > 0,
    lot: ({ saved }: { saved: number }) => saved === 25,
    compte: ([his, none]: boolean[]) => his && !none,
    titres: (matches: unknown[]) => matches.length === 60,
    filtre: (copies: number) => copies === HEARD_COPIES,
};
const told = new Map<Demand, string>();
// Each time starts on a swept memory: what one request leaves behind is its
// own cost, never the next one's nor the witness's.
setFlagsFromString('--expose-gc');
const sweep: () => void = runInNewContext('gc');
async function ask(demand: Demand): Promise<number> {
    sweep();
    const start = performance.now();
    const answer = await ASK[demand]();
    const took = performance.now() - start;
    const print = JSON.stringify(answer);
    if (!HOLDS[demand](answer as never))
        throw new Error(`${demand}: not its answer, ${print.slice(0, 200)}`);
    if ((told.get(demand) ?? print) !== print)
        throw new Error(`${demand}: another answer than the round before`);
    told.set(demand, print);
    return took;
}
function witness(): number {
    const start = performance.now();
    const rows = sqlite.prepare('SELECT title, name FROM witness').all();
    const took = performance.now() - start;
    if (rows.length !== HEARD) throw new Error(`the witness: ${rows.length}`);
    return took;
}

// Held in the worker's memory before a search asks for them.
await readFrenchNamesAgain(db);
const all = Object.keys(DEMANDS) as Demand[];
const times = Object.fromEntries(
    ['temoin', ...all].map((key) => [key, [] as number[]])
) as Record<Demand | 'temoin', number[]>;
for (let round = 0; round <= ROUNDS; round += 1) {
    sweep();
    const taken = { temoin: witness() } as Record<Demand | 'temoin', number>;
    for (const demand of round % 2 ? all : [...all].reverse())
        taken[demand] = await ask(demand);
    // The first round warms the connection up.
    if (round === 0) continue;
    for (const key of Object.keys(taken) as (Demand | 'temoin')[])
        times[key].push(taken[key]);
}

for (const [key, values] of Object.entries(times))
    console.log(
        `${key}, ms: ${values.map((t) => t.toFixed(1)).join(' ')} (median ${median(values)?.toFixed(1)})`
    );
let verdict: ReturnType<typeof judgeBase> | null = null;
if (ceilingsFile && ceilingsFile !== '-') {
    verdict = judgeBase(
        times,
        JSON.parse(readFileSync(resolve(ceilingsFile), 'utf8'))
    );
    console.log(verdict.ligne);
}
if (outFile)
    writeFileSync(
        resolve(outFile),
        JSON.stringify({ root: ROOT, rounds: ROUNDS, times, verdict }, null, 2)
    );
process.exit(verdict?.code ?? 0);
