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
import { cpus } from 'node:os';
import { basename, join, relative } from 'node:path';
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
    openSettings,
    openSettingsSection,
    saveSettings,
    setSwitch,
    test,
    workspaceRoot,
} from './electron-test-fixtures';
import {
    openAuroraOnceReady,
    waitForXtreamImportCompleted,
    xtreamPlaylistIdFromUrl,
} from './xtream-import-wait';

// ---------------------------------------------------------------------------
// The gestures of a sheet on GitHub's machines (window 4, 29 Dec 2026, C731),
// after the race of the lists: the PC's own probe, untouched,
// tools/aurora-speed/gestures-f4/gestes-fiche/measure-fiches.cjs, its two
// suites one after the other: « fiches » (a film's saga, an actor's page, the
// other versions, a show's seasons and creator) and « vu » (seen, taken away,
// the link copied). A measure played once, never committed.
//
// The file's name says the mode and the machine. « voir »: one machine, the
// app without its animations, the same slowed, then the app with them, to see
// what the made-up profile lacks. « reduit », « normal »: three copies of one
// build, C, the app; D, the same files; L, the app with 40 ms of work added to
// every gesture. With f4-gestes-fiche-avant.json beside it, A, the app before a
// change the PC has already judged, takes the place of L. The judge:
// juger.cjs, notes/.
//
// The machine has neither his account nor his TMDB key: a made-up catalog, and
// a made-up TMDB that knows it. Nothing leaves the machine.
// ---------------------------------------------------------------------------

type Side = 'A' | 'C' | 'D' | 'L';
/** The files as the app before had them; null: it did not have the file. */
const BEFORE_FILE = join(__dirname, 'f4-gestes-fiche-avant.json');
const BEFORE = existsSync(BEFORE_FILE)
    ? (JSON.parse(readFileSync(BEFORE_FILE, 'utf8')) as {
          backend: boolean;
          files: Record<string, string | null>;
      })
    : null;
const THIRD: Side = BEFORE ? 'A' : 'L';
/** Every order once over the six machines, each then played backwards. */
const ORDERS = ['CDL', 'LDC', 'DLC', 'CLD', 'LCD', 'DCL'];
const [, MODE = 'reduit', NUMBER = '1'] =
    /-gestes-fiche-(voir|reduit|normal)-(\d+)\.e2e\./.exec(basename(__filename)) ?? [];
const LOOK = MODE === 'voir';
const MACHINE = Number(NUMBER);
const ORDER = ORDERS[(MACHINE - 1) % ORDERS.length]
    .replace('L', THIRD)
    .split('') as Side[];
/** One pass of the two suites: `still`, without the animations. */
interface Turn {
    side: Side;
    still: boolean;
}
const TURNS: Turn[] = LOOK
    ? [
          { side: 'C', still: true },
          { side: 'L', still: true },
          { side: 'C', still: false },
      ]
    : [...ORDER, ...[...ORDER].reverse()].map((side) => ({
          side,
          still: MODE === 'reduit',
      }));
const LAST_START_MS = 31 * 60_000;
const SLOWER_MS = 40;
const WEB = join(workspaceRoot, 'dist/apps/web');
const HOME = join(workspaceRoot, 'dist/course-gestes-fiche');
const SIDES = join(HOME, 'cotes');
/** Where the probe looks for the profile (AURORA_MAIN, SPEED_WINDOW). */
const PROFILE = join(HOME, '.aurora/profil-mesure-speed-course');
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
const TOOLS = join(workspaceRoot, 'tools/aurora-speed');
const SCREENS = join(TOOLS, 'measure.cjs');
const SHEETS = join(TOOLS, 'gestures-f4/gestes-fiche/measure-fiches.cjs');
const CHOOSE = join(TOOLS, 'gestures-f4/gestes-fiche/choisir-fiches.cjs');
const SUITES = ['fiches', 'vu'] as const;
type Suite = (typeof SUITES)[number];
/** TMDB's names lead nowhere: what the fake does not answer in time fails here. */
const NOWHERE =
    '--host-resolver-rules=MAP api.themoviedb.org 127.0.0.1:9,MAP image.tmdb.org 127.0.0.1:9';
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

const MEASURES = ['contenu', 'complet', 'place'] as const;
type Times = Partial<Record<(typeof MEASURES)[number], number | null>>;
interface Step extends Times {
    ecran: string;
    erreur?: string;
    /** Why this gesture has no time without being an error. */
    passe?: string;
    pareil?: boolean;
    tour: number;
}

