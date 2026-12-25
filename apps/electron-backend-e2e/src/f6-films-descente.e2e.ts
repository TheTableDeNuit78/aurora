// THROWAWAY (window 6, 25 Dec 2026), never on master: a measure. The first
// wheel down Films after a launch has one picture of 100 ms, the way back none
// (window 8, on Hugo's PC). What does the app itself do during that picture?
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { CDPSession, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronAppAndConfirmExit,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    workspaceRoot,
} from './electron-test-fixtures';
import {
    waitForXtreamImportCompleted,
    xtreamPlaylistIdFromUrl,
} from './xtream-import-wait';
import sharp = require('sharp');

/** No graphics card at GitHub's: Windows' software one, behind the same ANGLE. */
const CARD = [
    '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization',
    '--use-angle=d3d11-warp',
];
const ONGLET = '[data-test-id="bar-tab-movies"]';
const AFFICHE = 'app-grid-list .stream-icon.is-loaded';
/** As on the PC: 11 700 px, a notch every 25 ms. */
const CRANS = 117;
const TOURS = 6;
const DERNIER_TOUR_MS = 15 * 60_000;

interface Script {
    readonly ms: number;
    readonly force: number;
    readonly par: string;
    readonly nom: string;
}
interface Longue {
    readonly debut: number;
    readonly duree: number;
    readonly rendu: number;
    readonly style: number;
    readonly scripts: readonly Script[];
}
interface Suivi {
    readonly marque: number;
    readonly px: number;
    readonly images: readonly number[];
    readonly lieux: readonly number[];
    readonly ajouts: readonly (readonly [number, number])[];
    readonly longues: readonly Longue[];
    readonly cartes: number;
}
interface Lecteur {
    MARQUE: string;
    origines(web: string): unknown;
    resumer(gesture: Record<string, unknown>): unknown;
    dire(title: string, launches: unknown[]): string;
}
interface TraceEvent {
    readonly name: string;
    readonly ts: number;
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const milieu = (l: readonly number[]) =>
    [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)];

function annoncer(titre: string, texte: string): void {
    const propre = texte
        .replaceAll('%', '%25')
        .replaceAll('\r', '')
        .replaceAll('\n', '%0A');
    console.log(`\n::notice title=${titre}::${propre.slice(0, 3900)}`);
}

const affiches = new Map<string, Buffer>();
/** Real posters' own kind: JPEG, 4:2:0. */
async function servirDesJpeg(page: Page): Promise<void> {
    await page.route(
        (url) => url.hostname === 'picsum.photos',
        async (route) => {
            const trouve = new URL(route.request().url()).pathname.match(
                /\/seed\/([^/]+)\/(\d+)\/(\d+)/
            );
            if (!trouve) return route.fulfill({ body: '', status: 404 });
            const [, graine, large, haut] = trouve;
            let n = 0;
            for (const c of graine) n = (n * 31 + c.charCodeAt(0)) >>> 0;
            const cle = `${n % 60}/${large}/${haut}`;
            let body = affiches.get(cle);
            if (!body) {
                const teinte = (n % 60) * 6;
                const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${large}" height="${haut}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${teinte},60%,45%)"/><stop offset="1" stop-color="hsl(${(teinte + 90) % 360},55%,25%)"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="50%" cy="40%" r="28%" fill="hsl(${(teinte + 180) % 360},70%,60%)"/></svg>`;
                body = await sharp(Buffer.from(svg))
                    .jpeg({ chromaSubsampling: '4:2:0', quality: 82 })
                    .toBuffer();
                affiches.set(cle, body);
            }
            return route.fulfill({
                body,
                contentType: 'image/jpeg',
                status: 200,
            });
        }
    );
}

