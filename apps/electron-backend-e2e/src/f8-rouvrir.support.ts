import type { APIRequestContext, TestInfo } from '@playwright/test';
import { closeElectronApp, expect } from './electron-test-fixtures';
import {
    ecrire,
    gesteDuGuide,
    GUIDE,
    milieu,
    pause,
    preparer,
    regler,
} from './f5-mesures.support';
import { relever } from './f5-selecteurs.support';

// UNE MESURE JETABLE, jamais commitée (la 8, 25 déc. 2026, d'après la 3 et la
// 5) : le Guide TV rouvert, par le vrai code du Guide gardé, seule la façon de
// le ranger changée (`__f5`, lue à la FERMETURE). Et le temps de le fermer.
const FACONS = [
    "0, jeté, comme aujourd'hui",
    '1, gardé, ôté de la page (le vrai code)',
];
const TOURS = 15;
const TAILLES = 5;
const DUREE = 700;
const FAMILLES = [
    'devtools.timeline',
    'disabled-by-default-devtools.timeline',
    'blink.user_timing',
];

type Tour = Awaited<ReturnType<typeof relever>>;
/** De la trace : ce qui occupe la page entre deux instants. */
function lire(tour: Tour, de: number, a: number): Record<string, number> {
    const dedans = tour.filter(({ ts }) => ts >= de && ts < a);
    const somme = (nom: RegExp) =>
        dedans
            .filter(({ name }) => nom.test(name))
            .reduce((t, e) => t + (e.dur ?? 0), 0) / 1000;
    return {
        'les styles': somme(/^UpdateLayoutTree$/),
        'les mises en page': somme(/^Layout$/),
        peindre: somme(/^(PrePaint|Paint|Layerize|Commit)$/),
        'la page occupée, en tout': somme(/^RunTask$/),
        'une tâche, la plus longue': Math.max(
            0,
            ...dedans
                .filter(({ name }) => name === 'RunTask')
                .map((e) => (e.dur ?? 0) / 1000)
        ),
    };
}

/** Dans la page : le clic qui ferme, puis la 1re image sans le Guide, peinte. */
function fermeture(): Promise<number> {
    const bouton = Array.from(
        document.querySelectorAll<HTMLElement>(
            'app-epg-guide-now-playing button'
        )
    ).find(
        (b) => b.querySelector('kbd') && !b.matches('.now-playing__close-sheet')
    );
    if (!bouton) throw new Error('pas de bouton qui ferme le Guide');
    return new Promise((fini, rate) => {
        let debut = 0;
        const image = () => {
            if (performance.now() - debut > 3000) {
                rate(new Error('le Guide ne se ferme pas'));
                return;
            }
            if (document.querySelector('app-epg-guide:not(.f5-cache)')) {
                requestAnimationFrame(image);
                return;
            }
            document.body.getBoundingClientRect();
            const suite = new MessageChannel();
            suite.port1.onmessage = () => fini(performance.now() - debut);
            suite.port2.postMessage(0);
        };
        requestAnimationFrame(() => {
            debut = performance.now();
            performance.mark('f5-clic');
            bouton.click();
            requestAnimationFrame(image);
        });
    });
}

