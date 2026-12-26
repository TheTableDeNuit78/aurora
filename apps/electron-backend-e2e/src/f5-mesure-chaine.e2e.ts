import { join } from 'node:path';
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    ecrire,
    fabriquer,
    fournisseur,
    milieu,
    pause,
    ROW,
    SIDE,
} from './f5-mesures.support';

// UNE MESURE JETABLE, jamais commitée (la 5, 26 déc. 2026) : une chaîne ouverte
// depuis sa tuile, l'app d'avant et le remède, en alternance dans la même app
// (`globalThis.__f5c`, 0 ou 1).
const FACONS = ["l'app d'avant", 'le remède'];
const COMPTES = [
    { nom: 'moyen', cle: 'large', quoi: '200 chaînes par catégorie' },
    { nom: 'gros', cle: 'performance', quoi: '1 000 chaînes par catégorie' },
];
const TUILE = 'app-grid-list.live-all-items-grid mat-card';
const CATEGORIE = '.category-item:not(.category-item--selected)';
const PLIE =
    '.g-collapse[aria-expanded="false"], .epg-timeline__collapse[aria-expanded="false"]';
const LOIN = 3;
const CHAUFFE = 2;
const PAIRES = 12;

const RUBAN = '.epg-timeline__ribbon:not(.epg-timeline__ribbon--skeleton)';
const COLONNE = 'la colonne';
const GUIDE = 'le guide';
const TROU = 'LE PLUS LONG TROU ENTRE DEUX IMAGES';
// La colonne qu'on voit : bâtie d'avance (remede-e), elle est déjà dans la page.
const VUE = SIDE.replace('.sidebar', '.sidebar:not([data-ahead])');
const VUS: [string, string][] = [
    ['le lecteur', 'app-web-player-view'],
    [COLONNE, `${VUE} ${ROW}`],
    ['sa ligne allumée', `${VUE} .channel-list-item.active`],
    ['la boîte du guide', '.epg--inline'],
    ['la place du guide (gris)', '.epg-timeline__ribbon--skeleton'],
    [GUIDE, `${RUBAN} .epg-timeline__block`],
    ['le trait de l’heure', `${RUBAN} .epg-timeline__playhead`],
];
const PLACES: [string, string][] = [
    ['le lecteur', 'app-web-player-view'],
    ['la boîte du guide', '.epg--inline'],
    ['la 1re ligne de la colonne', `${VUE} ${ROW}`],
];

interface Ouverture {
    marques: Record<string, number>;
    images: number[];
    places: string[];
    survolee: boolean;
}

/**
 * Dans la page : le clic, puis chaque image pendant `duree` ms. Une étape est
 * datée quand l'image où elle est née est dessinée (une tâche pressée, posée
 * dans l'image, passe juste après son dessin), pas quand elle est dans la page.
 */
function ouvrirTuile({
    sur,
    n,
    duree,
    vus,
    places,
}: {
    sur: string;
    n: number;
    duree: number;
    vus: [string, string][];
    places: [string, string][];
}): Promise<Ouverture> {
    const survolee = document.querySelector<HTMLElement>(`${sur}:hover`);
    const tuile =
        survolee ?? Array.from(document.querySelectorAll<HTMLElement>(sur))[n];
    if (!tuile) throw new Error(`pas de tuile ${n}`);
    const { scheduler } = globalThis as unknown as {
        scheduler: {
            postTask(f: () => void, o: { priority: string }): Promise<void>;
        };
    };
    const marques: Record<string, number> = {};
    const images: number[] = [];
    const vues = new Map<string, string>();
    const dites: string[] = [];
    return new Promise((fini) => {
        let debut = 0;
        let derniere = 0;
        const image = () => {
            const t = performance.now() - debut;
            images.push(t - derniere);
            derniere = t;
            const neufs = vus.filter(
                ([nom, s]) => !(nom in marques) && document.querySelector(s)
            );
            for (const [nom] of neufs) marques[nom] = t;
            if (neufs.length)
                void scheduler.postTask(
                    () => {
                        const dessinee = performance.now() - debut;
                        for (const [nom] of neufs) marques[nom] = dessinee;
                    },
                    { priority: 'user-blocking' }
                );
            // Seulement dans les tours à part : lire une place force la mise
            // en page.
            for (const [nom, s] of places) {
                const r = document.querySelector(s)?.getBoundingClientRect();
                const ou = r
                    ? [r.x, r.y, r.width, r.height]
                          .map((x) => Math.round(x))
                          .join(' ')
                    : 'absente';
                if (vues.get(nom) !== ou) {
                    vues.set(nom, ou);
                    dites.push(`${nom} à ${t.toFixed(0)} ms : ${ou}`);
                }
            }
            if (t < duree) requestAnimationFrame(image);
            else
                fini({ marques, images, places: dites, survolee: !!survolee });
        };
        requestAnimationFrame(() => {
            debut = performance.now();
            tuile.click();
            marques['le clic est traité'] = performance.now() - debut;
            requestAnimationFrame(image);
        });
    });
}

