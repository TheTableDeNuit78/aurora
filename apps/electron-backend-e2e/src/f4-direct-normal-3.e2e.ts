import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
    appendFileSync,
    cpSync,
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, dirname, join, relative } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import sharp = require('sharp');
import {
    addXtreamPortal,
    buildElectronLaunchArgs,
    buildElectronLaunchEnvironment,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    test,
    workspaceRoot,
} from './electron-test-fixtures';
import {
    openAuroraOnceReady,
    waitForXtreamImportCompleted,
    xtreamPlaylistIdFromUrl,
} from './xtream-import-wait';

// ---------------------------------------------------------------------------
// The speed race of Direct and the TV guide on GitHub's machines (window 4,
// 28 Dec 2026, C731; made from window 1's race of the other screens): the PC's
// own probe, tools/aurora-speed/measure-direct-guide.cjs, untouched, on the
// real app opened in turn with each side, over a made-up catalog and a made-up
// TV guide of the size of real ones. A measure played once, never committed.
//
// One build, three copies: C, the app; D, the same files; L, the app with
// 40 ms of work added to every click, choice, letter, key and scroll. The
// judge (juger.cjs) wants nothing slower in D, and names what L slows. It
// reads the numbers of the six machines together; a machine is green when it
// has made them.
//
// With f4-direct-avant.json beside it, the race judges A PAIR the PC has
// already judged: A, the app before the change, takes the place of L; C is the
// app with the change, D the same files again.
//
// The file's name says the mode and the machine: f4-direct-3 plays without the
// app's animations, f4-direct-normal-3 with them (29 Dec 2026). The passes that
// only warm the profiles up are the same in both, without them.
// ---------------------------------------------------------------------------

type Side = 'A' | 'C' | 'D' | 'L';
/** The files as the app before had them; null: it did not have the file. */
const BEFORE_FILE = join(__dirname, 'f4-direct-avant.json');
const BEFORE = existsSync(BEFORE_FILE)
    ? (JSON.parse(readFileSync(BEFORE_FILE, 'utf8')) as {
          backend: boolean;
          files: Record<string, string | null>;
      })
    : null;
const THIRD: Side = BEFORE ? 'A' : 'L';
/** Every order once over the six machines, each then played backwards. */
const ORDERS = ['CDL', 'LDC', 'DLC', 'CLD', 'LCD', 'DCL'];
const [, WITH_ANIMATIONS, NUMBER = '1'] =
    /-(normal-)?(\d)\.e2e\./.exec(basename(__filename)) ?? [];
/** As the PC's two series: « reduit », without the animations; « normal », with them. */
const MODE = WITH_ANIMATIONS ? 'normal' : 'reduit';
const MACHINE = Number(NUMBER);
const ORDER = ORDERS[(MACHINE - 1) % ORDERS.length]
    .replace('L', THIRD)
    .split('') as Side[];
const PASSES: Side[] = [...ORDER, ...[...ORDER].reverse()];
/** A pass is 5 min at most: the last one still ends inside the test's own time. */
const PASS_MS = 330_000;
const LAST_START_MS = 33 * 60_000;
const SLOWER_MS = 40;
const SLOWED = ['click', 'change', 'input', 'keydown', 'scroll'];
const WEB = join(workspaceRoot, 'dist/apps/web');
const SIDES = join(workspaceRoot, 'dist/course');
const TOOLS = join(workspaceRoot, 'tools/aurora-speed');
/** What a side is made of: the page, and the backend when the pair moves it. */
const BUILT: Record<string, string> = {
    web: WEB,
    ...(BEFORE?.backend
        ? { backend: join(workspaceRoot, 'dist/apps/electron-backend') }
        : {}),
};
const ELECTRON = join(
    workspaceRoot,
    'node_modules/electron/dist',
    process.platform === 'win32' ? 'electron.exe' : 'electron'
);
/** The only place where the probe looks for the profile of its pass. */
const PROFILE = join(workspaceRoot, '.aurora/profil-mesure-speed-f4');
const GUIDE = join(workspaceRoot, '.aurora/guide-fabrique.db');
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * Counted on a real catalog and its imported guide: sizes only.
 * `imported`, `provider` and `withZ` are channels per thousand: covered by the
 * imported guide, known by the provider alone, with a « z » in their name (the
 * probe types that letter in the guide). `withText` is programmes per
 * thousand, `text` the length of their texts.
 */
