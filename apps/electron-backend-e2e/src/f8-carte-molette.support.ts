// THROWAWAY (window 8, 25 Dec 2026), never on master. The first wheel down a
// screen after a launch loses pictures; the second loses almost none. Does the
// graphics card prepare its drawing programs meanwhile, how many, and who asks
// for them? Each way on a freshly opened app: a program is prepared once.
import type { APIRequestContext, CDPSession, Page } from '@playwright/test';
import sharp = require('sharp');
import {
    addXtreamPortal,
    closeElectronAppAndConfirmExit,
    createMutableTextServer,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import { ecrire, milieu, pause } from './f8-mesures.support';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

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
const TOURS = 6;
const ZERO = 'f8-zero';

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
    readonly guide?: boolean;
    /** Rows of its own: titles started, starred and watched. */
    readonly remplir?: boolean;
}

interface Facon {
    readonly css?: (carte: string) => string;
    /** « Reduce motion » asked; a PC like Hugo's moves everything. */
    readonly calme?: boolean;
    readonly avant?: (page: Page, ecran: Ecran) => Promise<void>;
}

const dehors = async (page: Page) => {
    await page.mouse.move(1, 1);
    await pause(700);
};

const FACONS: Readonly<Record<string, Facon>> = {
    base: {},
    'sans survol': {
        css: (carte) => `${carte} { pointer-events: none !important }`,
    },
    'carte survolée': {
        avant: async (page, { carte }) => {
            const cadre = await page.locator(carte).first().boundingBox();
            if (!cadre) throw new Error(`no card: ${carte}`);
            await page.mouse.move(
                cadre.x + cadre.width / 2,
                cadre.y + cadre.height / 2
            );
            await pause(900);
            await dehors(page);
        },
    },
    'trois crans': {
        avant: async (page) => {
            await page.mouse.move(632, 400);
            for (const sens of [1, 1, 1, -1, -1, -1]) {
                await page.mouse.wheel(0, sens * 100);
                await pause(250);
            }
            await dehors(page);
        },
    },
    'vitrine arrêtée': {
        css: () => '.hero, .hero * { animation-play-state: paused !important }',
    },
    calme: { calme: true },
};

/** As a provider's: posters are JPEG photos (4:2:0, a few 4:4:4), logos PNG with a see-through ground. */
const servies = new Map<string, Buffer>();
async function vraiesImages(page: Page): Promise<void> {
    await page.route(
        (url) => url.hostname === 'picsum.photos',
        async (route) => {
            const [, graine, large, haut] =
                /\/seed\/([^/]+)\/(\d+)\/(\d+)/.exec(route.request().url()) ??
                [];
            if (!graine) {
                await route.fulfill({ status: 404, body: '' });
                return;
            }
            const width = Number(large);
            const height = Number(haut);
            const logo = graine.startsWith('live-');
            const cle = `${graine}-${width}x${height}`;
            let body = servies.get(cle);
            if (!body) {
                let hash = 0;
                for (const c of graine)
                    hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
                const teinte = `hsl(${hash % 360}, 60%, 50%)`;
                body = logo
                    ? await sharp(
                          Buffer.from(
                              `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><circle cx="50%" cy="50%" r="40%" fill="${teinte}"/><rect x="30%" y="42%" width="40%" height="16%" fill="#fff" fill-opacity=".8"/></svg>`
                          )
                      )
                          .png()
                          .toBuffer()
                    : await sharp({
                          create: {
                              width,
                              height,
                              channels: 3,
                              background: '#808080',
                              noise: { type: 'gaussian', mean: 128, sigma: 24 },
                          },
                      })
                          .blur(2)
                          .tint(teinte)
                          .jpeg({
                              quality: 85,
                              chromaSubsampling: hash % 6 ? '4:2:0' : '4:4:4',
                          })
                          .toBuffer();
                servies.set(cle, body);
            }
            await route.fulfill({
                body,
                contentType: logo ? 'image/png' : 'image/jpeg',
                status: 200,
            });
        }
    );
}

