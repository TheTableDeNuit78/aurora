import { chromium, type APIRequestContext, type Page } from '@playwright/test';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
    cpSync,
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { availableParallelism } from 'node:os';
import { join, relative } from 'node:path';
import {
    addXtreamPortal,
    buildElectronLaunchArgs,
    buildElectronLaunchEnvironment,
    buildM3uContent,
    closeElectronAppAndConfirmExit,
    createMutableTextServer,
    goToDashboard,
    importM3uPlaylistFromUrl,
    launchElectronApp,
    resetMockServers,
    test,
    workspaceRoot,
    xtreamMockServer,
} from './electron-test-fixtures';
import {
    waitForXtreamImportCompleted,
    xtreamPlaylistIdFromUrl,
} from './xtream-import-wait';

// ---------------------------------------------------------------------------
// THROWAWAY (window 3, Dec 25): never on master. The PC's own gestures
// (tools/aurora-speed, copied as they are), played in turn in three production
// builds on one machine: B, the code before; C, the code after; D, a copy of C.
// Nothing is judged here: the times go in the notices, juger.cjs reads them on
// the PC with those of the other machines.
// Each build starts from its own template: the page it compiled once, its
// database already at its own version. Nothing of a measured launch is kept.
// ---------------------------------------------------------------------------

const LAST_ROUND_ENDS_MS = 17.5 * 60_000;
export const WEB = join(workspaceRoot, 'dist/apps/web');
const TREES = join(workspaceRoot, 'dist/ab-gestes');
export const PROBE = join(workspaceRoot, 'tools/aurora-speed-ab');
const ELECTRON = join(workspaceRoot, 'node_modules/electron/dist/electron.exe');

type Tree = 'B' | 'C' | 'D';
const TREE_NAMES = ['B', 'C', 'D'] as const;
/** Every order once: a machine that slows down weighs the same on the three. */
const ORDERS = ['BCD', 'DCB', 'CDB', 'BDC', 'DBC', 'CBD'].map(
    (order) => order.split('') as Tree[]
);