const COUNTED = {
    film: 261,
    guideChannels: 2836,
    imported: 177,
    journal: 238,
    minutes: 48,
    programmes: 168953,
    provider: 75,
    text: 160,
    withText: 886,
    withZ: 75,
};
/** The provider's own delay before each answer about programmes. */
const PROVIDER_MS = 100;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

interface Step {
    ecran: string;
    tour: number;
    contenu?: number | null;
    complet?: number | null;
    duPC?: number | null;
    perdu1000?: number | null;
    erreur?: string;
    passe?: string;
}
interface Report {
    etapes: Step[];
    guideImporte?: unknown;
    tas?: object[];
    vue?: object;
}

/** chargement-serveur.cjs puts channel n in category 1 + (n % 365). */
const CATEGORIES = 365;
/**
 * Which of the three kinds of channels this one is; the kinds are mixed, but
 * in the first category, the one the guide opens on. On a real account the
 * guide of the PC knows nearly all of it: two of its first four rows stay
 * empty, and a search has no other row to ask the provider for. With one
 * channel in six, the first screen had no programme at all: five gestures of
 * the guide had nothing to show (the race of 28 Dec 2026, 21:07).
 */
function kindOf(channel: number): 'imported' | 'provider' | 'nobody' {
    if (channel % CATEGORIES === 0)
        return [2, 3].includes(channel / CATEGORIES) ? 'nobody' : 'imported';
    const place = (channel * 7919) % 1000;
    // Two per thousand less elsewhere: the whole list keeps the share counted.
    const imported = COUNTED.imported - 2;
    if (place < imported) return 'imported';
    return place < imported + COUNTED.provider ? 'provider' : 'nobody';
}
const guideId = (rank: number) =>
    `mesure-${String(rank).padStart(5, '0')}.guide`;

/** The live list of chargement-serveur.cjs, with guide numbers and a few « z ». */
function withGuide(list: Buffer): Buffer {
    const channels = JSON.parse(list.toString()) as {
        epg_channel_id: string | null;
        name: string;
        stream_id: number;
    }[];
    for (const channel of channels) {
        const id = channel.stream_id;
        const kind = kindOf(id);
        // Several channels share one guide number: the same one in HD, in 4K.
        if (kind === 'imported')
            channel.epg_channel_id = guideId(id % COUNTED.guideChannels);
        if (kind === 'provider')
            channel.epg_channel_id = `fournisseur-${id}.guide`;
        if ((id * 6101) % 1000 < COUNTED.withZ)
            channel.name = channel.name.replace('mesure', 'jazz');
    }
    return Buffer.from(JSON.stringify(channels));
}

/** What the provider says of one channel: twelve programmes from now on. */
function shortGuide(id: number): object[] {
    if (kindOf(id) === 'nobody') return [];
    const long = (30 + (id % 4) * 15) * MINUTE;
    const first = Math.floor(Date.now() / long) * long;
    const text = (value: string) => Buffer.from(value).toString('base64');
    const date = (time: number) =>
        new Date(time).toISOString().replace('T', ' ').slice(0, 19);
    return Array.from({ length: 12 }, (_, index) => {
        const start = first + index * long;
        return {
            channel_id: `fournisseur-${id}.guide`,
            description: text(`Le programme ${index + 1} de la chaîne ${id}.`),
            end: date(start + long),
            epg_id: String(id),
            id: String(id * 100 + index),
            lang: 'fr',
            start: date(start),
            start_timestamp: String(start / 1000),
            stop_timestamp: String((start + long) / 1000),
            title: text(`Programme ${index + 1} du fournisseur`),
        };
    });
}

