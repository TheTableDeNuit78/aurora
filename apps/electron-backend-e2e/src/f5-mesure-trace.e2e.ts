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
import { profilDeLApp } from './f5-profil.support';
import { tracer } from './f5-trace.support';

// UNE MESURE JETABLE, jamais commitée (la 5, 26 déc. 2026) : ce qui se bâtit
// d'un trait (52 à 81 ms d'écran figé dans l'exe) au clic sur une tuile de
// Direct. Les étapes, la trace de Chromium, puis le profil de l'app.
const COMPTES = [
    { nom: 'moyen', cle: 'large', quoi: '200 chaînes par catégorie' },
    { nom: 'gros', cle: 'performance', quoi: '1 000 chaînes par catégorie' },
];
const TUILE = 'app-grid-list.live-all-items-grid mat-card';
const CATEGORIE = '.category-item:not(.category-item--selected)';
const PLIE =
    '.g-collapse[aria-expanded="false"], .epg-timeline__collapse[aria-expanded="false"]';
const LOIN = 30;
const TOURS = 8;
const CHAUFFE = 2;

interface Ouverture {
    marques: Record<string, number>;
    images: number[];
    longues: string[];
}

/** Dans la page : le clic, puis chaque image pendant `duree` ms. */
function ouvrirTuile({
    sur,
    n,
    duree,
    vus,
}: {
    sur: string;
    n: number;
    duree: number;
    vus: [string, string][];
}): Promise<Ouverture> {
    const tuile = Array.from(document.querySelectorAll<HTMLElement>(sur))[n];
    if (!tuile) throw new Error(`pas de tuile ${n}`);
    const marques: Record<string, number> = {};
    const images: number[] = [];
    const longues: string[] = [];
    let debut = 0;
    const d = (t: number) => Math.round(t - debut);
    const guet = new PerformanceObserver((liste) => {
        for (const e of liste.getEntries()) {
            const l = e as PerformanceEntry & {
                renderStart: number;
                styleAndLayoutStart: number;
                scripts: {
                    invoker: string;
                    duration: number;
                    startTime: number;
                    forcedStyleAndLayoutDuration: number;
                }[];
            };
            longues.push(
                `${d(l.startTime)}→${d(l.startTime + l.duration)} (rendu ${d(l.renderStart)}, style ${d(l.styleAndLayoutStart)}) : ${l.scripts
                    .filter((s) => s.duration >= 3)
                    .map(
                        (s) =>
                            `${s.invoker.slice(0, 48)} ${d(s.startTime)}+${Math.round(s.duration)}${s.forcedStyleAndLayoutDuration > 1 ? ` (forcé ${Math.round(s.forcedStyleAndLayoutDuration)})` : ''}`
                    )
                    .join(' ; ')}`
            );
        }
    });
    guet.observe({ type: 'long-animation-frame' });
    return new Promise((fini) => {
        let derniere = 0;
        const image = () => {
            const t = performance.now() - debut;
            images.push(t - derniere);
            derniere = t;
            for (const [nom, s] of vus)
                if (!(nom in marques) && document.querySelector(s))
                    marques[nom] = t;
            if (t < duree) requestAnimationFrame(image);
            else {
                guet.disconnect();
                fini({ marques, images, longues });
            }
        };
        requestAnimationFrame(() => {
            debut = performance.now();
            performance.mark('f5-clic');
            tuile.click();
            marques['le clic est traité'] = performance.now() - debut;
            requestAnimationFrame(image);
        });
    });
}

const RUBAN = '.epg-timeline__ribbon:not(.epg-timeline__ribbon--skeleton)';
const VUS: [string, string][] = [
    ['le lecteur', 'app-web-player-view'],
    ['la vidéo', 'app-web-player-view video'],
    ['la colonne', `${SIDE} ${ROW}`],
    ['sa ligne allumée', `${SIDE} .channel-list-item.active`],
    ['la place du guide', '.epg-timeline__ribbon--skeleton'],
    ['le guide', `${RUBAN} .epg-timeline__block`],
    ['le trait de l’heure', `${RUBAN} .epg-timeline__playhead`],
];

