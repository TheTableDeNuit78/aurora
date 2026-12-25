// THROWAWAY (window 8, 25 Dec 2026), never on master. The first time the TV
// guide is scrolled, each wheel notch waited 0.4 s on Hugo's PC (seen once):
// the app, or only the answer the driver waits for? One slow provider, then
// the same gesture on a guide this PC already has.
import { mkdirSync } from 'node:fs';
import { createServer, request as demander } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { APIRequestContext, CDPSession, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronAppAndConfirmExit,
    createMutableTextServer,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import { ecrire, milieu, pause } from './f8-mesures.support';

type App = Awaited<ReturnType<typeof launchElectronApp>>;
type Mode = 'lent' | 'témoin';
interface TraceEvent {
    readonly name: string;
    readonly ph: string;
    readonly pid: number;
    readonly tid: number;
    readonly ts: number;
    readonly dur?: number;
    readonly args?: Readonly<Record<string, unknown>>;
}
interface Relais {
    readonly origin: string;
    readonly demandes: () => number;
    readonly close: () => Promise<void>;
}

const CARD = [
    '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization',
    '--use-angle=d3d11-warp',
];
const VUE = '.epg-guide__viewport';
const CRANS = 20;
const PAS = 100;
const FENETRES = ['A', 'B', 'C'] as const;
/** The one also traced: it shows what holds the browser's own thread. */
const TRACEE = 'B';
const GESTES = [
    ['première', 1],
    ['remontée', -1],
    ['deuxième', 1],
] as const;

/** What a real panel sends for one channel: about 160 KB. */
function reponsePleine(): Buffer {
    const b64 = (texte: string) => Buffer.from(texte).toString('base64');
    const heure = (s: number) =>
        new Date(s * 1000).toISOString().slice(0, 19).replace('T', ' ');
    const listings: Record<string, unknown>[] = [];
    let t = Math.floor(Date.now() / 3_600_000) * 3600 - 3 * 86_400;
    for (let i = 0; i < 330; i++) {
        const fin = t + (15 + ((i * 7) % 10) * 5) * 60;
        listings.push({
            id: String(900_000 + i),
            epg_id: '41',
            title: b64(`Le magazine du fournisseur numéro ${i}`),
            lang: 'fr',
            start: heure(t),
            end: heure(fin),
            description: b64(
                `Émission ${i}. ${'Un résumé comme en donne un vrai fournisseur. '.repeat(3)}`
            ),
            channel_id: 'chaine.fr',
            start_timestamp: String(t),
            stop_timestamp: String(fin),
            now_playing: 0,
            has_archive: 0,
        });
        t = fin;
    }
    return Buffer.from(JSON.stringify({ epg_listings: listings }));
}

/** The mock behind a slow line, and half its channels without programmes. */
async function relais(latence: number, pleine: Buffer): Promise<Relais> {
    let demandes = 0;
    const server = createServer((req, res) => {
        const url = new URL(req.url ?? '/', xtreamMockServer);
        const action = url.searchParams.get('action') ?? '';
        if (/^get_simple_dat[ae]_table$/.test(action)) {
            demandes++;
            const vide = Number(url.searchParams.get('stream_id')) % 2 === 1;
            setTimeout(() => {
                res.writeHead(200, { 'content-type': 'application/json' });
                res.end(vide ? '{"epg_listings":[]}' : pleine);
            }, latence);
            return;
        }
        const vers = demander(
            url,
            { method: req.method, headers: { ...req.headers, host: url.host } },
            (reponse) => {
                res.writeHead(reponse.statusCode ?? 502, reponse.headers);
                reponse.pipe(res);
            }
        );
        vers.on('error', () => res.destroy());
        res.on('close', () => vers.destroy());
        req.pipe(vers);
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    return {
        origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        demandes: () => demandes,
        close: () =>
            new Promise((ok) => {
                server.close(() => ok());
                server.closeAllConnections();
            }),
    };
}

/** Three days of programmes, for the channels this PC knows. */
function guide(
    chaines: readonly { epg_channel_id: string; stream_id: number }[],
    connue: (id: number) => boolean
): string {
    const date = (ms: number) =>
        new Date(ms).toISOString().replace(/\D/g, '').slice(0, 14);
    const debut = Math.floor(Date.now() / 3_600_000) * 3_600_000 - 86_400_000;
    const lignes = ['<?xml version="1.0" encoding="UTF-8"?>', '<tv>'];
    const connues = chaines.filter(({ stream_id: n }) => connue(n));
    for (const { epg_channel_id: id } of connues)
        lignes.push(
            `<channel id="${id}"><display-name>${id}</display-name></channel>`
        );
    for (const { epg_channel_id: id, stream_id: n } of connues)
        for (let t = debut, i = 0; t < debut + 3 * 86_400_000; i++) {
            const duree = (25 + ((n * 7 + i * 13) % 15) * 5) * 60_000;
            lignes.push(
                `<programme start="${date(t)} +0000" stop="${date(t + duree)} +0000" channel="${id}"><title>Le magazine ${id} numéro ${i}</title></programme>`
            );
            t += duree;
        }
    return [...lignes, '</tv>'].join('\n');
}

async function ouvrirLeGuide(page: Page): Promise<string> {
    await page.getByTestId('bar-tab-live').click();
    const tuiles = page.locator('app-grid-list.live-all-items-grid mat-card');
    await expect(tuiles.first()).toBeVisible({ timeout: 30_000 });
    await tuiles.first().click();
    const bouton = page.getByTestId('xtream-epg-guide');
    await expect(bouton).toBeEnabled({ timeout: 30_000 });
    await bouton.click();
    const g = page.locator('app-epg-guide');
    await expect(g.locator('app-epg-guide-row').first()).toBeVisible();
    await g.getByRole('button', { name: 'Display', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Channels shown: / }).click();
    await page
        .getByRole('menuitemradio', { name: 'All channels', exact: true })
        .click();
    await expect(page.locator('.guide-toolbar__display-menu')).toHaveCount(0);
    await g.getByRole('button', { name: 'Display', exact: true }).click();
    const compact = page.getByRole('menuitemcheckbox', {
        name: 'Compact rows',
    });
    await compact.click();
    await expect(compact).toHaveAttribute('aria-checked', 'true');
    await expect(async () => {
        if (await compact.count()) await page.keyboard.press('Escape');
        await expect(compact).toHaveCount(0, { timeout: 500 });
    }).toPass();
    await expect(g.locator('app-epg-guide-row').first()).toHaveClass(
        /is-compact/
    );
    await expect(g.locator('.epg-guide-row__block').first()).toBeVisible({
        timeout: 30_000,
    });
    await pause(4000);
    return g.evaluate((e) => {
        const combien = (s: string) => e.querySelectorAll(s).length;
        return `${combien('app-epg-guide-row')} lignes, ${combien('.epg-guide-row__block')} émissions, ${combien('.epg-guide-row__skeleton')} en attente ; ${e.querySelector('.epg-guide__viewport')?.scrollHeight} px ; ${e.querySelector('.epg-guide-row__title')?.textContent}`;
    });
}

/** The holes of the main process: nothing ran there, the mouse included. */
const surveillerLeFil = (app: App) =>
    app.electronApp.evaluate(() => {
        const suivi = { trous: [] as number[], dernier: Date.now() };
        Object.assign(globalThis, { __f8fil: suivi });
        setInterval(() => {
            const t = Date.now();
            if (t - suivi.dernier > 30) suivi.trous.push(t - suivi.dernier);
            suivi.dernier = t;
        }, 5);
    });
const lireLeFil = (app: App) =>
    app.electronApp.evaluate(() => {
        const { __f8fil: suivi } = globalThis as unknown as {
            __f8fil: { trous: number[] };
        };
        return suivi.trous.splice(0);
    });

/** The gesture of the case: one notch, its answer awaited, 60 ms, the next. */
async function tourner(app: App, ligne: Relais, sens: 1 | -1) {
    const page = app.mainWindow;
    const boite = await page.locator(VUE).boundingBox();
    if (!boite) throw new Error('no guide on the page');
    await page.mouse.move(
        boite.x + boite.width * 0.6,
        boite.y + boite.height * 0.5
    );
    await pause(300);
    await page.evaluate((vue) => {
        const e = document.querySelector(vue);
        if (!e) throw new Error('no guide on the page');
        const suivi = {
            depart: e.scrollTop,
            places: [] as [number, number][],
            images: [] as number[],
            fini: false,
        };
        Object.assign(globalThis, { __f8cran: suivi });
        const tour = (t: number) => {
            suivi.images.push(t);
            suivi.places.push([
                Date.now(),
                Math.abs(e.scrollTop - suivi.depart),
            ]);
            if (!suivi.fini) requestAnimationFrame(tour);
        };
        requestAnimationFrame(tour);
    }, VUE);
    await lireLeFil(app);
    const avant = ligne.demandes();
    const banc = monitorEventLoopDelay({ resolution: 5 });
    banc.enable();
    const envois: number[] = [];
    const reponses: number[] = [];
    for (let i = 0; i < CRANS; i++) {
        envois.push(Date.now());
        const t = performance.now();
        await page.mouse.wheel(0, sens * PAS);
        reponses.push(Math.round(performance.now() - t));
        await pause(60);
    }
    banc.disable();
    const demandes = ligne.demandes() - avant;
    await pause(700);
    const trous = await lireLeFil(app);
    const vu = await page.evaluate(() => {
        const { __f8cran: s } = globalThis as unknown as {
            __f8cran: {
                places: [number, number][];
                images: number[];
                fini: boolean;
            };
        };
        s.fini = true;
        const ecarts = s.images.slice(1).map((t, n) => t - s.images[n]);
        return {
            places: s.places,
            images: ecarts.length,
            longue: Math.round(Math.max(...ecarts)),
        };
    });
    // A notch has moved the list once it is past all the notches before it.
    const bouge = envois.map((envoi, n) => {
        const place = vu.places.find(([t, y]) => t >= envoi && y > n * PAS + 1);
        return place ? place[0] - envoi : -1;
    });
    return {
        px: Math.round(vu.places.at(-1)?.[1] ?? 0),
        reponses,
        bouge,
        images: vu.images,
        longue: vu.longue,
        trous,
        banc: Math.round(banc.max / 1e6),
        demandes,
    };
}

/** What the browser's own thread did meanwhile, and its longest tasks. */
function lireLaTrace(events: readonly TraceEvent[]): string[] {
    const fils = new Map(
        events
            .filter(({ name }) => name === 'thread_name')
            .map(({ args, pid, tid }) => [
                `${pid}/${tid}`,
                String(args?.['name']),
            ])
    );
    const finis = events
        .filter(
            ({ ph, pid, tid }) =>
                ph === 'X' && fils.get(`${pid}/${tid}`) === 'CrBrowserMain'
        )
        .sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0));
    let fin = 0;
    let total = 0;
    const taches: TraceEvent[] = [];
    for (const e of finis) {
        const bout = e.ts + (e.dur ?? 0);
        if (e.ts >= fin) taches.push(e);
        total += Math.max(0, bout - Math.max(fin, e.ts));
        fin = Math.max(fin, bout);
    }
    const longues = [...taches]
        .sort((a, b) => (b.dur ?? 0) - (a.dur ?? 0))
        .slice(0, 5)
        .map((tache) => {
            const dedans = finis
                .filter(
                    (e) =>
                        e !== tache &&
                        e.ts >= tache.ts &&
                        e.ts < tache.ts + (tache.dur ?? 0)
                )
                .sort((a, b) => (b.dur ?? 0) - (a.dur ?? 0))
                .slice(0, 4)
                .map((e) => `${e.name} ${((e.dur ?? 0) / 1000).toFixed(0)}`);
            return `    ${((tache.dur ?? 0) / 1000).toFixed(0)} ms ${tache.name} ${JSON.stringify(tache.args ?? {}).slice(0, 110)} : ${dedans.join(', ')}`;
        });
    return [
        `  LE FIL DU NAVIGATEUR (CrBrowserMain) : ${(total / 1000).toFixed(0)} ms occupé, ${taches.length} tâches, ${events.length} événements lus`,
        ...longues,
    ];
}

async function tracer<T>(
    cdp: CDPSession,
    geste: () => Promise<T>
): Promise<[T, string[]]> {
    const events: TraceEvent[] = [];
    const noter = ({ value }: { value: unknown[] }) => {
        for (const e of value) events.push(e as TraceEvent);
    };
    cdp.on('Tracing.dataCollected', noter);
    await cdp.send('Tracing.start', {
        transferMode: 'ReportEvents',
        traceConfig: {
            recordMode: 'recordAsMuchAsPossible',
            includedCategories: ['toplevel', 'input', 'devtools.timeline'],
        },
    });
    const rendu = await geste();
    const fini = new Promise<void>((ok) =>
        cdp.once('Tracing.tracingComplete', () => ok())
    );
    await cdp.send('Tracing.end');
    await fini;
    cdp.off('Tracing.dataCollected', noter);
    return [rendu, lireLaTrace(events)];
}

async function passer(
    mode: Mode,
    latence: number,
    dataDir: string,
    request: APIRequestContext,
    lignes: string[]
): Promise<void> {
    await resetMockServers(request, ['xtream']);
    const pleine = reponsePleine();
    const ligne = await relais(latence, pleine);
    const dossier = join(dataDir, mode === 'lent' ? 'lent' : 'temoin');
    mkdirSync(dossier, { recursive: true });
    const app = await launchElectronApp(dossier, {
        args: CARD,
        env: { F8_SANS_MISE_AU_POINT: '1' },
    });
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1264, height: 681 });
        await addXtreamPortal(page, { serverUrl: ligne.origin });
        await waitForXtreamWorkspaceReady(page);
        const reponse = await request.get(
            `${xtreamMockServer}/player_api.php?username=user1&password=pass1&action=get_live_streams`
        );
        const xmltv = await createMutableTextServer(
            guide(
                (await reponse.json()) as {
                    epg_channel_id: string;
                    stream_id: number;
                }[],
                (id) => mode === 'témoin' || id % 4 !== 3
            ),
            {
                contentType: 'application/xml; charset=utf-8',
                resourcePath: '/guide.xml',
            }
        );
        const importe = await page.evaluate(
            (url) => window.electron.forceFetchEpg(url),
            xmltv.resourceUrl
        );
        await xmltv.close();
        if (mode === 'témoin') {
            await openSettings(page);
            await openSettingsSection(page, 'epg');
            const dabord = page
                .getByTestId('toggle-prefer-uploaded-epg')
                .getByRole('switch');
            await dabord.click();
            await expect(dabord).toBeChecked();
            await saveSettings(page);
        }
        lignes.push(
            `${mode.toUpperCase()}, ${latence} ms, ${Math.round(pleine.length / 1024)} Ko par chaîne ; guide ${JSON.stringify(importe).slice(0, 80)} ; ${await ouvrirLeGuide(page)} ; ${ligne.demandes()} demandes avant le geste`
        );
        await surveillerLeFil(app);
        const cdp = await app.electronApp.context().newCDPSession(page);
        for (const fenetre of FENETRES)
            for (const [geste, sens] of GESTES) {
                const jouer = () => tourner(app, ligne, sens);
                const [lu, trace] =
                    fenetre === TRACEE && geste !== 'deuxième'
                        ? await tracer(cdp, jouer)
                        : [await jouer(), []];
                lignes.push(
                    `${mode} ${fenetre} ${geste} : réponse ${milieu(lu.reponses)} (${Math.max(...lu.reponses)} au pire), la liste bouge ${milieu(lu.bouge)} (${Math.max(...lu.bouge)}), ${lu.px} px`,
                    `RELEVÉ ${JSON.stringify({ mode, latence, fenetre, geste, ...lu })}`,
                    ...trace
                );
            }
    } finally {
        await closeElectronAppAndConfirmExit(app);
        await ligne.close();
    }
}

export async function jouer(
    dataDir: string,
    request: APIRequestContext,
    latence: number
): Promise<void> {
    test.setTimeout(12 * 60_000);
    const lignes: string[] = [];
    try {
        await passer('lent', latence, dataDir, request, lignes);
        await passer('témoin', latence, dataDir, request, lignes);
    } finally {
        console.log(lignes.join('\n'));
        await ecrire(test.info().outputPath('guide.png'), lignes);
    }
    expect(lignes.filter((l) => l.startsWith('RELEVÉ '))).toHaveLength(18);
}