/** A guide of the size of a real one, in the shape guide-importe.cjs seeds. */
function makeGuide(now: number): object {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DatabaseSync } = require('node:sqlite') as {
        DatabaseSync: new (path: string) => {
            close(): void;
            exec(sql: string): void;
            prepare(sql: string): { run(...values: unknown[]): void };
        };
    };
    rmSync(GUIDE, { force: true });
    const base = new DatabaseSync(GUIDE);
    base.exec(`CREATE TABLE info (importe TEXT NOT NULL);
        CREATE TABLE chaines (id TEXT PRIMARY KEY, nom TEXT NOT NULL);
        CREATE TABLE programmes (chaine TEXT NOT NULL, debut TEXT NOT NULL, fin TEXT NOT NULL, titre TEXT NOT NULL, texte TEXT, genre TEXT)`);
    base.prepare('INSERT INTO info VALUES (?)').run(
        new Date(now).toISOString()
    );
    const channel = base.prepare('INSERT INTO chaines VALUES (?, ?)');
    const programme = base.prepare(
        'INSERT INTO programmes VALUES (?, ?, ?, ?, ?, ?)'
    );
    const { guideChannels, minutes, programmes } = COUNTED;
    // The searched words come as often as in a real guide, spread over it.
    const every = (count: number) => Math.max(1, Math.round(programmes / count));
    const [journal, film] = [every(COUNTED.journal), every(COUNTED.film)];
    const text = 'Un programme fabriqué pour mesurer le guide. '
        .repeat(Math.ceil(COUNTED.text / 45))
        .slice(0, COUNTED.text);
    const lengths = [0.4, 0.7, 1, 1.3, 1.6].map(
        (share) => Math.max(5, Math.round((minutes * share) / 5) * 5) * MINUTE
    );
    let written = 0;
    base.exec('BEGIN');
    for (let rank = 0; rank < guideChannels; rank++) {
        channel.run(guideId(rank), `Guide de mesure ${rank}`);
        let start =
            Math.floor((now - DAY) / (5 * MINUTE)) * 5 * MINUTE -
            (rank % 12) * 5 * MINUTE;
        const last = Math.round(((rank + 1) * programmes) / guideChannels);
        for (; written < last; written++) {
            const end = start + lengths[(written + rank) % lengths.length];
            const word =
                written % journal === 0
                    ? 'Journal'
                    : written % film === 1
                      ? 'Film'
                      : 'Émission';
            programme.run(
                guideId(rank),
                new Date(start).toISOString(),
                new Date(end).toISOString(),
                `${word} numéro ${written}`,
                (written * 7919) % 1000 < COUNTED.withText ? text : null,
                null
            );
            start = end;
        }
    }
    base.exec('COMMIT');
    base.close();
    return { chaines: guideChannels, programmes: written };
}

