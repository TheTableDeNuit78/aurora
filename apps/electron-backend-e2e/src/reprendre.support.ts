// THROWAWAY (window 5, 25 Dec 2026), never on master. « Reprendre » a paused
// download, on a film's sheet and on an episode's row: said at the click, or
// only once the engine has answered, as before 519b83ddd4; each with the
// provider's name found at once, then 200 ms later. One app, one launch, two
// switches. Nothing is judged here: the rule is in faire.cjs, juger.cjs reads
// the lines.
import type { APIRequestContext, Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { announce, makeProfile, servePortal } from './ab-gestes';
import {
    closeElectronAppAndConfirmExit,
    launchElectronApp,
    resetMockServers,
    test,
    workspaceRoot,
} from './electron-test-fixtures';
import { openDownloads } from './workspace-bar.helpers';

/** `sansClic`: the button waits for the engine, as before. `nomMs`: the name is slow to come. */
const FACONS: Readonly<Record<string, { sansClic: boolean; nomMs: number }>> = {
    avec: { sansClic: false, nomMs: 0 },
    sans: { sansClic: true, nomMs: 0 },
    'avec-lent': { sansClic: false, nomMs: 200 },
    'sans-lent': { sansClic: true, nomMs: 200 },
};
const NOMS = Object.keys(FACONS);
const TOURS = 12;
const LE_MOINS = 8;
const FIN_MS = 17 * 60_000;
/** Under 64 MB, the engine never opens a slow connection again on its own. */
const FILM_BYTES = 60 * 1024 * 1024;
const MORCEAU = 64 * 1024;
const CHAQUE_MS = 250;
const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

interface Geste {
    readonly geste: string;
    readonly onglet: string;
    readonly fiche: string;
    readonly telecharger: string;
    readonly sur: string;
    readonly parti: string;
}
interface Lu {
    contenu: number | null;
    apresImage: number | null;
    erreur?: string;
}
type Aller = (
    page: Page,
    va: string,
    jusqua: string,
    n?: number
) => Promise<void>;

/** The PC's own probe: its gestures, its marks, its way to count. */
const F4 = join(workspaceRoot, 'tools/aurora-speed/gestures-f4');
const { SUITE } = require(join(F4, 'gestes-telechargement/sonde.cjs')) as {
    SUITE: Geste[];
};
const { aller, CARTE } = require(join(F4, 'gestes-lecture/sonde.cjs')) as {
    aller: Aller;
    CARTE: string;
};
const { gesteDansLaPage } = require(
    join(F4, 'gestes-lecture/dans-la-page.cjs')
) as { gesteDansLaPage: (e: Geste) => Promise<Lu> };

/** The portal of the bench, and films that come slowly, from any place asked. */
async function serveFilms(
    portal: string
): Promise<{ origin: string; server: Server; asked: string[] }> {
    const clip = readFileSync(
        join(
            workspaceRoot,
            'apps/web-e2e/src/fixtures/playback/episode.webm'
        )
    );
    const film = Buffer.concat([clip, Buffer.alloc(FILM_BYTES - clip.length)]);
    const asked: string[] = [];
    const server = createServer((request, response) => {
        const url = request.url ?? '/';
        if (!/^\/(movie|series)\//.test(url)) {
            void fetch(`${portal}${url}`)
                .then(async (answer) => {
                    const type =
                        answer.headers.get('content-type') ??
                        'application/json';
                    let body = Buffer.from(await answer.arrayBuffer());
                    if (/json/.test(type))
                        body = Buffer.from(
                            body
                                .toString('utf8')
                                .replace(
                                    /"container_extension":"[^"]*"/g,
                                    '"container_extension":"webm"'
                                )
                        );
                    response.writeHead(answer.status, { 'content-type': type });
                    response.end(body);
                })
                .catch(() => response.writeHead(502).end());
            return;
        }
        const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
        const start = range ? Number(range[1]) : 0;
        const end = range?.[2]
            ? Math.min(Number(range[2]), film.length - 1)
            : film.length - 1;
        asked.push(request.headers.range ?? 'whole');
        response.writeHead(range ? 206 : 200, {
            'accept-ranges': 'bytes',
            'content-length': end - start + 1,
            'content-type': 'video/webm',
            etag: '"mesure"',
            ...(range
                ? { 'content-range': `bytes ${start}-${end}/${film.length}` }
                : {}),
        });
        let sent = start;
        const next = () => {
            if (sent > end) return void response.end();
            response.write(
                film.subarray(sent, Math.min(sent + MORCEAU, end + 1))
            );
            sent += MORCEAU;
        };
        const clock = setInterval(next, CHAQUE_MS);
        response.on('close', () => clearInterval(clock));
        next();
    });
    await new Promise<void>((ready) =>
        server.listen(0, '127.0.0.1', () => ready())
    );
    return {
        asked,
        origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        server,
    };
}

