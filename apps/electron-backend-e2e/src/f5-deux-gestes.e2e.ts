import { closeElectronApp, expect, test } from './electron-test-fixtures';
import {
    ecrire,
    GUIDE,
    IDLE,
    milieu,
    pause,
    preparer,
    profil,
} from './f5-mesures.support';
import { relever } from './f5-selecteurs.support';

// UNE MESURE JETABLE, jamais commitée (la 5, 25 déc. 2026) : où passe le temps
// de « Maintenant » dans le Guide TV (99 ms dans l'exe) et du programme d'une
// chaîne ouverte à la place d'une autre (86 ms, 261 jusqu'au bout).
interface Demande {
    sur: string;
    rang?: number;
    /** Ce qui se regarde : son texte, à chaque image. */
    regard: string;
    /** Là, à l'écran : la réponse ; sinon, un texte qui n'est plus le même. */
    vu?: string;
    duree: number;
}
interface Vu {
    reponse: number;
    fini: number;
    images: number[];
}

/** Dans la page : le geste, puis chaque image pendant `duree`. */
function jouer(d: Demande): Promise<Vu> {
    const cible = document.querySelectorAll<HTMLElement>(d.sur)[d.rang ?? 0];
    if (!cible) throw new Error(`pas de cible : ${d.sur}`);
    const texte = () =>
        Array.from(document.querySelectorAll(d.regard))
            .map((e) => e.textContent?.trim())
            .join('|');
    const alEcran = (sur: string) =>
        Array.from(document.querySelectorAll(sur)).some((e) => {
            const b = e.getBoundingClientRect();
            return (
                b.width > 0 &&
                b.bottom > 0 &&
                b.top < innerHeight &&
                b.right > 0 &&
                b.left < innerWidth
            );
        });
    return new Promise((fini) => {
        const avant = texte();
        let dernier = avant;
        const r: Vu = { reponse: -1, fini: -1, images: [] };
        let debut = 0;
        let derniere = 0;
        const image = () => {
            const t = performance.now() - debut;
            r.images.push(t - derniere);
            derniere = t;
            const lu = texte();
            const la = d.vu ? alEcran(d.vu) : !!lu && lu !== avant;
            if (la && r.reponse < 0) r.reponse = t;
            if (lu !== dernier) {
                dernier = lu;
                r.fini = t;
            }
            if (t < d.duree) requestAnimationFrame(image);
            else fini(r);
        };
        requestAnimationFrame(() => {
            debut = performance.now();
            performance.mark('f5-clic');
            cible.click();
            requestAnimationFrame(image);
        });
    });
}

type Tour = Awaited<ReturnType<typeof relever>>;
/** De la trace : ce qui occupe la page entre deux instants. */
function lire(tour: Tour, de: number, a: number): Record<string, number> {
    const dedans = tour.filter(({ ts }) => ts >= de && ts < a);
    const somme = (nom: RegExp) =>
        dedans
            .filter(({ name }) => nom.test(name))
            .reduce((t, e) => t + (e.dur ?? 0), 0) / 1000;
    const longue = (nom: RegExp) =>
        Math.max(
            0,
            ...dedans
                .filter(({ name }) => nom.test(name))
                .map((e) => (e.dur ?? 0) / 1000)
        );
    return {
        'les styles': somme(/^UpdateLayoutTree$/),
        'éléments restylés': dedans
            .filter(({ name }) => name === 'UpdateLayoutTree')
            .reduce((t, e) => t + (e.args.elementCount ?? 0), 0),
        'les mises en page': somme(/^Layout$/),
        'la plus longue': longue(/^Layout$/),
        peindre: somme(/^(PrePaint|Paint|Layerize|Commit)$/),
        'la page occupée, en tout': somme(/^RunTask$/),
        'une tâche, la plus longue': longue(/^RunTask$/),
    };
}