/** A provider with the catalog of chargement-serveur.cjs, its posters, its guide. */
async function serveCatalog(): Promise<{ origin: string; server: Server }> {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { preparer } = require(join(TOOLS, 'chargement-serveur.cjs')) as {
        preparer: (base: string) => Record<string, Buffer>;
    };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { repondre } = require(join(TOOLS, 'lecteur-serveur.cjs')) as {
        repondre: (action: string, id?: string, extension?: string) => unknown;
    };
    const poster = readFileSync(
        join(
            workspaceRoot,
            'apps/web/src/assets/icons/android-chrome-512x512.png'
        )
    );
    let lists: Record<string, Buffer> = {};
    const send = (
        response: ServerResponse,
        type: string,
        body: Buffer,
        status = 200
    ) => {
        response.writeHead(status, {
            'access-control-allow-headers': '*',
            'access-control-allow-origin': '*',
            'cache-control': type.startsWith('image/')
                ? 'public, max-age=86400'
                : 'no-store',
            'content-length': body.length,
            'content-type': type,
        });
        response.end(body);
    };
    const server = createServer((request, response) => {
        const url = new URL(request.url ?? '/', 'http://127.0.0.1');
        if (/^\/(affiches|logos|series)\//.test(url.pathname))
            return send(response, 'image/png', poster);
        const json = (value: unknown, status = 200) =>
            send(
                response,
                'application/json',
                Buffer.from(JSON.stringify(value)),
                status
            );
        if (request.method === 'OPTIONS') return json({});
        if (url.pathname !== '/player_api.php') return json({}, 404);
        const action = url.searchParams.get('action') ?? '';
        const list = lists[action];
        if (list) return send(response, 'application/json', list);
        if (action === 'get_series_info')
            return json(series(url.searchParams.get('series_id') ?? '1'));
        if (/epg|table/.test(action)) {
            const id = Number(url.searchParams.get('stream_id'));
            setTimeout(
                () => json({ epg_listings: shortGuide(id) }),
                PROVIDER_MS
            );
            return;
        }
        const answer = repondre(
            action,
            url.searchParams.get('vod_id') ?? '1',
            'mp4'
        ) as { info?: object } | null;
        // The sheet's own poster, at the card's address: without one the app
        // draws the title's letters, and « complet » never comes.
        if (answer?.info) {
            const start = `http://${request.headers.host}/affiches/`;
            const film = url.searchParams.get('vod_id') ?? '1';
            answer.info = {
                ...answer.info,
                movie_image: `${start}${film.padStart(76 - start.length, '0')}.jpg`,
            };
        }
        return answer ? json(answer) : json({}, 404);
    });
    await new Promise<void>((ready) =>
        server.listen(0, '127.0.0.1', () => ready())
    );
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    lists = preparer(origin);
    lists['get_live_streams'] = withGuide(lists['get_live_streams']);
    return { origin, server };
}

/** Two seasons of ten episodes, for the sheet the warming pass opens. */
function series(id: string): object {
    const episodes = (season: number) =>
        Array.from({ length: 10 }, (_, index) => ({
            added: '1700000000',
            container_extension: 'mp4',
            custom_sid: '',
            direct_source: '',
            episode_num: index + 1,
            id: String(Number(id) * 1000 + season * 100 + index + 1),
            info: { duration: '00:45:00', duration_secs: 2700, plot: '' },
            season,
            title: `Épisode ${index + 1} de la saison ${season}`,
        }));
    return {
        episodes: { 1: episodes(1), 2: episodes(2) },
        info: {
            cast: '',
            cover: '',
            genre: 'Drame',
            name: `Série de mesure ${id.padStart(6, '0')}`,
            plot: 'Une série fabriquée pour mesurer une fiche.',
            releaseDate: '2021-01-01',
        },
        seasons: [1, 2].map((season) => ({
            episode_count: 10,
            id: season,
            name: `Saison ${season}`,
            season_number: season,
        })),
    };
}

/** Windows may still hold a file of the app that has just closed. */
async function move(from: string, to: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
        try {
            renameSync(from, to);
            return;
        } catch (error) {
            if (attempt === 40) throw error;
            await pause(250);
        }
    }
}

/** One side's folders put in place, or taken back. */
async function place(side: Side, inPlace: boolean): Promise<void> {
    mkdirSync(join(SIDES, side), { recursive: true });
    for (const [part, folder] of Object.entries(BUILT)) {
        const kept = join(SIDES, side, part);
        await (inPlace ? move(kept, folder) : move(folder, kept));
    }
}

/** The page in production; the backend as every other test builds it. */
function buildApp(): void {
    for (const target of [
        'web:build:production',
        ...(BEFORE?.backend
            ? ['electron-backend:build-worker', 'electron-backend:build-e2e']
            : []),
    ])
        execFileSync(
            `pnpm nx run ${target} --excludeTaskDependencies --output-style=static`,
            [],
            { cwd: workspaceRoot, shell: true, stdio: 'inherit' }
        );
}

/** The files of the app before in place; gives back what undoes it. */
function goBack(files: Record<string, string | null>): () => void {
    const after = Object.keys(files).map((file) => {
        const path = join(workspaceRoot, file);
        return { content: existsSync(path) ? readFileSync(path) : null, path };
    });
    for (const [file, content] of Object.entries(files)) {
        const path = join(workspaceRoot, file);
        if (content === null) rmSync(path);
        else {
            // the app after may have lost the whole folder
            mkdirSync(dirname(path), { recursive: true });
            writeFileSync(path, content);
        }
    }
    return () => {
        for (const { content, path } of after)
            if (content === null) rmSync(path, { force: true });
            else writeFileSync(path, content);
    };
}

