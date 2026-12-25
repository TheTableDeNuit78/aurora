// THROWAWAY (window 6, 25 Dec 2026), never on master: a measure. Down Films
// without a rest, do the cards gone past cost less once they are skipped as
// the wheel turns? The same app, with and without, launch after launch.
import type { CDPSession, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronAppAndConfirmExit,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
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
type Facon = 'avant' | 'apres';
/** In turns; the last two with Chrome's trace, which slows both. */
const LANCEMENTS: readonly (readonly [Facon, boolean])[] = [
    ['avant', false],
    ['apres', false],
    ['apres', false],
    ['avant', false],
    ['avant', false],
    ['apres', false],
    ['apres', false],
    ['avant', false],
    ['avant', true],
    ['apres', true],
];
const DERNIER_TOUR_MS = 15 * 60_000;
const TRAVAUX = [
    'Layerize',
    'Paint',
    'PrePaint',
    'Layout',
    'UpdateLayoutTree',
    'Commit',
    'FunctionCall',
    'HitTest',
];

interface Suivi {
    readonly px: number;
    readonly images: readonly number[];
    readonly lieux: readonly number[];
    readonly nees: number;
    readonly longues: readonly (readonly [number, number])[];
}
interface Lu {
    readonly perdu: number;
    readonly longue: number;
    readonly travail: number;
    readonly styles: number;
    readonly page: number;
    readonly code: number;
    readonly peintes: number;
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
                const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${large}" height="${haut}"><rect width="100%" height="100%" fill="hsl(${teinte},60%,45%)"/><circle cx="50%" cy="40%" r="28%" fill="hsl(${(teinte + 180) % 360},70%,60%)"/></svg>`;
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

/** The scroller under the mouse, kept for the whole launch. */
async function trouverLaBoite(page: Page): Promise<void> {
    await page.evaluate(() => {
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
        Object.assign(globalThis, { __f6boite: boite });
    });
}

const lireTravail = async (cdp: CDPSession) => {
    const { metrics } = await cdp.send('Performance.getMetrics');
    const de = (nom: string) =>
        (metrics.find(({ name }) => name === nom)?.value ?? 0) * 1000;
    return {
        code: de('ScriptDuration'),
        page: de('LayoutDuration'),
        styles: de('RecalcStyleDuration'),
        travail: de('TaskDuration'),
    };
};

/** The wheel, by real mouse events, while the page notes its pictures. */
async function rouler(
    page: Page,
    cdp: CDPSession,
    sens: 1 | -1
): Promise<{ lu: Lu; dit: string }> {
    await page.evaluate(() => {
        const boite = (globalThis as unknown as { __f6boite: Element })
            .__f6boite;
        const suivi = {
            depart: boite.scrollTop,
            fini: false,
            images: [] as number[],
            lieux: [] as number[],
            longues: [] as [number, number][],
            nees: 0,
        };
        const guet = new MutationObserver((liste) => {
            for (const { addedNodes } of liste)
                for (const un of Array.from(addedNodes))
                    if (un instanceof Element && un.matches('mat-card'))
                        suivi.nees++;
        });
        guet.observe(boite, { childList: true, subtree: true });
        const longues = new PerformanceObserver((liste) => {
            for (const { startTime, duration } of liste.getEntries())
                suivi.longues.push([startTime, duration]);
        });
        longues.observe({ type: 'long-animation-frame' });
        const tour = (t: number) => {
            suivi.images.push(t);
            suivi.lieux.push(boite.scrollTop);
            if (!suivi.fini) requestAnimationFrame(tour);
        };
        requestAnimationFrame(tour);
        Object.assign(globalThis, {
            __f6suivi: Object.assign(suivi, {
                arreter() {
                    suivi.fini = true;
                    guet.disconnect();
                    longues.disconnect();
                },
            }),
        });
    });
    await page.mouse.move(632, 400);
    const avant = await lireTravail(cdp);
    const envois: Promise<void>[] = [];
    for (let cran = 0; cran < CRANS; cran++) {
        envois.push(page.mouse.wheel(0, sens * 100));
        await pause(25);
    }
    await Promise.all(envois);
    // Before the list rests: the cards painted wherever they are.
    const peintes = await page.evaluate(
        () =>
            document.querySelectorAll('mat-card:not(.grid-card--measured)')
                .length
    );
    await pause(900);
    const apres = await lireTravail(cdp);
    const suivi = await page.evaluate((): Suivi => {
        const { __f6suivi: s, __f6boite: boite } = globalThis as unknown as {
            __f6boite: Element;
            __f6suivi: Suivi & { arreter(): void; depart: number };
        };
        s.arreter();
        return {
            images: s.images,
            lieux: s.lieux,
            longues: s.longues,
            nees: s.nees,
            px: Math.abs(boite.scrollTop - s.depart),
        };
    });
    const { images, lieux, longues, nees, px } = suivi;
    const ecarts = images.slice(1).map((t, n) => t - images[n]);
    const normale = milieu(ecarts);
    const mille = (ms: number) => (ms * 1000) / Math.max(1, px);
    const lu: Lu = {
        code: mille(apres.code - avant.code),
        longue: Math.max(...ecarts),
        page: mille(apres.page - avant.page),
        peintes,
        perdu: mille(ecarts.reduce((s, e) => s + Math.max(0, e - normale), 0)),
        styles: mille(apres.styles - avant.styles),
        travail: mille(apres.travail - avant.travail),
    };
    const lentes = longues
        .map(
            ([t, ms]) =>
                `${ms.toFixed(0)} à ${lieux[images.findIndex((i) => i >= t)] ?? 'la fin'}`
        )
        .join(', ');
    const dit = `${px} px, ${nees} nées, ${peintes} toujours peintes ; perdu ${lu.perdu.toFixed(0)}, la plus longue ${lu.longue.toFixed(0)}, travail ${lu.travail.toFixed(0)} (styles ${lu.styles.toFixed(0)}, mise en page ${lu.page.toFixed(0)}, code ${lu.code.toFixed(0)}) ; plus de 50 ms : ${lentes || 'aucune'}`;
    return { dit, lu };
}

/** Where the titles stand at three offsets: the same with and without. */
const lirePlaces = (page: Page): Promise<string[]> =>
    page.evaluate(async () => {
        const boite = (globalThis as unknown as { __f6boite: Element })
            .__f6boite;
        const dits: string[] = [];
        for (const y of [2000, 7000, 12_000]) {
            boite.scrollTop = y;
            await new Promise((done) => setTimeout(done, 700));
            const vues = Array.from(document.querySelectorAll('mat-card'))
                .map((carte) => ({
                    haut: Math.round(carte.getBoundingClientRect().top),
                    nom: carte.getAttribute('aria-label'),
                }))
                .filter(({ haut }) => haut > -200 && haut < innerHeight)
                .map(({ haut, nom }) => `${nom}@${haut}`);
            dits.push(
                `${boite.scrollTop}/${boite.scrollHeight} ${vues.join(' ')}`
            );
        }
        return dits;
    });

/** Chrome's own times for one wheel, by kind of work, in ms. */
async function tracer(
    cdp: CDPSession,
    geste: () => Promise<{ lu: Lu; dit: string }>
): Promise<{ dit: string; temps: string }> {
    const sommes = new Map<string, [number, number]>();
    const noter = ({ value }: { value: unknown[] }) => {
        for (const e of value as { name: string; dur?: number }[]) {
            if (!TRAVAUX.includes(e.name) || !e.dur) continue;
            const [ms, fois] = sommes.get(e.name) ?? [0, 0];
            sommes.set(e.name, [ms + e.dur / 1000, fois + 1]);
        }
    };
    cdp.on('Tracing.dataCollected', noter);
    await cdp.send('Tracing.start', {
        traceConfig: {
            includedCategories: ['devtools.timeline'],
            recordMode: 'recordAsMuchAsPossible',
        },
        transferMode: 'ReportEvents',
    });
    const { dit } = await geste();
    const fini = new Promise<void>((done) =>
        cdp.once('Tracing.tracingComplete', () => done())
    );
    await cdp.send('Tracing.end');
    await fini;
    cdp.off('Tracing.dataCollected', noter);
    const temps = [...sommes]
        .sort(([, a], [, b]) => b[0] - a[0])
        .map(([nom, [ms, fois]]) => `${nom} ${ms.toFixed(0)} (${fois} fois)`)
        .join(' ; ');
    return { dit, temps };
}

test('@electron @xtream down Films without a rest: the cards gone past, skipped or not', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(19 * 60_000);
    const depuis = Date.now();
    const secondes = () => Math.round((Date.now() - depuis) / 1000);
    let etape = 'the account';
    const lignes: string[] = [];
    const lus = new Map<string, Lu[]>();
    let places: string[] | null = null;
    try {
        await resetMockServers(request, ['xtream']);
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
        } finally {
            await closeElectronAppAndConfirmExit(premiere);
        }

        let plusLong = 0;
        for (const [n, [facon, trace]] of LANCEMENTS.entries()) {
            const debut = Date.now();
            if (debut - depuis + plusLong > DERNIER_TOUR_MS) break;
            etape = `launch ${n + 1}`;
            const app = await launchElectronApp(dataDir, { args: CARD });
            try {
                const page = app.mainWindow;
                await servirDesJpeg(page);
                await page.setViewportSize({ height: 681, width: 1264 });
                await page.emulateMedia({ reducedMotion: 'no-preference' });
                await page.evaluate(
                    (f) => localStorage.setItem('f6-de-cote', f),
                    facon
                );
                // The start over, its work at rest too.
                await pause(12_000);
                await page.locator(ONGLET).click();
                await expect(page.locator(AFFICHE).first()).toBeVisible({
                    timeout: 30_000,
                });
                await pause(4000);
                await trouverLaBoite(page);
                const cdp = await app.electronApp.context().newCDPSession(page);
                await cdp.send('Performance.enable');
                for (const geste of ['bas', 'encore', 'haut'] as const) {
                    etape = `launch ${n + 1}, ${facon}, ${geste}`;
                    const roule = () =>
                        rouler(page, cdp, geste === 'haut' ? -1 : 1);
                    if (trace) {
                        const { dit, temps } = await tracer(cdp, roule);
                        lignes.push(
                            `TRACE ${geste}, ${facon} : ${dit}`,
                            `  ${temps}`
                        );
                    } else {
                        const { dit, lu } = await roule();
                        lignes.push(`${geste}, ${facon}, ${n + 1} : ${dit}`);
                        const cle = `${geste}, ${facon}`;
                        lus.set(cle, [...(lus.get(cle) ?? []), lu]);
                    }
                    await page.mouse.move(1, 1);
                    await pause(1500);
                }
                const ici = await lirePlaces(page);
                places ??= ici;
                const autre = ici.findIndex((d, at) => d !== places?.[at]);
                lignes.push(
                    autre < 0
                        ? `places, ${facon}, ${n + 1} : les mêmes`
                        : `places, ${facon}, ${n + 1} : AUTRES, ${ici[autre].slice(0, 160)} CONTRE ${places[autre].slice(0, 160)}`
                );
            } finally {
                await closeElectronAppAndConfirmExit(app);
            }
            plusLong = Math.max(plusLong, Date.now() - debut);
        }
        lignes.push(`fini à ${secondes()} s`);
    } catch (error) {
        annoncer(
            'DE COTE panne',
            `${etape}, ${secondes()} s : ${((error as Error).stack ?? String(error)).slice(0, 2500)}`
        );
        throw error;
    } finally {
        const moyens = [...lus].sort().map(([cle, l]) => {
            const de = (quoi: keyof Lu) => {
                const t = l.map((un) => un[quoi]).sort((a, b) => a - b);
                return `${milieu(t).toFixed(0)} (${t[0].toFixed(0)}-${t[t.length - 1].toFixed(0)})`;
            };
            return `MILIEU ${cle}, ${l.length} passages : perdu ${de('perdu')}, la plus longue ${de('longue')}, travail ${de('travail')}, styles ${de('styles')}, mise en page ${de('page')}, code ${de('code')}, peintes ${de('peintes')}`;
        });
        let bloc = '';
        let n = 1;
        for (const ligne of [...moyens, ...lignes]) {
            if (bloc.length + ligne.length > 2900) {
                annoncer(`DE COTE ${n++}`, bloc);
                bloc = '';
            }
            bloc += `${ligne}\n`;
        }
        annoncer(`DE COTE ${n}`, bloc);
    }
    expect(lus.size).toBe(6);
});