/** A provider with the catalog of chargement-serveur.cjs, and its posters. */
async function serveCatalog(): Promise<{ origin: string; server: Server }> {
    const tools = join(workspaceRoot, 'tools/aurora-speed');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { preparer } = require(join(tools, 'chargement-serveur.cjs')) as {
        preparer: (base: string) => Record<string, Buffer>;
    };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { repondre } = require(join(tools, 'lecteur-serveur.cjs')) as {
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
        if (action === 'get_series_info') {
            const id = url.searchParams.get('series_id') ?? '1';
            setTimeout(() => json(series(id)), SERIES_MS);
            return;
        }
        if (/epg|table/.test(action)) {
            const channel = Number(url.searchParams.get('stream_id'));
            setTimeout(
                () => json({ epg_listings: programmes(channel) }),
                GUIDE_MS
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
                ...filmSheet(Number(film)),
                movie_image: `${start}${film.padStart(76 - start.length, '0')}.jpg`,
            };
        }
        if (!answer?.info) return answer ? json(answer) : json({}, 404);
        setTimeout(() => json(answer), FILM_MS);
    });
    await new Promise<void>((ready) =>
        server.listen(0, '127.0.0.1', () => ready())
    );
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    lists = dressed(preparer(origin));
    return { origin, server };
}

/** Five seasons of ten episodes. */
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
        episodes: Object.fromEntries(
            SEASONS.map((season) => [season, episodes(season)])
        ),
        info: {
            cast: '',
            cover: '',
            genre: 'Drame',
            ...showSheet(Number(id)),
            plot: 'Une série fabriquée pour mesurer une fiche.',
        },
        seasons: SEASONS.map((season) => ({
            episode_count: 10,
            id: season,
            name: `Saison ${season}`,
            season_number: season,
        })),
    };
}

const SYLLABLES =
    'ba co di fa go hi ju ka lo mi na po ra so ti vu za be do lu'.split(' ');
/** Three syllables said from a number: one title in seven holds an « s ». */
const word = (n: number) => {
    const said = [n, n / 20, n / 400]
        .map((part) => SYLLABLES[Math.floor(part) % SYLLABLES.length])
        .join('');
    return said[0].toUpperCase() + said.slice(1);
};
/** One title in five hundred is a « Star … », one of them in two a « Star W… ». */
const named = (at: number) =>
    at % 500 === 0
        ? `Star ${at % 1000 === 0 ? 'Wa' : 'Bo'} ${word(at)}`
        : word(at);

/**
 * The lists of chargement-serveur.cjs with names of their own, that the made-up
 * TMDB below knows; one film in ten has the name of the one before it, and one
 * has six copies: its menu shows its other versions.
 */
const sameAs = (at: number) =>
    at >= 7_000 && at < 7_006 ? 7_000 : at % 10 === 1 ? at - 1 : at;
function dressed(lists: Record<string, Buffer>): Record<string, Buffer> {
    type Row = Record<string, string | number | null>;
    const change = (action: string, each: (row: Row, at: number) => void) => {
        const rows = JSON.parse(lists[action].toString()) as Row[];
        rows.forEach(each);
        lists[action] = Buffer.from(JSON.stringify(rows));
    };
    const date = (at: number) =>
        String(1_600_000_000 + ((at * 7919) % 100_003) * 60);
    const mark = (at: number) => String(((at * 37) % 100) / 10);
    for (const kind of ['live', 'vod', 'series'])
        change(`get_${kind}_categories`, (row, at) => {
            const [prefix, theme] = [
                ['FR', 'Action'],
                ['VF', 'Drame'],
                ['MULTI', 'Famille'],
            ][at % 3];
            // Numbers in no order: neither A to Z nor Z to A gives the
            // provider's list back, so choosing a sort changes the column.
            row['category_name'] =
                `${prefix} - ${theme} ${((at * 617) % 1009) + 1}`;
        });
    change('get_live_streams', (row, at) => {
        row['name'] = `FR - ${named(at)} TV ${at}`;
    });
    change('get_vod_streams', (row, at) => {
        const own = sameAs(at);
        row['title'] = `FR - ${named(own)} Film ${own}`;
        row['name'] = `${row['title']} (2021)`;
        row['added'] = date(at);
        row['rating'] = mark(at);
        row['rating_5based'] = Number(mark(at)) / 2;
    });
    change('get_series', (row, at) => {
        row['name'] = `FR - ${named(at)} ${at}`;
        row['last_modified'] = date(at);
        row['rating'] = mark(at);
        row['rating_5based'] = Number(mark(at)) / 2;
    });
    return lists;
}