/** Des tuiles neuves, aucune chaîne ouverte, la souris posée sur l'une. */
async function auxTuiles(page: Page, i: number): Promise<number> {
    await page.mouse.move(2, 2);
    // Une chaîne joue : « précédent » l'arrête et rend les tuiles ; quitter
    // Direct la laisserait jouer, et il se rouvrirait sur elle.
    if (await page.locator('app-web-player-view').count()) {
        await page.keyboard.press('Alt+ArrowLeft');
        await expect(page.locator('app-web-player-view')).toHaveCount(0);
    } else await page.getByTestId('bar-tab-live').click();
    await expect(page.locator(TUILE).first()).toBeVisible({ timeout: 30_000 });
    const nombre = await page.evaluate(
        ({ s, rang }) => {
            const bonnes = Array.from(
                document.querySelectorAll<HTMLElement>(s)
            ).filter((e) => {
                const combien = Number(
                    (
                        e.querySelector('.item-count')?.textContent ?? ''
                    ).replace(/\D/g, '')
                );
                return (
                    e.getBoundingClientRect().width > 0 &&
                    combien >= 60 &&
                    combien <= 2000
                );
            });
            bonnes[rang % bonnes.length]?.click();
            return bonnes.length;
        },
        { s: CATEGORIE, rang: i }
    );
    expect(nombre).toBeGreaterThan(1);
    await pause(1800);
    await expect(page.locator('app-web-player-view')).toHaveCount(0);
    const tuiles = await page.locator(TUILE).count();
    expect(tuiles).toBeGreaterThan(5);
    const n = Math.min(LOIN, tuiles - 1);
    // Le survol d'abord, comme une vraie main : la tuile y lit son programme.
    await page.locator(TUILE).nth(n).hover();
    await pause(500);
    return n;
}