/** Titles started, starred and watched: the rows of a home page in use. */
async function remplir(page: Page): Promise<string> {
    const id = xtreamPlaylistIdFromUrl(page.url());
    if (!id) throw new Error('no account in the address');
    return page.evaluate(async (compte) => {
        const dit: string[] = [];
        for (const sorte of ['movie', 'series', 'live'] as const) {
            const titres = await window.electron.dbGetContent(compte, sorte);
            for (const [n, titre] of titres.slice(0, 16).entries()) {
                if (n < 8)
                    await window.electron.dbAddFavorite(titre.id, compte);
                else await window.electron.dbAddRecentItem(titre.id, compte);
                if (sorte === 'movie' && n >= 8)
                    await window.electron.dbSavePlaybackPosition(compte, {
                        contentXtreamId: titre.xtream_id,
                        contentType: 'vod',
                        positionSeconds: 600 + n * 300,
                        durationSeconds: 7200,
                    });
            }
            dit.push(`${sorte} ${titres.length}`);
        }
        return dit.join(', ');
    }, id);
}

interface Roule {
    readonly zero: number;
    readonly images: number[];
    readonly px: number;
    readonly mouvements: Record<string, number>;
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
            mouvements: {} as Record<string, number>,
            arreter: new AbortController(),
        };
        Object.assign(globalThis, { __f8carte: suivi });
        const compter = (quoi: string) => {
            suivi.mouvements[quoi] = (suivi.mouvements[quoi] ?? 0) + 1;
        };
        const nom = (cible: EventTarget | null) =>
            cible instanceof Element
                ? (cible.classList[0] ?? cible.localName)
                : '?';
        for (const anime of document.getAnimations())
            if (anime.playState === 'running')
                compter(
                    `déjà : ${nom((anime.effect as KeyframeEffect).target)} ${(anime as CSSAnimation).animationName ?? 'transition'}`
                );
        const options = { capture: true, signal: suivi.arreter.signal };
        document.addEventListener(
            'transitionrun',
            (e) => compter(`${nom(e.target)} ${e.propertyName}`),
            options
        );
        document.addEventListener(
            'animationstart',
            (e) => compter(`${nom(e.target)} ${e.animationName}`),
            options
        );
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
                mouvements: Record<string, number>;
                arreter: AbortController;
            };
        };
        s.fini = true;
        s.arreter.abort();
        return {
            mouvements: s.mouvements,
            zero: s.zero,
            images: s.images,
            px: Math.abs(s.boite.scrollTop - s.depart),
        };
    });
}

/** What one wheel cost, and what the card prepared meanwhile. */
interface Lu {
    readonly chiffres: Record<string, number>;
    readonly taches: string[];
    readonly mouvements: Record<string, number>;
}

function lire(
    events: readonly TraceEvent[],
    { images, mouvements, px, zero }: Roule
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
            mouvements: Object.values(mouvements).reduce((s, n) => s + n, 0),
            px,
        },
        mouvements,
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
    crans: number,
    sens: 1 | -1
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
    const roule = await rouler(page, crans, sens);
    const fini = new Promise<void>((ok) =>
        cdp.once('Tracing.tracingComplete', () => ok())
    );
    await cdp.send('Tracing.end');
    await fini;
    cdp.off('Tracing.dataCollected', noter);
    await dehors(page);
    return lire(events, roule);
}