/** One number for a side's files, names and contents. */
function digest(side: Side): string {
    const folder = join(SIDES, side);
    const hash = createHash('sha1');
    for (const path of readdirSync(folder, {
        recursive: true,
        withFileTypes: true,
    })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name))
        .sort())
        hash.update(relative(folder, path)).update(readFileSync(path));
    return hash.digest('hex');
}

/** What a probe is asked: measure.cjs only warms a profile up, never with the animations. */
const asked = (tool: string, port: number, result: string): string[] => [
    join(TOOLS, tool),
    String(port),
    result,
    ...(MODE === 'reduit' || tool === 'measure.cjs'
        ? ['--sans-animations']
        : []),
];

/**
 * One of the PC's probes on one launch of the app; it closes the app itself.
 * The probe of Direct ends with code 1 when a single gesture failed, its report
 * written all the same: the report is kept, the gesture says its error.
 */
async function probe(
    tool: string,
    port: number,
    more: Record<string, string> = {}
): Promise<Report> {
    const result = join(SIDES, `passage-${port}.json`);
    const app = spawn(
        ELECTRON,
        buildElectronLaunchArgs([
            `--remote-debugging-port=${port}`,
            '--mute-audio',
            // Material reads this wish once, as the app opens, before the probe is
            // there: a server's Windows has none, the PC's asks for animations.
            '--force-prefers-no-reduced-motion',
            // As pass.sh opens the app for this probe.
            '--enable-automation',
        ]),
        {
            cwd: workspaceRoot,
            env: buildElectronLaunchEnvironment(PROFILE),
            stdio: 'ignore',
        }
    );
    const exited = new Promise<void>((done) => app.once('exit', () => done()));
    try {
        const measure = spawn(
            process.execPath,
            asked(tool, port, result),
            {
                cwd: workspaceRoot,
                env: {
                    ...process.env,
                    AURORA_MAIN: workspaceRoot,
                    SPEED_WINDOW: 'f4',
                    ...more,
                },
                stdio: ['ignore', 'pipe', 'pipe'],
            }
        );
        let said = '';
        for (const stream of [measure.stdout, measure.stderr])
            stream.on('data', (chunk: Buffer) => (said += chunk.toString()));
        const tooLong = setTimeout(() => measure.kill(), PASS_MS);
        const code = await new Promise((done) => measure.once('exit', done));
        clearTimeout(tooLong);
        if (!existsSync(result) || (code !== 0 && tool === 'measure.cjs'))
            throw new Error(`${tool}, code ${code}: ${said.slice(-400)}`);
        return JSON.parse(readFileSync(result, 'utf8'));
    } finally {
        await Promise.race([exited, pause(15_000)]);
        if (app.exitCode === null && app.pid)
            spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)]);
    }
}

const MEASURES = ['contenu', 'complet', 'duPC', 'perdu1000'] as const;

/** Every pass, its times in columns, in the order of one list of gestures. */
function report(
    passes: { cote: Side; etapes: Step[]; tour: number }[],
    errorLength: number
): string[] {
    const nameOf = (step: Step) => `${step.ecran} ${step.tour}`;
    const names = [
        ...new Set(passes.flatMap(({ etapes }) => etapes.map(nameOf))),
    ];
    return [
        `GESTES ${JSON.stringify(names)}`,
        ...passes.map(({ cote, etapes, tour }) => {
            const steps = new Map(etapes.map((step) => [nameOf(step), step]));
            const columns = MEASURES.map((measure) => [
                measure,
                // Written short: « 17,,34 », the second gesture has no time.
                names.map((name) => steps.get(name)?.[measure] ?? '').join(),
            ]);
            const errors = etapes.flatMap((step) => {
                const error = step.erreur ?? step.passe;
                return error
                    ? [[names.indexOf(nameOf(step)), error.slice(0, errorLength)]]
                    : [];
            });
            return `PASSE ${JSON.stringify({ cote, tour, ...Object.fromEntries(columns), erreurs: errors })}`;
        }),
    ];
}

