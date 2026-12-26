// THROWAWAY (window 8, 26 Dec 2026), never on master. On Hugo's PC one picture
// lasts 158 to 192 ms on the way back up Direct's tiles, with animations only.
// When does it fall, before the list stops or after, and what does the graphics
// card prepare then? One thing left out at a time, on a freshly opened app.
import { mkdirSync } from 'node:fs';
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
import {
    ajouter,
    CARD,
    CATEGORIES,
    court,
    neufs,
    type Programme,
    serrer,
    type TraceEvent,
    ZERO,
} from './f8-formes-affiches.support';
import { ecrire, milieu, pause } from './f8-mesures.support';

interface Facon {
    /** « Reduce motion » asked. */
    readonly calme?: true;
    readonly css?: string;
    /** The first tile rises once at rest, by a hair nobody can see. */
    readonly repos?: true;
}
export const TUILE = 'app-grid-list mat-card.grid-card--tile';
const COURBE = 'cubic-bezier(.2,.7,.3,1)';
// The same two pixels, in the same time, but the tile stays painted with
// its list: nothing of it slides on the graphics card.
// Kept word for word: ../trace/tracer.cjs refuses to start without it.
const PAR_LE_HAUT = `${TUILE}{top:0;transform:none!important;transition:background-color 130ms ${COURBE},top 220ms ${COURBE}!important}
.is-scrolling ${TUILE}{transition:none!important}
${TUILE}:hover:not(:where(.is-scrolling .mat-mdc-card)){top:-2px}`;
const parLeHaut = (courbe: string) =>
    PAR_LE_HAUT.replace(`top 220ms ${COURBE}`, `top 220ms ${courbe}`);
export const FACONS = {
    'comme aujourd’hui': {},
    'sans animations': { calme: true },
    'sans montée': { css: `${TUILE}{transform:none!important}` },
    'montée sans glissement': { css: `${TUILE}{transition:none!important}` },
    'par le haut': { css: parLeHaut(COURBE) },
    // Never a part of a pixel: one, then two, when the curve gets there.
    'par le haut, pas entiers': {
        css: parLeHaut('linear(0,0 7.35%,.5 7.35%,.5 30.2%,1 30.2%,1)'),
    },
    // One suspect left out at a time, for the drawings of « par le haut ».
    'par le haut, points fixes': {
        css: `${parLeHaut(COURBE)}
${TUILE} .channel-tile-live-dot{animation:none!important}`,
    },
    'par le haut, étoile sans fondu': {
        css: `${parLeHaut(COURBE)}
${TUILE} .grid-card-fav{transition:none!important}`,
    },
    'par le haut, pastille sans ombre': {
        css: `${parLeHaut(COURBE)}
${TUILE} .channel-tile-catchup{box-shadow:none!important}`,
    },
    'préparée au repos': { repos: true },
    // The program that Films asked for on its way down (30660573) was the
    // scrollbar's thumb: this list has the same bar.
    'curseur en ombre': {
        css: '::-webkit-scrollbar-thumb{background:none!important;box-shadow:inset 0 0 0 8px var(--app-scroll-thumb,#75757f)!important}',
    },
} satisfies Readonly<Record<string, Facon>>;
export type Nom = keyof typeof FACONS;

const CRANS = 11;