/** The provider's own delay before it says a channel's programmes. */
const GUIDE_MS = 100;
/** What his provider takes to say a sheet: 603 ms for a show, 47 to 52 for a film. */
const SERIES_MS = 600;
const FILM_MS = 50;
/** What the provider says of one channel: twelve programmes, the first one on now; one channel in five has none. */
function programmes(channel: number): object[] {
    if (channel % 5 === 0) return [];
    const long = (30 + (channel % 4) * 15) * 60_000;
    const first = Math.floor(Date.now() / long) * long;
    const text = (value: string) => Buffer.from(value).toString('base64');
    const date = (time: number) =>
        new Date(time).toISOString().replace('T', ' ').slice(0, 19);
    return Array.from({ length: 12 }, (_, index) => {
        const start = first + index * long;
        return {
            channel_id: `fournisseur-${channel}.guide`,
            description: text(`Le programme ${index + 1} de la chaîne ${channel}.`),
            end: date(start + long),
            epg_id: String(channel),
            id: String(channel * 100 + index),
            lang: 'fr',
            start: date(start),
            start_timestamp: String(start / 1000),
            stop_timestamp: String((start + long) / 1000),
            title: text(`Programme ${index + 1} du fournisseur`),
        };
    });
}

/** The titles TMDB was asked for, by the number it gave them. */
const known = new Map<number, string>();
const POSTER = () =>
    readFileSync(
        join(
            workspaceRoot,
            'apps/web/src/assets/icons/android-chrome-512x512.png'
        )
    );

/**
 * The film and the show whose sheets the probe opens (choisir-fiches.cjs takes
 * them in the base): only the ten titles around each have a saga, or a creator,
 * so every side of the race chooses the same two.
 */
const FILM = 5_012;
const SHOW = 3_012;
const SAGA = 610_001;
const CREATOR = 710_001;
/** Past four seasons, the app shows them as a menu (`MAX_SEASON_CHIPS`). */
const SEASONS = [1, 2, 3, 4, 5];
/** The app plays in English here: it shows the age of the United States, never the French one alone. */
const AGES = [
    ['FR', '12'],
    ['US', 'PG-13'],
];
const filmName = (at: number) => `${named(at)} Film ${at}`;
const showName = (at: number) => `${named(at)} ${at}`;
/**
 * What a provider says on a sheet: the title as TMDB writes it, never the
 * list's « FR - … (2021) ». The app looks TMDB up by this name.
 */
const filmSheet = (id: number) => {
    const name = filmName(sameAs(id - 1));
    return { name, o_name: name, releasedate: '2021-01-01' };
};
const showSheet = (id: number) => ({
    name: showName(id - 1),
    releaseDate: '2021-01-01',
});
/** The ten titles of one, without the second, that has the name of the first. */
const around = (at: number) =>
    [0, 2, 3, 4, 5, 6, 7, 8, 9].map((step) => at - (at % 10) + step);
/** The twelve that TMDB says are like it: none of its ten. */
const after = (at: number) =>
    [...around(at + 10), ...around(at + 20)].slice(0, 12);
