// THROWAWAY (window 1, 28 Dec 2026; window 2, 29 Dec 2026), never on master. The search page asked the
// database once built; now the bar asks it once the typing pauses.
// The same app, the same machine, three ways in turn: as before (the bar asks
// nothing), Enter with the answer on its way, Enter 300 ms after the last letter (as the PC's own
// probe does). The mock's catalogue is small: its database is made to answer in
// 30 ms or so, as Hugo's does (question at 32 to 34 ms, answer at 62 to 69).
import type {
    APIRequestContext,
    ElectronApplication,
    Page,
} from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronAppAndConfirmExit,
    defaultXtreamPassword,
    defaultXtreamUsername,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import { ecrire, milieu, pause } from './f8-mesures.support';

const TOURS = 14;
const LENTEUR = 30;
const CHAMP = '#workspace-shell-search-input';
const PAGE = 'app-search-layout';
const CARTE = `${PAGE} .results-container app-content-card .content-card`;
/** Each machine's way: reduced motion or not, after the round or straight from Home. */
const MACHINES = [
    ...Array.from({ length: 5 }, () => [false, true] as const),
    ...Array.from({ length: 6 }, () => [false, false] as const),
    ...Array.from({ length: 2 }, () => [true, true] as const),
    ...Array.from({ length: 2 }, () => [true, false] as const),
];
/** Always Enter 155 ms after the last letter. */
const FACONS = [
    'comme avant',
    'comme avant, encore',
    'en route, aussitôt',
    'en route, une image après',
] as const;
type Facon = (typeof FACONS)[number];
/** No graphics card at GitHub's: Windows' software one, behind ANGLE. */
const CARD = [
    '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization',
    '--use-angle=d3d11-warp',
];

/** A word of the account's first film: searched, it finds films. */
async function unMot(request: APIRequestContext): Promise<string> {
    const reponse = await request.get(`${xtreamMockServer}/player_api.php`, {
        params: {
            username: defaultXtreamUsername,
            password: defaultXtreamPassword,
            action: 'get_vod_streams',
        },
    });
    const [film] = (await reponse.json()) as { name: string }[];
    const mot = film.name
        .split(/\s+/)
        .find((part) => /^[\p{L}\p{N}]{4,}$/u.test(part));
    if (!mot) throw new Error('No searchable word in the mock film');
    return mot;
}

const UN_POINT = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
);
/** Every poster the same one: nothing waits for the network. */
const servir = (page: Page) =>
    page.route(
        (url) => url.hostname === 'picsum.photos',
        (route) =>
            route.fulfill({
                body: UN_POINT,
                contentType: 'image/png',
                status: 200,
            })
    );

interface Demande {
    readonly mot: string;
    readonly presque: boolean;
    /** On the wall clock, in the main process. */
    readonly arrivee: number;
    reponse: number;
}

/** Notes every question the page asks the database, and slows its answer. */
const espionner = (app: ElectronApplication) =>
    app.evaluate(({ ipcMain }, attente) => {
        type Handler = (...args: unknown[]) => Promise<unknown>;
        const canal = 'DB_SEARCH_CONTENT';
        const lire = (
            ipcMain as typeof ipcMain & {
                _invokeHandlers: Map<string, Handler>;
            }
        )._invokeHandlers.get(canal);
        if (!lire) throw new Error('Missing search IPC handler');
        const notes: unknown[] = [];
        (globalThis as { __f1demandes?: unknown[] }).__f1demandes = notes;
        ipcMain.removeHandler(canal);
        ipcMain.handle(canal, async (event, ...args) => {
            const une = {
                mot: String(args[1]),
                presque: args[4] === true,
                arrivee: Date.now(),
                reponse: 0,
            };
            notes.push(une);
            const lignes = await lire(event, ...args);
            const reste = attente - (Date.now() - une.arrivee);
            if (reste > 0) await new Promise((ok) => setTimeout(ok, reste));
            une.reponse = Date.now();
            return lignes;
        });
    }, LENTEUR);

const demandesDe = (app: ElectronApplication) =>
    app.evaluate(
        () =>
            (globalThis as { __f1demandes?: unknown[] }).__f1demandes ?? []
    ) as Promise<Demande[]>;

