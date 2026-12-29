// The engine's speed locks (window 5, 23 Dec 2026, 5-PLAFONDS-DU-MOTEUR-F5; Hugo, 23 Dec 2026 at 12:10: « N'oublie pas de mettre des
// verrous, surtout sur les chiffres. »). Fifteen slownesses corrected in series 5 have no gesture of their own on a screen: their cause
// is locked by a jest test, this is their ceiling, in ms, on the app's own code, without a window or the network:
//   guide-entier     a channel's full guide decoded three times (XtreamEpgNormalizer.normalizeFullEpgItems), 807 programmes, FRANCE 4's size;
//   connexion-gardee five requests in a row to a portal (requestWithValidatedRedirects), each new connection answered 30 ms late;
//   nouveautes       600 titles read by their numbers (getContentByXtreamIds) among 106 522 movies;
//   en-ce-moment     what 500 channels show now, read three times (EpgQueryService.getCurrentProgramsBatch), eight days of programmes each;
//   recherche-telephone  the phone's search among 106 522 titles it already folded (searchTitles);
//   catalogue-telephone  what the main process is held for when the phone's catalog reaches it, 106 522 films (phoneCatalogText);
//   envoi-sauvegarde 500 favourites sent to the backup, three times (sendBackupMarks), a client that answers at once (window 1, 24 Dec);
//   couverture-guide which of 500 channels have a programme that day, asked four times (EpgGuideQueryService.getProgramCoverage);
//   liens-du-guide   the links made by hand, for the 10 000 channels of a list, read three times (getEpgMappingsBatch);
//   sources-du-guide which guides this PC keeps something of, asked ten times, 144 000 programmes (getStoredEpgSourceUrls, window 4, 24 Dec);
//   liste-disque-endormi  the list of 100 downloaded films, their disk asleep (decorateDownloadItemAsync);
//   disque-endormi-moteur the longest the app is held for at its start, a download cut off on a disk 300 ms to wake (resetStaleDownloads);
//   base-a-jour      a base already up to date, opened twenty times (initDatabase, window 4, 25 Dec: too short for a whole launch to say);
//   reglages-ouverts the settings of five launches, their package read with them (electron-conf, launch-in-worker.cjs);
//   script-avant-la-page  the script five launches run before their page, main.preload.ts and all it asks for (launch-in-worker.cjs).
// The portal is this process's own, on 127.0.0.1; the database is a file in the temporary folder, removed at the end. One warm-up round
// first. The witness runs none of the app's code: the guide written to JSON and read back; it only tells a loaded machine from a slower
// app (engine-ceiling.mjs).
// --avant also times, on the same rounds, each gesture the way it was before its correction, one function put back, and judges it on
// the same ceilings: each must fall.
// Usage: bash tools/aurora-speed/engine-speed.sh (Electron as node — better-sqlite3 is built for Electron —, refuses while Hugo
// plays), or by hand from the copy's root:
//   ELECTRON_RUN_AS_NODE=1 TSX_TSCONFIG_PATH=tsconfig.base.json node_modules/electron/dist/electron.exe
//     --import ./node_modules/tsx/dist/loader.mjs tools/aurora-speed/engine-speed.mts [ceilings.json|-] [rounds] [out.json] [--avant]
// Exit 0 passes, 1 falls, 3 the machine is loaded (run again); without a ceilings file (« - ») it only prints the times.
import fs, {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import fsPromises from 'node:fs/promises';
import { createServer } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import type { AddressInfo, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MessageChannel, receiveMessageOnPort } from 'node:worker_threads';
import { judgeEngine } from './engine-ceiling.mjs';
import { median } from './import-ceiling.mjs';
import { launches } from './launch-in-worker.cjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const url = (file: string) => pathToFileURL(resolve(ROOT, file)).href;
const backend = (file: string) => url(`apps/electron-backend/src/app/${file}`);
const { and, gt, inArray, lt, sql } = await import(
    url('node_modules/drizzle-orm/index.js')
);
const { default: Database } = await import(
    url('node_modules/better-sqlite3/lib/index.js')
);
const { XtreamEpgNormalizer } = await import(
    url('libs/portal/xtream/data-access/src/lib/xtream-epg-normalizer.ts')
);
const { requestWithValidatedRedirects } = await import(
    backend('util/validated-axios.ts')
);
const { getContentByXtreamId, getContentByXtreamIds } = await import(
    backend('database/operations/content-identity-lookup.ts')
);
const { EpgQueryService } = await import(
    backend('events/epg-query.service.ts')
);
const { EpgGuideQueryService, guideWindowCondition, normalizeGuideWindow } =
    await import(backend('events/epg-guide-query.service.ts'));
const { slackBounds } = await import(
    backend('events/epg-guide-window.util.ts')
);
const { getEpgMappingsBatch } = await import(
    backend('database/operations/epg-mapping.operations.ts')
);
const { getStoredEpgSourceUrls } = await import(
    backend('database/operations/epg-source-urls.operations.ts')
);
const {
    createDownloadFileAvailabilityProbe,
    decorateDownloadItemAsync,
    getDownloadFileAvailabilityWithTimeoutAsync,
} = await import(backend('events/database/download-file-availability.ts'));
const { resetStaleDownloads } = await import(
    backend('events/database/download-recovery.ts')
);
const { handedOver, phoneCatalogText } = await import(
    backend('database/operations/phone-catalog-text.ts')
);
const { searchTitles } = await import(
    url(
        'libs/portal/xtream/data-access/src/lib/data-sources/pwa-title-search.ts'
    )
);
const { clearBackupMarks, readBackupItem, readBackupMarks } = await import(
    url('libs/shared/database/src/index.ts')
);
const { sendBackupMarks } = await import(
    backend('services/firebase-backup/backup-sender.ts')
);
const schema = await import(backend('database/schema.ts'));
const { closeDatabase, getDatabasePath, initDatabase } = await import(
    backend('database/connection.ts')
);
// The app's connection a second time, for a base of its own: the first one holds the filled base the other gestures read.
const ownBase = await import(
    `${url('libs/shared/database/src/lib/connection.ts')}?a-jour`
);
const { markSchemaGeneration } = await import(
    url('libs/shared/database/src/lib/schema-generation.ts')
);
const { setUpSchemaUnlessWhole } = await import(
    url('libs/shared/database/src/lib/schema-whole.ts')
);
const { buildSync } = await import(url('node_modules/esbuild/lib/main.js'));

const args = process.argv.slice(2);
const AVANT = args.includes('--avant');
const [ceilingsFile, roundsArg = '15', outFile] = args.filter(
    (a) => !a.startsWith('--')
);
const ROUNDS = Number(roundsArg);

/** Runs `gesture` with one method of the app put back as it was, then gives the app its own again. */
async function withBefore<T>(
    prototype: Record<string, unknown>,
    method: string,
    before: unknown,
    gesture: () => T | Promise<T>
): Promise<T> {
    const now = prototype[method];
    if (typeof now !== 'function')
        throw new Error(
            `the app has no ${method} any more: nothing to put back`
        );
    prototype[method] = before;
    try {
        return await gesture();
    } finally {
        prototype[method] = now;
    }
}

async function timed(gesture: () => unknown): Promise<number> {
    const start = performance.now();
    await gesture();
    return performance.now() - start;
}

// 1. A channel's full guide: FRANCE 4's size as the provider sent it on 23 Dec 2026, 807 programmes in 442 434 bytes, invented texts.
const PROGRAMMES = 807;
const GUIDE_BYTES = 442_434;
const base64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');
const SENTENCE =
    'Un été à la campagne : l’équipe retrouve ses invités pour une soirée où chacun raconte, à sa façon, l’histoire du village. ';
const DESCRIPTION = SENTENCE.repeat(4)
    // A programme weighs what is left once its fixed fields (some 260 bytes of JSON) are out, three bytes for four letters.
    .slice(0, Math.round(((GUIDE_BYTES / PROGRAMMES - 260) * 3) / 4))
    .trim();
const GUIDE_START = Date.parse('2026-12-16T00:00:00.000Z') / 1000;
const guide = {
    epg_listings: Array.from({ length: PROGRAMMES }, (_, at) => ({
        id: String(at + 1),
        epg_id: '4',
        title: base64(`Émission n° ${at}`),
        lang: 'fr',
        start: '2026-12-16 00:00:00',
        end: '2026-12-16 00:15:00',
        description: base64(DESCRIPTION),
        channel_id: 'France4.fr',
        start_timestamp: String(GUIDE_START + at * 900),
        stop_timestamp: String(GUIDE_START + (at + 1) * 900),
    })),
};
const normalizer = new XtreamEpgNormalizer();

// Decoded three times in a round (nothing is kept between two): once takes 6 ms, and the 20 ms a ceiling leaves at least would let the
// old way (20 ms) pass.
const GUIDE_READS = 3;
function decodeGuide(): void {
    for (let read = 0; read < GUIDE_READS; read += 1) {
        const items = normalizer.normalizeFullEpgItems(guide);
        const last = items[PROGRAMMES - 1];
        if (
            items.length !== PROGRAMMES ||
            last.title !== `Émission n° ${PROGRAMMES - 1}` ||
            last.description !== DESCRIPTION
        )
            throw new Error(`guide decoded: ${items.length} of ${PROGRAMMES}`);
    }
}

/** Until 23 Dec 2026: every letter of every text escaped one by one. */
function decodeEveryLetter(text: string): string {
    try {
        return decodeURIComponent(
            Array.prototype.map
                .call(
                    atob(text),
                    (letter: string) =>
                        '%' +
                        ('00' + letter.charCodeAt(0).toString(16)).slice(-2)
                )
                .join('')
        );
    } catch {
        return text;
    }
}

// 2. Five requests in a row: the portal makes the first answer of every new connection wait, as a far one does (the connection itself).
const REQUESTS = 5;
const CONNECTION_MS = 30;

/** `closing`: the portal ends each connection after its answer, so that every request opens one — as the app did until 23 Dec 2026. */
async function fiveRequests(closing: boolean): Promise<number> {
    const known = new WeakSet<Socket>();
    let connections = 0;
    const portal = createServer((request, response) => {
        const fresh = !known.has(request.socket);
        known.add(request.socket);
        if (closing) response.setHeader('Connection', 'close');
        // A kept connection is answered at once: a timer of 0 ms would wait for the next tick of Windows' clock, some 15 ms.
        if (fresh) setTimeout(() => response.end('{}'), CONNECTION_MS);
        else response.end('{}');
    });
    portal.keepAliveTimeout = 60_000;
    portal.on('connection', () => (connections += 1));
    await new Promise<void>((ready) => portal.listen(0, '127.0.0.1', ready));
    try {
        const { port } = portal.address() as AddressInfo;
        const took = await timed(async () => {
            for (let at = 0; at < REQUESTS; at += 1) {
                const answer = await requestWithValidatedRedirects(
                    `http://127.0.0.1:${port}/player_api.php`,
                    { method: 'GET', timeout: 5000 },
                    { allowPrivateNetworks: true }
                );
                if (answer.status !== 200)
                    throw new Error(`the portal answered ${answer.status}`);
            }
        });
        if (closing && connections !== REQUESTS)
            throw new Error(
                `the old way opened ${connections} connections for ${REQUESTS} requests`
            );
        return took;
    } finally {
        portal.closeAllConnections();
        await new Promise((closed) => portal.close(closed));
    }
}

// 3 and 4. One database file, through the app's own connection.
const MOVIES = 106_522;
const CATEGORIES = 120;
const TITLES = 600;
const CHANNELS = 500;
const DAYS = 8;
const PROGRAMME_MINUTES = 40;
const SOURCE = 'https://guide.invalid/xmltv.php';
const NOW = Date.parse('2026-12-23T12:10:00.000Z');
const asked = Array.from(
    { length: TITLES },
    (_, at) => 1 + ((at * 7919) % MOVIES)
);
const channels = Array.from({ length: CHANNELS }, (_, at) => `chaine-${at}.fr`);
/** The channels of a large list, a few of them linked to the guide by hand. */
const listed = Array.from(
    { length: 10_000 },
    (_, at) => `Chaîne de la liste ${at}`
);
const LINKS = 50;
// As many as one request of the backup carries (BACKUP_MAX_PATHS).
const FAVOURITES = 500;

function fill(file: string): void {
    const sqlite = new Database(file);
    try {
        // Neither gesture reads the search indexes: filling them would only make the bench longer.
        const triggers = sqlite
            .prepare(
                "SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name IN ('content', 'epg_programs')"
            )
            .all() as { name: string }[];
        for (const { name } of triggers) sqlite.exec(`DROP TRIGGER "${name}"`);
        const category = sqlite.prepare(
            "INSERT INTO categories (id, playlist_id, name, type, xtream_id) VALUES (?, 'p', ?, 'movies', ?)"
        );
        const movie = sqlite.prepare(
            "INSERT INTO content (category_id, title, xtream_id, type, poster_url, rating, added) VALUES (?, ?, ?, 'movie', ?, '7.1', '1766000000')"
        );
        const favourite = sqlite.prepare(
            "INSERT INTO favorites (playlist_id, type, xtream_id, title) VALUES ('p', 'movie', ?, ?)"
        );
        const channel = sqlite.prepare(
            'INSERT INTO epg_channels (id, display_name, source_url) VALUES (?, ?, ?)'
        );
        const programme = sqlite.prepare(
            'INSERT INTO epg_programs (channel_id, start, stop, title, description, source_url) VALUES (?, ?, ?, ?, ?, ?)'
        );
        const link = sqlite.prepare(
            'INSERT INTO epg_channel_mappings (channel_key, epg_channel_id) VALUES (?, ?)'
        );
        sqlite.transaction(() => {
            for (let at = 0; at < LINKS; at += 1)
                link.run(listed[at * 200], channels[at]);
            sqlite.exec(
                "INSERT INTO playlists (id, name, type, serverUrl, username, password) VALUES ('p', 'p', 'xtream', 'http://x.invalid', 'u', 'p')"
            );
            for (let at = 1; at <= CATEGORIES; at += 1)
                category.run(at, `FR - Catégorie ${at}`, at);
            for (let at = 1; at <= MOVIES; at += 1)
                movie.run(
                    1 + (at % CATEGORIES),
                    `FR - Film inventé ${at} (2024)`,
                    at,
                    `https://img.invalid/${at}.jpg`
                );
            for (let at = 1; at <= FAVOURITES; at += 1)
                favourite.run(at, `Film inventé ${at}`);
            const step = PROGRAMME_MINUTES * 60_000;
            // Seven days behind now and one ahead, as the guide is kept.
            const first = Date.parse('2026-12-16T12:00:00.000Z');
            for (const id of channels) {
                channel.run(id, id, SOURCE);
                for (let at = 0; at < (DAYS * 86_400_000) / step; at += 1)
                    programme.run(
                        id,
                        new Date(first + at * step).toISOString(),
                        new Date(first + (at + 1) * step).toISOString(),
                        `Émission ${at}`,
                        DESCRIPTION,
                        SOURCE
                    );
            }
        })();
    } finally {
        sqlite.close();
    }
}

const directory = mkdtempSync(join(tmpdir(), 'aurora-engine-'));
process.env.IPTVNATOR_E2E_DATA_DIR = directory;

/** The app's database, filled, then closed and opened again: what a start finds after the last one. */
async function openFilled() {
    const file: string = getDatabasePath();
    if (!resolve(file).startsWith(resolve(directory)))
        throw new Error(
            `the bench would open ${file}, outside its own folder ${directory}`
        );
    await initDatabase();
    closeDatabase();
    fill(file);
    await initDatabase();
    closeDatabase();
    return initDatabase();
}

function sameTitles(rows: ({ xtream_id: number } | null)[]): void {
    const found = rows.filter((row, at) => row?.xtream_id === asked[at]);
    if (rows.length !== TITLES || found.length !== TITLES)
        throw new Error(`titles read: ${found.length} of ${TITLES}`);
}

// Read three times in a round (nothing is kept between two readings): the 20 ms a ceiling leaves at least would let the old way pass.
const AIRING_READS = 3;
const epg = new EpgQueryService('[engine speed]');
async function airingNow(): Promise<void> {
    for (let read = 0; read < AIRING_READS; read += 1) {
        const programmes = await epg.getCurrentProgramsBatch(channels, {
            sourceUrls: [SOURCE],
            nowMs: NOW,
        });
        const found = channels.filter((id) => programmes[id]?.title);
        if (found.length !== CHANNELS)
            throw new Error(
                `channels answered: ${found.length} of ${CHANNELS}`
            );
    }
}

/** Until 24 Dec 2026: the hours worked out for every programme the slack holds, four days of them, channel by channel. */
function airingWithinTheSlack(
    this: Record<string, (...given: unknown[]) => unknown>,
    db: Awaited<ReturnType<typeof openFilled>>,
    channelIds: string[],
    now: string,
    sourceUrls: string[],
    options: { legacyOnly?: boolean } = {}
): Promise<unknown[]> {
    const { channelId, start, stop } = schema.epgPrograms;
    const at = Date.parse(now);
    const { fromSlackIso, toSlackIso } = slackBounds(at, at);
    const onAir = and(
        inArray(channelId, channelIds),
        lt(start, toSlackIso),
        gt(stop, fromSlackIso),
        sql`datetime(${start}) <= datetime(${now})`,
        sql`datetime(${stop}) > datetime(${now})`
    );
    return db
        .select()
        .from(schema.epgPrograms)
        .where(this['withProgramSourceScope'](onAir, sourceUrls, options))
        .groupBy(channelId)
        .limit(channelIds.length);
}

// Asked four times, and the links three: once, the 20 ms a ceiling leaves at least would let the old way pass.
const COVERAGE_READS = 4;
const guideReader = new EpgGuideQueryService(epg, '[engine speed]');
const guideDay = {
    channelIds: channels,
    fromMs: Date.parse('2026-12-23T00:00:00.000Z'),
    toMs: Date.parse('2026-12-24T00:00:00.000Z'),
};
async function guideCoverage(read: () => Promise<unknown[]>): Promise<void> {
    for (let at = 0; at < COVERAGE_READS; at += 1) {
        const { length } = await read();
        if (length !== CHANNELS)
            throw new Error(`channels covered: ${length} of ${CHANNELS}`);
    }
}

const LINK_READS = 3;
async function guideLinks(
    read: () => Promise<{ size?: number; length?: number }>
): Promise<void> {
    for (let at = 0; at < LINK_READS; at += 1) {
        const links = await read();
        const count = links.size ?? links.length;
        if (count !== LINKS)
            throw new Error(`links read: ${count} of ${LINKS}`);
    }
}

// The addresses of the guides, asked ten times: once, the 20 ms a ceiling leaves at least would let the old way pass.
const SOURCE_READS = 10;
async function guideSources(
    read: () => Promise<Iterable<string>>
): Promise<void> {
    for (let at = 0; at < SOURCE_READS; at += 1) {
        const urls = [...(await read())];
        if (urls.length !== 1 || urls[0] !== SOURCE)
            throw new Error(`guides read: ${JSON.stringify(urls)}`);
    }
}

// 5. The phone's search. Its lists are folded once, ahead of the first term; the warm-up round does it here.
const phoneTitles = Array.from({ length: MOVIES }, (_, at) => ({
    name: `FR - Film inventé ${at + 1} (2024)`,
}));
const TERM = 'film invente 1042';

async function phoneSearch(titles: { name: string }[]): Promise<number> {
    let found: { name: string }[] = [];
    const took = await timed(async () => {
        found = await searchTitles(titles, TERM);
    });
    if (!found.some(({ name }) => name === 'FR - Film inventé 1042 (2024)'))
        throw new Error(`« ${TERM} » not found among ${found.length} titles`);
    return took;
}

// 6. The phone's catalog, as the message of the worker that read it reaches the main process.
const phoneRows = phoneTitles.map(({ name }, at) => ({
    id: at + 1,
    category_id: 1 + (at % CATEGORIES),
    title: name,
    rating: '7.1',
    added: '1766000000',
    poster_url: `https://img.invalid/${at + 1}.jpg`,
    epg_channel_id: null,
    tv_archive: null,
    tv_archive_duration: null,
    direct_source: null,
    xtream_id: at + 1,
    type: 'movie',
    fr: 1,
}));
const { port1: fromWorker, port2: toMain } = new MessageChannel();

/** Text made by the worker, handed over; `rowByRow`: the rows themselves, put in text by the main process, until 22 Dec 2026. */
async function catalogArrives(rowByRow: boolean): Promise<number> {
    if (rowByRow) {
        fromWorker.postMessage(phoneRows);
    } else {
        const text = phoneCatalogText('movie', [], phoneRows);
        fromWorker.postMessage(text, handedOver(text));
    }
    let count = 0;
    const took = await timed(() => {
        const { message } = receiveMessageOnPort(toMain) as { message: never };
        const text = rowByRow
            ? phoneCatalogText('movie', [], message)
            : (message as { count: number });
        count = text.count;
    });
    if (count !== MOVIES)
        throw new Error(`catalog received: ${count} of ${MOVIES}`);
    return took;
}

// 7. The backup's send, in the process that answers the clicks. Three in a round, each with its own marks: one alone would let the 20 ms
// a ceiling leaves at least hide the old way.
const SENDS = 3;
const KEY_SEPARATOR = String.fromCharCode(0x1f);

/** `oneByOne`: each value read and each mark removed by a request of its own, prepared again every time, until 24 Dec 2026. */
async function backupSends(
    sqlite: InstanceType<typeof Database>,
    oneByOne: boolean
): Promise<number> {
    const mark = sqlite.prepare(
        "INSERT INTO backup_outbox (kind, item_key, op, changed_at) VALUES ('favorite', ?, 'put', ?)"
    );
    const left = sqlite.prepare('SELECT count(*) AS n FROM backup_outbox');
    let took = 0;
    for (let send = 0; send < SENDS; send += 1) {
        sqlite.exec('DELETE FROM backup_outbox');
        sqlite.transaction(() => {
            for (let at = 1; at <= FAVOURITES; at += 1)
                mark.run(['p', 'movie', String(at)].join(KEY_SEPARATOR), NOW);
        })();
        let said = { sent: 0, error: null as unknown };
        took += await timed(async () => {
            said = await sendBackupMarks({
                client: { update: async (session: unknown) => session },
                session: { uid: 'u' },
                key: Buffer.alloc(32, 7),
                deviceId: 'pc-mesure',
                readMarks: (limit: number) => readBackupMarks(sqlite, limit),
                // A base never seen keeps no request ready (`preparedOnce`).
                readItem: (one: unknown) =>
                    readBackupItem(
                        oneByOne
                            ? {
                                  prepare: (text: string) =>
                                      sqlite.prepare(text),
                              }
                            : sqlite,
                        one
                    ),
                clearMarks: (
                    marks: { kind: string; key: string; seq: number }[]
                ) => {
                    if (!oneByOne) return clearBackupMarks(sqlite, marks);
                    for (const { kind, key, seq } of marks)
                        sqlite
                            .prepare(
                                'DELETE FROM backup_outbox WHERE kind = ? AND item_key = ? AND seq = ?'
                            )
                            .run(kind, key, seq);
                    return marks.length;
                },
            });
        });
        const { n } = left.get() as { n: number };
        if (said.sent !== FAVOURITES || said.error !== null || n !== 0)
            throw new Error(`backup: ${JSON.stringify(said)}, ${n} marks left`);
    }
    return took;
}

// 8. The list of the films downloaded, on a disk that says nothing before the list is there, as one asleep for seconds.
const FILMS = 100;
const films = Array.from({ length: FILMS }, (_, at) => ({
    status: 'completed' as const,
    filePath: join(directory, 'endormi', `Film inventé ${at}.mkv`),
    metadataSnapshot: null,
}));

async function listAsleep(
    expected: string,
    shown: (film: (typeof films)[number], probe: unknown) => Promise<string>
): Promise<number> {
    let wake: () => void = () => undefined;
    const awake = new Promise<void>((resolve) => (wake = resolve));
    const probe = createDownloadFileAvailabilityProbe(async () => {
        await awake;
        return { isFile: () => true, isSymbolicLink: () => false };
    });
    let list: string[] = [];
    const took = await timed(async () => {
        list = await Promise.all(films.map((film) => shown(film, probe)));
    });
    // It wakes at last: every film asked for is answered, none is left waiting for the next round.
    wake();
    const wrong = list.find((said) => said !== expected);
    if (wrong) throw new Error(`a film said « ${wrong} », not « ${expected} »`);
    return took;
}

// 9. The start of the app, a download cut off by the last quit, its disk asleep: the first question wakes it. What is timed is the
// longest nothing else runs in the process — no click, no picture, no answer of a provider.
const DISK_MS = 300;
const cutOff = join(directory, 'Film coupé.mkv');

/** `askedAhead`: the disk is asked first without holding the app (askDisk); until 24 Dec 2026, only in one go. */
async function heldAtStart(
    sqlite: InstanceType<typeof Database>,
    askedAhead: boolean
): Promise<number> {
    writeFileSync(`${cutOff}.part`, 'commencé');
    sqlite
        .prepare(
            "INSERT OR REPLACE INTO downloads (id, playlist_id, xtream_id, content_type, title, url, file_path, status, total_bytes) VALUES (1, 'p', 1, 'vod', 'Film coupé', 'http://x.invalid/1.mkv', ?, 'downloading', 1000)"
        )
        .run(cutOff);

    const { existsSync, lstatSync, statSync } = fs;
    const { lstat } = fsPromises;
    const { log } = console;
    let asleep = true;
    const waits = (path: unknown) => asleep && String(path).startsWith(cutOff);
    const inOneGo =
        <Given extends unknown[], Said>(ask: (...given: Given) => Said) =>
        (...given: Given): Said => {
            if (waits(given[0])) {
                Atomics.wait(
                    new Int32Array(new SharedArrayBuffer(4)),
                    0,
                    0,
                    DISK_MS
                );
                asleep = false;
            }
            return ask(...given);
        };
    Object.assign(fs, {
        existsSync: inOneGo(existsSync),
        lstatSync: inOneGo(lstatSync),
        statSync: inOneGo(statSync),
    });
    fsPromises.lstat = (async (...given: Parameters<typeof lstat>) => {
        if (waits(given[0])) {
            if (!askedAhead) throw new Error('nobody asked ahead');
            await new Promise((awake) => setTimeout(awake, DISK_MS));
            asleep = false;
        }
        return lstat(...given);
    }) as typeof lstat;
    // The app's files hold these four by their names.
    syncBuiltinESMExports();
    console.log = () => undefined;

    let held = 0;
    let watching = true;
    let last = performance.now();
    const watch = () => {
        const at = performance.now();
        held = Math.max(held, at - last);
        last = at;
        if (watching) setImmediate(watch);
    };
    try {
        setImmediate(watch);
        const resumed = await resetStaleDownloads();
        // One more turn: the last thing done in one go counts too.
        await new Promise((turn) => setImmediate(turn));
        if (resumed.length !== 1 || resumed[0] !== 1)
            throw new Error(`downloads kept: ${JSON.stringify(resumed)}`);
        if (asleep)
            throw new Error('the disk was never asked: nothing was measured');
        return held;
    } finally {
        watching = false;
        console.log = log;
        Object.assign(fs, { existsSync, lstatSync, statSync });
        fsPromises.lstat = lstat;
        syncBuiltinESMExports();
    }
}

// 10. A base already up to date, opened as many times as twenty launches do: once, 3 ms are won on some 12, that no ceiling can hold. Its
// closing is not counted.
const OPENINGS = 20;
const upToDate = join(directory, 'a-jour');

/** `setUpAgain`: every table and every migration run again, as each launch did until 24 Dec 2026. */
async function openUpToDate(
    setUpAgain: boolean,
    openings = OPENINGS
): Promise<number> {
    const { createTables, runMigrations } =
        ownBase.__databaseConnectionTestHooks;
    let spent = 0;
    process.env.IPTVNATOR_E2E_DATA_DIR = upToDate;
    try {
        for (let at = 0; at < openings; at += 1) {
            spent += await timed(async () => {
                if (!setUpAgain) return ownBase.initDatabase();
                const { $client } = await ownBase.initDatabase({
                    skipTableCreation: true,
                });
                createTables($client);
                runMigrations($client);
                markSchemaGeneration($client);
            });
            const { $client } = await ownBase.getDatabase();
            setUpSchemaUnlessWhole($client, () => {
                throw new Error('the base is not up to date: nothing measured');
            });
            ownBase.closeDatabase();
        }
        return spent;
    } finally {
        process.env.IPTVNATOR_E2E_DATA_DIR = directory;
    }
}

// 11 and 12. What a launch reads before its window and before its page, each time in a new worker: five launches, for the old way to pass
// far over the 20 ms a ceiling leaves at least.
const LAUNCHES = 5;
const settingsFolder = join(directory, 'reglages');
const SETTING = 'STARTUP_WINDOW_MODE';
const settingsOpened = (validator: boolean): Promise<number> =>
    launches(
        'settings',
        {
            from: resolve(ROOT, 'package.json'),
            folder: settingsFolder,
            key: SETTING,
            validator,
        },
        LAUNCHES
    );

/** main.preload.ts and all it asks for, in one file; `first`: what it asked for before, every file of it kept. */
function assemblePreload(name: string, first = ''): string {
    const outfile = join(directory, name);
    buildSync({
        stdin: {
            contents: `${first}import './main.preload';`,
            resolveDir: resolve(ROOT, 'apps/electron-backend/src/app/api'),
            loader: 'ts',
        },
        bundle: true,
        external: ['electron'],
        format: 'cjs',
        // The list says « no side effects »: esbuild would leave out what the old script, assembled by webpack, carried.
        ignoreAnnotations: true,
        logLevel: 'error',
        outfile,
        platform: 'node',
        target: 'es2022',
        treeShaking: false,
        tsconfig: resolve(ROOT, 'tsconfig.base.json'),
    });
    return outfile;
}
const preload = assemblePreload('preload.js');
// Until 24 Dec 2026: a few constants taken from the whole common list, and its 149 files came with them.
const preloadWithAll = assemblePreload(
    'preload-avant.js',
    "import '@iptvnator/shared/interfaces';"
);
// Both came out alike once, the list left out: nothing was won, and nothing said why.
if (statSync(preloadWithAll).size < 2 * statSync(preload).size)
    throw new Error('the old script lost its list: nothing measured');

/** What the last launch left: a base up to date, a file of settings. */
async function lastLaunch(): Promise<void> {
    mkdirSync(settingsFolder);
    writeFileSync(
        join(settingsFolder, 'config.json'),
        JSON.stringify({
            [SETTING]: 'maximized',
            WINDOW_BOUNDS: { x: 0, y: 0, width: 1920, height: 1040 },
        })
    );
    if (ownBase.isDatabaseOpen())
        throw new Error('the filled base and the one up to date are the same');
    await openUpToDate(false, 1);
}

function witness(): void {
    for (let at = 0; at < 20; at += 1)
        if (
            JSON.parse(JSON.stringify(guide)).epg_listings.length !== PROGRAMMES
        )
            throw new Error('the witness lost programmes');
}

type Times = Record<string, number[]>;
const temoin: number[] = [];
const now: Times = {};
const before: Times = {};
const keep = (times: Times, name: string, ms: number, timing: boolean) => {
    times[name] ??= [];
    if (timing) times[name].push(ms);
};
try {
    const db = await openFilled();
    await lastLaunch();
    const gestures = [
        {
            name: 'guide-entier',
            now: () => timed(decodeGuide),
            before: () =>
                withBefore(
                    XtreamEpgNormalizer.prototype,
                    'decodeBase64Unicode',
                    decodeEveryLetter,
                    () => timed(decodeGuide)
                ),
        },
        {
            name: 'connexion-gardee',
            now: () => fiveRequests(false),
            before: () => fiveRequests(true),
        },
        {
            name: 'nouveautes',
            now: () =>
                timed(async () =>
                    sameTitles(
                        await getContentByXtreamIds(db, asked, 'p', 'movie')
                    )
                ),
            // Until 23 Dec 2026: one request after the other.
            before: () =>
                timed(async () => {
                    const rows = [];
                    for (const id of asked)
                        rows.push(
                            await getContentByXtreamId(db, id, 'p', 'movie')
                        );
                    sameTitles(rows);
                }),
        },
        {
            name: 'en-ce-moment',
            now: () => timed(airingNow),
            before: () =>
                withBefore(
                    EpgQueryService.prototype,
                    'selectCurrentProgramsForChannelIds',
                    airingWithinTheSlack,
                    () => timed(airingNow)
                ),
        },
        {
            name: 'recherche-telephone',
            now: () => phoneSearch(phoneTitles),
            // Until 23 Dec 2026: every title folded again at each search, as in a list never seen.
            before: () => phoneSearch([...phoneTitles]),
        },
        {
            name: 'catalogue-telephone',
            now: () => catalogArrives(false),
            before: () => catalogArrives(true),
        },
        {
            name: 'envoi-sauvegarde',
            now: () => backupSends(db.$client, false),
            before: () => backupSends(db.$client, true),
        },
        {
            name: 'couverture-guide',
            now: () =>
                timed(() =>
                    guideCoverage(() =>
                        guideReader.getProgramCoverage(guideDay)
                    )
                ),
            // Until 24 Dec 2026: every programme of the day read, for a yes or a no.
            before: () =>
                timed(() =>
                    guideCoverage(() =>
                        db
                            .selectDistinct({
                                channelId: schema.epgPrograms.channelId,
                            })
                            .from(schema.epgPrograms)
                            .where(
                                guideWindowCondition(
                                    channels,
                                    normalizeGuideWindow(guideDay, CHANNELS)
                                )
                            )
                    )
                ),
        },
        {
            name: 'liens-du-guide',
            now: () =>
                timed(() => guideLinks(() => getEpgMappingsBatch(db, listed))),
            // Until 24 Dec 2026: looked up by the key of each channel of the list.
            before: () =>
                timed(() =>
                    guideLinks(() =>
                        db
                            .select()
                            .from(schema.epgChannelMappings)
                            .where(
                                inArray(
                                    schema.epgChannelMappings.channelKey,
                                    listed
                                )
                            )
                    )
                ),
        },
        {
            name: 'sources-du-guide',
            now: () =>
                timed(() => guideSources(() => getStoredEpgSourceUrls(db))),
            // Until 24 Dec 2026: the index read whole, an entry per programme.
            before: () =>
                timed(() =>
                    guideSources(async () => {
                        const urls = new Set<string>();
                        for (const table of [
                            schema.epgChannels,
                            schema.epgPrograms,
                            schema.epgChannelSources,
                        ])
                            for (const { url } of await db
                                .selectDistinct({ url: table.sourceUrl })
                                .from(table))
                                if (url) urls.add(url);
                        return urls;
                    })
                ),
        },
        {
            name: 'liste-disque-endormi',
            now: () =>
                listAsleep(
                    'available',
                    async (film, probe) =>
                        (await decorateDownloadItemAsync(film, probe))
                            .fileAvailability
                ),
            // Until 24 Dec 2026: a second given to the disk.
            before: () =>
                listAsleep('unknown', (film, probe) =>
                    getDownloadFileAvailabilityWithTimeoutAsync(
                        film,
                        1_000,
                        probe
                    )
                ),
        },
        {
            name: 'disque-endormi-moteur',
            now: () => heldAtStart(db.$client, true),
            before: () => heldAtStart(db.$client, false),
        },
        {
            name: 'base-a-jour',
            now: () => openUpToDate(false),
            before: () => openUpToDate(true),
        },
        {
            name: 'reglages-ouverts',
            now: () => settingsOpened(false),
            before: () => settingsOpened(true),
        },
        {
            name: 'script-avant-la-page',
            now: () => launches('preload', { file: preload }, LAUNCHES),
            before: () =>
                launches('preload', { file: preloadWithAll }, LAUNCHES),
        },
    ];
    for (let round = -1; round < ROUNDS; round += 1) {
        const timing = round >= 0; // the first one warms up
        const spent = await timed(witness);
        if (timing) temoin.push(spent);
        for (const gesture of gestures) {
            const old = async () => {
                if (AVANT)
                    keep(before, gesture.name, await gesture.before(), timing);
            };
            if (round % 2 !== 0) await old();
            keep(now, gesture.name, await gesture.now(), timing);
            if (round % 2 === 0) await old();
        }
    }
} finally {
    fromWorker.close();
    closeDatabase();
    rmSync(directory, { recursive: true, force: true });
}

const list = (values: number[]) =>
    `${values.map((t) => t.toFixed(1)).join(' ')} (median ${median(values)?.toFixed(1)})`;
for (const [name, values] of Object.entries(now)) {
    console.log(`${name}, ms: ${list(values)}`);
    if (AVANT) console.log(`${name} as it was, ms: ${list(before[name])}`);
}
console.log(`witness, ms: ${list(temoin)}`);
let code = 0;
const verdicts: Record<string, unknown> = {};
if (ceilingsFile && ceilingsFile !== '-') {
    const ceilings = JSON.parse(readFileSync(resolve(ceilingsFile), 'utf8'));
    const judged = judgeEngine({ temoin, gestes: now }, ceilings);
    for (const line of judged.lignes) console.log(line);
    verdicts.maintenant = judged;
    code = judged.code;
    if (AVANT) {
        const old = judgeEngine({ temoin, gestes: before }, ceilings);
        for (const line of old.lignes) console.log(`avant : ${line}`);
        verdicts.avant = old;
    }
}
if (outFile)
    writeFileSync(
        resolve(outFile),
        JSON.stringify(
            {
                rounds: ROUNDS,
                times: { temoin, maintenant: now, avant: before },
                verdicts,
            },
            null,
            2
        )
    );
process.exit(code);
