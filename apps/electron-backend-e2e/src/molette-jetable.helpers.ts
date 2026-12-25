// JETABLE (window 8, 25 Dec 2026): never on master. Films under a real wheel, one way of drawing its cards after the other, each on a
// freshly opened app: what the page's main thread spends for 1,000 px, item by item; then which functions, and how many layers.
import type { APIRequestContext, CDPSession, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronAppAndConfirmExit,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { routeDeterministicArtwork } from './performance/compositing-probe';

/** Each way, over the app that carries en-route.patch: a sheet added, or the gate of its own rules written again. */
const FACONS: Record<string, { feuille?: string; porte?: string }> = {
    base: {},
    pile: { porte: '' },
    etoile: { porte: ':not(:where(.is-scrolling *))' },
    'sans-survol': {
        feuille: 'app-grid-list.is-scrolling mat-card { pointer-events: none }',
    },
};
/** Every « :hover » rule of the page that carries the gate, its gate replaced: how many. */
function reecrire(page: Page, par: string): Promise<number> {
    return page.evaluate((vers) => {
        const porte = /:not\(:where\(\.is-scrolling \.[\w-]+\)\)/g;
        let vues = 0;
        const lire = (regles: CSSRuleList) => {
            for (const regle of Array.from(regles)) {
                if (regle instanceof CSSStyleRule) {
                    const neuve = regle.selectorText.replace(porte, vers);
                    if (neuve !== regle.selectorText) {
                        regle.selectorText = neuve;
                        vues++;
                    }
                }
                if (regle instanceof CSSGroupingRule) lire(regle.cssRules);
            }
        };
        for (const feuille of Array.from(document.styleSheets)) {
            try {
                lire(feuille.cssRules);
            } catch {
                // A sheet of another origin: none of the cards'.
            }
        }
        return vues;
    }, par);
}
const TOURS = 3;
const CARTES = 200;

interface TraceEvent {
    readonly name: string;
    readonly ph: string;
    readonly pid: number;
    readonly tid: number;
    readonly ts: number;
    readonly dur?: number;
    readonly args?: { readonly name?: string; readonly elementCount?: number };
}
type Chiffres = Record<string, number>;

/** What the wheel moved over, and the frames the page drew meanwhile. */
async function rouler(page: Page, sens: 1 | -1): Promise<Chiffres> {
    const depart = await page.evaluate(
        ([cartes, vers]) => {
            const grille = document.querySelector('app-grid-list');
            const baties = [
                ...document.querySelectorAll<HTMLElement>(
                    'app-grid-list mat-card'
                ),
            ];
            if (!grille || !baties.length) throw new Error('no card');
            const premiere = baties[0].offsetTop;
            const colonnes = baties.filter(
                (carte) => carte.offsetTop === premiere
            ).length;
            const suivante = baties[colonnes]?.offsetTop ?? premiere + 340;
            const voulu = (cartes / colonnes) * (suivante - premiere);
            const suivi = {
                haut: grille.scrollTop,
                images: [] as number[],
                fini: false,
            };
            Object.assign(window, { __suivi: suivi });
            const tour = (t: number) => {
                suivi.images.push(t);
                if (!suivi.fini) requestAnimationFrame(tour);
            };
            requestAnimationFrame(tour);
            const cadre = grille.getBoundingClientRect();
            return {
                x: cadre.left + cadre.width / 2,
                y: cadre.top + cadre.height / 2,
                crans: Math.floor(
                    Math.min(voulu, vers < 0 ? grille.scrollTop : Infinity) /
                        100
                ),
            };
        },
        [CARTES, sens] as const
    );
    await page.mouse.move(depart.x, depart.y);
    const envois: Promise<void>[] = [];
    for (let cran = 0; cran < depart.crans; cran++) {
        envois.push(page.mouse.wheel(0, sens * 100));
        await page.waitForTimeout(25);
    }
    await Promise.all(envois);
    return page.evaluate(
        () =>
            new Promise<Record<string, number>>((fin) => {
                const grille = document.querySelector(
                    'app-grid-list'
                ) as HTMLElement;
                const { __suivi: suivi } = window as unknown as {
                    __suivi: { haut: number; images: number[]; fini: boolean };
                };
                let haut = grille.scrollTop;
                let calme = performance.now();
                const guetter = () => {
                    const t = performance.now();
                    if (grille.scrollTop !== haut) {
                        haut = grille.scrollTop;
                        calme = t;
                    }
                    if (t - calme < 400) {
                        requestAnimationFrame(guetter);
                        return;
                    }
                    suivi.fini = true;
                    const ecarts = suivi.images
                        .slice(1)
                        .map((image, at) => image - suivi.images[at]);
                    fin({
                        px: Math.abs(haut - suivi.haut),
                        images: ecarts.length,
                        lentes: ecarts.filter((ecart) => ecart > 25).length,
                        perdu: ecarts.reduce(
                            (somme, ecart) =>
                                somme + Math.max(0, ecart - 1000 / 60),
                            0
                        ),
                        cartes: document.querySelectorAll('mat-card').length,
                    });
                };
                requestAnimationFrame(guetter);
            })
    );
}

/** Each event's own time, its children taken off: on the page's main thread; elsewhere, only how many tiles were drawn. */
function depouiller(evenements: readonly TraceEvent[]): Chiffres {
    const fils = new Map<string, TraceEvent[]>();
    const principaux = new Set<string>();
    const sommes: Chiffres = {};
    for (const e of evenements) {
        const fil = `${e.pid}/${e.tid}`;
        if (e.name === 'thread_name' && e.args?.name === 'CrRendererMain') {
            principaux.add(fil);
        }
        if (e.ph !== 'X') continue;
        if (e.name === 'UpdateLayoutTree') {
            const combien = e.args?.elementCount ?? 0;
            sommes['restyles'] = (sommes['restyles'] ?? 0) + combien;
            sommes['restyles-max'] = Math.max(
                sommes['restyles-max'] ?? 0,
                combien
            );
        }
        if (e.name === 'RasterTask') {
            sommes['tuiles'] = (sommes['tuiles'] ?? 0) + 1;
        }
        const liste = fils.get(fil);
        if (liste) liste.push(e);
        else fils.set(fil, [e]);
    }
    for (const [fil, liste] of fils) {
        if (!principaux.has(fil)) continue;
        liste.sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0));
        const ouverts: { fin: number; nom: string }[] = [];
        for (const e of liste) {
            const duree = (e.dur ?? 0) / 1000;
            while (ouverts.length && ouverts[ouverts.length - 1].fin <= e.ts) {
                ouverts.pop();
            }
            sommes[e.name] = (sommes[e.name] ?? 0) + duree;
            const parent = ouverts[ouverts.length - 1];
            if (parent) sommes[parent.nom] -= duree;
            ouverts.push({ fin: e.ts + (e.dur ?? 0), nom: e.name });
        }
    }
    return sommes;
}