interface Recherche {
    /** « Entrée », on the wall clock. */
    readonly depart: number;
    /** The search page's first picture, then the first with a result. */
    readonly ecran: number | null;
    readonly resultat: number | null;
    /** The page said « en cours » in one picture at least. */
    readonly attente: boolean;
    readonly images: readonly number[];
    readonly titres: readonly string[];
}

async function chercher(
    page: Page,
    mot: string,
    avant: number
): Promise<Recherche> {
    const champ = page.locator(CHAMP);
    await champ.focus();
    await champ.fill(mot);
    if (avant) await pause(avant);
    return page.evaluate(
        ([entree, cadre, carte]) =>
            new Promise<Recherche>((fin, rate) => {
                const element = document.querySelector(entree);
                if (!element) return rate(new Error('no search field'));
                const cartes = () =>
                    Array.from(
                        document.querySelectorAll<HTMLElement>(carte)
                    ).filter((e) => {
                        const r = e.getBoundingClientRect();
                        return (
                            r.width > 0 && r.height > 0 && r.top < innerHeight
                        );
                    });
                if (cartes().length)
                    return rate(new Error('a result already there'));
                const depart = Date.now();
                const t0 = performance.now();
                const images: number[] = [];
                let ecran: number | null = null;
                let resultat: number | null = null;
                let attente = false;
                const tour = () => {
                    const t = performance.now() - t0;
                    images.push(t);
                    if (ecran === null && document.querySelector(cadre))
                        ecran = t;
                    if (document.querySelector(`${cadre} mat-spinner`))
                        attente = true;
                    if (resultat === null && cartes().length) resultat = t;
                    if (t - (resultat ?? 13_800) > 1200)
                        fin({
                            depart,
                            ecran,
                            resultat,
                            attente,
                            images,
                            titres: cartes().map((e) =>
                                e.innerText.replace(/\s+/g, ' ').trim()
                            ),
                        });
                    else requestAnimationFrame(tour);
                };
                element.dispatchEvent(
                    new KeyboardEvent('keydown', {
                        key: 'Enter',
                        code: 'Enter',
                        keyCode: 13,
                        bubbles: true,
                        cancelable: true,
                    })
                );
                requestAnimationFrame(tour);
                return undefined;
            }),
        [CHAMP, PAGE, CARTE] as const
    );
}

/** Five screens and back, 1.5 s each, as the PC's probe does before it. */
async function faireLeTour(page: Page): Promise<void> {
    for (const cle of ['favorites', 'history', 'downloads', 'accounts']) {
        const onglet = page.getByTestId(`bar-tab-${cle}`);
        if (await onglet.isVisible()) await onglet.click();
        else {
            await page.getByTestId('rail-more').click();
            await page.getByTestId(`rail-more-tab-${cle}`).click();
        }
        await pause(1500);
    }
    await page.getByTestId('bar-settings').click();
    await pause(1500);
    await page.getByTestId('bar-brand').click();
    await pause(1500);
}

