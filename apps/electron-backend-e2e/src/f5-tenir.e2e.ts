import { closeElectronApp, expect, test } from './electron-test-fixtures';
import {
    ecrire,
    fermerLeGuide,
    gesteDuGuide,
    GUIDE,
    milieu,
    pause,
    preparer,
} from './f5-mesures.support';
import { relever } from './f5-selecteurs.support';

// UNE MESURE JETABLE, jamais commitée (la 5, 25 déc. 2026) : le Guide TV
// s'ouvre, la souris sur son bouton, les commandes du lecteur cachées ; leur
// nouvelle taille se dessine tout de suite, ou après la première image.
interface Facon {
    nom: string;
    /** Ce qui attend l'image d'après : la barre cachée, ou tout. */
    tient?: 'barre' | 'tout';
    /** Les feuilles de style d'un composant parti restent dans la page. */
    feuilles?: boolean;
}
const FACONS: Facon[] = [
    { nom: "l'app telle qu'elle est" },
    { nom: 'la barre cachée attend', tient: 'barre' },
    { nom: 'toutes les commandes attendent', tient: 'tout' },
    { nom: 'les feuilles de style gardées', feuilles: true },
    { nom: 'la barre attend, feuilles gardées', tient: 'barre', feuilles: true },
    { nom: 'tout attend, feuilles gardées', tient: 'tout', feuilles: true },
];
const TOURS = 9;
const DUREE = 500;

/** Dans la page, une fois : les façons, branchées sur le clic. */
function truquer(bouton: string): void {
    const r = window as unknown as {
        __f5: Facon;
        __f5Vider: () => void;
        __f5Barre: string[];
    };
    r.__f5 = { nom: '' };
    r.__f5Barre = [];
    const feuille = document.createElement('style');
    feuille.id = 'f5-tenir';
    feuille.textContent = `
        .f5-barre .player-controls__bar:not(.player-controls__bar--visible),
        .f5-tout app-player-controls { content-visibility: hidden !important }`;
    document.body.append(feuille);
    const racine = document.documentElement;
    const etat = () =>
        document.querySelector('.player-controls__bar--visible')
            ? 'montrées'
            : 'cachées';
    // Comme `afterTheImage` : l'image, puis une tâche, puis le calme.
    document.addEventListener(
        'click',
        (e) => {
            if (!(e.target as Element).closest(bouton)) return;
            r.__f5Barre.push(etat());
            const { tient } = r.__f5;
            if (tient) racine.classList.add(`f5-${tient}`);
            requestAnimationFrame(() =>
                setTimeout(() =>
                    requestIdleCallback(
                        () => racine.classList.remove('f5-barre', 'f5-tout'),
                        { timeout: 200 }
                    )
                )
            );
            setTimeout(() => r.__f5Barre.push(etat()), 450);
        },
        true
    );
    const gardees = new Map<string, Element>();
    const oter = Element.prototype.remove;
    Element.prototype.remove = function (this: Element) {
        if (
            r.__f5.feuilles &&
            this instanceof HTMLStyleElement &&
            this.parentNode === document.head
        ) {
            gardees.set(this.textContent ?? '', this);
            return;
        }
        oter.call(this);
    };
    const ajouter = Node.prototype.appendChild;
    Node.prototype.appendChild = function <T extends Node>(
        this: Node,
        n: T
    ): T {
        if (
            r.__f5.feuilles &&
            n instanceof HTMLStyleElement &&
            gardees.has(n.textContent ?? '')
        )
            return n;
        return ajouter.call(this, n) as T;
    };
    r.__f5Vider = () => {
        for (const e of gardees.values()) oter.call(e);
        gardees.clear();
    };
}

/** Dans la page : la façon de l'ouverture qui vient. */
function choisir(facon: Facon): void {
    const r = window as unknown as { __f5: Facon; __f5Vider: () => void };
    r.__f5Vider();
    r.__f5 = facon;
}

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

test('@electron @aurora le Guide TV s’ouvre, les commandes cachées dessinées après (la 5, une mesure)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(900_000);
    const { app, page, serveur } = await preparer(dataDir, request);
    const lignes: string[] = [];
    try {
        const cdp = await app.electronApp.context().newCDPSession(page);
        await page.evaluate(truquer, GUIDE);
        await page.locator(GUIDE).hover();
        // Les commandes se cachent seules, la souris hors de l'image.
        await expect(
            page.locator('.player-controls__bar--visible')
        ).toHaveCount(0, { timeout: 15_000 });
        const ouvrir = () =>
            page.evaluate(gesteDuGuide, { sur: GUIDE, duree: DUREE });
        const mesurer = async (facon: Facon) => {
            await page.evaluate(choisir, facon);
            if (facon.feuilles) {
                // Gardées : il faut les avoir vues partir une fois.
                await ouvrir();
                await fermerLeGuide(page);
            }
            await pause(500);
            let vu = {} as Awaited<ReturnType<typeof ouvrir>>;
            const tour = await relever(
                cdp,
                ['devtools.timeline', 'blink.user_timing'],
                DUREE,
                async () => {
                    vu = await ouvrir();
                }
            );
            await fermerLeGuide(page);
            const la = vu.marques["guide : 1res lignes À L'ÉCRAN"] ?? -1;
            return {
                "1res lignes à l'écran": la,
                'tout affiché':
                    vu.marques[
                        "guide : TOUT AFFICHÉ (l'écran ne change plus)"
                    ] ?? -1,
                "la 2e plus longue attente d'une image": [...vu.images].sort(
                    (a, b) => b - a
                )[1],
                ...Object.fromEntries(
                    Object.entries(lire(tour, 0, la)).map(([k, v]) => [
                        `  jusqu'aux lignes, ${k}`,
                        v,
                    ])
                ),
                ...Object.fromEntries(
                    Object.entries(lire(tour, la, DUREE)).map(([k, v]) => [
                        `  après, ${k}`,
                        v,
                    ])
                ),
            } as Record<string, number>;
        };
        await mesurer(FACONS[0]);
        await mesurer(FACONS[5]);
        const par = FACONS.map((): Record<string, number>[] => []);
        for (let t = 0; t < TOURS; t++)
            for (let k = 0; k < FACONS.length; k++) {
                const i = (k + t) % FACONS.length;
                par[i].push(await mesurer(FACONS[i]));
            }
        lignes.push(
            `LE GUIDE TV S'OUVRE, les commandes cachées dessinées après (milieu de ${TOURS}, en ms, la trace en marche)`
        );
        FACONS.forEach(({ nom }, i) => {
            lignes.push(`=== ${nom}`);
            for (const quoi of Object.keys(par[i][0])) {
                const l = par[i].map((t) => t[quoi]);
                lignes.push(
                    `  ${milieu(l).toFixed(1).padStart(6)} (${Math.min(...l).toFixed(1)} à ${Math.max(...l).toFixed(1)}) ${quoi}`
                );
            }
        });
        const barre = await page.evaluate(
            () => (window as unknown as { __f5Barre: string[] }).__f5Barre
        );
        const compte = (reste: number) => {
            const l = barre.filter((_, i) => i % 2 === reste);
            return `${l.filter((x) => x === 'montrées').length} fois montrées sur ${l.length}`;
        };
        lignes.push(
            `les commandes du lecteur, au clic : ${compte(0)} ; 450 ms après : ${compte(1)}`
        );
        expect(lignes.length).toBeGreaterThan(60);
    } finally {
        console.log(lignes.join('\n'));
        await ecrire(test.info().outputPath('tenir.png'), lignes);
        await closeElectronApp(app);
        serveur.fermer();
    }
});