const METRIQUES: Record<string, string> = {
    TaskDuration: 'travail',
    ScriptDuration: 'code',
    RecalcStyleDuration: 'styles',
    LayoutDuration: 'places',
};

async function metriques(cdp: CDPSession): Promise<Chiffres> {
    const { metrics } = await cdp.send('Performance.getMetrics');
    return Object.fromEntries(
        metrics.map(({ name, value }) => [name, value * 1000])
    );
}

/** One wheel, its frames, its metrics and its trace, for 1,000 px. */
async function mesurer(
    cdp: CDPSession,
    page: Page,
    sens: 1 | -1
): Promise<Chiffres> {
    const evenements: TraceEvent[] = [];
    const noter = ({ value }: { value: unknown[] }) => {
        for (const e of value) evenements.push(e as TraceEvent);
    };
    cdp.on('Tracing.dataCollected', noter);
    await cdp.send('Tracing.start', {
        transferMode: 'ReportEvents',
        traceConfig: {
            recordMode: 'recordAsMuchAsPossible',
            includedCategories: [
                'devtools.timeline',
                'toplevel',
                'cc',
                'blink',
            ],
        },
    });
    const avant = await metriques(cdp);
    const roule = await rouler(page, sens);
    const apres = await metriques(cdp);
    const fini = new Promise<void>((ok) =>
        cdp.once('Tracing.tracingComplete', () => ok())
    );
    await cdp.send('Tracing.end');
    await fini;
    cdp.off('Tracing.dataCollected', noter);
    const mille = roule['px'] / 1000;
    const dit: Chiffres = { px: roule['px'], cartes: roule['cartes'] };
    for (const cle of ['images', 'lentes', 'perdu']) {
        dit[cle] = roule[cle] / mille;
    }
    for (const [nom, court] of Object.entries(METRIQUES)) {
        dit[court] = (apres[nom] - avant[nom]) / mille;
    }
    for (const [nom, ms] of Object.entries(depouiller(evenements))) {
        dit[`t:${nom}`] = nom === 'restyles-max' ? ms : ms / mille;
    }
    return dit;
}

const milieu = (valeurs: readonly number[]): number =>
    [...valeurs].sort((a, b) => a - b)[Math.floor(valeurs.length / 2)] ?? 0;