/** Three days of 45-minute programmes for every channel, since yesterday. */
export function guide(chaines: readonly { epg_channel_id: string }[]): string {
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

/** A provider's logos: PNG, a see-through ground. */
export const logos = (page: Page) =>
    page.route(
        (url) => url.hostname === 'picsum.photos',
        async (route) => {
            const [, graine = '', large = '88', haut = '88'] =
                /\/seed\/([^/]+)\/(\d+)\/(\d+)/.exec(route.request().url()) ??
                [];
            let n = 0;
            for (const c of graine) n = (n * 31 + c.charCodeAt(0)) >>> 0;
            await route.fulfill({
                body: await sharp(
                    Buffer.from(
                        `<svg xmlns="http://www.w3.org/2000/svg" width="${Number(large) + 212}" height="${Number(haut) + (n % 2 ? 212 : 92)}"><circle cx="50%" cy="50%" r="40%" fill="hsl(${n % 360},60%,50%)"/><rect x="30%" y="42%" width="40%" height="16%" fill="#fff" fill-opacity=".8"/></svg>`
                    )
                )
                    .png()
                    .toBuffer(),
                contentType: 'image/png',
                status: 200,
            });
        }
    );

export interface Suivi {
    /** The gesture's start, on the wall clock. */
    readonly depart: number;
    /** Each picture, each step of the list, each movement that starts: ms after the start. */
    readonly images: number[];
    readonly pas: number[];
    readonly mouvements: [number, string][];
    /** What the mouse is over once all is still. */
    sous: string;
}

/** In the page: everything is noted until `rendre`. */
export const suivre = (page: Page) =>
    page.evaluate((zero) => {
        const debut = performance.mark(zero).startTime;
        const suivi = {
            arreter: new AbortController(),
            depart: performance.timeOrigin + debut,
            fini: false,
            images: [] as number[],
            mouvements: [] as [number, string][],
            pas: [] as number[],
            sous: '',
        };
        Object.assign(globalThis, { __f8tuiles: suivi });
        const la = () => performance.now() - debut;
        const options = {
            capture: true,
            passive: true,
            signal: suivi.arreter.signal,
        };
        const noter = (cible: EventTarget | null, quoi: string) =>
            suivi.mouvements.push([
                la(),
                `${cible instanceof Element ? `${cible.localName}.${cible.classList[0] ?? ''}` : '?'} ${quoi}`,
            ]);
        document.addEventListener(
            'transitionrun',
            (e) => noter(e.target, e.propertyName),
            options
        );
        document.addEventListener(
            'animationstart',
            (e) => noter(e.target, e.animationName),
            options
        );
        document.addEventListener(
            'scroll',
            () => suivi.pas.push(la()),
            options
        );
        const tour = (t: number) => {
            suivi.images.push(t - debut);
            if (!suivi.fini) requestAnimationFrame(tour);
        };
        requestAnimationFrame(tour);
    }, ZERO);

export const rendre = (page: Page, x: number, y: number) =>
    page.evaluate(
        ([a, b]): Suivi => {
            const { __f8tuiles: s } = globalThis as unknown as {
                __f8tuiles: Suivi & {
                    arreter: AbortController;
                    fini: boolean;
                };
            };
            s.fini = true;
            s.arreter.abort();
            const { depart, images, mouvements, pas } = s;
            const dessous = document.elementFromPoint(a, b);
            return {
                depart,
                images,
                mouvements,
                pas,
                sous: dessous?.closest('mat-card')
                    ? 'une tuile'
                    : `hors des tuiles (${dessous?.localName})`,
            };
        },
        [x, y] as const
    );

/** The middle of the list, as the PC's measure has it. */
const milieuDeLaListe = (page: Page) =>
    page.evaluate((tuile) => {
        let boite: Element | null | undefined =
            document.querySelector(tuile)?.parentElement;
        while (
            boite &&
            !(
                boite.scrollHeight > boite.clientHeight + 4 &&
                /auto|scroll/.test(getComputedStyle(boite).overflowY)
            )
        )
            boite = boite.parentElement;
        if (!boite) throw new Error('nothing scrolls here');
        const r = boite.getBoundingClientRect();
        return [
            r.left + boite.clientLeft + boite.clientWidth / 2,
            r.top + boite.clientHeight / 2,
        ] as const;
    }, TUILE);

export async function rouler(page: Page, sens: 1 | -1): Promise<Suivi> {
    const [x, y] = await milieuDeLaListe(page);
    await suivre(page);
    await page.mouse.move(x, y);
    const envois: Promise<void>[] = [];
    for (let cran = 0; cran < CRANS; cran++) {
        envois.push(page.mouse.wheel(0, sens * 100));
        await pause(25);
    }
    await Promise.all(envois);
    await pause(900);
    return rendre(page, x, y);
}

/** The mouse alone: on a tile, then on the next one, the list still. */
export async function survoler(page: Page): Promise<Suivi> {
    await suivre(page);
    let lu = [0, 0] as const;
    for (const n of [4, 5]) {
        const r = await page.locator(TUILE).nth(n).boundingBox();
        if (!r) throw new Error('no such tile');
        lu = [r.x + r.width / 2, r.y + r.height / 2] as const;
        await page.mouse.move(...lu);
        await pause(700);
    }
    return rendre(page, ...lu);
}

/** A real tile, its real transition: what it asks for is what the mouse would. */
async function souleverAuRepos(page: Page): Promise<void> {
    const premiere = page.locator(TUILE).first();
    for (const place of ['translateY(-0.01px)', '']) {
        await premiere.evaluate((tuile, ou) => {
            (tuile as HTMLElement).style.transform = ou;
        }, place);
        await pause(400);
    }
}

/** A tile risen for good, without its bar, which moves with the time. */
async function photo(page: Page): Promise<Buffer> {
    await ajouter(page, `${TUILE} .channel-tile-bar-fill{visibility:hidden}`);
    const r = await page.locator(TUILE).nth(4).boundingBox();
    if (!r) throw new Error('no such tile');
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
    await pause(900);
    const png = await page.screenshot({
        animations: 'allow',
        clip: {
            height: Math.ceil(r.height) + 16,
            width: Math.ceil(r.width) + 16,
            x: Math.floor(r.x) - 8,
            y: Math.floor(r.y) - 8,
        },
    });
    await page.mouse.move(1, 1);
    return png;
}

export async function memeImage(une: Buffer, autre: Buffer): Promise<string> {
    const [a, b] = await Promise.all(
        [une, autre].map((png) =>
            sharp(png).raw().toBuffer({ resolveWithObject: true })
        )
    );
    if (a.info.width !== b.info.width || a.info.height !== b.info.height)
        return 'pas la même taille';
    let points = 0;
    let ecart = 0;
    for (let i = 0; i < a.data.length; i += a.info.channels) {
        let d = 0;
        for (let c = 0; c < a.info.channels; c++)
            d = Math.max(d, Math.abs(a.data[i + c] - b.data[i + c]));
        if (d) points++;
        ecart = Math.max(ecart, d);
    }
    return points
        ? `${points} points changent, de ${ecart} sur 255 au plus`
        : 'la même au point près';
}

/** What each thread did while one picture lasted. */
function pendant(
    events: readonly TraceEvent[],
    de: number,
    a: number
): string[] {
    const mark = events.find(({ name, ph }) => name === ZERO && ph !== 'E');
    if (!mark) return ['pas de repère dans la trace'];
    const noms = new Map<string, string>();
    for (const { args, name, pid, tid } of events)
        if (name === 'thread_name')
            noms.set(`${pid}/${tid}`, String(args?.['name']));
    const fils = new Map<string, Map<string, number>>();
    for (const { dur, name, ph, pid, tid, ts } of events) {
        if (ph !== 'X' || !dur) continue;
        const debut = (ts - mark.ts) / 1000;
        const dedans = Math.min(a, debut + dur / 1000) - Math.max(de, debut);
        if (dedans < 4) continue;
        const fil = `${noms.get(`${pid}/${tid}`) ?? tid} (${pid})`;
        const vus = fils.get(fil) ?? new Map<string, number>();
        vus.set(name, (vus.get(name) ?? 0) + dedans);
        fils.set(fil, vus);
    }
    return [...fils]
        .map(([fil, vus]) => ({
            fil,
            tries: [...vus].sort(([, x], [, y]) => y - x).slice(0, 6),
        }))
        .sort((x, y) => y.tries[0][1] - x.tries[0][1])
        .slice(0, 5)
        .map(
            ({ fil, tries }) =>
                `    ${fil} : ${tries.map(([nom, ms]) => `${nom} ${ms.toFixed(0)}`).join(', ')}`
        );
}

interface Lu {
    readonly events: readonly TraceEvent[];
    readonly neufs: readonly Programme[];
    readonly suivi: Suivi;
}

export async function mesurer(
    cdp: CDPSession,
    dossier: string,
    vus: Set<string>,
    geste: () => Promise<Suivi>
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
            includedCategories: [...CATEGORIES, 'viz', 'devtools.timeline'],
        },
    });
    const suivi = await geste();
    const fini = new Promise<void>((ok) =>
        cdp.once('Tracing.tracingComplete', () => ok())
    );
    await cdp.send('Tracing.end');
    await fini;
    cdp.off('Tracing.dataCollected', noter);
    return { events, neufs: neufs(dossier, vus), suivi };
}