export async function mesurerLesFacons(
    dataDir: string,
    request: APIRequestContext,
    info: TestInfo
): Promise<void> {
    const { app, page, serveur } = await preparer(dataDir, request);
    const lignes: string[] = [];
    try {
        const cdp = await app.electronApp.context().newCDPSession(page);
        await page.locator(GUIDE).hover();
        // Les commandes se cachent seules, la souris hors de l'image.
        await expect(
            page.locator('.player-controls__bar--visible')
        ).toHaveCount(0, { timeout: 15_000 });
        const ouvrir = () =>
            page.evaluate(gesteDuGuide, { sur: GUIDE, duree: DUREE });
        const elements = () =>
            page.evaluate(() => document.querySelectorAll('*').length);
        const neufs = () =>
            page.evaluate(
                () => (globalThis as { __f8neufs?: number }).__f8neufs ?? 0
            );

        const fermer = async () => {
            let ms = -1;
            const tour = await relever(cdp, FAMILLES, 300, async () => {
                ms = await page.evaluate(fermeture);
                await pause(300);
            });
            await pause(1000);
            const temps: Record<string, number> = {
                'FERMER, du clic à la page rendue': ms,
            };
            for (const [k, v] of Object.entries(lire(tour, 0, 300)))
                temps[`  fermer, ${k}`] = v;
            return temps;
        };
        /** Une ouverture, la trace en marche ; il reste ouvert. */
        const relire = async () => {
            await pause(500);
            const fermes = await elements();
            const avant = await neufs();
            let vu = {} as Awaited<ReturnType<typeof ouvrir>>;
            const tour = await relever(cdp, FAMILLES, DUREE, async () => {
                vu = await ouvrir();
            });
            const la = vu.marques["guide : 1res lignes À L'ÉCRAN"] ?? -1;
            const temps: Record<string, number> = {
                "1res lignes à l'écran": la,
                "1res émissions à l'écran":
                    vu.marques["guide : 1res émissions À L'ÉCRAN"] ?? -1,
                'tout affiché':
                    vu.marques[
                        "guide : TOUT AFFICHÉ (l'écran ne change plus)"
                    ] ?? -1,
                "la plus longue attente d'une image": Math.max(...vu.images),
                'éléments dans la page, le Guide fermé': fermes,
                'Guides construits à neuf': (await neufs()) - avant,
            };
            for (const [k, v] of Object.entries(lire(tour, 0, la)))
                temps[`  jusqu'aux lignes, ${k}`] = v;
            for (const [k, v] of Object.entries(lire(tour, la, DUREE)))
                temps[`  après, ${k}`] = v;
            return { temps, remplissage: vu.remplissage };
        };
        /** Fermé de cette façon, puis rouvert. */
        const mesurer = async (i: number) => {
            await regler(page, i);
            await ouvrir();
            const ferme = await fermer();
            const { temps, remplissage } = await relire();
            await fermer();
            return { temps: { ...temps, ...ferme }, remplissage };
        };

        await regler(page, 0);
        const premiere = await relire();
        await fermer();
        for (const i of [0, 1]) await mesurer(i);
        const par = FACONS.map((): Record<string, number>[] => []);
        const vus = FACONS.map((): string[] => []);
        for (let t = 0; t < TOURS; t++)
            for (let k = 0; k < FACONS.length; k++) {
                const i = (k + t) % FACONS.length;
                const { temps, remplissage } = await mesurer(i);
                par[i].push(temps);
                vus[i] = remplissage;
            }

        lignes.push(
            `LE GUIDE TV ROUVERT (milieu de ${TOURS}, en ms, la trace en marche)`,
            '=== la toute première ouverture de la séance, une seule fois',
            ...Object.entries(premiere.temps).map(
                ([quoi, v]) => `  ${v.toFixed(1).padStart(6)} ${quoi}`
            ),
            `  ${premiere.remplissage.join(' | ')}`
        );
        FACONS.forEach((nom, i) => {
            lignes.push(`=== ${nom}`);
            for (const quoi of Object.keys(par[i][0])) {
                const l = par[i].map((t) => t[quoi]);
                lignes.push(
                    `  ${milieu(l).toFixed(1).padStart(6)} (${Math.min(...l).toFixed(1)} à ${Math.max(...l).toFixed(1)}) ${quoi}`
                );
            }
            // Lignes / émissions [à l'écran : lignes / émissions / la 1re].
            lignes.push(`  ${vus[i].join(' | ')}`);
        });

        // Défilé, puis fermé : il rouvre où un Guide neuf ouvre.
        const defiles: string[] = [];
        for (const i of [0, 1]) {
            await regler(page, i);
            await ouvrir();
            const loin = await page.evaluate(async () => {
                const liste = document.querySelector<HTMLElement>(
                    'app-epg-guide:not(.f5-cache) .epg-guide__viewport'
                );
                if (!liste) return -1;
                liste.scrollTop = 3000;
                await new Promise((r) => setTimeout(r, 300));
                return liste.scrollTop;
            });
            await fermer();
            const { remplissage } = await relire();
            await fermer();
            defiles.push(remplissage.at(-1)?.replace(/^\d+ : /, '') ?? '');
            lignes.push(
                `défilé à ${loin}, fermé, rouvert, façon ${i} : ${remplissage.join(' | ')}`
            );
        }

        // Fermé, la fenêtre changée de taille puis remise (le plein écran et
        // son retour), rouvert : les lignes de l'écran sont encore les siennes.
        const tailles: number[][] = [[], []];
        const apresTaille: string[] = ['', ''];
        for (let t = 0; t < TAILLES; t++)
            for (let k = 0; k < 2; k++) {
                const i = (k + t) % 2;
                await regler(page, i);
                await ouvrir();
                await fermer();
                await page.setViewportSize({ width: 1400, height: 700 });
                await pause(800);
                await page.setViewportSize({ width: 1600, height: 900 });
                await pause(800);
                const { temps, remplissage } = await relire();
                await fermer();
                tailles[i].push(temps["1res lignes à l'écran"]);
                apresTaille[i] =
                    remplissage.at(-1)?.replace(/^\d+ : /, '') ?? '';
            }
        tailles.forEach((l, i) =>
            lignes.push(
                `fenêtre changée de taille, rouvert, façon ${i} : ${milieu(l).toFixed(1)} (${l.map((x) => x.toFixed(1)).join(', ')}) 1res lignes à l'écran ; fin ${apresTaille[i]}`
            )
        );

        expect(par.map((l) => l.length)).toEqual([TOURS, TOURS]);
        const fin = (l: string[]) => l.at(-1)?.replace(/^\d+ : /, '');
        lignes.push(
            `la même fin que jeté : ${fin(vus[1]) === fin(vus[0])}`,
            `la même fin après un défilement : ${defiles[1] === defiles[0]}`,
            `la même fin après la fenêtre changée de taille : ${apresTaille[1] === apresTaille[0]}`
        );
    } finally {
        console.log(lignes.join('\n'));
        await ecrire(info.outputPath('rouvrir.png'), lignes);
        await closeElectronApp(app);
        serveur.fermer();
    }
}