/** The text over the page, in a picture: the run's public page keeps it. */
async function montrer(page: Page, nom: string, lignes: readonly string[]) {
    await page.evaluate((dit) => {
        const place = document.createElement('pre');
        place.id = 'mesures';
        place.textContent = dit;
        place.style.cssText =
            'position:fixed;inset:0;z-index:99999;margin:0;padding:8px;background:#fff;color:#000;font:12px/14px monospace;white-space:pre';
        document.body.append(place);
    }, lignes.join('\n'));
    await page.screenshot({ path: test.info().outputPath(nom) });
    await page.evaluate(() => document.getElementById('mesures')?.remove());
}

const COLONNES: readonly (readonly [string, string])[] = [
    ['travail', 'travail'],
    ['code', 'code'],
    ['styles', 'styles'],
    ['places', 'places'],
    ['calques', 't:PaintArtifactCompositor::Update'],
    ['peindre', 't:Paint'],
    ['prepeind', 't:Blink.PrePaint.UpdateTime'],
    ['toucher', 't:HitTest'],
    ['observer', 't:IntersectionObserverController::computeIntersections'],
    ['tuiles', 't:tuiles'],
    ['restyles', 't:restyles'],
    ['au plus', 't:restyles-max'],
    ['lentes', 'lentes'],
    ['perdu', 'perdu'],
    ['px', 'px'],
    ['cartes', 'cartes'],
];

function tableau(releves: Map<string, Chiffres[]>): string[] {
    const ligne = (cases: readonly string[]) =>
        cases
            .map((dit, at) => (at ? dit.padStart(9) : dit.padEnd(16)))
            .join('');
    const lignes = [ligne(['pour 1 000 px', ...COLONNES.map(([nom]) => nom)])];
    for (const [facon, passages] of releves) {
        lignes.push(
            ligne([
                facon,
                ...COLONNES.map(([, cle]) =>
                    milieu(passages.map((p) => p[cle] ?? 0)).toFixed(1)
                ),
            ])
        );
        lignes.push(
            ligne([
                '',
                ...passages.map((p) => (p['travail'] ?? 0).toFixed(1)),
                ' <- travail, chaque tour',
            ])
        );
        for (const cle of ['styles', 'perdu']) {
            lignes.push(
                ligne([
                    '',
                    ...passages.map((p) => (p[cle] ?? 0).toFixed(1)),
                    ` <- ${cle}, chaque tour`,
                ])
            );
        }
    }
    const base = releves.get('base') ?? [];
    const noms = [...new Set(base.flatMap((p) => Object.keys(p)))].filter((n) =>
        n.startsWith('t:')
    );
    lignes.push('', 'base, le reste du fil principal :');
    lignes.push(
        ...noms
            .map((nom) => ({
                nom,
                ms: milieu(base.map((p) => p[nom] ?? 0)),
            }))
            .sort((a, b) => b.ms - a.ms)
            .slice(0, 22)
            .map(
                ({ nom, ms }) => `${ms.toFixed(1).padStart(8)}  ${nom.slice(2)}`
            )
    );
    return lignes;
}

/** Which functions the wheel runs, by their own time, and by whom they were called. */
async function fonctions(cdp: CDPSession, page: Page): Promise<string[]> {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
    await cdp.send('Profiler.start');
    const roule = await rouler(page, 1);
    const { profile } = await cdp.send('Profiler.stop');
    const parents = new Map<number, number>();
    const noeuds = new Map(profile.nodes.map((n) => [n.id, n]));
    for (const n of profile.nodes) {
        for (const enfant of n.children ?? []) parents.set(enfant, n.id);
    }
    const nomDe = (id: number): string => {
        const cadre = noeuds.get(id)?.callFrame;
        const ou = (cadre?.url ?? '').split('/').pop() ?? '';
        return `${cadre?.functionName || '(anonyme)'} ${ou.slice(0, 26)}:${(cadre?.lineNumber ?? 0) + 1}`;
    };
    const propre = new Map<string, number>();
    const entier = new Map<string, number>();
    const ajouter = (dans: Map<string, number>, nom: string, us: number) =>
        dans.set(nom, (dans.get(nom) ?? 0) + us);
    (profile.samples ?? []).forEach((id, at) => {
        const us = profile.timeDeltas?.[at] ?? 0;
        ajouter(propre, nomDe(id), us);
        const vus = new Set<string>();
        for (let la: number | undefined = id; la; la = parents.get(la)) {
            const nom = nomDe(la);
            if (!vus.has(nom)) ajouter(entier, nom, us);
            vus.add(nom);
        }
    });
    const mille = roule['px'] / 1000;
    const haut = (de: Map<string, number>, combien: number) =>
        [...de]
            .filter(([nom]) => !/^\((root|idle|program)\)/.test(nom))
            .sort((a, b) => b[1] - a[1])
            .slice(0, combien)
            .map(
                ([nom, us]) =>
                    `${(us / 1000 / mille).toFixed(2).padStart(7)} ${nom.slice(0, 74)}`
            );
    const [aEux, enTout] = [haut(propre, 46), haut(entier, 46)];
    return aEux.map((dit, at) => `${dit.padEnd(84)}${enTout[at] ?? ''}`);
}