const TOURS = 9;
const BLOC = 'app-epg-guide .epg-guide-row__block';
const MAINTENANT: Demande = {
    sur: '.guide-toolbar__now',
    regard: BLOC,
    vu: `${BLOC}.is-now`,
    duree: 600,
};
const DEMAIN: Demande = {
    sur: '.guide-toolbar__day button:last-of-type',
    regard: BLOC,
    duree: 600,
};
const CHAINE: Demande = {
    sur: IDLE,
    rang: 1,
    regard: '.epg-timeline__block',
    duree: 900,
};

test('@electron @aurora « Maintenant » et le programme d’une autre chaîne (la 5, une mesure)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(900_000);
    const { app, page, serveur } = await preparer(dataDir, request);
    const lignes: string[] = [];
    try {
        const cdp = await app.electronApp.context().newCDPSession(page);
        const mesurer = async (d: Demande) => {
            let vu = {} as Vu;
            const tour = await relever(
                cdp,
                [
                    'devtools.timeline',
                    'blink.user_timing',
                    'disabled-by-default-devtools.timeline',
                ],
                d.duree,
                async () => {
                    vu = await page.evaluate(jouer, d);
                }
            );
            return {
                'la réponse est là': vu.reponse,
                'plus rien ne change': vu.fini,
                "la plus longue attente d'une image": Math.max(...vu.images),
                ...Object.fromEntries(
                    Object.entries(lire(tour, 0, vu.reponse)).map(([k, v]) => [
                        `  jusqu'à la réponse, ${k}`,
                        v,
                    ])
                ),
                ...Object.fromEntries(
                    Object.entries(lire(tour, vu.reponse, d.duree)).map(
                        ([k, v]) => [`  après, ${k}`, v]
                    )
                ),
            } as Record<string, number>;
        };
        const dire = (nom: string, tours: Record<string, number>[]) => {
            lignes.push(`=== ${nom} (milieu de ${tours.length}, en ms)`);
            for (const quoi of Object.keys(tours[0])) {
                const l = tours.map((t) => t[quoi]);
                lignes.push(
                    `  ${milieu(l).toFixed(1).padStart(6)} (${Math.min(...l).toFixed(1)} à ${Math.max(...l).toFixed(1)}) ${quoi}`
                );
            }
        };

        // Le programme d'une autre chaîne, dans la frise sous le lecteur.
        await expect(page.locator(CHAINE.regard).first()).toBeVisible();
        const chaine: Record<string, number>[] = [];
        for (let t = 0; t < TOURS + 1; t++) {
            await pause(2500);
            chaine.push(await mesurer(CHAINE));
        }
        dire("LE PROGRAMME D'UNE AUTRE CHAÎNE", chaine.slice(1));
        lignes.push(
            ...(await profil(
                cdp,
                "le programme d'une autre chaîne",
                300,
                () => page.evaluate(jouer, CHAINE),
                () => pause(2500)
            ))
        );

        // « Maintenant », la veille ou le lendemain affichés.
        await page.locator(GUIDE).click();
        await expect(page.locator(MAINTENANT.vu ?? '').first()).toBeVisible();
        await pause(1500);
        const demain: Record<string, number>[] = [];
        const maintenant: Record<string, number>[] = [];
        for (let t = 0; t < TOURS + 1; t++) {
            demain.push(await mesurer(DEMAIN));
            await pause(1200);
            maintenant.push(await mesurer(MAINTENANT));
            await pause(1200);
        }
        dire('LE JOUR SUIVANT', demain.slice(1));
        dire('MAINTENANT', maintenant.slice(1));
        await page.evaluate(jouer, DEMAIN);
        await pause(1200);
        lignes.push(
            ...(await profil(
                cdp,
                'Maintenant',
                250,
                () => page.evaluate(jouer, MAINTENANT),
                async () => {
                    await pause(800);
                    await page.evaluate(jouer, DEMAIN);
                    await pause(1200);
                }
            ))
        );
        expect(lignes.length).toBeGreaterThan(50);
    } finally {
        console.log(lignes.join('\n'));
        await ecrire(test.info().outputPath('deux-gestes.png'), lignes);
        await closeElectronApp(app);
        serveur.fermer();
    }
});