for (const { nom, cle, quoi } of COMPTES)
    test(`@electron @aurora ouvrir une chaîne depuis sa tuile, avant et après, le compte ${nom} (la 5, une mesure)`, async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(900_000);
        await resetMockServers(request, ['xtream']);
        const serveur = await fournisseur(
            fabriquer(join(dataDir, 'morceaux'))
        );
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const mesures: string[] = [];
        const details: string[] = [];
        const rates: string[] = [];
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: cle,
                password: cle,
                serverUrl: serveur.origine,
            });
            await waitForXtreamWorkspaceReady(page);
            let i = 0;
            const geste = async (v: number, duree = 1200, places = false) => {
                await page.evaluate((x) => {
                    (globalThis as { __f5c?: number }).__f5c = x;
                }, v);
                // Une catégorie par paire, la même pour les deux façons.
                const n = await auxTuiles(page, i >> 1);
                i++;
                return page.evaluate(ouvrirTuile, {
                    sur: TUILE,
                    n,
                    duree,
                    vus: VUS,
                    places: places ? PLACES : [],
                });
            };

            // Une chaîne d'abord, pas comptée : le code de l'écran se charge,
            // et le guide se déplie s'il était plié.
            await geste(0);
            if (await page.locator(PLIE).first().isVisible())
                await page.locator(PLIE).first().click();
            await pause(700);
            i = 0;

            const par: Ouverture[][] = FACONS.map(() => []);
            for (let k = 0; k < CHAUFFE + PAIRES; k++)
                for (const v of k % 2 ? [1, 0] : [0, 1]) {
                    const r = await geste(v);
                    if (k >= CHAUFFE) par[v].push(r);
                }
            for (const l of par)
                for (const r of l) r.marques[TROU] = Math.max(...r.images);

            const dire = (l: number[]) =>
                (l.length
                    ? `${milieu(l).toFixed(0).padStart(4)} (${Math.min(...l).toFixed(0)} à ${Math.max(...l).toFixed(0)}) ${l.length}x`
                    : '   jamais'
                ).padEnd(22);
            const noms = ['le clic est traité', ...VUS.map(([x]) => x), TROU];
            mesures.push(
                `=== UNE CHAÎNE OUVERTE DEPUIS SA TUILE, compte ${nom} (${quoi}), ${PAIRES} paires ; ms après le clic, l'image dessinée`,
                `milieu (le plus court à le plus long) : ${FACONS.join(' | ')} | l'écart de chaque paire, son milieu, et combien viennent plus tôt`,
                ...noms.map((x) => {
                    const ecarts = par[0].flatMap(({ marques }, k) => {
                        const apres = par[1][k]?.marques[x];
                        return x in marques && apres !== undefined
                            ? [apres - marques[x]]
                            : [];
                    });
                    const l = (v: number) =>
                        par[v].flatMap(({ marques }) =>
                            x in marques ? [marques[x]] : []
                        );
                    return `${dire(l(0))} ${dire(l(1))} ${(ecarts.length ? milieu(ecarts).toFixed(0) : '-').padStart(4)} ${`${ecarts.filter((e) => e < 0).length}/${ecarts.length}`.padEnd(6)} ${x}`;
                })
            );
            par.forEach((l, v) =>
                details.push(
                    `=== ${FACONS[v]}, chaque geste ; la souris sur sa tuile ${l.filter(({ survolee }) => survolee).length} fois sur ${l.length}`,
                    ...[COLONNE, GUIDE, TROU].map(
                        (x) =>
                            `${x} : ${l.map(({ marques }) => marques[x]?.toFixed(0) ?? '-').join(', ')}`
                    ),
                    `les 5 premières images : ${l.map(({ images }) => images.slice(0, 5).map((x) => x.toFixed(0)).join('+')).join(' | ')}`
                )
            );

            // Rien ne saute : les places, image par image, dans des tours à part.
            i = 2 * (CHAUFFE + PAIRES);
            for (const v of [0, 1]) {
                const { places } = await geste(v, 1200, true);
                details.push(
                    `=== LES PLACES (x y largeur hauteur), ${FACONS[v]}`,
                    ...places
                );
                await pause(1500);
                await page.screenshot({
                    path: test
                        .info()
                        .outputPath(`ecran-${nom}-${v ? 'apres' : 'avant'}.png`),
                });
            }
            expect(par.map((l) => l.length)).toEqual([PAIRES, PAIRES]);
            for (const l of par)
                for (const { marques } of l) {
                    expect(marques).toHaveProperty(COLONNE);
                    expect(marques).toHaveProperty(GUIDE);
                }
        } catch (e) {
            rates.push(`RATÉ : ${String(e).slice(0, 600)}`);
        } finally {
            details.push(...rates);
            console.log([...mesures, ...details].join('\n'));
            const vers = (x: string) => test.info().outputPath(`${x}-${nom}.png`);
            await ecrire(vers('mesures'), mesures.length ? mesures : rates);
            await ecrire(vers('details'), details);
            await closeElectronApp(app);
            serveur.fermer();
        }
        expect(rates).toEqual([]);
    });