/** How many layers the page holds on the way, at each new tree. */
async function calques(cdp: CDPSession, page: Page): Promise<string> {
    const combien: number[] = [];
    const noter = ({ layers }: { layers?: unknown[] }) =>
        combien.push(layers?.length ?? 0);
    cdp.on('LayerTree.layerTreeDidChange', noter);
    await cdp.send('LayerTree.enable');
    await rouler(page, 1);
    await cdp.send('LayerTree.disable');
    cdp.off('LayerTree.layerTreeDidChange', noter);
    return `${combien.length} arbres, ${milieu(combien)} calques au milieu, ${Math.max(0, ...combien)} au plus`;
}

export async function jouerLeBanc(
    dataDir: string,
    request: APIRequestContext,
    noms: readonly string[],
    apart = false
) {
    test.setTimeout(2_400_000);
    await resetMockServers(request, ['xtream']);
    const premiere = await launchElectronApp(dataDir);
    await addXtreamPortal(premiere.mainWindow);
    await waitForXtreamWorkspaceReady(premiere.mainWindow);
    await closeElectronAppAndConfirmExit(premiere);

    /** The app opened again, Films at its top, drawn that way. */
    const avec = async (
        facon: string,
        faire: (cdp: CDPSession, page: Page) => Promise<void>
    ) => {
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await routeDeterministicArtwork(page);
            await page.setViewportSize({ width: 1264, height: 681 });
            await page.getByTestId('bar-tab-movies').click();
            await expect(
                page.locator('app-grid-list .stream-icon.is-loaded').first()
            ).toBeVisible({ timeout: 30_000 });
            const { feuille, porte } = FACONS[facon];
            if (feuille) await page.addStyleTag({ content: feuille });
            if (porte !== undefined) {
                expect(await reecrire(page, porte)).toBeGreaterThan(5);
            }
            await page.waitForTimeout(2_500);
            const cdp = await app.electronApp.context().newCDPSession(page);
            await cdp.send('Performance.enable');
            await faire(cdp, page);
        } finally {
            await closeElectronAppAndConfirmExit(app);
        }
    };

    const descente = new Map<string, Chiffres[]>();
    const remontee = new Map<string, Chiffres[]>();
    for (const nom of noms) {
        descente.set(nom, []);
        remontee.set(nom, []);
    }
    for (let tour = 0; tour < (apart ? 0 : TOURS); tour++) {
        // Each round starts with another way: none is always the first.
        const ordre = noms.map((_, at) => noms[(at + tour * 3) % noms.length]);
        for (const nom of ordre) {
            await avec(nom, async (cdp, page) => {
                descente.get(nom)?.push(await mesurer(cdp, page, 1));
                await page.waitForTimeout(600);
                remontee.get(nom)?.push(await mesurer(cdp, page, -1));
            });
        }
    }
    const comptes: string[] = [];
    for (const nom of apart ? noms : []) {
        await avec(nom, async (cdp, page) => {
            comptes.push(`${nom.padEnd(16)}${await calques(cdp, page)}`);
        });
    }
    let dites: string[] = [];
    if (apart) {
        await avec('base', async (cdp, page) => {
            dites = await fonctions(cdp, page);
        });
    }
    await avec('base', async (_, page) => {
        if (!apart) {
            await montrer(page, 'molette-descente.png', [
                'LA DESCENTE, jamais vues',
                ...tableau(descente),
            ]);
            await montrer(page, 'molette-remontee.png', [
                'LA REMONTEE, deja vues',
                ...tableau(remontee),
            ]);
            return;
        }
        await montrer(page, 'molette-fonctions.png', [
            'LES FONCTIONS, ms pour 1 000 px : a elles (gauche), avec ce qu’elles appellent (droite)',
            ...dites,
        ]);
        await montrer(page, 'molette-calques.png', comptes);
    });
    if (apart) return;
    expect(descente.get('base')?.every(({ px }) => px > 5_000)).toBe(true);
}
