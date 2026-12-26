import type { Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import {
    routePlayableStreams,
    startAndConfirmPlayback,
} from './playable-stream-fixture';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

// ---------------------------------------------------------------------------
// 3R-SAUT-SANS-RANGE-RETOUR-A-0-F4 (the 4th window, 10 Dec 2026, its probe:
// `notes/fenetre-4-travail/apres-nuit-10dec/reprise-saut-ignore/
// sonde-2135.txt`): a film whose server answers without `Range` — a plain 200,
// in chunks, with neither a length nor `Accept-Ranges` — is a stream to
// Chromium, which lets it jump nowhere: its one seekable range is [0, 0], the
// whole film long. The resume point cannot be reached, and every jump landed
// on 0 (+10 s at 0:24 went to 0:00). Now (C491 A, Hugo, 21:50: « 491A ») the
// player's jumps leave such a film where it is; in place of « start over »,
// which lied on a film already at its start, the bandeau says why it cannot
// resume, and a jump asked says it again; its time left still shows; the
// saved place stays where he left it. The same film served in pieces still
// resumes, offers to start over, and jumps. Its own server, so that the film is not already
// whole in memory when the resume jump is asked; with a sound track, so that
// the element plays it itself (without one, the PC's sound relay would).
// ---------------------------------------------------------------------------

const RESUME_SECONDS = 60;

/** 2 min of a test card with a sound, in VP8 and Opus: Chromium plays both. */
function makeFilm(): Buffer {
    const ffmpeg = require('ffmpeg-static') as string;
    const dir = mkdtempSync(join(tmpdir(), 'aurora-no-range-'));
    const file = join(dir, 'film.webm');
    try {
        execFileSync(
            ffmpeg,
            [
                '-hide_banner',
                '-loglevel',
                'error',
                '-f',
                'lavfi',
                '-i',
                'testsrc2=size=160x90:rate=10',
                '-f',
                'lavfi',
                '-i',
                'sine=frequency=440:sample_rate=48000',
                '-t',
                '120',
                '-c:v',
                'libvpx',
                '-deadline',
                'realtime',
                '-cpu-used',
                '8',
                '-b:v',
                '150k',
                '-g',
                '10',
                '-c:a',
                'libopus',
                '-b:a',
                '24k',
                file,
            ],
            { stdio: 'pipe', windowsHide: true }
        );
        return readFileSync(file);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

/**
 * The film in pieces (206 to each `Range`), or as a stream: 200, in chunks,
 * 64 KB at once then 16 KB every 100 ms, neither length nor `Accept-Ranges`.
 */
function serveFilm(
    film: Buffer,
    inPieces: boolean
): Promise<{ server: Server; url: string }> {
    return new Promise((resolve) => {
        const server = createServer((request, response) => {
            const range = /^bytes=(\d+)-(\d*)$/.exec(
                request.headers.range ?? ''
            );
            if (inPieces && range) {
                const start = Number(range[1]);
                const end = range[2] ? Number(range[2]) : film.length - 1;
                response.writeHead(206, {
                    'content-type': 'video/webm',
                    'accept-ranges': 'bytes',
                    'content-length': String(end - start + 1),
                    'content-range': `bytes ${start}-${end}/${film.length}`,
                });
                response.end(film.subarray(start, end + 1));
                return;
            }
            response.writeHead(200, {
                'content-type': 'video/webm',
                'cache-control': 'no-store',
            });
            let offset = Math.min(64 * 1024, film.length);
            response.write(film.subarray(0, offset));
            const timer = setInterval(() => {
                if (response.destroyed || offset >= film.length) {
                    clearInterval(timer);
                    if (!response.destroyed) response.end();
                    return;
                }
                const next = Math.min(offset + 16 * 1024, film.length);
                response.write(film.subarray(offset, next));
                offset = next;
            }, 100);
            request.on('close', () => clearInterval(timer));
        });
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address() as AddressInfo;
            resolve({ server, url: `http://127.0.0.1:${port}/film.webm` });
        });
    });
}

const video = (page: Page) => page.locator('app-web-player-view video').first();

type LowestTracked = HTMLVideoElement & { lowestAfterJump?: number };

const currentTime = (page: Page) =>
    video(page).evaluate((element: HTMLVideoElement) => element.currentTime);

const savedFilmSeconds = (page: Page, playlistId: string) =>
    page.evaluate(
        async (id) =>
            (await window.electron.dbGetAllPlaybackPositions(id)).find(
                (row) => row.contentType === 'vod'
            )?.positionSeconds ?? null,
        playlistId
    );

/** Black Harbor left at 1:00, its sheet open; `filmUrl`: its server by then. */
async function openBlackHarbor(
    page: Page,
    filmUrl: () => string
): Promise<string> {
    await routePlayableStreams(page);
    // The fake Xtream's films → our server (the last route set goes first).
    await page.route(
        (url) =>
            url.origin === new URL(xtreamMockServer).origin &&
            /^\/movie\//.test(url.pathname),
        (route) =>
            route.fulfill({ status: 302, headers: { location: filmUrl() } })
    );
    await page.setViewportSize({ width: 1600, height: 900 });
    await addXtreamPortal(page, {
        username: 'marketing',
        password: 'marketing',
    });
    await waitForXtreamWorkspaceReady(page);
    const playlistId = xtreamPlaylistIdFromUrl(page.url());
    if (!playlistId) throw new Error('Xtream playlist route is missing');
    await page.evaluate(
        async ({ id, resume }) => {
            const films = await window.electron.dbGetContent(id, 'movie');
            const film = films.find((row) => row.title === 'Black Harbor');
            if (!film) throw new Error('No Black Harbor');
            await window.electron.dbSavePlaybackPosition(id, {
                contentXtreamId: film.xtream_id,
                contentType: 'vod',
                positionSeconds: resume,
                durationSeconds: 120,
            });
        },
        { id: playlistId, resume: RESUME_SECONDS }
    );
    await page.getByTestId('bar-tab-movies').click();
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .first()
        .click();
    const card = page.locator('.category-content-layout mat-card').first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();
    return playlistId;
}

/** « Continue » pressed on its sheet. */
async function resumeBlackHarbor(page: Page): Promise<void> {
    const primary = page.locator('[data-testid="vod-primary-action"]');
    await expect(primary).toContainText('Continue', { timeout: 20_000 });
    await startAndConfirmPlayback(page, () => primary.click(), 1);
}

/**
 * THROWAWAY (window 8, 26 Dec 2026), never on master: what leaves the sheet's
 * buttons hidden once the player is left. Six ways in turn, in one session.
 */
const BRAS = [
    'temoin',
    'sans has',
    'sans glissement',
    'rien tant que cachee',
    'heritage dit',
    'cachee par son nom',
] as const;
type Bras = (typeof BRAS)[number];
const SORTIES = 60;

interface Vue {
    readonly caches: readonly string[];
    readonly gueri: boolean;
    readonly journal: readonly string[];
}

const preparerBras = (page: Page) =>
    page.evaluate(() => {
        const etat = {
            bras: 'temoin',
            depart: 0,
            journal: [] as string[],
            regles: [] as {
                feuille: CSSStyleSheet;
                index: number;
                texte: string;
            }[],
        };
        Object.assign(globalThis, { __f8bras: etat });
        for (const feuille of Array.from(document.styleSheets))
            Array.from(feuille.cssRules).forEach((regle, index) => {
                if (
                    regle instanceof CSSStyleRule &&
                    regle.selectorText.includes(':has(') &&
                    regle.selectorText.includes('.details__credits')
                )
                    etat.regles.push({ feuille, index, texte: regle.cssText });
            });
        // A way that takes nothing off would lie.
        if (etat.regles.length === 0) throw new Error('no :has rule found');
        etat.regles.reverse();

        const nom = (n: EventTarget | null) =>
            n instanceof Element ? String(n.className).split(' ')[0] : 'autre';
        const note = (quoi: string) => {
            if (etat.journal.length < 70)
                etat.journal.push(
                    `${(performance.now() - etat.depart).toFixed(0)} ${quoi}`
                );
        };
        const animer = Element.prototype.animate;
        Element.prototype.animate = function (this: Element, images, options) {
            if (
                typeof options === 'object' &&
                options.id === 'aurora-head-glide'
            ) {
                const tue =
                    etat.bras === 'sans glissement' ||
                    (etat.bras === 'rien tant que cachee' &&
                        getComputedStyle(this).visibility === 'hidden');
                note(`${tue ? 'glisse pas' : 'glisse'} ${nom(this)}`);
                if (tue)
                    return {
                        cancel: () => undefined,
                    } as unknown as Animation;
            }
            return animer.call(this, images, options);
        };
        const fiche = document.querySelector('.shell__hero');
        if (!fiche) throw new Error('no sheet');
        // No style is read here: reading one could cure what is looked for.
        new MutationObserver((vues) => {
            for (const vue of vues)
                if (vue.type === 'attributes') {
                    if (vue.target === fiche) note(`classe ${fiche.className}`);
                } else
                    note(
                        `enfants ${nom(vue.target)} +${vue.addedNodes.length} -${vue.removedNodes.length}`
                    );
        }).observe(fiche, {
            attributeFilter: ['class'],
            childList: true,
            subtree: true,
        });
    });

/** Every way takes the rule off, and all but one put it back: same upheaval. */
const choisirBras = (page: Page, bras: Bras) =>
    page.evaluate((voulu) => {
        const { __f8bras: etat } = globalThis as unknown as {
            __f8bras: {
                bras: string;
                depart: number;
                feuille?: HTMLStyleElement;
                journal: string[];
                posees?: boolean;
                regles: {
                    feuille: CSSStyleSheet;
                    index: number;
                    texte: string;
                }[];
            };
        };
        etat.bras = voulu;
        if (etat.posees !== false)
            for (const { feuille, index } of etat.regles)
                feuille.deleteRule(index);
        etat.posees = voulu !== 'sans has';
        if (etat.posees)
            for (const { feuille, index, texte } of [...etat.regles].reverse())
                feuille.insertRule(texte, index);
        // Said by the part itself instead of handed down: the same value, or
        // a rule that names each part (its style is then worked out in full).
        const dites: Record<string, string> = {
            'heritage dit':
                '.shell__hero .details > *, .shell__hero .poster { visibility: inherit; }',
            'cachee par son nom':
                '.shell__hero--collapsed .details > *, .shell__hero--collapsed .poster { visibility: hidden; transition: visibility 0s linear 300ms; }',
        };
        etat.feuille ??= document.head.appendChild(
            document.createElement('style')
        );
        etat.feuille.textContent =
            dites[voulu] ?? '.f8-personne { visibility: inherit; }';
        // From here on: a glide played while the sheet is hidden counts too.
        etat.journal.length = 0;
        etat.depart = performance.now();
    }, bras);

const lireBras = (page: Page) =>
    page.evaluate((): Vue => {
        const { __f8bras: etat } = globalThis as unknown as {
            __f8bras: { journal: string[] };
        };
        const fiche = document.querySelector<HTMLElement>('.shell__hero');
        const details = fiche?.querySelector('.details');
        if (!fiche || !details) throw new Error('no sheet');
        const morceaux = () =>
            Array.from(details.children).filter(
                (n): n is HTMLElement =>
                    n instanceof HTMLElement &&
                    getComputedStyle(n).visibility === 'hidden'
            );
        const vus = morceaux().map((n) => String(n.className).split(' ')[0]);
        const journal = [...etat.journal];
        if (vus.length > 0) {
            fiche.style.setProperty('display', 'none');
            void fiche.offsetHeight;
            fiche.style.removeProperty('display');
        }
        const restes = morceaux();
        // Known to cure (run 51865716571): without it the next click would wait
        // for a hidden button and the rest of the round would be lost.
        for (const n of restes) {
            n.style.setProperty('outline', '1px solid red');
            void getComputedStyle(n).visibility;
            n.style.removeProperty('outline');
        }
        return { caches: vus, gueri: restes.length === 0, journal };
    });

async function sortirUneFois(page: Page, bras: Bras): Promise<Vue> {
    await choisirBras(page, bras);
    const primary = page.locator('[data-testid="vod-primary-action"]');
    await startAndConfirmPlayback(page, () => primary.click(), 1);
    await video(page).hover();
    await expect
        .poll(
            () =>
                page.evaluate(() => {
                    const fiche = document.querySelector('.shell__hero');
                    return fiche && getComputedStyle(fiche).visibility;
                }),
            { timeout: 10_000 }
        )
        .toBe('hidden');
    // The glides played under the player are over; then what they left behind
    // is collected: Blink counts a finished one as an animation until then,
    // and hands `visibility` down the short way only once there is none.
    await new Promise((ok) => setTimeout(ok, 500));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.detach();
    await page.evaluate(() => {
        const { __f8bras: etat } = globalThis as unknown as {
            __f8bras: { depart: number; journal: string[] };
        };
        etat.journal.push(
            `${(performance.now() - etat.depart).toFixed(0)} ECHAP`
        );
    });
    await page.keyboard.press('Escape');
    await expect(page.locator('app-web-player-view')).toHaveCount(0, {
        timeout: 20_000,
    });
    // The glide (200 ms) and the sheet's own opening (300 ms) are over.
    await new Promise((ok) => setTimeout(ok, 900));
    return lireBras(page);
}

function direBras(vues: readonly (readonly [Bras, Vue])[]): string {
    const lignes = BRAS.map((bras) => {
        const siennes = vues.filter(([b]) => b === bras).map(([, vue]) => vue);
        const tombees = siennes.filter((vue) => vue.caches.length > 0);
        const quoi = [...new Set(tombees.map((vue) => vue.caches.join('+')))];
        return `BRAS ${bras} : ${tombees.length} cachees sur ${siennes.length} ; ${quoi.join(' / ') || 'rien'} ; pas gueries : ${tombees.filter((vue) => !vue.gueri).length}`;
    });
    const cachees = vues.filter(([, vue]) => vue.caches.length > 0).slice(0, 4);
    const saine = vues.find(
        ([bras, vue]) => bras === 'temoin' && vue.caches.length === 0
    );
    for (const [bras, vue] of saine ? [...cachees, saine] : cachees)
        lignes.push(
            `JOURNAL ${bras}, cachees : ${vue.caches.join('+') || 'aucune'}`,
            ...vue.journal
        );
    // The shape the verdict keeps whole (aurora-voie-courte.mjs, direMessage).
    return ['RELEVÉ', '- Expected  - 1', '+ Received  + 1', ...lignes].join(
        '\n'
    );
}

test.describe('Aurora: a film its server serves without Range', () => {
    let film: Buffer;

    test.beforeAll(() => {
        film = makeFilm();
    });

    test('it says why it starts from its start, a jump leaves it where it is, and its place is kept; served in pieces, it still resumes and jumps', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        const stream = await serveFilm(film, false);
        const pieces = await serveFilm(film, true);
        let url = stream.url;
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            const playlistId = await openBlackHarbor(page, () => url);
            await resumeBlackHarbor(page);
            // Chromium cannot reach 1:00: the film starts at its beginning.
            expect(await currentTime(page)).toBeLessThan(RESUME_SECONDS - 5);
            await expect
                .poll(
                    () =>
                        video(page).evaluate((element: HTMLVideoElement) =>
                            element.seekable.length === 1
                                ? element.seekable.end(0)
                                : -1
                        ),
                    { timeout: 5_000 }
                )
                .toBe(0);
            // C491 A — in place of « Start from the beginning », which lied
            // (it starts from its start already): why it cannot resume.
            // Soft, these: before, the jump below failed in the same pass.
            const refused = page.getByTestId('player-resume-refused');
            await expect.soft(refused).toBeVisible({ timeout: 10_000 });
            await expect.soft(refused).toContainText('1:00');
            await expect.soft(refused).toContainText('skip ahead');
            expect
                .soft(await page.getByTestId('player-resume-restart').count())
                .toBe(0);
            // Its timeline stays one: the time left, never « --:-- ».
            await video(page).hover();
            await expect(
                page.getByTestId('player-controls-remaining-time')
            ).toBeVisible();
            await page.getByTestId('player-resume-close').click();
            await expect(page.getByTestId('player-resume-offer')).toHaveCount(
                0
            );

            await expect
                .poll(() => currentTime(page), { timeout: 15_000 })
                .toBeGreaterThan(4);
            await video(page).hover();
            const before = await currentTime(page);
            // The lowest time the film shows from now on, from its own events.
            await video(page).evaluate((element: HTMLVideoElement) => {
                const tracked = element as LowestTracked;
                tracked.lowestAfterJump = element.currentTime;
                const track = () => {
                    tracked.lowestAfterJump = Math.min(
                        tracked.lowestAfterJump ?? element.currentTime,
                        element.currentTime
                    );
                };
                element.addEventListener('seeking', track);
                element.addEventListener('timeupdate', track);
            });
            await page.keyboard.press('ArrowRight');
            // It says why again (« le redisent une fois »)…
            await expect.soft(refused).toBeVisible({ timeout: 5_000 });
            // …plays on a full second…
            await expect
                .poll(() => currentTime(page), { timeout: 10_000 })
                .toBeGreaterThan(before + 1);
            // …and never went back. Before: 0:00 at once (the probe: 24.2 → 0.00).
            expect(
                await video(page).evaluate(
                    (element: HTMLVideoElement) =>
                        (element as LowestTracked).lowestAfterJump
                )
            ).toBeGreaterThanOrEqual(before);

            // Watched from its start, not from 1:00: the 1:00 stays saved.
            await page.keyboard.press('Escape');
            await expect(page.locator('app-web-player-view')).toHaveCount(0, {
                timeout: 20_000,
            });
            await expect
                .poll(() => savedFilmSeconds(page, playlistId), {
                    timeout: 10_000,
                })
                .toBe(RESUME_SECONDS);

            // The same film, from a server that serves it in pieces.
            url = pieces.url;
            await resumeBlackHarbor(page);
            expect(await currentTime(page)).toBeGreaterThanOrEqual(
                RESUME_SECONDS
            );
            // It resumed: « Start from the beginning » stands, as before.
            await expect(page.getByTestId('player-resume-restart')).toBeVisible(
                { timeout: 10_000 }
            );
            await expect(page.getByTestId('player-resume-refused')).toHaveCount(
                0
            );
            await video(page).hover();
            const resumed = await currentTime(page);
            await page.keyboard.press('ArrowRight');
            await expect
                .poll(() => currentTime(page), { timeout: 5_000 })
                .toBeGreaterThanOrEqual(resumed + 4);
        } finally {
            await closeElectronApp(app);
            stream.server.close();
            pieces.server.close();
        }
    });

    test('THROWAWAY which way leaves the buttons hidden once the player is left', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(900_000);
        const stream = await serveFilm(film, false);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const vues: [Bras, Vue][] = [];
        try {
            await openBlackHarbor(page, () => stream.url);
            await expect(
                page.locator('[data-testid="vod-primary-action"]')
            ).toContainText('Continue', { timeout: 20_000 });
            await preparerBras(page);
            for (let n = 0; n < SORTIES; n++) {
                const bras =
                    BRAS[(n + test.info().repeatEachIndex) % BRAS.length];
                vues.push([bras, await sortirUneFois(page, bras)]);
            }
        } catch (erreur) {
            throw new Error(`${direBras(vues)}\nARRET ${String(erreur)}`, {
                cause: erreur,
            });
        } finally {
            await closeElectronApp(app);
            stream.server.close();
        }
        // Red on purpose: the message is the measure.
        throw new Error(direBras(vues));
    });
});
