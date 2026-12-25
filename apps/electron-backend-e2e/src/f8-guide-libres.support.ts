// THROWAWAY (window 8, 25 Dec 2026), never on master. The wheel over the TV
// guide loses pictures on Hugo's PC (78 to 106 ms per 1,000 px, 50 allowed):
// what does it pay for? One guide, one thing stopped at a time by a sheet.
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
const TOURS = 14;
const CRANS = 50;
const ZERO = 'f8-zero';
const VUE = '.epg-guide__viewport';

const FACONS: Readonly<Record<string, string>> = {
    remède: '',
    avant: '.epg-guide-row__words { position: sticky !important; left: calc(var(--epg-guide-channel-col, 186px) + 12px) !important; container-type: scroll-state !important } @container scroll-state(stuck: left) { .epg-guide-row__time::before { content: "‹ " } }',
    'mots libres': '.epg-guide-row__words { position: static !important }',
};
const GESTES = {
    bas: [0, 1],
    haut: [0, -1],
    rebas: [0, 1],
    côté: [1, 0],
    retour: [-1, 0],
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
            requestAnimationFrame(tour);
            return point;
        },
        { vue: VUE, zero: ZERO }
    );
    await page.mouse.move(centre.x, centre.y);
    const envois: Promise<void>[] = [];
    for (let cran = 0; cran < (x ? 20 : CRANS); cran++) {
        envois.push(page.mouse.wheel(x * 100, y * 100));
        await pause(25);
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
            };
        };
        s.fini = true;
        return {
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
    { images, px, zero }: Roule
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

/** How many layers the page is cut into, and how many of them draw. */
async function couches(cdp: CDPSession, page: Page): Promise<string> {
    let vues: { drawsContent: boolean }[] = [];
    const noter = ({ layers }: { layers?: { drawsContent: boolean }[] }) => {
        if (layers) vues = layers;
    };
    cdp.on('LayerTree.layerTreeDidChange', noter);
    await cdp.send('LayerTree.enable');
    for (const pas of [3, -3]) {
        await page.locator(VUE).evaluate((e, n) => {
            e.scrollTop += n;
        }, pas);
        await pause(300);
    }
    await cdp.send('LayerTree.disable');
    cdp.off('LayerTree.layerTreeDidChange', noter);
    return `${vues.length} couches, ${vues.filter((c) => c.drawsContent).length} qui dessinent`;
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
    request: APIRequestContext
): Promise<void> {
    test.setTimeout(19 * 60_000);
    const depuis = Date.now();
    await resetMockServers(request, ['xtream']);
    const lignes: string[] = [];
    const app = await launchElectronApp(dataDir, { args: CARD });
    const page = app.mainWindow;
    const noms = Object.keys(FACONS);
    const gestes = Object.keys(GESTES) as (keyof typeof GESTES)[];
    const releves = new Map<string, Record<string, number>[]>();
    try {
        await page.setViewportSize({ width: 1264, height: 681 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await addXtreamPortal(page);
        await waitForXtreamWorkspaceReady(page);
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
        const importe = await page.evaluate(
            (url) => window.electron.forceFetchEpg(url),
            xmltv.resourceUrl
        );
        lignes.push(`guide : ${JSON.stringify(importe).slice(0, 120)}`);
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
        const poser = async (nom: string) => {
            await page.evaluate((css) => {
                const id = 'f8-facon';
                const feuille =
                    document.getElementById(id) ??
                    document.head.appendChild(
                        Object.assign(document.createElement('style'), { id })
                    );
                feuille.textContent = css;
            }, FACONS[nom]);
            await page.locator(VUE).evaluate((e, avant) => {
                (
                    globalThis as unknown as {
                        __f8avant: { set(on: boolean): void };
                    }
                ).__f8avant.set(avant);
                const vue = e as HTMLElement;
                vue.dataset['f8'] ??= String(vue.scrollLeft);
                vue.scrollTo(Number(vue.dataset['f8']), 0);
            }, nom !== 'remède');
            await pause(900);
        };
        for (const nom of noms) {
            await poser(nom);
            const mots = await page.evaluate(() => {
                const tous = [
                    ...document.querySelectorAll('.epg-guide-row__words'),
                ];
                return {
                    tous: tous.length,
                    collants: tous.filter(
                        (e) => getComputedStyle(e).position === 'sticky'
                    ).length,
                    tenus: document.querySelectorAll(
                        '.epg-guide-row__block[style*="--epg-guide-held"]'
                    ).length,
                };
            });
            lignes.push(
                `${nom} : ${mots.collants} mots collants sur ${mots.tous}, ${mots.tenus} tenus par le Guide, ${await couches(cdp, page)}`
            );
            if (nom === 'avant') expect(mots.collants).toBe(mots.tous);
            else expect(mots.collants).toBe(0);
            if (nom === 'remède') expect(mots.tenus).toBeGreaterThan(0);
            else expect(mots.tenus).toBe(0);
        }
        // Down the whole list once: every row's programmes are known after it.
        await poser('remède');
        for (const geste of gestes) await mesurer(cdp, page, GESTES[geste]);

        let plusLong = 0;
        let tours = 0;
        for (let tour = 0; tour < TOURS; tour++) {
            const debut = Date.now();
            if (debut - depuis + plusLong > 17 * 60_000) break;
            for (const nom of noms.map(
                (_, n) => noms[(n + tour) % noms.length]
            )) {
                await poser(nom);
                for (const geste of gestes) {
                    const cle = `${geste} | ${nom}`;
                    releves.set(cle, [
                        ...(releves.get(cle) ?? []),
                        await mesurer(cdp, page, GESTES[geste]),
                    ]);
                }
            }
            tours++;
            plusLong = Math.max(plusLong, Date.now() - debut);
        }
        lignes.push(
            `${tours} tours sur ${TOURS}, ${Math.round(plusLong / 1000)} s le plus long`
        );
        for (const geste of gestes) {
            lignes.push(`${geste.toUpperCase()} : ${noms.join(' | ')}`);
            const colonnes = noms.map(
                (nom) => releves.get(`${geste} | ${nom}`) ?? []
            );
            for (const quoi of Object.keys(colonnes[0]?.[0] ?? {}))
                lignes.push(
                    `${colonnes
                        .map((lus) => {
                            const n = lus.map((lu) => lu[quoi]);
                            return `${milieu(n).toFixed(1)} (${Math.min(...n).toFixed(0)} à ${Math.max(...n).toFixed(0)})`.padEnd(
                                20
                            );
                        })
                        .join('')} ${quoi}`
                );
        }
    } finally {
        console.log(lignes.join('\n'));
        await ecrire(test.info().outputPath('guide.png'), lignes);
        await closeElectronAppAndConfirmExit(app);
    }
    for (const [geste, px] of [
        ['bas', 3000],
        ['côté', 1000],
    ] as const)
        expect(
            releves.get(`${geste} | remède`)?.every((lu) => lu['px'] > px),
            geste
        ).toBe(true);
}
