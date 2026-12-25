// THROWAWAY (window 6, 25 Dec 2026), never on master: a measure. While the
// home rests, the app works out the titles of Films, Séries and Direct, a
// slice per idle moment, up to 50 ms each. Does a click in it wait? And with
// shorter slices, does the whole work end much later?
import type { CDPSession } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronAppAndConfirmExit,
    expect,
    goToDashboard,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    waitForXtreamImportCompleted,
    xtreamPlaylistIdFromUrl,
} from './xtream-import-wait';
import {
    expectRendererReloadedOnRoute,
    reloadFromRenderer,
} from './renderer-reload.support';

const ONGLET = '[data-test-id="bar-tab-movies"]';
/** The longest slice, then whether the next one stays in the same idle moment. */
const FACONS = {
    avant: '',
    'huit ms': '8',
    'huit ms en relais': '8 relais',
    'quatre ms en relais': '4 relais',
} as const;
type Facon = keyof typeof FACONS;
const NOMS = Object.keys(FACONS) as Facon[];
const GESTES = ['neutre', 'films', 'films'] as const;
const TOURS = 6;
const DERNIER_TOUR_MS = 16 * 60_000;
const CALMES = 12;

interface Suivi {
    readonly attentes: { calme: boolean; at: number; ms: number }[];
    readonly listes: { nom: string; at: number }[];
    readonly longues: [number, number][];
    readonly tranches: [number, number][];
    films: {
        clic: number;
        attente: number;
        juste: boolean;
        carte: number;
        affiche: number;
    } | null;
    calme: boolean;
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const range = (l: readonly number[]) => [...l].sort((a, b) => a - b);
const part = (l: readonly number[], p: number) =>
    l.length ? range(l)[Math.min(l.length - 1, Math.floor(l.length * p))] : NaN;
const dit = (l: readonly number[]) =>
    l.length
        ? `${part(l, 0.5).toFixed(1)} (${Math.min(...l).toFixed(1)}-${Math.max(...l).toFixed(1)}, ${l.length})`
        : 'rien';

function annoncer(titre: string, texte: string): void {
    const propre = texte
        .replaceAll('%', '%25')
        .replaceAll('\r', '')
        .replaceAll('\n', '%0A');
    console.log(`\n::notice title=${titre}::${propre.slice(0, 3900)}`);
}

/** In the page, before the app: it notes, and says when to click. */
function suivre(onglet: string): void {
    if (window !== window.top || !location.href.startsWith('file:')) return;
    const geste = localStorage.getItem('f6-geste');
    const s: Suivi = {
        attentes: [],
        calme: false,
        films: null,
        listes: [],
        longues: [],
        tranches: [],
    };
    let premiere = 0;
    let demande = 0;
    let fin: ReturnType<typeof setTimeout> | undefined;
    const dire = (quoi: string) => console.debug(`f6-tri ${quoi}`);
    Object.assign(globalThis, {
        __f6tri: Object.assign(s, {
            debut() {
                const t = performance.now();
                premiere ||= t;
                const voulu =
                    geste === 'neutre'
                        ? t - demande > 80
                        : geste === 'films' && !demande && t - premiere > 60;
                if (!voulu) return;
                demande = t;
                dire('clic');
            },
            fin(depuis: number) {
                const t = performance.now();
                if (t - depuis >= 0.3) s.tranches.push([depuis, t]);
                clearTimeout(fin);
                if (geste !== 'neutre') return;
                if (s.listes.some(({ nom }) => nom === 'live'))
                    fin = setTimeout(() => dire('fini'), 2000);
            },
            liste(nom: string) {
                s.listes.push({ at: performance.now(), nom });
            },
        }),
    });
    new PerformanceObserver((liste) => {
        for (const e of liste.getEntries())
            s.longues.push([e.startTime, e.startTime + e.duration]);
    }).observe({ buffered: true, type: 'longtask' });

    /** Painted: the frame after it, once over. */
    const peinte = (faire: (t: number) => void) =>
        requestAnimationFrame(() => {
            const canal = new MessageChannel();
            canal.port1.onmessage = () => faire(performance.now());
            canal.port2.postMessage(0);
        });
    addEventListener(
        'pointerdown',
        (e) => {
            const attente = performance.now() - e.timeStamp;
            if (geste === 'neutre') {
                s.attentes.push({
                    at: e.timeStamp,
                    calme: s.calme,
                    ms: attente,
                });
                return;
            }
            if (geste !== 'films' || s.films) return;
            const films = {
                affiche: 0,
                attente,
                carte: 0,
                clic: e.timeStamp,
                juste: !!(e.target as Element | null)?.closest?.(onglet),
            };
            s.films = films;
            let carte = false;
            const guet = new MutationObserver(() => {
                if (
                    !carte &&
                    document.querySelector('app-grid-list mat-card')
                ) {
                    carte = true;
                    peinte((t) => (films.carte = t - films.clic));
                    // No picture at all: the card alone is told.
                    setTimeout(() => {
                        if (!films.affiche) dire('fini');
                    }, 8000);
                }
                if (
                    !document.querySelector(
                        'app-grid-list .stream-icon.is-loaded'
                    )
                )
                    return;
                guet.disconnect();
                peinte((t) => {
                    films.affiche = t - films.clic;
                    dire('fini');
                });
            });
            guet.observe(document.documentElement, {
                attributeFilter: ['class'],
                attributes: true,
                childList: true,
                subtree: true,
            });
        },
        true
    );
    // A neutral click: it is timed, and the app never hears of it.
    if (geste === 'neutre')
        for (const type of [
            'pointerdown',
            'mousedown',
            'pointerup',
            'mouseup',
            'click',
        ])
            addEventListener(
                type,
                (e) => {
                    e.stopImmediatePropagation();
                    e.preventDefault();
                },
                true
            );
}

/** A press and its release, sent without waiting for the page. */
function cliquer(cdp: CDPSession, x: number, y: number): void {
    for (const type of ['mousePressed', 'mouseReleased'] as const)
        cdp.send('Input.dispatchMouseEvent', {
            button: 'left',
            buttons: type === 'mousePressed' ? 1 : 0,
            clickCount: 1,
            type,
            x,
            y,
        }).catch(() => undefined);
}

interface Lu {
    readonly dedans: number[];
    readonly dehors: number[];
    readonly calme: number[];
    readonly tranche: number[];
    readonly entier: number[];
    readonly films: number[];
    readonly series: number[];
    readonly autre: number[];
    readonly attenteFilms: number[];
    readonly carte: number[];
    readonly affiche: number[];
}
const vide = (): Lu => ({
    affiche: [],
    attenteFilms: [],
    autre: [],
    calme: [],
    carte: [],
    dedans: [],
    dehors: [],
    entier: [],
    films: [],
    series: [],
    tranche: [],
});

/** One pass read: its line, and its numbers added to its way's. */
function lire(suivi: Suivi, lu: Lu): string {
    const { attentes, films, listes, longues, tranches } = suivi;
    const quand = (nom: string) => listes.find((l) => l.nom === nom)?.at ?? NaN;
    const debut = tranches[0]?.[0] ?? NaN;
    const fin = tranches[tranches.length - 1]?.[1] ?? NaN;
    const plus = Math.max(...tranches.map(([a, b]) => b - a));
    const travail = tranches.reduce((n, [a, b]) => n + b - a, 0);
    if (films) {
        if (!films.juste) return 'RATÉ : le clic est tombé hors de l’onglet';
        lu.attenteFilms.push(films.attente);
        lu.carte.push(films.carte);
        if (films.affiche) lu.affiche.push(films.affiche);
        return `clic à +${(films.clic - debut).toFixed(0)} du tri (${listes.map(({ nom }) => nom).join(' ')}), attente ${films.attente.toFixed(1)}, carte ${films.carte.toFixed(0)}, affiche ${films.affiche.toFixed(0)}`;
    }
    const la = attentes.filter(({ calme }) => !calme);
    const dansUne = ({ at }: { at: number }) =>
        tranches.some(([a, b]) => at >= a && at <= b);
    lu.dedans.push(...la.filter(dansUne).map(({ ms }) => ms));
    lu.dehors.push(...la.filter((c) => !dansUne(c)).map(({ ms }) => ms));
    lu.calme.push(...attentes.filter(({ calme }) => calme).map((c) => c.ms));
    lu.tranche.push(plus);
    lu.entier.push(fin - debut);
    lu.films.push(quand('movie fini') - quand('movie'));
    lu.series.push(quand('series fini') - quand('series'));
    // What else held the page meanwhile, longer than any slice.
    const autres = longues
        .filter(
            ([a, b]) =>
                b > debut &&
                a < fin &&
                !tranches.some(([c, d]) => d > a && c < b && d - c > 40)
        )
        .map(([a, b]) => b - a);
    lu.autre.push(...autres);
    return `${tranches.length} tranches, ${travail.toFixed(0)} ms de travail en ${(fin - debut).toFixed(0)}, la plus longue ${plus.toFixed(1)} ; ${la.length} clics, attente au pire ${Math.max(0, ...la.map(({ ms }) => ms)).toFixed(1)} ; autres tâches longues : ${
        range(autres)
            .reverse()
            .slice(0, 5)
            .map((n) => n.toFixed(0))
            .join(', ') || 'aucune'
    }`;
}

test('@electron @xtream a click while the titles are worked out at rest: how long it waits', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(19 * 60_000);
    const depuis = Date.now();
    const secondes = () => Math.round((Date.now() - depuis) / 1000);
    let etape = 'the account';
    const lignes: string[] = [];
    const lus = new Map<Facon, Lu>(NOMS.map((nom) => [nom, vide()]));
    try {
        await resetMockServers(request, ['xtream']);
        const premiere = await launchElectronApp(dataDir);
        try {
            await addXtreamPortal(premiere.mainWindow, {
                password: 'performance',
                username: 'performance',
            });
            await waitForXtreamWorkspaceReady(premiere.mainWindow);
            const compte = xtreamPlaylistIdFromUrl(premiere.mainWindow.url());
            if (!compte)
                throw new Error(`no account: ${premiere.mainWindow.url()}`);
            await waitForXtreamImportCompleted(
                premiere.mainWindow,
                compte,
                300_000
            );
        } finally {
            await closeElectronAppAndConfirmExit(premiere);
        }
        lignes.push(`le compte chargé à ${secondes()} s`);

        etape = 'the launch';
        const app = await launchElectronApp(dataDir);
        try {
            const page = app.mainWindow;
            await page.route(
                (url) => url.hostname === 'picsum.photos',
                (route) =>
                    route.fulfill({
                        body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="#357"/></svg>',
                        contentType: 'image/svg+xml',
                        status: 200,
                    })
            );
            await page.setViewportSize({ height: 681, width: 1264 });
            await page.emulateMedia({ reducedMotion: 'no-preference' });
            await page.addInitScript(suivre, ONGLET);
            await page.evaluate(() =>
                localStorage.setItem('aurora-catalog-merge-duplicates-vod', '1')
            );
            const boite = await page.locator(ONGLET).boundingBox();
            if (!boite) throw new Error('no Films tab');
            const onglet = [
                boite.x + boite.width / 2,
                boite.y + boite.height / 2,
            ] as const;
            const cdp = await app.electronApp.context().newCDPSession(page);
            let geste: (typeof GESTES)[number] = 'neutre';
            let fini: () => void = () => undefined;
            cdp.on('Runtime.consoleAPICalled', ({ args }) => {
                const mot = args[0]?.value;
                if (mot === 'f6-tri fini') fini();
                if (mot !== 'f6-tri clic') return;
                if (geste === 'neutre') cliquer(cdp, 1262, 500);
                else cliquer(cdp, ...onglet);
            });
            await cdp.send('Runtime.enable');

            let plusLong = 0;
            for (let tour = 0; tour < TOURS; tour++) {
                const debut = Date.now();
                if (debut - depuis + plusLong > DERNIER_TOUR_MS) break;
                for (let n = 0; n < NOMS.length; n++) {
                    const facon = NOMS[(n + tour) % NOMS.length];
                    for (geste of GESTES) {
                        etape = `tour ${tour + 1}, ${facon}, ${geste}`;
                        if (!/\/workspace\/dashboard/.test(page.url()))
                            await goToDashboard(page);
                        await page.evaluate(
                            ([f, g]) => {
                                localStorage.setItem('f6-tranche', f);
                                localStorage.setItem('f6-geste', g);
                            },
                            [FACONS[facon], geste] as const
                        );
                        const attendu = new Promise<boolean>((done) => {
                            const trop = setTimeout(() => done(false), 30_000);
                            fini = () => {
                                clearTimeout(trop);
                                done(true);
                            };
                        });
                        await reloadFromRenderer(app);
                        const venu = await attendu;
                        if (geste === 'neutre') {
                            await expectRendererReloadedOnRoute(
                                page,
                                /\/workspace\/dashboard/
                            );
                            await page.evaluate(() => {
                                (
                                    globalThis as unknown as { __f6tri: Suivi }
                                ).__f6tri.calme = true;
                            });
                            for (let c = 0; c < CALMES; c++) {
                                cliquer(cdp, 1262, 500);
                                await pause(120);
                            }
                        }
                        const suivi = await page.evaluate((): Suivi =>
                            JSON.parse(
                                JSON.stringify(
                                    (
                                        globalThis as unknown as {
                                            __f6tri: Suivi;
                                        }
                                    ).__f6tri
                                )
                            )
                        );
                        const lu = lus.get(facon);
                        lignes.push(
                            `${facon}, ${geste}, ${tour + 1} : ${
                                venu && lu
                                    ? lire(suivi, lu)
                                    : `RIEN EN 30 s, ${suivi.tranches.length} tranches, listes ${suivi.listes.map(({ nom }) => nom).join(' ')}, ${page.url()}`
                            }`
                        );
                    }
                }
                plusLong = Math.max(plusLong, Date.now() - debut);
            }
        } finally {
            await closeElectronAppAndConfirmExit(app);
        }
        lignes.push(`fini à ${secondes()} s`);
    } catch (error) {
        annoncer(
            'TRI panne',
            `${etape}, ${secondes()} s : ${((error as Error).stack ?? String(error)).slice(0, 2500)}`
        );
        throw error;
    } finally {
        const milieux = [...lus].map(
            ([facon, l]) =>
                `MILIEU ${facon} : un clic pendant une tranche ${dit(l.dedans)}, entre deux ${dit(l.dehors)}, les deux au 9e sur 10 ${part([...l.dedans, ...l.dehors], 0.9).toFixed(1)}, au calme ${dit(l.calme)} ; la tranche la plus longue ${dit(l.tranche)} ; le tri entier ${dit(l.entier)}, Films ${dit(l.films)}, Séries ${dit(l.series)} ; autres tâches longues ${dit(l.autre)} ; Films ouvert pendant le tri : attente ${dit(l.attenteFilms)}, carte ${dit(l.carte)}, affiche ${dit(l.affiche)}`
        );
        let bloc = '';
        let n = 1;
        for (const ligne of [...milieux, ...lignes]) {
            if (bloc.length + ligne.length > 2900) {
                annoncer(`TRI ${n++}`, bloc);
                bloc = '';
            }
            bloc += `${ligne}\n`;
        }
        annoncer(`TRI ${n}`, bloc);
    }
    for (const lu of lus.values()) {
        expect(lu.dedans.length + lu.dehors.length).toBeGreaterThan(0);
        expect(lu.affiche.length).toBeGreaterThan(0);
    }
});