export async function jouer(
    dataDir: string,
    request: APIRequestContext,
    machine: number
): Promise<void> {
    test.setTimeout(19 * 60_000);
    const debut = Date.now();
    const [calme, tourAvant] = MACHINES[machine];
    await resetMockServers(request, ['xtream']);
    const mot = await unMot(request);
    const premiere = await launchElectronApp(dataDir, { args: CARD });
    await addXtreamPortal(premiere.mainWindow);
    await waitForXtreamWorkspaceReady(premiere.mainWindow);
    await closeElectronAppAndConfirmExit(premiere);

    const lignes: string[] = [];
    const temps = new Map<string, number[]>();
    const mettre = (cle: string, facon: Facon, n: number) => {
        const nom = `${cle} | ${facon}`;
        temps.set(nom, [...(temps.get(nom) ?? []), n]);
    };
    const titres = new Set<string>();
    let plusLong = 0;
    let tours = 0;
    for (let tour = 0; tour < TOURS; tour++) {
        const debutDuTour = Date.now();
        if (debutDuTour - debut + plusLong > 17 * 60_000) break;
        for (const facon of FACONS.map(
            (_, n) => FACONS[(n + tour + machine) % FACONS.length]
        )) {
            const app = await launchElectronApp(dataDir, { args: CARD });
            const page = app.mainWindow;
            try {
                await servir(page);
                if (calme) await page.emulateMedia({ reducedMotion: 'reduce' });
                await page.setViewportSize({ width: 1264, height: 681 });
                // Home's posters, then what the app readies at rest.
                await pause(9000);
                if (tourAvant) await faireLeTour(page);
                await page.evaluate(
                    ([avant, aussitot]) => {
                        localStorage.removeItem('f1-comme-avant');
                        localStorage.removeItem('f2-aussitot');
                        if (avant) localStorage.setItem('f1-comme-avant', '1');
                        if (aussitot) localStorage.setItem('f2-aussitot', '1');
                    },
                    [
                        facon.startsWith('comme avant'),
                        facon === 'en route, aussitôt',
                    ] as const
                );
                await espionner(app.electronApp);
                await pause(500);
                const vu = await chercher(page, mot, 155);
                const demandes = await demandesDe(app.electronApp);
                const [une] = demandes;
                mettre('le 1er résultat', facon, vu.resultat ?? -1);
                mettre('l’écran, sa 1re image', facon, vu.ecran ?? -1);
                mettre(
                    'la base, demandée à',
                    facon,
                    une ? une.arrivee - vu.depart : 9999
                );
                mettre(
                    'la base, sa réponse à',
                    facon,
                    une ? une.reponse - vu.depart : 9999
                );
                mettre('questions à la base', facon, demandes.length);
                mettre('tours avec le rond', facon, vu.attente ? 1 : 0);
                mettre(
                    'la plus longue image',
                    facon,
                    Math.max(
                        0,
                        ...vu.images.slice(1).map((t, n) => t - vu.images[n])
                    )
                );
                const suite = vu.images
                    .slice(0, 12)
                    .filter((t) => t >= (vu.ecran ?? 0) - 1);
                mettre(
                    'ensuite, la plus longue image',
                    facon,
                    Math.max(0, ...suite.slice(1).map((t, n) => t - suite[n]))
                );
                titres.add(JSON.stringify(vu.titres));
                lignes.push(
                    `${facon}, tour ${tour + 1} : ${demandes
                        .map(
                            (d) =>
                                `« ${d.mot} »${d.presque ? ' presque' : ''} de ${d.arrivee - vu.depart} à ${d.reponse - vu.depart}`
                        )
                        .join(
                            ', '
                        )} ; images ${vu.images.slice(0, 12).map((t) => t.toFixed(0)).join(' ')} ; ${vu.titres.length} cartes`
                );
            } finally {
                await closeElectronAppAndConfirmExit(app);
            }
        }
        tours++;
        plusLong = Math.max(plusLong, Date.now() - debutDuTour);
    }

    const resume = [
        `LA BASE DEMANDÉE D’AVANCE, ${calme ? 'SANS' : 'AVEC'} ANIMATIONS, ${tourAvant ? 'APRÈS LE TOUR' : 'TOUT DROIT DEPUIS L’ACCUEIL'} ; ${tours} tours sur ${TOURS}, ${Math.round(plusLong / 1000)} s le plus long ; le mot « ${mot} »`,
        `LES MÊMES RÉSULTATS PARTOUT : ${titres.size === 1 ? 'oui' : `NON, ${titres.size} listes`} ; ${[...titres][0]?.slice(0, 300)}`,
        'LES TEMPS (ms de cette machine), au milieu :',
        ...[...temps]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(
                ([cle, n]) =>
                    `${cle} : ${milieu(n).toFixed(0)} (${n.map((x) => x.toFixed(0)).join(', ')})`
            ),
    ];
    console.log([...resume, ...lignes].join('\n'));
    await ecrire(test.info().outputPath('resume.png'), [...resume, ...lignes]);
    expect(tours, 'three rounds at least').toBeGreaterThan(2);
    expect(titres.size, 'the same results every way').toBe(1);
}
