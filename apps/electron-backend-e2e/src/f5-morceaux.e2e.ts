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

// UNE MESURE JETABLE, jamais commitée (la 5, 25 déc. 2026) : ce que coûte
// chaque morceau à l'ouverture du Guide TV. Le Guide s'ouvre tel qu'il est,
// puis sans ce morceau, à tour de rôle : l'écart est son prix.
interface Facon {
    nom: string;
    /** Une feuille de plus, posée bien avant l'ouverture. */
    css?: string;
    /** Le lecteur ne pose plus la place de sa barre pour les sous-titres. */
    variable?: boolean;
    /** Les feuilles de style d'un composant parti restent dans la page. */
    feuilles?: boolean;
}
const cacher = (quoi: string) => `.is-guide ${quoi}{display:none!important}`;
const FACONS: Facon[] = [
    { nom: "l'app telle qu'elle est" },
    { nom: 'sans la variable des sous-titres', variable: true },
    { nom: 'les feuilles de style gardées', feuilles: true },
    { nom: 'ces deux-là ensemble', variable: true, feuilles: true },
    { nom: 'sans les commandes du lecteur', css: cacher('app-player-controls') },
    { nom: 'sans la vidéo', css: cacher('video') },
    { nom: 'sans le lecteur entier', css: cacher('app-web-player-view') },
    { nom: 'sans la fiche', css: cacher('app-epg-guide-now-playing') },
    {
        nom: 'sans aucun conteneur (@container)',
        css: '.is-guide,.is-guide *{container-type:normal!important}',
    },
];
const TOURS = 7;

/** Dans la page, une fois : les deux façons qui changent un geste d'Angular. */
function truquer(): void {
    const r = window as unknown as {
        __f5: Facon;
        __f5Vider: () => void;
    };
    r.__f5 = { nom: '' };
    const poser = CSSStyleDeclaration.prototype.setProperty;
    CSSStyleDeclaration.prototype.setProperty = function (
        this: CSSStyleDeclaration,
        nom: string,
        valeur: string | null,
        force?: string
    ) {
        if (r.__f5.variable && nom === '--player-captions-lift') return;
        poser.call(this, nom, valeur, force ?? '');
    };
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
    const r = window as unknown as {
        __f5: Facon;
        __f5Vider: () => void;
    };
    r.__f5Vider();
    r.__f5 = facon;
    let feuille = document.getElementById('f5-facon');
    if (!feuille) {
        feuille = document.createElement('style');
        feuille.id = 'f5-facon';
        document.body.append(feuille);
    }
    feuille.textContent = facon.css ?? '.f5-rien{color:red}';
}

/** Dans la page, sans retour : plus aucune barre de défilement à nous. */
function sansBarres(): number {
    let n = 0;
    for (const f of Array.from(document.styleSheets))
        for (let i = f.cssRules.length - 1; i >= 0; i--) {
            const regle = f.cssRules[i];
            if (
                regle instanceof CSSStyleRule &&
                regle.selectorText.includes('::-webkit-scrollbar')
            ) {
                f.deleteRule(i);
                n++;
            }
        }
    return n;
}

type Tour = Awaited<ReturnType<typeof relever>>;
const somme = (l: Tour) => l.reduce((t, e) => t + (e.dur ?? 0), 0) / 1000;
/** De la trace d'une ouverture : tout jusqu'à la fin du premier dessin. */
function lire(tour: Tour): Record<string, number> {
    const places = tour.filter(({ name }) => name === 'Layout');
    const longue = places
        .filter(({ ts }) => ts < 60)
        .sort((a, b) => (b.dur ?? 0) - (a.dur ?? 0))[0];
    const commit = tour.find(
        ({ name, ts }) => name === 'Commit' && ts > (longue?.ts ?? 0)
    );
    const fin = commit ? commit.ts + (commit.dur ?? 0) / 1000 : 200;
    const avant = tour.filter(({ ts }) => ts < fin);
    const styles = avant.filter(({ name }) => name === 'UpdateLayoutTree');
    return {
        'le 1er dessin est fini': fin,
        '  dont les styles': somme(styles),
        '  éléments restylés': styles.reduce(
            (t, e) => t + (e.args.elementCount ?? 0),
            0
        ),
        '  dont les mises en page': somme(
            avant.filter(({ name }) => name === 'Layout')
        ),
        '  dont la plus longue': (longue?.dur ?? 0) / 1000,
        '  dont peindre': somme(
            avant.filter(({ name }) =>
                /^(PrePaint|Paint|Layerize|Commit)$/.test(name)
            )
        ),
        'styles et mises en page, 200 ms': somme(
            tour.filter(({ name }) => /^(UpdateLayoutTree|Layout)$/.test(name))
        ),
    };
}

test('@electron @aurora le prix de chaque morceau du Guide TV (la 5, une mesure)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(900_000);
    const { app, page, serveur } = await preparer(dataDir, request);
    const lignes: string[] = [];
    try {
        const cdp = await app.electronApp.context().newCDPSession(page);
        await page.evaluate(truquer);
        const ouvrir = () =>
            page.evaluate(gesteDuGuide, { sur: GUIDE, duree: 500 });
        const mesurer = async (facon: Facon) => {
            await page.evaluate(choisir, facon);
            // Gardées : il faut les avoir vues partir une fois.
            for (let i = 0; i < (facon.feuilles ? 1 : 0); i++) {
                await ouvrir();
                await fermerLeGuide(page);
            }
            await pause(300);
            let vu = {} as Awaited<ReturnType<typeof ouvrir>>;
            const tour = await relever(
                cdp,
                ['devtools.timeline', 'blink.user_timing'],
                200,
                async () => {
                    vu = await ouvrir();
                }
            );
            await fermerLeGuide(page);
            return {
                ...lire(tour),
                "1res lignes à l'écran":
                    vu.marques["guide : 1res lignes À L'ÉCRAN"] ?? -1,
                'tout affiché':
                    vu.marques[
                        "guide : TOUT AFFICHÉ (l'écran ne change plus)"
                    ] ?? -1,
            } as Record<string, number>;
        };
        const dire = (nom: string, tours: Record<string, number>[]) => {
            lignes.push(`=== ${nom}`);
            for (const quoi of Object.keys(tours[0])) {
                const l = tours.map((t) => t[quoi]);
                lignes.push(
                    `  ${milieu(l).toFixed(1).padStart(6)} (${Math.min(...l).toFixed(1)} à ${Math.max(...l).toFixed(1)}) ${quoi}`
                );
            }
        };
        await mesurer(FACONS[0]);
        await mesurer(FACONS[2]);
        const par = FACONS.map((): Record<string, number>[] => []);
        for (let t = 0; t < TOURS; t++)
            for (let k = 0; k < FACONS.length; k++) {
                const i = (k + t) % FACONS.length;
                par[i].push(await mesurer(FACONS[i]));
            }
        lignes.push(
            `LE GUIDE TV S'OUVRE, morceau par morceau (milieu de ${TOURS}, en ms, la trace en marche)`
        );
        FACONS.forEach(({ nom }, i) => dire(nom, par[i]));
        const otees = await page.evaluate(sansBarres);
        const sans: Record<string, number>[] = [];
        for (let t = 0; t < TOURS; t++) sans.push(await mesurer(FACONS[0]));
        dire(`sans nos barres de défilement (${otees} règles ôtées)`, sans);
        expect(lignes.length).toBeGreaterThan(60);
    } finally {
        console.log(lignes.join('\n'));
        await ecrire(test.info().outputPath('morceaux.png'), lignes);
        await closeElectronApp(app);
        serveur.fermer();
    }
});