/** Des tuiles neuves, aucune chaîne ouverte : le chemin de la 4. */
async function auxTuiles(page: Page, i: number): Promise<number> {
    await page.getByTestId('bar-settings').first().click();
    await expect(page.getByTestId('settings-page-header')).toBeVisible();
    await page.getByTestId('bar-tab-live').click();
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
    // Le guide des tuiles vues se demande : fini avant le geste.
    await pause(2500);
    await expect(page.locator('app-web-player-view')).toHaveCount(0);
    const tuiles = await page.locator(TUILE).count();
    expect(tuiles).toBeGreaterThan(5);
    return Math.min(LOIN, tuiles - 1);
}

for (const { nom, cle, quoi } of COMPTES)
    test(`@electron @aurora ouvrir une chaîne depuis sa tuile, le compte ${nom} (la 5, une mesure)`, async ({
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
        const etapes: string[] = [];
        const traces: string[] = [];
        const profils: string[] = [];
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
            let n = await auxTuiles(page, i++);
            const ouvrir = (duree = 1500) =>
                page.evaluate(ouvrirTuile, { sur: TUILE, n, duree, vus: VUS });
            const revenir = async () => {
                n = await auxTuiles(page, i++);
            };

            // Une chaîne d'abord, pas comptée : le code de l'écran se charge,
            // et le guide se déplie s'il était plié.
            await ouvrir();
            if (await page.locator(PLIE).first().isVisible())
                await page.locator(PLIE).first().click();
            await pause(700);
            await page.screenshot({
                path: test.info().outputPath(`ecran-${nom}.png`),
            });

            const tous: Ouverture[] = [];
            for (let k = 0; k < CHAUFFE + TOURS; k++) {
                await revenir();
                const r = await ouvrir();
                if (k >= CHAUFFE) tous.push(r);
            }
            const dire = (l: number[]) =>
                l.length
                    ? `${milieu(l).toFixed(0)} (${Math.min(...l).toFixed(0)} à ${Math.max(...l).toFixed(0)}), ${l.length} fois`
                    : 'jamais';
            etapes.push(
                `=== UNE CHAÎNE OUVERTE DEPUIS SA TUILE, compte ${nom} (${quoi}), tuile ${n}, ${tous.length} gestes ; ms après le clic : milieu, le plus court, le plus long`,
                ...['le clic est traité', ...VUS.map(([x]) => x)].map(
                    (x) =>
                        `${x.padEnd(22)} ${dire(
                            tous.flatMap(({ marques }) =>
                                x in marques ? [marques[x]] : []
                            )
                        )}`
                ),
                `le plus long trou entre deux images, chaque geste : ${tous.map(({ images }) => Math.max(...images).toFixed(0)).join(', ')}`,
                `les 6 premières images, chaque geste : ${tous.map(({ images }) => images.slice(0, 6).map((x) => x.toFixed(0)).join('+')).join(' | ')}`,
                ...tous
                    .slice(0, 4)
                    .flatMap(({ longues }, k) =>
                        longues.map((x) => `image longue, geste ${k + 1} : ${x}`)
                    )
            );

            const cdp = await app.electronApp.context().newCDPSession(page);
            for (let k = 0; k < 3; k++) {
                await revenir();
                const { lignes, compte } = await tracer(cdp, 260, () =>
                    ouvrir(600)
                );
                traces.push(`=== TRACE ${k + 1}, compte ${nom} : ${compte}`);
                if (k === 1) traces.push(...lignes);
            }
            await revenir();
            profils.push(
                ...(await profilDeLApp(
                    cdp,
                    `ouvrir une chaîne depuis sa tuile, compte ${nom}`,
                    200,
                    () => ouvrir(300),
                    revenir
                ))
            );
            expect(tous.length).toBe(TOURS);
        } catch (e) {
            rates.push(`RATÉ : ${String(e).slice(0, 600)}`);
            await page
                .screenshot({
                    path: test.info().outputPath(`ecran-${nom}.png`),
                })
                .catch(() => undefined);
        } finally {
            etapes.push(...rates);
            console.log([...etapes, ...traces, ...profils].join('\n'));
            const vers = (quoi: string) =>
                test.info().outputPath(`${quoi}-${nom}.png`);
            await ecrire(vers('etapes'), etapes);
            await ecrire(vers('trace'), traces);
            await ecrire(vers('profil'), profils);
            await closeElectronApp(app);
            serveur.fermer();
        }
        expect(rates).toEqual([]);
    });
