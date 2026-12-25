import { closeElectronApp, expect, test } from './electron-test-fixtures';
import {
    ecrire,
    fermerLeGuide,
    gesteDuGuide,
    GUIDE,
    milieu,
    pause,
    preparer,
    profil,
    regler,
} from './f5-mesures.support';
import { relever } from './f5-selecteurs.support';

// UNE MESURE JETABLE, jamais commitée (la 3, 25 déc. 2026, d'après la 5) : le
// Guide TV rouvert, jeté à la fermeture comme aujourd'hui, ou gardé construit
// de deux façons (f5-garde.directive.ts). La façon se lit à la FERMETURE.
const FACONS = [
    "0, jeté, comme aujourd'hui",
    '1, gardé, détaché de la page',
    '2, gardé dans la page, caché à sa taille',
];
const TOURS = 9;
const DUREE = 700;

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

test('@electron @aurora le Guide TV rouvert, jeté ou gardé construit (la 3, une mesure)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(900_000);
    const { app, page, serveur } = await preparer(dataDir, request);
    const lignes: string[] = [];
    const profils: string[] = [];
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

        /** Une ouverture, la trace en marche ; il reste ouvert. */
        const relire = async () => {
            await pause(500);
            const fermes = await elements();
            let vu = {} as Awaited<ReturnType<typeof ouvrir>>;
            const tour = await relever(
                cdp,
                ['devtools.timeline', 'blink.user_timing'],
                DUREE,
                async () => {
                    vu = await ouvrir();
                }
            );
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
            await fermerLeGuide(page);
            const r = await relire();
            await fermerLeGuide(page);
            return r;
        };

        await regler(page, 0);
        const premiere = await relire();
        await fermerLeGuide(page);
        for (const i of [0, 1, 2]) await mesurer(i);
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

        for (const i of [0, 2]) {
            await regler(page, i);
            await ouvrir();
            await fermerLeGuide(page);
            profils.push(
                ...(await profil(cdp, FACONS[i], 160, ouvrir, () =>
                    fermerLeGuide(page)
                ))
            );
        }
        expect(par.map((l) => l.length)).toEqual([TOURS, TOURS, TOURS]);
        // Gardé, le Guide montre les mêmes lignes et les mêmes émissions.
        const fin = (l: string[]) => l.at(-1)?.replace(/^\d+ : /, '');
        lignes.push(
            `la même fin que jeté : façon 1 ${fin(vus[1]) === fin(vus[0])}, façon 2 ${fin(vus[2]) === fin(vus[0])}`
        );
    } finally {
        console.log([...lignes, ...profils].join('\n'));
        await ecrire(test.info().outputPath('rouvrir.png'), lignes);
        await ecrire(test.info().outputPath('profil.png'), profils);
        await closeElectronApp(app);
        serveur.fermer();
    }
});
