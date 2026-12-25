// THROWAWAY (window 5, 25 Dec 2026), never on master. The TV guide scrolled far
// at once: when do the rows this PC knows have their programmes, read at once
// against row by row behind the provider's? And does the wheel pay for it?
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

const CARD = [
    '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization',
    '--use-angle=d3d11-warp',
];
const CATEGORIES = ['devtools.timeline', 'toplevel', 'blink.user_timing', 'cc'];
const TOURS = 8;
/** Notches and the time between two, a fast wheel; `jouer` slows it down. */
const RYTHME = { crans: 50, ms: 25 };
const ZERO = 'f8-zero';
const VUE = '.epg-guide__viewport';
/** As it is; the rows filled a few per image; twice as long before it is still; as before. */
const REGLAGES: Record<string, object> = {
    remède: { attente: 100, avant: false, part: 0 },
    'par cinq': { attente: 100, avant: false, part: 5 },
    patient: { attente: 200, avant: false, part: 0 },
    avant: { attente: 100, avant: true, part: 0 },
};
const BANCS = {
    saut: ['remède', 'par cinq', 'avant'],
    lent: ['remède', 'patient', 'avant'],
};
/** One channel in five, the share of Hugo's list this PC has a guide for. */
const PART = 5;
/** Far enough apart that no row asked for around one is near the next. */
const PLACES = [
    [7, 0, 9, 2, 11, 4],
    [6, 1, 8, 3, 10, 5],
].map((places) => places.map((place) => 20 + place * 24));
const GESTES = {
    bas: [0, 1],
    haut: [0, -1],
} as const;
type Sens = (typeof GESTES)[keyof typeof GESTES];

interface TraceEvent {
    readonly name: string;
    readonly ph: string;
    readonly pid: number;
    readonly tid: number;
    readonly ts: number;
    readonly dur?: number;
    readonly args?: Readonly<Record<string, unknown>>;
}
interface Roule {
    readonly bout: number;
    readonly zero: number;
    readonly images: number[];
    readonly px: number;
}

async function rouler(page: Page, [x, y]: Sens): Promise<Roule> {
    const centre = await page.evaluate(
        ({ vue, zero }) => {
            const boite = document.querySelector(vue);
            if (!boite) throw new Error('no guide on the page');
            const { height, left, top, width } = boite.getBoundingClientRect();
            const point = { x: left + width / 2, y: top + height / 2 };
            const dessus = document.elementFromPoint(point.x, point.y);
            if (!dessus?.closest(vue))
                throw new Error(
                    `not the guide under the mouse: ${dessus?.localName}.${dessus?.className} at ${point.x}, ${point.y}; the guide ${left}, ${top}, ${width} x ${height}; the window ${innerWidth} x ${innerHeight}`
                );
            const suivi = {
                boite,
                depart: boite.scrollTop + boite.scrollLeft,
                zero: performance.mark(zero).startTime,
                images: [] as number[],
                fini: false,
            };
            Object.assign(globalThis, { __f8guide: suivi });
            const tour = (t: number) => {
                suivi.images.push(t);
                if (!suivi.fini) requestAnimationFrame(tour);
            };
            boite.addEventListener('scroll', ({ timeStamp }) =>
                Object.assign(suivi, { bout: timeStamp })
            );
            requestAnimationFrame(tour);
            return point;
        },
        { vue: VUE, zero: ZERO }
    );
    await page.mouse.move(centre.x, centre.y);
    const envois: Promise<void>[] = [];
    for (let cran = 0; cran < RYTHME.crans; cran++) {
        envois.push(page.mouse.wheel(x * 100, y * 100));
        await pause(RYTHME.ms);
    }
    await Promise.all(envois);
    await pause(700);
    return page.evaluate((): Roule => {
        const { __f8guide: s } = globalThis as unknown as {
            __f8guide: {
                boite: Element;
                depart: number;
                zero: number;
                images: number[];
                fini: boolean;
                bout: number;
            };
        };
        s.fini = true;
        return {
            bout: s.bout,
            zero: s.zero,
            images: s.images,
            px: Math.abs(s.boite.scrollTop + s.boite.scrollLeft - s.depart),
        };
    });
}