/** The wheel, by real mouse events, while the page notes its pictures. */
async function rouler(
    page: Page,
    marque: string,
    sens: 1 | -1
): Promise<Suivi> {
    await page.evaluate((nom) => {
        let boite = document.elementFromPoint(innerWidth / 2, 400);
        while (
            boite &&
            !(
                boite.scrollHeight > boite.clientHeight + 4 &&
                /auto|scroll/.test(getComputedStyle(boite).overflowY)
            )
        )
            boite = boite.parentElement;
        if (!boite) throw new Error('nothing scrolls here');
        const suivi = {
            ajouts: [] as [number, number][],
            boite,
            depart: boite.scrollTop,
            fini: false,
            images: [] as number[],
            lieux: [] as number[],
            longues: [] as unknown[],
            marque: performance.mark(nom).startTime,
        };
        const guet = new MutationObserver((liste) => {
            let n = 0;
            for (const { addedNodes } of liste)
                for (const un of Array.from(addedNodes))
                    if (un instanceof Element && un.matches('mat-card')) n++;
            if (n) suivi.ajouts.push([performance.now(), n]);
        });
        guet.observe(boite, { childList: true, subtree: true });
        const longues = new PerformanceObserver((liste) => {
            for (const e of liste.getEntries() as unknown as {
                startTime: number;
                duration: number;
                renderStart: number;
                styleAndLayoutStart: number;
                scripts: {
                    duration: number;
                    forcedStyleAndLayoutDuration: number;
                    invoker: string;
                    sourceFunctionName: string;
                }[];
            }[])
                suivi.longues.push({
                    debut: e.startTime,
                    duree: e.duration,
                    rendu: e.renderStart,
                    scripts: e.scripts.map((s) => ({
                        force: s.forcedStyleAndLayoutDuration,
                        ms: s.duration,
                        nom: s.sourceFunctionName,
                        par: s.invoker,
                    })),
                    style: e.styleAndLayoutStart,
                });
        });
        longues.observe({ type: 'long-animation-frame' });
        Object.assign(globalThis, {
            __f6descente: Object.assign(suivi, {
                arreter() {
                    suivi.fini = true;
                    guet.disconnect();
                    longues.disconnect();
                },
            }),
        });
        const tour = (t: number) => {
            suivi.images.push(t);
            suivi.lieux.push(suivi.boite.scrollTop);
            if (!suivi.fini) requestAnimationFrame(tour);
        };
        requestAnimationFrame(tour);
    }, marque);
    await page.mouse.move(632, 400);
    const envois: Promise<void>[] = [];
    for (let cran = 0; cran < CRANS; cran++) {
        envois.push(page.mouse.wheel(0, sens * 100));
        await pause(25);
    }
    await Promise.all(envois);
    await pause(900);
    return page.evaluate((): Suivi => {
        const s = (
            globalThis as unknown as {
                __f6descente: Suivi & {
                    arreter(): void;
                    boite: Element;
                    depart: number;
                };
            }
        ).__f6descente;
        s.arreter();
        return {
            ajouts: s.ajouts,
            cartes: document.querySelectorAll('mat-card').length,
            images: s.images,
            lieux: s.lieux,
            longues: s.longues,
            marque: s.marque,
            px: Math.abs(s.boite.scrollTop - s.depart),
        };
    });
}

/** One wheel, the processor's profile and Chrome's trace around it. */
async function mesurer(
    cdp: CDPSession,
    geste: () => Promise<Suivi>
): Promise<{ profil: unknown; suivi: Suivi; trace: TraceEvent[] }> {
    const trace: TraceEvent[] = [];
    const noter = ({ value }: { value: unknown[] }) => {
        for (const e of value) trace.push(e as TraceEvent);
    };
    cdp.on('Tracing.dataCollected', noter);
    await cdp.send('Tracing.start', {
        traceConfig: {
            includedCategories: [
                'blink.user_timing',
                'devtools.timeline',
                'disabled-by-default-devtools.timeline',
                'disabled-by-default-devtools.timeline.stack',
                'toplevel',
            ],
            recordMode: 'recordAsMuchAsPossible',
        },
        transferMode: 'ReportEvents',
    });
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
    await cdp.send('Profiler.start');
    const suivi = await geste();
    const { profile } = await cdp.send('Profiler.stop');
    const fini = new Promise<void>((done) =>
        cdp.once('Tracing.tracingComplete', () => done())
    );
    await cdp.send('Tracing.end');
    await fini;
    cdp.off('Tracing.dataCollected', noter);
    return { profil: profile, suivi, trace };
}

/** Every picture over 50 ms: when, where, the cards born in it, who ran. */
function direLongues(suivi: Suivi): string[] {
    const { ajouts, images, lieux, longues, marque } = suivi;
    const ecarts = images.slice(1).map((t, n) => t - images[n]);
    const normale = milieu(ecarts);
    const perdu = ecarts.reduce((s, e) => s + Math.max(0, e - normale), 0);
    return [
        `${suivi.px} px, ${suivi.cartes} cartes à la fin, ${ajouts.reduce((s, [, n]) => s + n, 0)} nées en ${ajouts.length} fois ; ${ecarts.length} images, perdu ${((perdu * 1000) / suivi.px).toFixed(0)} pour 1 000 px, la plus longue ${Math.max(...ecarts).toFixed(0)}`,
        ...longues.map((une) => {
            const fin = une.debut + une.duree;
            const nees = ajouts
                .filter(([t]) => t >= une.debut && t <= fin)
                .reduce((s, [, n]) => s + n, 0);
            const at = images.findIndex((t) => t >= une.debut);
            const scripts = [...une.scripts]
                .sort((a, b) => b.ms - a.ms)
                .slice(0, 4)
                .map(
                    (s) =>
                        `${s.ms.toFixed(0)} ${s.par || '?'} ${s.nom} (mise en page forcée ${s.force.toFixed(0)})`
                )
                .join(' | ');
            return `  +${(une.debut - marque).toFixed(0)} ms, à ${lieux[at] ?? '?'} px : ${une.duree.toFixed(0)} ms, dont ${une.rendu ? (une.rendu - une.debut).toFixed(0) : '?'} avant le rendu et ${une.style ? (fin - une.style).toFixed(0) : '?'} de styles, mise en page et peinture ; ${nees} cartes nées ; ${scripts}`;
        }),
    ];
}