const numberOf = (words: string) =>
    [...words].reduce(
        (sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 9_000_000,
        7
    );
const PEOPLE = 'Alma Bruno Chloé David Emma Farid Gilda Hector'
    .split(' ')
    .map((name, order) => ({
        character: `Rôle ${order + 1}`,
        id: 720_001 + order,
        name: `${name} Mesure`,
        order,
        profile_path: `/affiche-${order}.png`,
    }));
/** Longer than the page of an actor shows: its button unfolds the rest. */
const BIOGRAPHY = Array.from(
    { length: 6 },
    (_, part) =>
        `Partie ${part + 1}. ${'Une vie inventée pour la mesure, avec ses débuts, ses rôles et ses voyages. '.repeat(7).trim()}`
).join('\n\n');

/** TMDB, made up: the sheets, the saga, the people, and five titles of the words asked for, the first one exactly. */
function tmdb(url: URL): object {
    const title = (id: number, name: string) => ({
        backdrop_path: `/fond-${id % 20}.png`,
        first_air_date: '2021-01-01',
        genre_ids: [18],
        id,
        name,
        original_language: 'fr',
        original_name: name,
        original_title: name,
        overview: `Un titre inventé pour la mesure, numéro ${id}.`,
        poster_path: `/affiche-${id % 20}.png`,
        release_date: '2021-01-01',
        title: name,
        vote_average: 7.1,
        vote_count: 100,
    });
    /** A title of the made-up catalog, under the number a search for it gives. */
    const found = (name: string) => {
        const id = numberOf(name);
        known.set(id, name);
        return title(id, name);
    };
    const films = () => around(FILM).map((at) => found(filmName(at)));
    const shows = () => around(SHOW).map((at) => found(showName(at)));

    const person = Number(/\/person\/(\d+)/.exec(url.pathname)?.[1]);
    if (person) {
        const credit = (media: string, popularity: number) => (row: object) => ({
            ...row,
            character: 'Un rôle',
            media_type: media,
            popularity,
        });
        // As a real career: most of it is in no list of the provider.
        const elsewhere = Array.from({ length: 40 }, (_, at) =>
            title(800_001 + at, `Ailleurs seulement ${at + 1}`)
        );
        return {
            biography: BIOGRAPHY,
            birthday: '1975-01-01',
            combined_credits: {
                cast: [
                    ...films().map(credit('movie', 50)),
                    ...shows().map(credit('tv', 40)),
                    ...elsewhere.slice(0, 25).map(credit('movie', 20)),
                    ...elsewhere.slice(25).map(credit('tv', 10)),
                ],
                crew:
                    person === CREATOR
                        ? shows().map((row) => ({
                              ...row,
                              department: 'Creator',
                              job: 'Creator',
                              media_type: 'tv',
                          }))
                        : [],
            },
            id: person,
            name:
                PEOPLE.find(({ id }) => id === person)?.name ??
                'Inès Créatrice',
            place_of_birth: 'Paris, France',
            profile_path: '/affiche-9.png',
        };
    }
    if (/\/collection\//.test(url.pathname))
        return { id: SAGA, name: 'La saga de mesure', parts: films() };
    const season = Number(/\/season\/(\d+)/.exec(url.pathname)?.[1]);
    if (season)
        return {
            episodes: Array.from({ length: 10 }, (_, index) => ({
                air_date: '2021-01-01',
                episode_number: index + 1,
                name: `Le chapitre ${index + 1} de la saison ${season}`,
                overview: `Le résumé inventé du chapitre ${index + 1}.`,
                runtime: 45,
                season_number: season,
                still_path: `/fond-${index}.png`,
                vote_average: 7.1,
                vote_count: 100,
            })),
            poster_path: `/affiche-${season}.png`,
            season_number: season,
        };
    const [, kind, asked] =
        /\/(movie|tv)\/(\d+)/.exec(url.pathname) ?? [];
    if (asked) {
        const id = Number(asked);
        const name = known.get(id) ?? `Titre ${id}`;
        const at = Number(/(\d+)$/.exec(name)?.[1]);
        const film = kind === 'movie';
        const ofTheTen = film
            ? name === filmName(at) && around(FILM).includes(at)
            : name === showName(at) && around(SHOW).includes(at);
        return {
            ...title(id, name),
            aggregate_credits: {
                cast: PEOPLE.map(({ character, ...one }) => ({
                    ...one,
                    roles: [{ character, episode_count: 20 }],
                    total_episode_count: 20,
                })),
            },
            belongs_to_collection:
                film && ofTheTen
                    ? { id: SAGA, name: 'La saga de mesure' }
                    : null,
            content_ratings: {
                results: AGES.map(([iso_3166_1, rating]) => ({
                    iso_3166_1,
                    rating,
                })),
            },
            created_by:
                !film && ofTheTen
                    ? [{ id: CREATOR, name: 'Inès Créatrice' }]
                    : [],
            credits: { cast: PEOPLE, crew: [] },
            external_ids: {},
            genres: [{ id: 18, name: 'Drame' }],
            number_of_seasons: SEASONS.length,
            recommendations: {
                results: after(at || 0).map((next) =>
                    found(film ? filmName(next) : showName(next))
                ),
            },
            release_dates: {
                results: AGES.map(([iso_3166_1, certification]) => ({
                    iso_3166_1,
                    release_dates: [{ certification, type: 3 }],
                })),
            },
            runtime: 100,
            seasons: SEASONS.map((number) => ({
                air_date: '2021-01-01',
                episode_count: 10,
                poster_path: `/affiche-${number}.png`,
                season_number: number,
            })),
            videos: { results: [] },
        };
    }
    const words = url.searchParams.get('query') ?? 'Tendance';
    const results = Array.from({ length: 5 }, (_, at) => {
        const name = at === 0 ? words : `${words} ${at + 1}`;
        known.set(numberOf(words) + at, name);
        return title(numberOf(words) + at, name);
    });
    return { page: 1, results, total_pages: 1, total_results: results.length };
}

/** TMDB's wide pictures at the size their address asks for, soft like a photo: decoding them is what coming back to a page costs. */
const WIDTHS = { original: 3840, w1280: 1280, w780: 780, w300: 300 };
let widePictures: Promise<Map<string, Buffer>> | undefined;
function drawWidePictures(): Promise<Map<string, Buffer>> {
    widePictures ??= (async () => {
        const drawn = new Map<string, Buffer>();
        for (const [size, width] of Object.entries(WIDTHS)) {
            const height = Math.round((width * 9) / 16);
            const grain = await sharp({
                create: {
                    background: '#456',
                    channels: 3,
                    height: Math.round(height / 4),
                    noise: { mean: 110, sigma: 40, type: 'gaussian' },
                    width: Math.round(width / 4),
                },
            })
                .png()
                .toBuffer();
            drawn.set(
                size,
                await sharp(grain)
                    .resize(width, height, { fit: 'fill' })
                    .jpeg({ quality: 85 })
                    .toBuffer()
            );
        }
        return drawn;
    })();
    return widePictures;
}

/**
 * A connection of its own to the app's page, that answers for TMDB alone: only
 * its two addresses stop there (`page.route` stops every request, and turns the
 * page's cache off). Gives back what closes it, and how many it answered.
 */
async function answerTmdb(
    port: number
): Promise<{ answered: () => number; close: () => void }> {
    interface Target {
        type: string;
        url: string;
        webSocketDebuggerUrl: string;
    }
    const wide = await drawWidePictures();
    const until = Date.now() + 60_000;
    let target: Target | undefined;
    while (!target) {
        if (Date.now() > until) throw new Error('no page of the app');
        const targets = (await fetch(`http://127.0.0.1:${port}/json/list`)
            .then((response) => response.json())
            .catch(() => [])) as Target[];
        target = targets.find(
            ({ type, url }) => type === 'page' && url.startsWith('file:')
        );
        if (!target) await pause(50);
    }
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    let sent = 0;
    let answered = 0;
    const send = (method: string, params: object) =>
        socket.send(JSON.stringify({ id: ++sent, method, params }));
    socket.addEventListener('message', ({ data }) => {
        const { method, params } = JSON.parse(String(data));
        if (method !== 'Fetch.requestPaused') return;
        const url = new URL(params.request.url);
        const picture = url.hostname === 'image.tmdb.org';
        const broad = wide.get(
            /^\/t\/p\/(\w+)\/fond-/.exec(url.pathname)?.[1] ?? ''
        );
        answered++;
        send('Fetch.fulfillRequest', {
            body: (picture
                ? (broad ?? POSTER())
                : Buffer.from(JSON.stringify(tmdb(url)))
            ).toString('base64'),
            requestId: params.requestId,
            responseCode: 200,
            responseHeaders: Object.entries({
                'access-control-allow-headers': '*',
                'access-control-allow-origin': '*',
                'cache-control': picture ? 'public, max-age=86400' : 'no-store',
                'content-type': broad
                    ? 'image/jpeg'
                    : picture
                      ? 'image/png'
                      : 'application/json',
            }).map(([name, value]) => ({ name, value })),
        });
    });
    await new Promise<void>((open, failed) => {
        socket.addEventListener('open', () => open());
        socket.addEventListener('error', () =>
            failed(new Error('no connection to the page'))
        );
    });
    send('Fetch.enable', {
        patterns: [
            { urlPattern: 'https://api.themoviedb.org/*' },
            { urlPattern: 'https://image.tmdb.org/*' },
        ],
    });
    return { answered: () => answered, close: () => socket.close() };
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
        else writeFileSync(path, content);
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

interface Read {
    etapes: Step[];
    images: string;
    tmdb: number;
    vue: object;
}

/** One launch of the app with a probe of the PC on it; the probe closes the app itself. */
async function probe(
    script: string,
    port: number,
    {
        launchOnly = false,
        still,
        suite,
    }: { launchOnly?: boolean; still: boolean; suite?: Suite }
): Promise<Read> {
    const result = join(SIDES, `passage-${port}.json`);
    const app = spawn(
        ELECTRON,
        buildElectronLaunchArgs([
            `--remote-debugging-port=${port}`,
            '--mute-audio',
            // Material reads this wish once, as the app opens, before the probe is
            // there: a server's Windows has none, the PC's asks for animations.
            '--force-prefers-no-reduced-motion',
            NOWHERE,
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
    let fake: Awaited<ReturnType<typeof answerTmdb>> | undefined;
    try {
        fake = await answerTmdb(port);
        const measure = spawn(
            process.execPath,
            [
                script,
                String(port),
                result,
                ...(still ? ['--sans-animations'] : []),
            ],
            {
                cwd: workspaceRoot,
                env: {
                    ...process.env,
                    AURORA_MAIN: HOME,
                    SPEED_WINDOW: 'course',
                    ...(launchOnly ? { MESURE_DEMARRAGE_SEUL: '1' } : {}),
                    ...(suite ? { FICHES_SUITE: suite } : {}),
                },
                stdio: ['ignore', 'pipe', 'pipe'],
            }
        );
        let said = '';
        for (const stream of [measure.stdout, measure.stderr])
            stream.on('data', (chunk: Buffer) => (said += chunk.toString()));
        const tooLong = setTimeout(() => measure.kill(), 9 * 60_000);
        const code = await new Promise((done) => measure.once('exit', done));
        clearTimeout(tooLong);
        // Code 1 of a suite: one of its gestures failed; the others are there.
        if (!existsSync(result) || (code !== 0 && script !== SHEETS))
            throw new Error(
                `${basename(script)}, code ${code}: ${said.slice(-400)}`
            );
        return {
            ...JSON.parse(readFileSync(result, 'utf8')),
            images: result.replace(/\.json$/, '-'),
            tmdb: fake.answered(),
        };
    } finally {
        fake?.close();
        await Promise.race([exited, pause(15_000)]);
        if (app.exitCode === null && app.pid)
            spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)]);
    }
}

interface Pass {
    cote: Side;
    etapes: Step[];
    tour: number;
}

/** Every pass, its times in columns, in the order of one list of gestures. */
function report(passes: Pass[], errorLength: number): string[] {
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
                const why =
                    step.erreur ??
                    step.passe ??
                    (step.pareil ? 'la même liste' : undefined);
                return why
                    ? [[names.indexOf(nameOf(step)), why.slice(0, errorLength)]]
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
async function draw(path: string, lines: string[]): Promise<void> {
    const room = Math.floor((WIDE * HIGH) / 4);
    const packed = brotliCompressSync(Buffer.from(lines.join('\n')));
    if (packed.length + 2 > room)
        throw new Error(`${packed.length} bytes for a picture of ${room}`);
    const bytes = Buffer.alloc(room);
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

interface Picture {
    failed: boolean;
    file: string;
    name: string;
}

/** Twelve pictures, the gestures that failed first, each with its name: what the probe saw. */
async function drawSheet(path: string, pictures: Picture[]): Promise<void> {
    const [columns, rows, width, height] = [3, 4, 424, 228];
    const there = pictures.filter(({ file }) => existsSync(file));
    const others = there.filter(({ failed }) => !failed);
    const step = Math.max(1, Math.floor(others.length / (columns * rows)));
    const chosen = [
        ...there.filter(({ failed }) => failed),
        ...others.filter((_, at) => at % step === 0),
    ].slice(0, columns * rows);
    const cells = await Promise.all(
        chosen.map(async ({ failed, file, name }, at) => ({
            input: await sharp(file)
                .resize(width, height, { fit: 'fill' })
                .composite([
                    {
                        input: Buffer.from(
                            `<svg width="${width}" height="26"><rect width="${width}" height="26" fill="${failed ? '#a00' : '#000'}"/><text x="6" y="19" font-size="17" font-family="Arial" fill="#fff">${name}</text></svg>`
                        ),
                        left: 0,
                        top: height - 26,
                    },
                ])
                .png()
                .toBuffer(),
            left: (at % columns) * width,
            top: Math.floor(at / columns) * height,
        }))
    );
    await sharp({
        create: {
            background: '#333',
            channels: 3,
            height: rows * height,
            width: columns * width,
        },
    })
        .composite(cells)
        .png()
        .toFile(path);
}

test(`@electron @aurora « gestes d'une fiche », ${LOOK ? 'ce qui manque au faux profil' : `la même app deux fois et ${BEFORE ? "celle d'avant" : 'une ralentie'}`}, ${MODE} (la 4, une mesure)`, async () => {
    test.setTimeout(40 * 60_000);
    const started = Date.now();
    const seconds = () => Math.round((Date.now() - started) / 1000);
    const lines = [
        `COURSE ${JSON.stringify({ machine: MACHINE, mode: MODE, paire: !!BEFORE, partie: `gestes-fiche-${MODE}`, processeur: cpus()[0]?.model, tours: TURNS.map(({ side }) => side).join('') })}`,
    ];
    const played: Pass[] = [];
    const missed: string[] = [];
    const pictures: Picture[] = [];
    const note = (what: string) => lines.push(`${seconds()} s : ${what}`);
    rmSync(HOME, { force: true, recursive: true });
    mkdirSync(PROFILE, { recursive: true });
    mkdirSync(SIDES, { recursive: true });
    await drawWidePictures();
    const { origin, server } = await serveCatalog();
    const kept = (name: string) => join(HOME, `profil-${name}`);
    const copy = (from: string, to: string) => {
        rmSync(to, {
            force: true,
            maxRetries: 20,
            recursive: true,
            retryDelay: 250,
        });
        cpSync(from, to, { recursive: true });
    };
    /** The app built and copied, one folder for each side. */
    const makeSides = async () => {
        buildApp();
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
            return;
        }
        const slowed = join(SIDES, 'L', 'web');
        const mains = readdirSync(slowed).filter((file) =>
            /^main[.-].*\.js$/.test(file)
        );
        expect(mains, 'the page has one main script').toHaveLength(1);
        appendFileSync(
            join(slowed, mains[0]),
            `\n;for(const e of ['click','contextmenu','keydown','input','change','mousedown','mousemove','scroll'])addEventListener(e,()=>{const t=performance.now();while(performance.now()-t<${SLOWER_MS});},true);\n`
        );
        note('bâtie, trois copies');
    };
    try {
        // The profile is born in the app of before: it refuses a base that a
        // newer one has opened, and the newer one brings the base up to date.
        if (BEFORE) {
            await makeSides();
            await place('A', true);
        }
        const app = await launchElectronApp(PROFILE, { args: [NOWHERE] });
        const page = app.mainWindow;
        // Here alone, before anything is counted: a route turns the page's
        // cache off (the passes are answered by answerTmdb).
        await page.route(
            /^https:\/\/(api\.themoviedb|image\.tmdb)\.org\//,
            async (route) => {
                const url = new URL(route.request().url());
                const picture = url.hostname === 'image.tmdb.org';
                await route.fulfill({
                    body: picture ? POSTER() : JSON.stringify(tmdb(url)),
                    contentType: picture ? 'image/png' : 'application/json',
                    headers: { 'access-control-allow-origin': '*' },
                });
            }
        );
        /** A sheet by its address, as the probe opens it, until TMDB's row is there. */
        const openSheet = async (address: string, row: string) => {
            await page.evaluate((to) => {
                history.pushState(
                    null,
                    '',
                    location.href.replace(/workspace\/.*$/, to)
                );
                dispatchEvent(new PopStateEvent('popstate', { state: null }));
            }, address);
            await expect(
                page.locator(`[data-test-id="${row}"] .similar-card`).first(),
                `the row ${row}`
            ).toBeAttached({ timeout: 60_000 });
            // The base is written after the page is drawn.
            await pause(3_000);
        };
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
            // Films seen to their end at the head of the list, whichever way
            // it is sorted (« Non vus » must change what is on the screen),
            // and films begun (« En cours »).
            const counts = await page.evaluate(async (id) => {
                const { electron } = window;
                const films = await electron.dbGetContent(id, 'movie');
                const shows = await electron.dbGetContent(id, 'series');
                for (const title of [...films.slice(3, 6), ...shows.slice(0, 2)])
                    await electron.dbAddFavorite(title.id, id);
                const latest = [...films].sort(
                    (one, other) => Number(other.added) - Number(one.added)
                );
                const ended = [...films.slice(0, 2), ...latest.slice(0, 2)];
                const begun = films.slice(20, 28);
                for (const film of [...ended, ...begun])
                    await electron.dbAddRecentItem(film.id, id);
                for (const [at, film] of [...ended, ...begun].entries())
                    await electron.dbSavePlaybackPosition(id, {
                        contentType: 'vod',
                        contentXtreamId: film.xtream_id,
                        durationSeconds: 6000,
                        positionSeconds:
                            at < ended.length ? 5950 : 900 + at * 200,
                    });
                return {
                    favoris: (await electron.dbGetAllGlobalFavorites()).length,
                    films: films.length,
                    series: shows.length,
                    vus: ended.map((film) => film.title),
                };
            }, playlistId);
            note(`importé ${JSON.stringify(counts)}`);
            expect(counts.favoris).toBe(5);
            await openSettings(page);
            await openSettingsSection(page, 'tmdb');
            await setSwitch(
                page.getByTestId('tmdb-enabled').getByRole('switch'),
                true
            );
            await page.getByTestId('tmdb-api-key').fill('fictional-e2e-key');
            await saveSettings(page);
            await goToDashboard(page);
            await expect(
                page.locator('.rails-page img').first()
            ).toBeVisible({ timeout: 60_000 });
            // The provider numbers its titles from 1, and spreads them over
            // its categories (chargement-serveur.cjs, « preparer »).
            const at = `workspace/xtreams/${playlistId}`;
            await openSheet(
                `${at}/vod/${1 + ((FILM + 1) % 142)}/${FILM + 1}`,
                'tmdb-saga'
            );
            await goToDashboard(page);
            await openSheet(
                `${at}/series/${1 + ((SHOW + 1) % 97)}/${SHOW + 1}`,
                'tmdb-creator'
            );
            await goToDashboard(page);
        } finally {
            await closeElectronApp(app);
        }
        // What the probe will choose, said before the long part: without the
        // three sheets, nothing below can be read.
        const chosen = spawnSync(
            process.execPath,
            [
                '--no-warnings',
                CHOOSE,
                join(PROFILE, 'databases', 'iptvnator.db'),
            ],
            { encoding: 'utf8' }
        );
        note(
            `fiches ${(chosen.stdout || chosen.stderr).replace(/\s+/g, ' ').slice(0, 900)}`
        );
        expect(chosen.status, 'the sheets are chosen').toBe(0);
        for (const sheet of ['film', 'versions', 'serie'])
            expect(chosen.stdout, `a sheet « ${sheet} »`).toMatch(
                new RegExp(`"${sheet}": \\{\\s*"compte"`)
            );
        if (BEFORE) await place('A', false);
        else await makeSides();

        let port = 9400;
        const play = async (
            side: Side,
            from: string,
            script: string,
            how: { launchOnly?: boolean; still: boolean; suite?: Suite }
        ) => {
            copy(from, PROFILE);
            await place(side, true);
            try {
                return await probe(script, ++port, how);
            } finally {
                await place(side, false);
            }
        };
        // What the app does once after an import is done before anything is
        // counted; then each side leaves its own profile, its own script warm.
        copy(PROFILE, kept('importe'));
        const first = await play(BEFORE ? 'A' : 'C', kept('importe'), SCREENS, {
            still: true,
        });
        copy(PROFILE, kept('pret'));
        for (const side of new Set(TURNS.map((turn) => turn.side))) {
            await play(side, kept('pret'), SCREENS, {
                launchOnly: true,
                still: true,
            });
            copy(PROFILE, kept(side));
        }
        note(`profils prêts, TMDB ${first.tmdb} réponses`);

        for (const [n, { side, still }] of TURNS.entries()) {
            const who = `${side}${n + 1}`;
            if (Date.now() - started > LAST_START_MS) {
                missed.push(`${who} : plus le temps`);
                continue;
            }
            const from = Date.now();
            try {
                const steps: Step[] = [];
                let answers = 0;
                for (const suite of SUITES) {
                    const { etapes, images, tmdb, vue } = await play(
                        side,
                        kept(side),
                        SHEETS,
                        { still, suite }
                    );
                    answers += tmdb;
                    // Both suites open the same page of Settings: the judge
                    // reads the witness of the first one.
                    steps.push(
                        ...etapes.map((step) =>
                            suite === 'vu' && step.ecran === 'reglages-page'
                                ? { ...step, ecran: 'vu-reglages-page' }
                                : step
                        )
                    );
                    if (n > 0) continue;
                    if (suite === 'fiches')
                        lines.push(`VUE ${JSON.stringify(vue)}`);
                    for (const { contenu, ecran, tour } of etapes)
                        if (tour === 1)
                            pictures.push({
                                failed: typeof contenu !== 'number',
                                file: `${images}${ecran}.png`,
                                name: ecran,
                            });
                }
                played.push({
                    cote: side,
                    // The mode in front of each gesture, as the judge names it.
                    etapes: steps.map((step) => ({
                        ...step,
                        ecran: `${still ? 'R' : 'N'} ${step.ecran}`,
                    })),
                    tour: LOOK || n < 3 ? 1 : 2,
                });
                note(
                    `${who}, en ${Math.round((Date.now() - from) / 1000)} s, TMDB ${answers}, sans temps ${steps.filter(({ contenu }) => typeof contenu !== 'number').length} sur ${steps.length}`
                );
            } catch (error) {
                missed.push(`${who} : ${String(error).slice(0, 300)}`);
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
        for (const length of [160, 40, 0])
            try {
                await draw(test.info().outputPath('sonde-mesures.png'), [
                    ...lines,
                    ...report(played, length),
                ]);
                break;
            } catch (error) {
                if (length === 0) throw error;
            }
        await drawSheet(
            test.info().outputPath('gestes-fiche-planche.png'),
            pictures
        );
        server.closeAllConnections();
        server.close();
        rmSync(HOME, { force: true, maxRetries: 20, recursive: true });
    }
});