/** Of a thread's events, the time under none but themselves. */
function occupe(events: readonly TraceEvent[]): number {
    let fin = 0;
    let total = 0;
    for (const { dur = 0, ts } of [...events].sort((a, b) => a.ts - b.ts)) {
        const debut = Math.max(ts, fin);
        fin = Math.max(fin, ts + dur);
        total += Math.max(0, fin - debut);
    }
    return total / 1000;
}

function lire(
    events: readonly TraceEvent[],
    { bout: arret, images, px, zero }: Roule
): Record<string, number> {
    const mark = events.find(({ name, ph }) => name === ZERO && ph !== 'E');
    if (!mark) throw new Error('no mark in the trace');
    const bout = mark.ts + ((images.at(-1) ?? zero) - zero) * 1000;
    const noms = new Map<string, string>();
    for (const { args, name, pid, tid } of events)
        if (name === 'thread_name')
            noms.set(`${pid}/${tid}`, String(args?.['name']));
    const finis = events.filter(
        ({ ph, ts }) => ph === 'X' && ts >= mark.ts && ts < bout
    );
    const page = finis.filter(
        ({ pid, tid }) => pid === mark.pid && tid === mark.tid
    );
    const fil = (nom: RegExp, memePage: boolean) =>
        [...noms]
            .filter(
                ([cle, n]) =>
                    nom.test(n) && (!memePage || cle.startsWith(`${mark.pid}/`))
            )
            .reduce(
                (s, [cle]) =>
                    s +
                    occupe(
                        finis.filter(({ pid, tid }) => `${pid}/${tid}` === cle)
                    ),
                0
            );
    const mille = px / 1000 || NaN;
    const quoi = (nom: RegExp) =>
        occupe(page.filter(({ name }) => nom.test(name))) / mille;
    const ecarts = images.slice(1).map((image, n) => image - images[n]);
    const normale = milieu(ecarts);
    return {
        'perdu pour 1 000 px':
            ecarts.reduce((s, ms) => s + Math.max(0, ms - normale), 0) / mille,
        'plus longue image': Math.max(...ecarts),
        'une image': normale,
        'perdu avant l’arrêt, pour 1 000 px':
            ecarts.reduce(
                (s, ms, n) =>
                    s + (images[n] < arret ? Math.max(0, ms - normale) : 0),
                0
            ) / mille,
        'LA PAGE, pour 1 000 px': occupe(page) / mille,
        '  styles': quoi(/^UpdateLayoutTree$/),
        '  mise en page': quoi(/^Layout$/),
        '  préparer la peinture': quoi(/^PrePaint$/),
        '  peindre': quoi(/^Paint$/),
        '  ranger les couches': quoi(/^Layerize$/),
        '  remettre les couches': quoi(/^Commit$/),
        '  sous la souris': quoi(/^HitTest$/),
        '  le code': quoi(/^(FunctionCall|FireAnimationFrame|TimerFire)$/),
        'LE FIL DES COUCHES, pour 1 000 px': fil(/^Compositor$/, true) / mille,
        'LES FILS QUI DESSINENT, pour 1 000 px':
            fil(/^ThreadPoolForegroundWorker$/, true) / mille,
        'LA CARTE, pour 1 000 px': fil(/^CrGpuMain$/, false) / mille,
        px,
    };
}

async function mesurer(
    cdp: CDPSession,
    page: Page,
    sens: Sens
): Promise<Record<string, number>> {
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
    const roule = await rouler(page, sens);
    const fini = new Promise<void>((ok) =>
        cdp.once('Tracing.tracingComplete', () => ok())
    );
    await cdp.send('Tracing.end');
    await fini;
    cdp.off('Tracing.dataCollected', noter);
    await page.mouse.move(1, 1);
    await pause(400);
    return lire(events, roule);
}