// The numbers as grey squares: GitHub gives a picture back as a JPEG, where a
// long text cannot be read any more (read back by lire-carres.cjs).
const WIDE = 137;
const HIGH = 136;
const SQUARE = 8;
const ROOM = Math.floor((WIDE * HIGH) / 4);
const pack = (lines: string[]) =>
    brotliCompressSync(Buffer.from(lines.join('\n')));
async function draw(path: string, packed: Buffer): Promise<void> {
    if (packed.length + 2 > ROOM)
        throw new Error(`${packed.length} bytes for a picture of ${ROOM}`);
    const bytes = Buffer.alloc(ROOM);
    bytes.writeUInt16BE(packed.length);
    packed.copy(bytes, 2);
    const width = WIDE * SQUARE;
    const points = Buffer.alloc(width * HIGH * SQUARE);
    for (let i = 0; i < WIDE * HIGH; i++) {
        const grey = ((bytes[i >> 2] >> (6 - 2 * (i & 3))) & 3) * 85;
        const left = (i % WIDE) * SQUARE;
        const top = Math.floor(i / WIDE) * SQUARE;
        for (let y = top; y < top + SQUARE; y++)
            points.fill(grey, y * width + left, y * width + left + SQUARE);
    }
    await sharp(points, {
        raw: { channels: 1, height: HIGH * SQUARE, width },
    })
        .png()
        .toFile(path);
}

