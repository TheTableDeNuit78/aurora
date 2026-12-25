import type { Page } from '@playwright/test';
import { closeElectronApp, expect, test } from './electron-test-fixtures';
import {
    ecrire,
    GUIDE,
    milieu,
    pause,
    preparer,
    profil,
} from './f5-mesures.support';
import { relever } from './f5-selecteurs.support';

// UNE MESURE JETABLE, jamais commitée (la 5, 25 déc. 2026) : changer de jour
// dans le Guide TV, tel quel (0), puis avec les lignes cachées gardées pour
// l'image d'après (1, `__f5j`), un tour sur deux dans l'autre ordre.
interface Demande {
    sur: string;
    /** Les blocs des lignes que l'écran montre : leur texte, à chaque image. */
    regard: string;
    /** Là, à l'écran : la réponse ; sinon, un texte qui n'est plus le même. */
    vu?: string;
    duree: number;
}
interface Vu {
    reponse: number;
    fini: number;
    images: number[];
    lignes: [number, number];
}

/** Dans la page : le geste, puis chaque image pendant `duree`. */
function jouer(d: Demande): Promise<Vu> {
    const cible = document.querySelector<HTMLElement>(d.sur);
    if (!cible) throw new Error(`pas de cible : ${d.sur}`);
    const combien = () => document.querySelectorAll('app-epg-guide-row').length;
    const texte = () =>
        Array.from(document.querySelectorAll(d.regard))
            .map((e) => e.textContent?.trim())
            .join('|');
    const alEcran = (sur: string) =>
        Array.from(document.querySelectorAll(sur)).some((e) => {
            const b = e.getBoundingClientRect();
            return b.width > 0 && b.right > 0 && b.left < innerWidth;
        });
    return new Promise((fini) => {
        const avant = texte();
        let dernier = avant;
        const r: Vu = { reponse: -1, fini: -1, images: [], lignes: [0, 0] };
        let debut = 0;
        let derniere = 0;
        const image = () => {
            const t = performance.now() - debut;
            r.images.push(t - derniere);
            derniere = t;
            const lu = texte();
            const la = d.vu ? alEcran(d.vu) : !!lu && lu !== avant;
            if (la && r.reponse < 0) {
                r.reponse = t;
                r.lignes[0] = combien();
            }
            if (lu !== dernier) {
                dernier = lu;
                r.fini = t;
            }
            if (t < d.duree) requestAnimationFrame(image);
            else {
                r.lignes[1] = combien();
                fini(r);
            }
        };
        requestAnimationFrame(() => {
            debut = performance.now();
            performance.mark('f5-clic');
            cible.click();
            requestAnimationFrame(image);
        });
    });
}

/** Dans la page : les lignes que l'écran montre, par leur rang. */
function lignesVues(): string[] {
    const cadre = document
        .querySelector('app-epg-guide cdk-virtual-scroll-viewport')
        ?.getBoundingClientRect();
    if (!cadre) throw new Error('pas de Guide');
    return Array.from(document.querySelectorAll('app-epg-guide-row'))
        .filter((e) => {
            const b = e.getBoundingClientRect();
            return b.bottom > cadre.top && b.top < cadre.bottom;
        })
        .map(
            (e) =>
                `app-epg-guide-row[aria-rowindex="${e.getAttribute('aria-rowindex')}"] .epg-guide-row__block`
        );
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
        'éléments restylés': dedans
            .filter(({ name }) => name === 'UpdateLayoutTree')
            .reduce((t, e) => t + (e.args.elementCount ?? 0), 0),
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

const TOURS = 9;
const DUREE = 700;
const LENDEMAIN = '.guide-toolbar__day button:last-of-type';
const MAINTENANT = '.guide-toolbar__now';
const regler = (page: Page, v: number) =>
    page.evaluate((x) => {
        (globalThis as { __f5j?: number }).__f5j = x;
    }, v);

test('@electron @aurora changer de jour dans le Guide TV, avec et sans les lignes cachées (la 5, une mesure)', async ({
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
                "plus rien ne change à l'écran": vu.fini,
                "la plus longue attente d'une image": Math.max(...vu.images),
                'lignes dessinées à la réponse': vu.lignes[0],
                'lignes dessinées à la fin': vu.lignes[1],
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

        await page.locator(GUIDE).click();
        await expect(
            page.locator('app-epg-guide .epg-guide-row__block.is-now').first()
        ).toBeVisible();
        await pause(1500);
        const vues = await page.evaluate(lignesVues);
        expect(vues.length).toBeGreaterThan(3);
        const regard = vues.join(', ');
        const maintenant: Demande = {
            sur: MAINTENANT,
            regard,
            vu: vues.map((v) => `${v}.is-now`).join(', '),
            duree: DUREE,
        };
        const lendemain: Demande = { sur: LENDEMAIN, regard, duree: DUREE };

        const tours: Record<string, number>[][][] = [
            [[], []],
            [[], []],
        ];
        for (let t = 0; t < TOURS + 1; t++) {
            for (const v of t % 2 ? [1, 0] : [0, 1]) {
                await regler(page, v);
                const l = await mesurer(lendemain);
                await pause(1200);
                const m = await mesurer(maintenant);
                await pause(1200);
                // Le premier tour chauffe la page.
                if (t) {
                    tours[0][v].push(l);
                    tours[1][v].push(m);
                }
            }
        }
        for (const [g, nom] of ['LE JOUR SUIVANT', 'MAINTENANT'].entries()) {
            const [sans, avec] = tours[g];
            lignes.push(
                `=== ${nom} (milieu de ${sans.length}, en ms) : tel quel → les lignes cachées après l'image`
            );
            for (const quoi of Object.keys(sans[0])) {
                const [a, b] = [sans, avec].map((x) => x.map((r) => r[quoi]));
                const dire = (l: number[]) =>
                    `${milieu(l).toFixed(1).padStart(6)} (${Math.min(...l).toFixed(1)} à ${Math.max(...l).toFixed(1)})`;
                lignes.push(`  ${dire(a)} → ${dire(b)} ${quoi}`);
            }
        }
        const fin = (g: number, v: number) =>
            milieu(tours[g][v].map((r) => r['lignes dessinées à la fin']));
        lignes.push(
            `les lignes à la fin, tel quel → après : ${fin(0, 0)} → ${fin(0, 1)} ; ${fin(1, 0)} → ${fin(1, 1)}`
        );

        // Ce qui reste, fonction par fonction, une fois le remède là.
        await regler(page, 1);
        await page.evaluate(jouer, lendemain);
        await pause(1200);
        lignes.push(
            ...(await profil(
                cdp,
                'Maintenant, les lignes cachées après',
                200,
                () => page.evaluate(jouer, maintenant),
                async () => {
                    await pause(800);
                    await page.evaluate(jouer, lendemain);
                    await pause(1200);
                }
            ))
        );
        expect(fin(0, 1)).toBe(fin(0, 0));
        expect(fin(1, 1)).toBe(fin(1, 0));
    } finally {
        console.log(lignes.join('\n'));
        await ecrire(test.info().outputPath('jour.png'), lignes);
        await closeElectronApp(app);
        serveur.fermer();
    }
});