interface Image {
    readonly t: number;
    /** Whole rows on the screen, those this PC knows, … */
    readonly lignes: number;
    readonly connues: number;
    /** … those of them with their programmes, and all that wait for theirs. */
    readonly pretes: number;
    readonly attente: number;
}

/** What this PC knows forgotten, and the provider's two places free again. */
async function oublier(page: Page, nom: string): Promise<void> {
    await page.evaluate((reglage) => {
        const { __f5saut, __f5vider } = globalThis as unknown as {
            __f5saut: object;
            __f5vider: () => void;
        };
        Object.assign(__f5saut, reglage, { lectures: 0, neuve: false });
        __f5vider();
    }, REGLAGES[nom]);
    await pause(700);
}

/** How many times what this PC knows was read since it was forgotten. */
async function lectures(page: Page): Promise<number> {
    return page.evaluate(
        () =>
            (globalThis as unknown as { __f5saut: { lectures: number } })
                .__f5saut.lectures
    );
}

/** From the jump, image by image, until no row on the screen waits. */
async function sauter(
    page: Page,
    ligne: number,
    connues: readonly string[]
): Promise<Record<string, number>> {
    const images = await page.evaluate(
        async ({ connues, ligne, vue }): Promise<Image[]> => {
            const boite = document.querySelector<HTMLElement>(vue);
            const une = boite?.querySelector<HTMLElement>('app-epg-guide-row');
            if (!boite || !une) throw new Error('no guide on the page');
            const ici = new Set(connues);
            const suivante = () =>
                new Promise<number>((ok) => requestAnimationFrame(ok));
            const regarder = () => {
                const { bottom, top } = boite.getBoundingClientRect();
                const lignes = [
                    ...boite.querySelectorAll('app-epg-guide-row'),
                ].filter((l) => {
                    const place = l.getBoundingClientRect();
                    return place.top >= top - 1 && place.bottom <= bottom + 1;
                });
                const sues = lignes.filter((l) =>
                    ici.has(
                        l
                            .querySelector('[data-live-channel]')
                            ?.getAttribute('data-live-channel') ?? ''
                    )
                );
                const pleine = (l: Element) =>
                    !!l.querySelector('.epg-guide-row__block');
                return {
                    lignes: lignes.length,
                    connues: sues.length,
                    pretes: sues.filter(pleine).length,
                    attente: lignes.filter(
                        (l) =>
                            !pleine(l) &&
                            !l.querySelector('.epg-guide-row__empty')
                    ).length,
                };
            };
            const depart = await suivante();
            boite.scrollTop = ligne * une.offsetHeight;
            const images: Image[] = [];
            for (;;) {
                const t = (await suivante()) - depart;
                const vu = regarder();
                images.push({ t, ...vu });
                if ((t > 1000 && vu.lignes && !vu.attente) || t > 8000)
                    return images;
            }
        },
        { connues, ligne, vue: VUE }
    );
    const fin = images[images.length - 1];
    const plein = (image: Image) => image.lignes >= fin.lignes - 1;
    const quand = (la: (image: Image) => boolean) =>
        images.find((image) => plein(image) && la(image))?.t ?? NaN;
    const ecran = quand(() => true);
    const sues = quand(
        ({ connues, pretes }) => connues === fin.connues && pretes === connues
    );
    const debut = images.filter(({ t }) => t <= 1000).map(({ t }) => t);
    return {
        'les lignes connues ont leurs émissions': sues,
        'un écran de lignes': ecran,
        'attendues, une fois les lignes là': sues - ecran,
        'plus aucune ligne en attente': quand(({ attente }) => !attente),
        'plus longue image du saut': Math.max(
            ...debut.map((t, n) => t - (debut[n - 1] ?? 0))
        ),
        'lignes connues sur le saut': fin.connues,
        'lignes sur le saut': fin.lignes,
    };
}