test('@electron @xtream the first wheel down Films: what the app does during its longest picture', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(19 * 60_000);
    const depuis = Date.now();
    const secondes = () => Math.round((Date.now() - depuis) / 1000);
    const web = join(workspaceRoot, 'dist/apps/web');
    const lecteur = require(
        join(workspaceRoot, 'tools/aurora-speed-ab/ab-profil.cjs')
    ) as Lecteur;
    let etape = 'the build';
    const lignes: string[] = [];
    const lus = new Map<string, unknown[]>();
    try {
        await resetMockServers(request, ['xtream']);
        execFileSync(
            'pnpm nx run web:build:production --excludeTaskDependencies --output-style=static --sourceMap=true',
            [],
            { cwd: workspaceRoot, shell: true, stdio: 'inherit' }
        );
        const origine = lecteur.origines(web);
        lignes.push(`la page bâtie en ${secondes()} s`);

        etape = 'the account';
        const premiere = await launchElectronApp(dataDir, { args: CARD });
        try {
            await addXtreamPortal(premiere.mainWindow, {
                password: 'large',
                username: 'large',
            });
            await waitForXtreamWorkspaceReady(premiere.mainWindow);
            const compte = xtreamPlaylistIdFromUrl(premiere.mainWindow.url());
            if (!compte)
                throw new Error(`no account: ${premiere.mainWindow.url()}`);
            await waitForXtreamImportCompleted(
                premiere.mainWindow,
                compte,
                240_000
            );
            lignes.push(`le compte chargé à ${secondes()} s`);
        } finally {
            await closeElectronAppAndConfirmExit(premiere);
        }

        let plusLong = 0;
        for (let tour = 1; tour <= TOURS; tour++) {
            const debut = Date.now();
            if (debut - depuis + plusLong > DERNIER_TOUR_MS) break;
            etape = `launch ${tour}`;
            const app = await launchElectronApp(dataDir, { args: CARD });
            try {
                const page = app.mainWindow;
                await servirDesJpeg(page);
                await page.setViewportSize({ height: 681, width: 1264 });
                await page.emulateMedia({ reducedMotion: 'no-preference' });
                // The start over, its work at rest too.
                await pause(12_000);
                await page.locator(ONGLET).click();
                await expect(page.locator(AFFICHE).first()).toBeVisible({
                    timeout: 30_000,
                });
                await pause(4000);
                const cdp = await app.electronApp.context().newCDPSession(page);
                for (const geste of ['bas', 'encore', 'haut'] as const) {
                    etape = `launch ${tour}, ${geste}`;
                    const { profil, suivi, trace } = await mesurer(cdp, () =>
                        rouler(page, lecteur.MARQUE, geste === 'haut' ? -1 : 1)
                    );
                    lignes.push(
                        `${geste}, lancement ${tour} : ${direLongues(suivi)[0]}`,
                        ...direLongues(suivi).slice(1)
                    );
                    const pire = [...suivi.longues].sort(
                        (a, b) => b.duree - a.duree
                    )[0];
                    const marque = trace.find(
                        ({ name }) => name === lecteur.MARQUE
                    );
                    if (pire && marque && geste !== 'haut') {
                        // The reader cuts from its mark: put where that picture starts.
                        const la = {
                            ...marque,
                            ts:
                                marque.ts + (pire.debut - suivi.marque) * 1000,
                        };
                        const cle = `${geste}, l'image la plus longue, tour 1`;
                        lus.set(cle, [
                            ...(lus.get(cle) ?? []),
                            lecteur.resumer({
                                apresImage: null,
                                complet: null,
                                contenu: Math.round(pire.duree * 10) / 10,
                                origine,
                                profil,
                                trace: [
                                    la,
                                    ...trace.filter(
                                        ({ name }) => name !== lecteur.MARQUE
                                    ),
                                ],
                            }),
                        ]);
                    }
                    await page.mouse.move(1, 1);
                    await pause(1500);
                }
            } finally {
                await closeElectronAppAndConfirmExit(app);
            }
            plusLong = Math.max(plusLong, Date.now() - debut);
        }
    } catch (error) {
        annoncer(
            'PROFIL films-descente 1 panne',
            `${etape}, ${secondes()} s : ${((error as Error).stack ?? String(error)).slice(0, 2500)}`
        );
        throw error;
    } finally {
        const texte = [
            ...lignes,
            ...[...lus].map(([titre, passages]) =>
                lecteur.dire(titre, passages)
            ),
        ].join('\n');
        const serre = gzipSync(texte, { level: 9 }).toString('base64');
        const parts = Math.ceil(serre.length / 3800);
        for (let i = 0; i < Math.min(parts, 8); i++)
            annoncer(
                `PROFIL films-descente 1 ${i + 1}/${parts}`,
                serre.slice(i * 3800, (i + 1) * 3800)
            );
    }
    expect(lus.size).toBeGreaterThan(0);
});