interface Before {
    avant: string;
    apres: string;
    backend: boolean;
    /** The files as they were; null: the file did not exist yet. */
    files: Record<string, string | null>;
}
export interface Step {
    ecran: string;
    tour: number;
    apresImage?: number | null;
    contenu?: number | null;
    complet?: number | null;
    erreur?: string;
    passe?: string;
}
export interface Suite {
    compte: string;
    /** Every fourth category of another language, as on the real account. */
    etranger?: boolean;
    liste?: boolean;
    tours?: string;
    etapes: { geste?: string }[];
}
interface Base {
    prepare(sql: string): { run(...values: unknown[]): unknown };
    close(): void;
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** What GitHub shows on the run's page: the only way back for a number. */
export function announce(title: string, text: string): void {
    const clean = text
        .replaceAll('%', '%25')
        .replaceAll('\r', '')
        .replaceAll('\n', '%0A');
    console.log(`\n::notice title=${title}::${clean.slice(0, 3900)}`);
}

/**
 * The mock portal seen through this machine: its titles are French ones, as on
 * the real account, and every poster is a picture served from here.
 */
export async function servePortal(
    foreign = false
): Promise<{ origin: string; server: Server }> {
    const poster = readFileSync(
        join(
            workspaceRoot,
            'apps/web/src/assets/icons/android-chrome-512x512.png'
        )
    );
    let origin = '';
    const server = createServer((request, response) => {
        const url = request.url ?? '/';
        if (url.startsWith('/affiche/')) {
            response.writeHead(200, {
                'cache-control': 'public, max-age=86400',
                'content-type': 'image/png',
            });
            response.end(poster);
            return;
        }
        void fetch(`${xtreamMockServer}${url}`)
            .then(async (answer) => {
                let text = (await answer.text()).replaceAll(
                    'https://picsum.photos/seed/',
                    `${origin}/affiche/`
                );
                if (
                    /action=get_(live_streams|vod_streams|series)(&|$)/.test(
                        url
                    )
                ) {
                    let n = 0;
                    text = text
                        .replaceAll('"name":"', '"name":"FR - ')
                        .replace(
                            /"(stream_icon|cover)":""/g,
                            (_, key) =>
                                `"${key}":"${origin}/affiche/${key}-${++n}"`
                        );
                }
                if (foreign && /action=get_\w+_categories(&|$)/.test(url)) {
                    let n = 0;
                    text = text.replace(/"category_name":"/g, (key) =>
                        ++n % 4 ? key : `${key}DE | `
                    );
                }
                response.writeHead(answer.status, {
                    'content-type':
                        answer.headers.get('content-type') ??
                        'application/json',
                });
                response.end(text);
            })
            .catch(() => {
                response.writeHead(502);
                response.end();
            });
    });
    await new Promise<void>((ready) =>
        server.listen(0, '127.0.0.1', () => ready())
    );
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return { origin, server };
}

/** One film and one series kept by TMDB, which the made-up downloads need. */
export function keepTwoSheets(profile: string): void {
    const { DatabaseSync } = (
        process as unknown as { getBuiltinModule(id: string): unknown }
    ).getBuiltinModule('node:sqlite') as {
        DatabaseSync: new (path: string) => Base;
    };
    const db = new DatabaseSync(join(profile, 'databases', 'iptvnator.db'));
    const keep = db.prepare(
        "INSERT INTO tmdb_metadata (media_type, lookup_key, language, tmdb_id, payload) VALUES (?, ?, 'fr-FR', ?, ?)"
    );
    const sheet = { overview: 'Un résumé.', poster_path: '/a.jpg' };
    keep.run(
        'movie',
        'id:1',
        1,
        JSON.stringify({ ...sheet, id: 1, title: 'Un film' })
    );
    keep.run(
        'tv',
        'id:2',
        2,
        JSON.stringify({
            ...sheet,
            id: 2,
            name: 'Une série',
            number_of_seasons: 1,
        })
    );
    db.close();
}

/** The account, its favourites and, when asked, the made-up M3U list. */
export async function makeProfile(
    profile: string,
    suite: Suite,
    origin: string
): Promise<string> {
    mkdirSync(profile, { recursive: true });
    const list = suite.liste
        ? await createMutableTextServer(
              buildM3uContent([
                  {
                      name: 'FR - UNE CHAÎNE',
                      groupTitle: 'Un groupe',
                      url: 'https://example.com/live/une.m3u8',
                  },
              ]),
              {
                  contentType: 'application/x-mpegurl; charset=utf-8',
                  resourcePath: '/geste.m3u',
              }
          )
        : null;
    const app = await launchElectronApp(profile);
    const page = app.mainWindow;
    let counts = '';
    try {
        if (list) await importM3uPlaylistFromUrl(page, list.resourceUrl);
        await addXtreamPortal(page, {
            password: suite.compte,
            serverUrl: origin,
            username: suite.compte,
        });
        let id: string | null = null;
        for (let i = 0; i < 600 && !id; i++) {
            id = xtreamPlaylistIdFromUrl(page.url());
            if (!id) await pause(100);
        }
        if (!id) throw new Error(`no account in the address: ${page.url()}`);
        await waitForXtreamImportCompleted(page, id, 300_000);
        counts = await page.evaluate(async (playlistId) => {
            const said: string[] = [];
            for (const [type, stars] of [
                ['live', 4],
                ['movie', 3],
                ['series', 2],
            ] as const) {
                const titles = await window.electron.dbGetContent(
                    playlistId,
                    type
                );
                said.push(`${titles.length} ${type} (${titles[0]?.title})`);
                for (const title of titles.slice(0, stars))
                    await window.electron.dbAddFavorite(title.id, playlistId);
            }
            return said.join(', ');
        }, id);
        await goToDashboard(page);
        await pause(6000);
    } catch (error) {
        await page
            .screenshot({ path: test.info().outputPath('ab-panne.png') })
            .catch(() => undefined);
        throw error;
    } finally {
        await closeElectronAppAndConfirmExit(app);
        await list?.close();
    }
    return counts;
}