/** Three days of 45-minute programmes for every channel, since yesterday. */
function guide(chaines: readonly { epg_channel_id: string }[]): string {
    const date = (ms: number) =>
        new Date(ms).toISOString().replace(/\D/g, '').slice(0, 14);
    const pas = 45 * 60_000;
    const debut = Math.floor(Date.now() / pas) * pas - 86_400_000;
    const lignes = ['<?xml version="1.0" encoding="UTF-8"?>', '<tv>'];
    for (const { epg_channel_id: id } of chaines)
        lignes.push(
            `<channel id="${id}"><display-name>${id}</display-name></channel>`
        );
    for (const { epg_channel_id: id } of chaines)
        for (let i = 0; i < 96; i++)
            lignes.push(
                `<programme start="${date(debut + i * pas)} +0000" stop="${date(debut + (i + 1) * pas)} +0000" channel="${id}"><title>Le magazine ${id} numéro ${i}</title></programme>`
            );
    return [...lignes, '</tv>'].join('\n');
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
    if (ecran.guide) {
        const reponse = await request.get(
            `${xtreamMockServer}/player_api.php?username=user1&password=pass1&action=get_live_streams`
        );
        const xmltv = await createMutableTextServer(
            guide((await reponse.json()) as { epg_channel_id: string }[]),
            {
                contentType: 'application/xml; charset=utf-8',
                resourcePath: '/guide.xml',
            }
        );
        const importe = await premiere.mainWindow.evaluate(
            (url) => window.electron.forceFetchEpg(url),
            xmltv.resourceUrl
        );
        lignes.push(`guide : ${JSON.stringify(importe).slice(0, 120)}`);
        await xmltv.close();
    }
    if (ecran.remplir) lignes.push(await remplir(premiere.mainWindow));
    const puce = await premiere.electronApp.evaluate(({ app }) =>
        app.getGPUFeatureStatus()
    );
    lignes.push(
        `la carte : ${JSON.stringify(puce).slice(0, 120)}`,
        `${ecran.nom}, l'app relancée à chaque façon`
    );
    await closeElectronAppAndConfirmExit(premiere);

    const noms = Object.keys(FACONS);
    const gestes = ['bas', 'haut', 'rebas'] as const;
    const releves = new Map<string, Lu[]>();
    // A test is killed at 20 min there: no turn starts that could not end by 17.
    let plusLong = 0;
    let tours = 0;
    for (let tour = 0; tour < TOURS; tour++) {
        const debutDuTour = Date.now();
        if (debutDuTour - depuis + plusLong > 17 * 60_000) break;
        for (const nom of noms.map((_, n) => noms[(n + tour) % noms.length])) {
            const facon = FACONS[nom];
            const app = await launchElectronApp(dataDir, { args: CARD });
            const page = app.mainWindow;
            try {
                await vraiesImages(page);
                await page.setViewportSize({ width: 1264, height: 681 });
                if (facon.calme)
                    await page.emulateMedia({ reducedMotion: 'reduce' });
                if (ecran.ouvrir) await page.locator(ecran.ouvrir).click();
                await expect(page.locator(ecran.jusqua).first()).toBeVisible({
                    timeout: 30_000,
                });
                if (facon.css)
                    await page.addStyleTag({ content: facon.css(ecran.carte) });
                await pause(3000);
                await facon.avant?.(page, ecran);
                const cdp = await app.electronApp.context().newCDPSession(page);
                for (const geste of gestes) {
                    const [bas, rebas] = ecran.crans;
                    const lu = await mesurer(
                        cdp,
                        page,
                        geste === 'rebas' ? rebas : bas,
                        geste === 'haut' ? -1 : 1
                    );
                    const cle = `${geste} | ${nom}`;
                    releves.set(cle, [...(releves.get(cle) ?? []), lu]);
                }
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

    for (const geste of gestes) {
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
    for (const geste of gestes)
        lignes.push(
            `LES MOUVEMENTS, ${geste}, base, 1er tour : ${Object.entries(
                releves.get(`${geste} | base`)?.[0].mouvements ?? {}
            )
                .sort(([, a], [, b]) => b - a)
                .slice(0, 14)
                .map(([quoi, n]) => `${quoi} ${n}`)
                .join(' ; ')}`
        );
    for (const nom of ['base', 'carte survolée', 'sans survol'])
        lignes.push(
            `QUI LES DEMANDE, la descente, ${nom}, 1er tour :`,
            ...(releves.get(`bas | ${nom}`)?.[0].taches ?? []).map((dit) =>
                dit.slice(0, 260)
            )
        );
    console.log(lignes.join('\n'));
    await ecrire(test.info().outputPath('carte.png'), lignes);
    expect(
        releves.get('bas | base')?.every((lu) => lu.chiffres['px'] > 300)
    ).toBe(true);
}