/** The only download there is, once it says so. */
async function attendreEtat(page: Page, etat: string): Promise<number> {
    let vu = 'none';
    for (let i = 0; i < 150; i++) {
        const [row] = await page.evaluate(async () =>
            ((await window.electron.downloadsGetList?.()) ?? [])
                .filter((l) =>
                    ['queued', 'downloading', 'paused', 'failed'].includes(
                        l.status
                    )
                )
                .map((l) => ({ id: l.id, status: l.status as string }))
        );
        if (row?.status === etat) return row.id;
        vu = row?.status ?? 'none';
        if (vu === 'failed') break;
        await pause(100);
    }
    throw new Error(`the download never was « ${etat} », but « ${vu} »`);
}

/** What the button says, to be read by an eye after the run. */
const dire = (page: Page, geste: Geste) =>
    page.evaluate(
        (film) => {
            const e = document.querySelector(
                film
                    ? '[data-testid="vod-download-progress"]'
                    : '.download-btn--paused, .download-btn--downloading, .download-btn--queued, .download-btn[disabled]'
            );
            const b = e?.matches('button') ? e : (e?.querySelector('button') ?? e);
            return b
                ? `${b.getAttribute('aria-label') ?? b.textContent?.trim()} [${(b as HTMLButtonElement).disabled ? 'inert' : 'live'}]`
                : 'no button';
        },
        geste.geste.startsWith('film')
    );