export async function jouer(
    dataDir: string,
    request: APIRequestContext,
    NOMS: readonly Nom[],
    voulus: number
): Promise<void> {
    test.setTimeout(19 * 60_000);
    const depuis = Date.now();
    await resetMockServers(request, ['xtream']);
    const premiere = await launchElectronApp(dataDir, { args: CARD });
    await addXtreamPortal(premiere.mainWindow);
    await waitForXtreamWorkspaceReady(premiere.mainWindow);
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
    await premiere.mainWindow.evaluate(
        (url) => window.electron.forceFetchEpg(url),
        xmltv.resourceUrl
    );
    await xmltv.close();
    await closeElectronAppAndConfirmExit(premiere);

    const lignes: string[] = [];
    const textes = new Map<string, Programme>();
    /** Of each fragment program, the gesture that first asked for it, turn by turn. */
    const quand = new Map<string, Map<string, string>>();
    const longues = new Map<string, number[]>();
    const photos = new Map<Nom, Buffer>();
    let plusLong = 0;
    let tours = 0;
    for (let tour = 0; tour < voulus; tour++) {
        const debutDuTour = Date.now();
        if (debutDuTour - depuis + plusLong > 17 * 60_000) break;
        for (const nom of NOMS.map((_, n) => NOMS[(n + tour) % NOMS.length])) {
            const facon: Facon = FACONS[nom];
            const dossier = test
                .info()
                .outputPath(`programmes-${tour}-${NOMS.indexOf(nom)}`);
            mkdirSync(dossier, { recursive: true });
            const app = await launchElectronApp(dataDir, {
                args: CARD,
                env: { ANGLE_SHADER_DUMP_PATH: dossier },
            });
            const page = app.mainWindow;
            try {
                await logos(page);
                await page.setViewportSize({ width: 1264, height: 681 });
                await page.emulateMedia({
                    reducedMotion: facon.calme ? 'reduce' : 'no-preference',
                });
                const vus = new Set<string>();
                const note = (geste: string, faits: readonly Programme[]) => {
                    for (const fait of faits) {
                        if (!textes.has(fait.cle)) textes.set(fait.cle, fait);
                        if (fait.sommets) continue;
                        const par = quand.get(fait.cle) ?? new Map();
                        par.set(`${nom}/${tour}`, geste);
                        quand.set(fait.cle, par);
                    }
                };
                await page.locator('[data-test-id="bar-tab-live"]').click();
                await expect(
                    page.locator('app-grid-list .channel-tile-live-dot').first()
                ).toBeVisible({ timeout: 30_000 });
                if (facon.css) await ajouter(page, facon.css);
                await pause(3000);
                if (facon.repos) await souleverAuRepos(page);
                note('o', neufs(dossier, vus));
                const cdp = await app.electronApp.context().newCDPSession(page);
                lignes.push(`== ${nom}, tour ${tour + 1}`);
                for (const [geste, lettre, faire] of [
                    ['bas', 'b', () => rouler(page, 1)],
                    ['haut', 'h', () => rouler(page, -1)],
                    ['rebas', 'r', () => rouler(page, 1)],
                    ['rehaut', 'R', () => rouler(page, -1)],
                    ['souris', 's', () => survoler(page)],
                ] as const) {
                    const lu = await mesurer(cdp, dossier, vus, faire);
                    await page.mouse.move(1, 1);
                    await pause(700);
                    note(lettre, [...neufs(dossier, vus), ...lu.neufs]);
                    const { depart, images, mouvements, pas, sous } = lu.suivi;
                    if (geste !== 'souris')
                        expect(pas.length, 'the list moved').toBeGreaterThan(3);
                    const arret = pas.at(-1) ?? 0;
                    const ecarts = images
                        .slice(1)
                        .map((a, n) => ({ de: images[n], ms: a - images[n] }))
                        .sort((a, b) => b.ms - a.ms);
                    const [pire] = ecarts;
                    const cle = `${geste} | ${nom}`;
                    longues.set(cle, [...(longues.get(cle) ?? []), pire.ms]);
                    const apres = ecarts.filter(({ de }) => de >= arret)[0];
                    const cleApres = `${geste}, après l'arrêt | ${nom}`;
                    longues.set(cleApres, [
                        ...(longues.get(cleApres) ?? []),
                        apres?.ms ?? 0,
                    ]);
                    const bouge = new Map<string, number>();
                    for (const [t, quoi] of mouvements)
                        if (t >= arret)
                            bouge.set(quoi, (bouge.get(quoi) ?? 0) + 1);
                    lignes.push(
                        `${geste} : sous la souris ${sous} ; la plus longue ${pire.ms.toFixed(0)} ms, ${(pire.de - arret).toFixed(0)} ms après l'arrêt ; bouge après l'arrêt : ${[...bouge].map(([quoi, n]) => `${quoi} ${n}`).join(', ') || 'rien'}`,
                        `  programmes : ${
                            lu.neufs
                                .filter(({ sommets }) => !sommets)
                                .map(
                                    ({ cle: c, quand: a }) =>
                                        `${court(c)} à ${(a - depart - arret).toFixed(0)}`
                                )
                                .join(' ; ') || 'aucun'
                        } (ms après l'arrêt)`
                    );
                    if (tour === 0)
                        lignes.push(
                            ...pendant(lu.events, pire.de, pire.de + pire.ms)
                        );
                }
                expect(vus.size, 'ANGLE wrote its programs').toBeGreaterThan(5);
                if (tour === 0) photos.set(nom, await photo(page));
            } finally {
                await closeElectronAppAndConfirmExit(app);
            }
        }
        tours++;
        plusLong = Math.max(plusLong, Date.now() - debutDuTour);
    }
    const tableau = [...quand]
        .map(([cle, par]) => ({
            cle,
            dit: NOMS.map((nom) =>
                Array.from(
                    { length: tours },
                    (_, tour) => par.get(`${nom}/${tour}`) ?? '-'
                ).join('')
            ),
        }))
        .filter(({ dit }) => dit.some((d) => /[bhrRs]/.test(d)));
    const temoin = photos.get('comme aujourd’hui');
    const images: string[] = [];
    for (const [nom, png] of photos)
        if (temoin && png !== temoin)
            images.push(
                `LA TUILE SOULEVÉE, ${nom} contre aujourd'hui : ${await memeImage(temoin, png)}`
            );
    const resume = [
        ...images,
        `LES TUILES DU DIRECT, l'app relancée à chaque façon ; ${tours} tours sur ${voulus}, ${Math.round(plusLong / 1000)} s le plus long`,
        'LA PLUS LONGUE IMAGE (ms de cette machine) :',
        ...[...longues].map(
            ([cle, ms]) =>
                `${cle} : ${milieu(ms).toFixed(0)} (${ms.map((n) => n.toFixed(0)).join(', ')})`
        ),
        `QUI, LE PREMIER, DEMANDE CHAQUE PROGRAMME (o ouvrir, b bas, h haut, r rebas, R rehaut, s la souris, - jamais) : ${NOMS.join(' | ')}`,
        ...tableau.map(({ cle, dit }) => `${court(cle)} ${dit.join(' ')}`),
    ];
    console.log([...resume, ...lignes].join('\n'));
    await ecrire(test.info().outputPath('tuiles.png'), [...resume, ...lignes]);
    const dits = tableau.flatMap(({ cle }) => {
        const un = textes.get(cle);
        return un ? [`### ${court(cle)}\n${serrer(un.texte)}`] : [];
    });
    console.log(dits.join('\n'));
    await ecrire(test.info().outputPath('textes.png'), dits);
}