test(`@electron @aurora la course du Direct et du Guide, la même app deux fois et ${BEFORE ? "celle d'avant" : 'une ralentie'}, ${MODE} (la 4, une mesure)`, async ({
    dataDir,
}) => {
    test.setTimeout(40 * 60_000);
    const started = Date.now();
    const seconds = () => Math.round((Date.now() - started) / 1000);
    const lines = [
        `COURSE ${JSON.stringify({ machine: MACHINE, mode: MODE, paire: !!BEFORE, partie: `direct-${MODE}`, PASSES })}`,
    ];
    const played: { cote: Side; etapes: Step[]; tour: number }[] = [];
    const missed: string[] = [];
    const note = (what: string) => lines.push(`${seconds()} s : ${what}`);
    const { origin, server } = await serveCatalog();
    const kept = (name: string) => `${dataDir}-${name}`;
    const copy = (from: string, to: string) => {
        rmSync(to, {
            force: true,
            maxRetries: 20,
            recursive: true,
            retryDelay: 250,
        });
        cpSync(from, to, { recursive: true });
    };
    try {
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await addXtreamPortal(page, {
                password: 'mesure',
                serverUrl: origin,
                username: 'mesure-1',
            });
            const playlistId = xtreamPlaylistIdFromUrl(page.url());
            if (!playlistId) throw new Error('no playlist in the address');
            await waitForXtreamImportCompleted(page, playlistId, 300_000);
            await openAuroraOnceReady(page, 120_000);
            const counts = await page.evaluate(async (id) => {
                const films = await window.electron.dbGetContent(id, 'movie');
                const shows = await window.electron.dbGetContent(id, 'series');
                for (const title of [...films.slice(0, 3), ...shows.slice(0, 2)])
                    await window.electron.dbAddFavorite(title.id, id);
                return {
                    direct: (await window.electron.dbGetContent(id, 'live'))
                        .length,
                    favoris: (await window.electron.dbGetAllGlobalFavorites())
                        .length,
                    films: films.length,
                    series: shows.length,
                };
            }, playlistId);
            note(`importé ${JSON.stringify(counts)}`);
            expect(counts.favoris).toBe(5);
            await goToDashboard(page);
            await expect(
                page.locator('.rails-page img').first()
            ).toBeVisible({ timeout: 60_000 });
        } finally {
            await closeElectronApp(app);
        }

        // The guide goes in once, before the copies: 40 s for a real size.
        const now = Date.now();
        mkdirSync(join(workspaceRoot, '.aurora'), { recursive: true });
        copy(dataDir, PROFILE);
        const made = makeGuide(now);
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { semer } = require(join(TOOLS, 'guide-importe.cjs')) as {
            semer: (profile: string, guide: string, now: number) => object;
        };
        note(
            `guide ${JSON.stringify({ made, seme: semer(PROFILE, GUIDE, now) })}`
        );
        copy(PROFILE, kept('importe'));

        buildApp();
        rmSync(SIDES, { force: true, recursive: true });
        mkdirSync(SIDES, { recursive: true });
        for (const side of BEFORE ? ['D'] : ['D', 'L'])
            for (const [part, folder] of Object.entries(BUILT))
                cpSync(folder, join(SIDES, side, part), { recursive: true });
        await place('C', false);
        if (BEFORE) {
            const comeBack = goBack(BEFORE.files);
            try {
                buildApp();
            } finally {
                comeBack();
            }
            await place('A', false);
            expect(digest('D'), 'D is C').toBe(digest('C'));
            expect(digest('A'), 'A is another app').not.toBe(digest('C'));
            note('bâties, la paire');
        } else {
            const web = join(SIDES, 'L', 'web');
            const mains = readdirSync(web).filter((file) =>
                /^main[.-].*\.js$/.test(file)
            );
            expect(mains, 'the page has one main script').toHaveLength(1);
            appendFileSync(
                join(web, mains[0]),
                `\n;for(const e of ${JSON.stringify(SLOWED)})addEventListener(e,()=>{const t=performance.now();while(performance.now()-t<${SLOWER_MS});},true);\n`
            );
            note('bâtie, trois copies');
        }

        let port = 9400;
        const play = async (
            side: Side,
            from: string,
            tool: string,
            more?: Record<string, string>
        ) => {
            copy(from, PROFILE);
            await place(side, true);
            try {
                return await probe(tool, ++port, more);
            } finally {
                await place(side, false);
            }
        };
        // What the app does once after an import is done before anything is
        // counted; then each side leaves its own profile, its own script warm.
        await play('C', kept('importe'), 'measure.cjs');
        copy(PROFILE, kept('pret'));
        for (const side of ['C', 'D', THIRD] as const) {
            await play(side, kept('pret'), 'measure.cjs', {
                MESURE_DEMARRAGE_SEUL: '1',
            });
            copy(PROFILE, kept(side));
        }
        note('trois profils prêts');

        for (const [n, side] of PASSES.entries()) {
            if (Date.now() - started > LAST_START_MS) {
                missed.push(`${side}${n + 1} : plus le temps`);
                continue;
            }
            const from = Date.now();
            try {
                const { etapes, guideImporte, tas, vue } = await play(
                    side,
                    kept(side),
                    'measure-direct-guide.cjs',
                    { GUIDE_IMPORTE: '1' }
                );
                if (n === 0)
                    lines.push(
                        `VUE ${JSON.stringify({ guideImporte, tas, vue })}`
                    );
                played.push({ cote: side, etapes, tour: n < 3 ? 1 : 2 });
                note(`${side} en ${Math.round((Date.now() - from) / 1000)} s`);
            } catch (error) {
                missed.push(
                    `${side}${n + 1} : ${String(error).slice(0, 300)}`
                );
            }
        }
        note('fini');
        expect(missed).toEqual([]);
    } catch (error) {
        lines.push(`ERREUR ${String(error).slice(0, 900)}`);
        throw error;
    } finally {
        lines.push(`RATÉS ${JSON.stringify(missed)}`);
        // The errors are cut before a time is lost: the times always fit.
        const packed = [160, 40, 0]
            .map((length) => pack([...lines, ...report(played, length)]))
            .find((bytes) => bytes.length + 2 <= ROOM);
        await draw(
            test.info().outputPath('sonde-mesures.png'),
            packed ?? pack(lines)
        );
        server.closeAllConnections();
        server.close();
        for (const name of ['importe', 'pret', 'C', 'D', THIRD])
            rmSync(kept(name), { force: true, recursive: true });
        for (const path of [PROFILE, GUIDE])
            rmSync(path, { force: true, recursive: true });
    }
});