export async function jouer(
    machine: number,
    dataDir: string,
    request: APIRequestContext
): Promise<void> {
    test.setTimeout(19 * 60_000);
    const debut = Date.now();
    const secondes = () => Math.round((Date.now() - debut) / 1000);
    const lignes = new Map<string, string[]>();
    for (const { geste } of SUITE)
        for (const nom of NOMS) lignes.set(`${geste} ${nom}`, []);
    const faits: string[] = [];
    const rates: string[] = [];
    const portail = await servePortal();
    const films = await serveFilms(portail.origin);
    try {
        await resetMockServers(request, ['xtream']);
        faits.push(
            await makeProfile(
                dataDir,
                { compte: 'performance', etapes: [] },
                films.origin
            )
        );
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.emulateMedia({ reducedMotion: 'reduce' });
            const dossier = join(dataDir, 'mesure-telechargements');
            mkdirSync(dossier, { recursive: true });
            await openDownloads(page);
            await page.waitForURL(/\/workspace\/downloads(?:\?.*)?$/);
            await app.electronApp.evaluate(({ dialog }, target) => {
                dialog.showOpenDialog = async () =>
                    ({ canceled: false, filePaths: [target] }) as Awaited<
                        ReturnType<typeof dialog.showOpenDialog>
                    >;
            }, dossier);
            await page.getByRole('button', { name: 'Change Folder' }).click();
            await page
                .getByTestId('downloads-folder')
                .filter({ hasText: 'mesure-telechargements' })
                .waitFor({ timeout: 15_000 });
            faits.push(`prêt à ${secondes()} s`);
            const parGeste = (FIN_MS - (Date.now() - debut)) / SUITE.length;
            for (const [rang, e] of SUITE.entries()) {
                const fin = debut + FIN_MS - (SUITE.length - 1 - rang) * parGeste;
                await aller(page, e.onglet, CARTE);
                await aller(page, CARTE, e.fiche);
                await page
                    .locator(e.telecharger)
                    .and(page.locator(':enabled'))
                    .first()
                    .click({ timeout: 25_000 });
                const id = await attendreEtat(page, 'downloading');
                await pause(1500);
                // The first turn is not counted: each piece of code runs once.
                for (let tour = 0; tour <= TOURS && Date.now() < fin; tour++)
                    for (const nom of NOMS.map(
                        (_, n) => NOMS[(n + tour + machine) % NOMS.length]
                    ))
                        try {
                            await attendreEtat(page, 'downloading');
                            await pause(700);
                            const { sansClic, nomMs } = FACONS[nom];
                            await page.evaluate(
                                (on) =>
                                    Object.assign(globalThis, {
                                        __f5sansClic: on,
                                    }),
                                sansClic
                            );
                            await app.electronApp.evaluate((_, ms) => {
                                process.env['F5_NOM_MS'] = String(ms);
                            }, nomMs);
                            await page.evaluate(
                                (n) => window.electron.downloadsPause?.(n),
                                id
                            );
                            await attendreEtat(page, 'paused');
                            const bouton = page.locator(e.sur).first();
                            await bouton.waitFor({
                                state: 'visible',
                                timeout: 10_000,
                            });
                            // The mouse on the button, as under a hand.
                            await bouton.hover({ timeout: 10_000 });
                            await pause(900);
                            const avant = tour ? '' : await dire(page, e);
                            const lu = await page.evaluate(gesteDansLaPage, e);
                            const apres = tour ? '' : await dire(page, e);
                            await attendreEtat(page, 'downloading');
                            if (lu.erreur || lu.contenu === null)
                                throw new Error(lu.erreur ?? 'nothing seen');
                            if (!tour)
                                faits.push(
                                    `${e.geste} ${nom} : « ${avant} » puis « ${apres} », ${lu.contenu} ms`
                                );
                            else
                                lignes
                                    .get(`${e.geste} ${nom}`)
                                    ?.push(
                                        `${tour}|${lu.contenu}|${lu.apresImage ?? '-'}`
                                    );
                        } catch (erreur) {
                            rates.push(
                                `${tour} ${e.geste} ${nom} : ${(erreur as Error).message.split('\n')[0].slice(0, 160)}`
                            );
                            if (rates.length > 6)
                                throw new Error('too many missed', {
                                    cause: erreur,
                                });
                        }
                await page.evaluate(
                    (n) => window.electron.downloadsCancel?.(n),
                    id
                );
                await pause(1000);
                faits.push(`${e.geste} fini à ${secondes()} s`);
            }
            await page
                .screenshot({ path: test.info().outputPath('fin.png') })
                .catch(() => undefined);
        } finally {
            await closeElectronAppAndConfirmExit(app);
        }
        faits.push(
            `${films.asked.length} fois le film demandé, dont ${films.asked.filter((r) => /^bytes=[1-9]/.test(r)).length} d’une autre place`
        );
        const moins = Math.min(...[...lignes.values()].map((l) => l.length));
        if (moins < LE_MOINS) throw new Error(`${moins} times read at least`);
    } finally {
        for (const [nom, l] of lignes)
            announce(`REPRISE ${machine} ${nom}`, l.join('\n') || 'rien');
        announce(
            `REPRISE ${machine} machine`,
            [...faits, `rates : ${rates.join(' ; ') || 'aucun'}`].join('\n')
        );
        for (const server of [films.server, portail.server]) {
            server.closeAllConnections();
            server.close();
        }
    }
}