/** Three days of programmes for every channel, 25 to 95 minutes long. */
function guide(chaines: readonly { epg_channel_id: string }[]): string {
    const date = (ms: number) =>
        new Date(ms).toISOString().replace(/\D/g, '').slice(0, 14);
    const debut = Math.floor(Date.now() / 3_600_000) * 3_600_000 - 86_400_000;
    const lignes = ['<?xml version="1.0" encoding="UTF-8"?>', '<tv>'];
    for (const { epg_channel_id: id } of chaines)
        lignes.push(
            `<channel id="${id}"><display-name>${id}</display-name></channel>`
        );
    for (const [n, { epg_channel_id: id }] of chaines.entries())
        for (let t = debut, i = 0; t < debut + 3 * 86_400_000; i++) {
            const duree = (25 + ((n * 7 + i * 13) % 15) * 5) * 60_000;
            lignes.push(
                `<programme start="${date(t)} +0000" stop="${date(t + duree)} +0000" channel="${id}"><title>Le magazine ${id} numéro ${i}</title><category>Magazine</category></programme>`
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
    const guide = page.locator('app-epg-guide');
    await expect(guide.locator('app-epg-guide-row').first()).toBeVisible();
    await guide.getByRole('button', { name: 'Display', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Channels shown: / }).click();
    await page
        .getByRole('menuitemradio', { name: 'All channels', exact: true })
        .click();
    await expect(page.locator('.guide-toolbar__display-menu')).toHaveCount(0);
    await expect(guide.locator('.epg-guide-row__block').first()).toBeVisible({
        timeout: 30_000,
    });
    await pause(3000);
    return guide.evaluate((g) => {
        const combien = (s: string) => g.querySelectorAll(s).length;
        const premiers = [...g.querySelectorAll('.epg-guide-row__title')]
            .slice(0, 3)
            .map((e) => e.textContent);
        return `${combien('app-epg-guide-row')} lignes, ${combien('.epg-guide-row__block')} émissions, ${combien('.epg-guide-row__skeleton')} en attente ; ${g.querySelector('.epg-guide__viewport')?.scrollHeight} px ; ${premiers.join(' | ')}`;
    });
}

export async function jouer(
    dataDir: string,
    request: APIRequestContext,
    banc: keyof typeof BANCS
): Promise<void> {
    const FACONS = BANCS[banc];
    if (banc === 'lent') Object.assign(RYTHME, { crans: 40, ms: 120 });
    test.setTimeout(19 * 60_000);
    const depuis = Date.now();
    await resetMockServers(request, ['xtream']);
    const lignes: string[] = [];
    const app = await launchElectronApp(dataDir, { args: CARD });
    const page = app.mainWindow;
    const gestes = Object.keys(GESTES) as (keyof typeof GESTES)[];
    const releves = new Map<string, Record<string, number>[]>();
    const noter = (cle: string, lu: Record<string, number>) =>
        releves.set(cle, [...(releves.get(cle) ?? []), lu]);
    try {
        // Nine rows on the screen, as counted on Hugo's list: 681 px had three.
        await page.setViewportSize({ width: 1264, height: 981 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await addXtreamPortal(page);
        await waitForXtreamWorkspaceReady(page);
        const reponse = await request.get(
            `${xtreamMockServer}/player_api.php?username=user1&password=pass1&action=get_live_streams`
        );
        const chaines = (await reponse.json()) as {
            epg_channel_id: string;
            stream_id: number;
        }[];
        const ici = chaines.filter((_, n) => n % PART === 0);
        const connues = ici.map(({ stream_id: id }) => String(id));
        const xmltv = await createMutableTextServer(guide(ici), {
            contentType: 'application/xml; charset=utf-8',
            resourcePath: '/guide.xml',
        });
        const importe = await page.evaluate(
            (url) => window.electron.forceFetchEpg(url),
            xmltv.resourceUrl
        );
        lignes.push(
            `guide : ${JSON.stringify(importe).slice(0, 120)} ; ${ici.length} chaînes connues sur ${chaines.length}`
        );
        await xmltv.close();
        await openSettings(page);
        await openSettingsSection(page, 'epg');
        const dabord = page
            .getByTestId('toggle-prefer-uploaded-epg')
            .getByRole('switch');
        await dabord.click();
        await expect(dabord).toBeChecked();
        await saveSettings(page);
        lignes.push(`LE GUIDE TV, ${await ouvrirLeGuide(page)}`);

        const cdp = await app.electronApp.context().newCDPSession(page);
        const enHaut = async () => {
            await page.locator(VUE).evaluate((e) => {
                e.scrollTop = 0;
            });
            await pause(500);
        };
        const jouerUn = async (
            nom: string,
            tour: number,
            garder: boolean
        ): Promise<void> => {
            await enHaut();
            for (const ligne of banc === 'saut' ? PLACES[tour % 2] : []) {
                await oublier(page, nom);
                const lu = await sauter(page, ligne, connues);
                if (garder) noter(`saut | ${nom}`, lu);
            }
            await enHaut();
            for (const geste of gestes) {
                await oublier(page, nom);
                const lu = {
                    ...(await mesurer(cdp, page, GESTES[geste])),
                    lectures: await lectures(page),
                };
                if (garder) noter(`${geste} | ${nom}`, lu);
            }
        };
        // Once each for nothing: the code and the pictures are warm after it.
        for (const nom of FACONS) await jouerUn(nom, 0, false);

        let plusLong = 0;
        let tours = 0;
        for (let tour = 0; tour < TOURS; tour++) {
            const debut = Date.now();
            if (debut - depuis + plusLong > 17 * 60_000) break;
            for (let n = 0; n < FACONS.length; n++)
                await jouerUn(FACONS[(n + tour) % FACONS.length], tour, true);
            tours++;
            plusLong = Math.max(plusLong, Date.now() - debut);
        }
        lignes.push(
            `${tours} tours sur ${TOURS}, ${Math.round(plusLong / 1000)} s le plus long`
        );
        for (const geste of banc === 'saut' ? ['saut', ...gestes] : gestes) {
            lignes.push(`${geste.toUpperCase()} : ${FACONS.join(' | ')}`);
            const colonnes = FACONS.map(
                (nom) => releves.get(`${geste} | ${nom}`) ?? []
            );
            for (const quoi of Object.keys(colonnes[0]?.[0] ?? {}))
                lignes.push(
                    `${colonnes
                        .map((lus) => {
                            const n = lus.map((lu) => lu[quoi]);
                            return `${milieu(n).toFixed(1)} (${Math.min(...n).toFixed(0)} à ${Math.max(...n).toFixed(0)})`.padEnd(
                                22
                            );
                        })
                        .join('')} ${quoi}`
                );
        }
        // Each jump, in its order: the middle hides which row was the last.
        for (const nom of banc === 'saut' ? FACONS : [])
            lignes.push(
                `chaque saut, ${nom} : ${(releves.get(`saut | ${nom}`) ?? [])
                    .map((lu) =>
                        lu['les lignes connues ont leurs émissions'].toFixed(0)
                    )
                    .join(' ')}`
            );
    } finally {
        console.log(lignes.join('\n'));
        await ecrire(test.info().outputPath(`${banc}.png`), lignes);
        await closeElectronAppAndConfirmExit(app);
    }
    for (const nom of FACONS) {
        const sauts = releves.get(`saut | ${nom}`) ?? [];
        if (banc === 'saut')
            expect(sauts.length, nom).toBeGreaterThanOrEqual(12);
        for (const lu of sauts) {
            expect(lu['lignes sur le saut'], nom).toBeGreaterThanOrEqual(8);
            expect(lu['lignes connues sur le saut'], nom).toBeGreaterThan(0);
            expect(
                lu['les lignes connues ont leurs émissions'],
                nom
            ).not.toBeNaN();
        }
        for (const geste of gestes)
            expect(
                releves
                    .get(`${geste} | ${nom}`)
                    ?.every((lu) => lu['px'] > 3000),
                `${geste}, ${nom}`
            ).toBe(true);
    }
}
