// THROWAWAY (window 6, after window 8's, 25 Dec 2026), never on master. The first wheel down a
// screen after a launch loses pictures; the second loses almost none. Does the
// graphics card prepare its drawing programs meanwhile, how many, and who asks
// for them? Each way on a freshly opened app: a program is prepared once.
import type { APIRequestContext, CDPSession, Page } from '@playwright/test';
import sharp = require('sharp');
import {
    addXtreamPortal,
    closeElectronAppAndConfirmExit,
    expect,
    type LaunchedElectronApp,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { ecrire, milieu, pause } from './f8-mesures.support';

/** No graphics card at GitHub's: Windows' software one, behind the same ANGLE (window 4's bench). */
const CARD = [
    '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization',
    '--use-angle=d3d11-warp',
];
const CATEGORIES = [
    'devtools.timeline',
    'toplevel',
    'blink.user_timing',
    'cc',
    'gpu',
    'viz',
    'disabled-by-default-skia.gpu',
    'disabled-by-default-skia.shaders',
];
const TOURS = 5;
const ZERO = 'f6-zero';

interface TraceEvent {
    readonly name: string;
    readonly ph: string;
    readonly pid: number;
    readonly tid: number;
    readonly ts: number;
    readonly dur?: number;
    readonly args?: Readonly<Record<string, unknown>>;
}

export interface Ecran {
    readonly nom: string;
    /** What opens it, nothing when the app starts on it. */
    readonly ouvrir?: string;
    /** What must be seen before the wheel. */
    readonly jusqua: string;
    /** A card of it, the one the mouse goes over beforehand. */
    readonly carte: string;
    /** Notches of 100 px: down, then down again after the way back. */
    readonly crans: readonly [number, number];
}

type Mode = 'sans' | 'cachee' | 'dessinee' | 'defilee';

interface Facon {
    /** What the app does at rest after its start (grid-rehearsal.ts, this patch's). */
    readonly mode: Mode;
    readonly avant?: (page: Page) => Promise<void>;
    readonly css?: string;
}

const dehors = async (page: Page) => {
    await page.mouse.move(1, 1);
    await pause(700);
};

const FACONS: Readonly<Record<string, Facon>> = {
    base: { mode: 'sans' },
    'grille cachée': { mode: 'cachee' },
    dessinée: { mode: 'dessinee' },
    'et défilée': { mode: 'defilee' },
    // The posters' own fade (190 of them in one wheel down on Hugo's PC): its share.
    'sans fondu': {
        mode: 'sans',
        css: 'app-grid-list .stream-icon, app-grid-list .grid-poster-initials { transition: none !important; }',
    },
    'trois crans': {
        mode: 'sans',
        avant: async (page) => {
            await page.mouse.move(632, 400);
            for (const sens of [1, 1, 1, -1, -1, -1]) {
                await page.mouse.wheel(0, sens * 100);
                await pause(250);
            }
            await dehors(page);
        },
    },
};

interface Repos {
    readonly done: number;
    readonly gap: number;
    readonly mode: string;
    readonly ms: number;
}

/** The next start's mode, on the disk before this app closes. */
async function choisir(
    { electronApp, mainWindow }: LaunchedElectronApp,
    mode: Mode
): Promise<void> {
    await mainWindow.evaluate(
        (dit) => localStorage.setItem('f6-carte', dit),
        mode
    );
    await electronApp.evaluate(({ session }) =>
        session.defaultSession.flushStorageData()
    );
    await pause(400);
}

const affiches = new Map<string, Buffer>();
/** Real posters' own kind: JPEG, 4:2:0, one in eight 4:4:4 (a PNG never asks the card for the drawing of a JPEG's planes). */
async function servirDesJpeg(page: Page): Promise<void> {
    await page.route(
        (url) => url.hostname === 'picsum.photos',
        async (route) => {
            const match = new URL(route.request().url()).pathname.match(
                /\/seed\/([^/]+)\/(\d+)\/(\d+)/
            );
            if (!match) return route.fulfill({ body: '', status: 404 });
            const [cle, graine, large, haut] = match;
            let body = affiches.get(cle);
            if (!body) {
                let n = 0;
                for (const c of graine) n = (n * 31 + c.charCodeAt(0)) >>> 0;
                const teinte = n % 360;
                const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${large}" height="${haut}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${teinte},60%,45%)"/><stop offset="1" stop-color="hsl(${(teinte + 90) % 360},55%,25%)"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${n % Number(large)}" cy="40%" r="28%" fill="hsl(${(teinte + 180) % 360},70%,60%)"/></svg>`;
                body = await sharp(Buffer.from(svg))
                    .jpeg({
                        chromaSubsampling: n % 8 ? '4:2:0' : '4:4:4',
                        quality: 82,
                    })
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

interface Roule {
    readonly zero: number;
    readonly images: number[];
    readonly px: number;
    readonly plus?: Record<string, number>;
}

async function rouler(page: Page, crans: number, sens: 1 | -1) {
    await page.evaluate((zero) => {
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
            boite,
            depart: boite.scrollTop,
            zero: performance.mark(zero).startTime,
            images: [] as number[],
            fini: false,
        };
        Object.assign(globalThis, { __f8carte: suivi });
        const tour = (t: number) => {
            suivi.images.push(t);
            if (!suivi.fini) requestAnimationFrame(tour);
        };
        requestAnimationFrame(tour);
    }, ZERO);
    await page.mouse.move(632, 400);
    const envois: Promise<void>[] = [];
    for (let cran = 0; cran < crans; cran++) {
        envois.push(page.mouse.wheel(0, sens * 100));
        await pause(25);
    }
    await Promise.all(envois);
    await pause(900);
    return page.evaluate((): Roule => {
        const { __f8carte: s } = globalThis as unknown as {
            __f8carte: {
                boite: Element;
                depart: number;
                zero: number;
                images: number[];
                fini: boolean;
            };
        };
        s.fini = true;
        return {
            zero: s.zero,
            images: s.images,
            px: Math.abs(s.boite.scrollTop - s.depart),
        };
    });
}

async function ouvrir(page: Page, { carte, ouvrir: onglet }: Ecran) {
    if (!onglet) throw new Error('nothing to open');
    const cadre = await page.locator(onglet).boundingBox();
    if (!cadre) throw new Error('no tab: ' + onglet);
    await page.evaluate(
        ([zero, cherche]) => {
            const suivi = {
                clic: 0,
                fini: false,
                images: [] as number[],
                vue: 0,
                zero: performance.mark(zero).startTime,
            };
            Object.assign(globalThis, { __f6ouvre: suivi });
            addEventListener('click', (e) => (suivi.clic ||= e.timeStamp), {
                capture: true,
                once: true,
            });
            const tour = (t: number) => {
                suivi.images.push(t);
                if (!suivi.vue && document.querySelector(cherche))
                    suivi.vue = t;
                if (!suivi.fini) requestAnimationFrame(tour);
            };
            requestAnimationFrame(tour);
        },
        [ZERO, carte]
    );
    await page.mouse.click(
        cadre.x + cadre.width / 2,
        cadre.y + cadre.height / 2
    );
    await pause(3000);
    return page.evaluate((): Roule => {
        const { __f6ouvre: s } = globalThis as unknown as {
            __f6ouvre: {
                clic: number;
                fini: boolean;
                images: number[];
                vue: number;
                zero: number;
            };
        };
        s.fini = true;
        const apres = s.images.find((t) => t > s.vue) ?? NaN;
        return {
            images: s.images,
            plus: {
                'la grille là, après le clic': s.vue - s.clic,
                'et l’image d’après': apres - s.clic,
            },
            px: 1000,
            zero: s.zero,
        };
    });
}

/** What one gesture cost, and what the card prepared meanwhile. */
interface Lu {
    readonly chiffres: Record<string, number>;
    readonly taches: string[];
}

function lire(
    events: readonly TraceEvent[],
    { images, plus, px, zero }: Roule
): Lu {
    const mark = events.find(({ name, ph }) => name === ZERO && ph !== 'E');
    if (!mark) throw new Error('no mark in the trace');
    const at = (ts: number) => (ts - mark.ts) / 1000;
    const threads = new Map<string, string>();
    for (const { args, name, pid, tid } of events)
        if (name === 'thread_name')
            threads.set(`${pid}/${tid}`, String(args?.['name']));
    const carte = [...threads].find(([, nom]) => nom === 'CrGpuMain')?.[0];
    if (!carte) throw new Error('no card thread in the trace');
    const own = events
        .filter(({ ph, pid, tid }) => ph === 'X' && `${pid}/${tid}` === carte)
        .sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0));
    const tasks: { de: number; a: number; dedans: TraceEvent[] }[] = [];
    for (const event of own) {
        const last = tasks.at(-1);
        const de = at(event.ts);
        if (last && de < last.a) last.dedans.push(event);
        else
            tasks.push({
                de,
                a: de + (event.dur ?? 0) / 1000,
                dedans: [event],
            });
    }
    const prepare = tasks.filter(({ a, dedans }) =>
        a >= 0 ? dedans.some(({ name }) => name === 'cache_miss') : false
    );
    const compter = (nom: string) =>
        prepare.flatMap(({ dedans }) =>
            dedans.filter(({ name }) => name === nom)
        );
    const somme = (liste: readonly TraceEvent[]) =>
        liste.reduce((s, { dur }) => s + (dur ?? 0), 0) / 1000;

    // The pictures of the page: what each took past the usual, and whether the
    // card prepared something in that time.
    const ecarts = images.slice(1).map((image, n) => ({
        de: images[n] - zero,
        a: image - zero,
        ms: image - images[n],
    }));
    const normale = milieu(ecarts.map(({ ms }) => ms));
    let perdu = 0;
    let pendant = 0;
    for (const { a, de, ms } of ecarts) {
        const trop = Math.max(0, ms - normale);
        perdu += trop;
        // A page waits for the card up to two pictures after it: 34 ms.
        if (prepare.some((t) => t.de < a && t.a > de - 34)) pendant += trop;
    }
    const mille = px / 1000 || NaN;
    return {
        chiffres: {
            programmes: compter('cache_miss').length,
            'ms à les préparer': somme(compter('shader_compile')),
            'plus longue tâche de la carte': Math.max(
                0,
                ...tasks.map(({ a, de }) => a - de)
            ),
            'perdu pour 1 000 px': perdu / mille,
            'dont pendant': pendant / mille,
            'plus longue image': Math.max(...ecarts.map(({ ms }) => ms)),
            'une image': normale,
            px,
            ...plus,
        },
        taches: prepare.map(({ a, de, dedans }) => {
            const vus = new Map<string, number>();
            for (const { args, name } of dedans) {
                if (
                    !/^Surface(Draw|Fill)Context::|GaussianBlur|^Device::draw|^skgpu.*::draw/.test(
                        name
                    )
                )
                    continue;
                const dit = /GaussianBlur/.test(name)
                    ? `flou ${Number(args?.['sigmaX']).toFixed(1)}`
                    : name.replace(/^Surface(Draw|Fill)Context::/, '');
                if (
                    !/^(skgpu|addDrawOp|clear|drawShape|internalDrawPath|drawFilledQuad)/.test(
                        dit
                    )
                )
                    vus.set(dit, (vus.get(dit) ?? 0) + 1);
            }
            const ou = dedans.some(({ name }) => /SkiaOutputSurface/.test(name))
                ? 'écran'
                : 'page';
            const combien = dedans.filter(
                ({ name }) => name === 'cache_miss'
            ).length;
            return `${de.toFixed(0)} +${(a - de).toFixed(0)} ${combien} prog. ${ou} : ${[...vus].map(([nom, n]) => `${nom} ${n}`).join(', ')}`;
        }),
    };
}

async function mesurer(
    cdp: CDPSession,
    page: Page,
    geste: () => Promise<Roule>
): Promise<Lu> {
    const events: TraceEvent[] = [];
    const noter = ({ value }: { value: unknown[] }) => {
        for (const e of value) events.push(e as TraceEvent);
    };
    cdp.on('Tracing.dataCollected', noter);
    await cdp.send('Tracing.start', {
        transferMode: 'ReportEvents',
        traceConfig: {
            recordMode: 'recordAsMuchAsPossible',
            includedCategories: CATEGORIES,
        },
    });
    const roule = await geste();
    const fini = new Promise<void>((ok) =>
        cdp.once('Tracing.tracingComplete', () => ok())
    );
    await cdp.send('Tracing.end');
    await fini;
    cdp.off('Tracing.dataCollected', noter);
    await dehors(page);
    return lire(events, roule);
}

export async function jouer(
    ecran: Ecran,
    dataDir: string,
    request: APIRequestContext
): Promise<void> {
    test.setTimeout(19 * 60_000);
    const depuis = Date.now();
    await resetMockServers(request, ['xtream']);
    const lignes: string[] = [];
    const premiere = await launchElectronApp(dataDir, { args: CARD });
    await addXtreamPortal(premiere.mainWindow);
    await waitForXtreamWorkspaceReady(premiere.mainWindow);
    const puce = await premiere.electronApp.evaluate(({ app }) =>
        app.getGPUFeatureStatus()
    );
    lignes.push(
        `la carte : ${JSON.stringify(puce).slice(0, 400)}`,
        `${ecran.nom}, l'app relancée à chaque façon`
    );
    const noms = Object.keys(FACONS);
    const ordre = Array.from({ length: TOURS }, (_, tour) =>
        noms.map((_nom, n) => noms[(n + tour) % noms.length])
    );
    const suite = ordre.flat();
    let lance = 0;
    await choisir(premiere, FACONS[suite[0]].mode);
    await closeElectronAppAndConfirmExit(premiere);
    const repos = new Map<string, Repos[]>();
    const gestes = ['bas', 'haut', 'rebas'] as const;
    const releves = new Map<string, Lu[]>();
    // A test is killed at 20 min there: no turn starts that could not end by 17.
    let plusLong = 0;
    let tours = 0;
    for (let tour = 0; tour < TOURS; tour++) {
        const debutDuTour = Date.now();
        if (debutDuTour - depuis + plusLong > 17 * 60_000) break;
        for (const nom of ordre[tour]) {
            const facon = FACONS[nom];
            const app = await launchElectronApp(dataDir, { args: CARD });
            const page = app.mainWindow;
            try {
                await servirDesJpeg(page);
                await page.setViewportSize({ width: 1264, height: 681 });
                await page.emulateMedia({ reducedMotion: 'no-preference' });
                if (facon.css) await page.addStyleTag({ content: facon.css });
                let dit: Repos | undefined;
                await expect
                    .poll(
                        async () =>
                            (dit = await page.evaluate(
                                () =>
                                    (globalThis as { __f6carte?: Repos })
                                        .__f6carte
                            ))?.mode,
                        { timeout: 60_000 }
                    )
                    .toBe(facon.mode);
                if (dit) repos.set(nom, [...(repos.get(nom) ?? []), dit]);
                const cdp = await app.electronApp.context().newCDPSession(page);
                const garder = (geste: string, lu: Lu) => {
                    const cle = geste + ' | ' + nom;
                    releves.set(cle, [...(releves.get(cle) ?? []), lu]);
                };
                garder(
                    'ouvre',
                    await mesurer(cdp, page, () => ouvrir(page, ecran))
                );
                await expect(page.locator(ecran.jusqua).first()).toBeVisible({
                    timeout: 30_000,
                });
                await pause(3000);
                await facon.avant?.(page);
                for (const geste of gestes) {
                    const [bas, rebas] = ecran.crans;
                    garder(
                        geste,
                        await mesurer(cdp, page, () =>
                            rouler(
                                page,
                                geste === 'rebas' ? rebas : bas,
                                geste === 'haut' ? -1 : 1
                            )
                        )
                    );
                }
                const apres = suite[++lance];
                if (apres) await choisir(app, FACONS[apres].mode);
            } finally {
                await closeElectronAppAndConfirmExit(app);
            }
        }
        tours++;
        plusLong = Math.max(plusLong, Date.now() - debutDuTour);
    }
    lignes.push(
        `${tours} tours sur ${TOURS}, ${Math.round(plusLong / 1000)} s le plus long`
    );

    for (const geste of ['ouvre', ...gestes]) {
        lignes.push(`${geste.toUpperCase()} : ${noms.join(' | ')}`);
        const colonnes = noms.map((nom) => releves.get(`${geste} | ${nom}`));
        for (const quoi of Object.keys(colonnes[0]?.[0].chiffres ?? {}))
            lignes.push(
                `${colonnes
                    .map((lus) => {
                        const n = (lus ?? []).map((lu) => lu.chiffres[quoi]);
                        return `${milieu(n).toFixed(1)} (${Math.min(...n).toFixed(0)} à ${Math.max(...n).toFixed(0)})`.padEnd(
                            20
                        );
                    })
                    .join('')} ${quoi}`
            );
    }
    for (const [nom, dits] of repos)
        lignes.push(
            `AU REPOS, ${nom} : ${dits.map(({ done, gap, ms }) => `${done} étapes, ${ms.toFixed(0)} ms, plus long trou ${gap.toFixed(0)}`).join(' ; ')}`
        );
    for (const nom of [
        'base',
        'sans fondu',
        'grille cachée',
        'dessinée',
        'et défilée',
    ])
        lignes.push(
            `QUI LES DEMANDE, la descente, ${nom}, 1er tour :`,
            ...(releves.get(`bas | ${nom}`)?.[0].taches ?? []).map((dit) =>
                dit.slice(0, 420)
            )
        );
    console.log(lignes.join('\n'));
    await ecrire(test.info().outputPath('carte.png'), lignes);
    expect(
        releves.get('bas | base')?.every((lu) => lu.chiffres['px'] > 300)
    ).toBe(true);
}
