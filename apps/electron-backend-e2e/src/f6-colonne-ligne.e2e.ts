// THROWAWAY (window 6, 25 Dec 2026), never on master: a measure. The very
// first time Films opens after a launch, the line « 1 in another language »
// comes from a file read after the click: is the list of categories painted
// without it, then pushed down under the mouse? Series, opened next, has the
// file already: the witness.
import type { Page } from '@playwright/test';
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

const LANCEMENTS = 6;
const PAGES = [
    ['movies', 'VOD - ACTION'],
    ['series', 'SERIES - DRAME'],
] as const;

interface Vu {
    readonly liste: number | null;
    readonly ligne: number | null;
    /** The painted pictures: when, the first category's top, the line there. */
    readonly images: readonly (readonly [number, number | null, boolean])[];
    /** What Chrome saw move between two pictures. */
    readonly sauts: readonly string[];
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

function annoncer(titre: string, texte: string): void {
    const propre = texte
        .replaceAll('%', '%25')
        .replaceAll('\r', '')
        .replaceAll('\n', '%0A');
    console.log(`\n::notice title=${titre}::${propre.slice(0, 3900)}`);
}

/** One click on the bar, everything noted from the page's own clock. */
async function ouvrir(
    page: Page,
    onglet: string,
    categorie: string
): Promise<Vu> {
    await page.evaluate((nom) => {
        const premiere = () =>
            Array.from(
                document.querySelectorAll(
                    'app-workspace-context-panel .category-item[data-category-id]'
                )
            ).find((un) => un.textContent?.includes(nom));
        const ligne = () =>
            document.querySelector(
                'app-workspace-context-panel [data-test-id="context-foreign-hidden-chip"]'
            );
        const vu = {
            clic: 0,
            fini: false,
            images: [] as [number, number | null, boolean][],
            ligne: null as number | null,
            liste: null as number | null,
            sauts: [] as string[],
        };
        addEventListener(
            'pointerdown',
            () => {
                vu.clic = performance.now();
                vu.liste = null;
                vu.ligne = null;
                vu.images = [];
            },
            { capture: true, once: true }
        );
        const noter = () => {
            const t = performance.now() - vu.clic;
            if (vu.liste === null && premiere()) vu.liste = t;
            if (vu.ligne === null && ligne()) vu.ligne = t;
        };
        const guet = new MutationObserver(noter);
        guet.observe(document.body, { childList: true, subtree: true });
        const sauts = new PerformanceObserver((liste) => {
            for (const saut of liste.getEntries() as unknown as {
                startTime: number;
                sources: {
                    node: Node | null;
                    previousRect: DOMRect;
                    currentRect: DOMRect;
                }[];
            }[])
                for (const { node, previousRect, currentRect } of saut.sources)
                    vu.sauts.push(
                        `+${(saut.startTime - vu.clic).toFixed(0)} ms ${node instanceof Element ? `${node.localName}.${node.classList[0] ?? ''}` : '?'} ${previousRect.top.toFixed(0)} → ${currentRect.top.toFixed(0)}`
                    );
        });
        sauts.observe({ type: 'layout-shift' });
        // After each picture is painted, what it showed.
        const canal = new MessageChannel();
        canal.port1.onmessage = () => {
            const haut = premiere()?.getBoundingClientRect().top ?? null;
            const derniere = vu.images[vu.images.length - 1];
            const la = !!ligne();
            if (!derniere || derniere[1] !== haut || derniere[2] !== la)
                vu.images.push([performance.now() - vu.clic, haut, la]);
        };
        const tour = () => {
            canal.port2.postMessage(0);
            if (!vu.fini) requestAnimationFrame(tour);
        };
        requestAnimationFrame(tour);
        Object.assign(globalThis, {
            __f6colonne: Object.assign(vu, {
                arreter() {
                    vu.fini = true;
                    guet.disconnect();
                    sauts.disconnect();
                },
            }),
        });
    }, categorie);
    await page.locator(`[data-test-id="bar-tab-${onglet}"]`).click();
    await expect(
        page
            .locator('app-workspace-context-panel')
            .getByTestId('context-foreign-hidden-chip')
    ).toBeVisible({ timeout: 30_000 });
    await pause(1500);
    return page.evaluate((): Vu => {
        const s = (
            globalThis as unknown as {
                __f6colonne: Vu & { arreter(): void };
            }
        ).__f6colonne;
        s.arreter();
        return {
            images: s.images,
            ligne: s.ligne,
            liste: s.liste,
            sauts: s.sauts,
        };
    });
}

test('@electron @xtream the first opening of Films after a launch: does its list of categories jump', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(12 * 60_000);
    const lignes: string[] = [];
    const films: string[] = [];
    let etape = 'the account';
    let lus = 0;
    try {
        await resetMockServers(request, ['xtream']);
        const premiere = await launchElectronApp(dataDir);
        try {
            await addXtreamPortal(premiere.mainWindow, {
                password: 'ecoute',
                username: 'ecoute',
            });
            await waitForXtreamWorkspaceReady(premiere.mainWindow);
            const compte = xtreamPlaylistIdFromUrl(premiere.mainWindow.url());
            if (!compte)
                throw new Error(`no account: ${premiere.mainWindow.url()}`);
            await waitForXtreamImportCompleted(
                premiere.mainWindow,
                compte,
                120_000
            );
            // Each page seen once: how many is known, from a launch to the next.
            for (const [onglet, categorie] of PAGES)
                await ouvrir(premiere.mainWindow, onglet, categorie);
        } finally {
            await closeElectronAppAndConfirmExit(premiere);
        }
        for (let n = 1; n <= LANCEMENTS; n++) {
            etape = `launch ${n}`;
            const app = await launchElectronApp(dataDir);
            try {
                const page = app.mainWindow;
                await page.setViewportSize({ height: 681, width: 1264 });
                // The start over, the bar's pages read at rest too.
                await pause(10_000);
                for (const [onglet, categorie] of PAGES) {
                    etape = `launch ${n}, ${onglet}`;
                    const vu = await ouvrir(page, onglet, categorie);
                    const images = vu.images
                        .map(
                            ([t, haut, la]) =>
                                `+${t.toFixed(0)} ${haut === null ? 'pas de liste' : `liste à ${haut.toFixed(0)}`}${la ? ', la ligne' : ''}`
                        )
                        .join(' | ');
                    // The first category moved from one picture to another:
                    // the line may still be missing, its place kept.
                    const hauts = vu.images.flatMap(([, haut]) =>
                        haut === null ? [] : [haut]
                    );
                    const saute = hauts.some(
                        (haut) => Math.abs(haut - hauts[0]) > 0.5
                    );
                    if (onglet === 'movies') {
                        films.push(
                            hauts.length === 0
                                ? 'rien vu'
                                : saute
                                  ? 'SAUTE'
                                  : 'ne saute pas'
                        );
                    }
                    lignes.push(
                        `${n}, ${onglet} : ${saute ? 'SAUTE' : 'ne saute pas'} ; dans la page, la liste à +${vu.liste?.toFixed(1)}, la ligne à +${vu.ligne?.toFixed(1)} ms ; images : ${images} ; Chromium : ${vu.sauts.slice(0, 4).join(', ') || 'rien ne bouge'}`
                    );
                    lus++;
                }
            } finally {
                await closeElectronAppAndConfirmExit(app);
            }
        }
    } catch (error) {
        annoncer(
            'COLONNE panne',
            `${etape} : ${((error as Error).stack ?? String(error)).slice(0, 2500)}`
        );
        throw error;
    } finally {
        let bloc = '';
        let n = 1;
        for (const ligne of lignes) {
            if (bloc.length + ligne.length > 2900) {
                annoncer(`COLONNE ${n++}`, bloc);
                bloc = '';
            }
            bloc += `${ligne}\n`;
        }
        annoncer(`COLONNE ${n}`, bloc);
    }
    expect(lus).toBe(LANCEMENTS * PAGES.length);
    // Films alone is judged: Series' page moves whole on this account, whose
    // series have no date the showcase can read (ETAT.md, 04:48).
    expect(films).toEqual(Array(LANCEMENTS).fill('ne saute pas'));
});
