import { closeElectronApp, expect, test } from './electron-test-fixtures';
import {
    changer,
    DEBUT,
    ecrire,
    enDirect,
    milieu,
    pause,
    preparer,
    type Releve,
} from './f5-mesures.support';

// UNE MESURE JETABLE, jamais commitée (la 5, 26 déc. 2026) : lancer une
// émission passée, demandée au clic (avant) ou dès l'appui.
const FACONS = ["l'app d'avant", "demandée dès l'appui"];
const GESTES = [
    { nom: '« REVOIR DEPUIS LE DÉBUT », LE LECTEUR', cible: DEBUT },
    {
        nom: 'UNE CARTE PASSÉE, LA FRISE',
        cible: '.epg-timeline__block.is-past',
    },
];
const APPUI = 80;
const CHAUFFE = 1;
const CHACUN = 7;
const IMAGE = "L'IMAGE EST LÀ (la mesure de l'exe)";
const DEMANDE = 'serveur : émission demandée';
const fin = (r: Releve) => r.marques[IMAGE] ?? 0;

test("@electron @aurora lancer une émission passée, avant et après (la 5, une mesure)", async ({
    dataDir,
    request,
}) => {
    test.setTimeout(900_000);
    const { app, page, serveur } = await preparer(dataDir, request);
    const mesures: string[] = [];
    const details: string[] = [];
    const rates: string[] = [];
    try {
        for (const { nom: geste, cible } of GESTES) {
            const par: Releve[][] = FACONS.map(() => []);
            const demandes: number[][] = FACONS.map(() => []);
            for (let i = 0; i < CHAUFFE + CHACUN; i++)
                for (const v of i % 2 ? [1, 0] : [0, 1])
                    try {
                        await page.evaluate((n) => {
                            (globalThis as { __f5c?: number }).__f5c = n;
                        }, v);
                        await enDirect(page);
                        await pause(1500);
                        serveur.etat.traces = [];
                        const { origine, ...r } = await page.evaluate(changer, {
                            cible,
                            rang: 0,
                            appui: APPUI,
                        });
                        const vues = serveur.etat.traces.filter(
                            ({ a }) => a >= origine - APPUI - 60
                        );
                        for (const { quoi, a } of vues)
                            if (!(quoi in r.marques))
                                r.marques[quoi] = a - origine;
                        const combien = vues.filter(
                            ({ quoi }) => quoi === DEMANDE
                        ).length;
                        if (i >= CHAUFFE) {
                            par[v].push(r);
                            demandes[v].push(combien);
                        } else
                            details.push(
                                `=== ${geste}, ${FACONS[v]}, l'échauffement : ${fin(r).toFixed(0)} ms, ${combien} demande(s)`
                            );
                    } catch (e) {
                        rates.push(
                            `${geste}, ${FACONS[v]}, tour ${i} : ${String(e).slice(0, 300)}`
                        );
                    }
            const l = (v: number, nom: string) =>
                par[v].flatMap(({ marques }) =>
                    nom in marques ? [marques[nom]] : []
                );
            const premier = (nom: string) =>
                milieu(
                    (FACONS.map((_, v) => l(v, nom)).find((x) => x.length) ??
                        []) as number[]
                );
            const noms = [
                ...new Set(
                    par.flat().flatMap(({ marques }) => Object.keys(marques))
                ),
            ]
                .filter((nom) => FACONS.some((_, v) => l(v, nom).length > 3))
                .sort((a, b) => premier(a) - premier(b));
            const dire = (ms: number[]) =>
                (ms.length
                    ? `${milieu(ms).toFixed(0).padStart(5)} (${Math.min(...ms).toFixed(0)} à ${Math.max(...ms).toFixed(0)})`
                    : '    -'
                ).padEnd(22);
            mesures.push(
                `=== ${geste}, la souris appuie ${APPUI} ms (${par.map((x) => x.length).join(' et ')}, ms après le clic : milieu, le plus court, le plus long ; ${FACONS.join(' | ')})`,
                `demandes de l'émission par geste : ${demandes.map((x) => x.join(', ')).join(' | ')}`,
                ...noms.map(
                    (nom) =>
                        `${FACONS.map((_, v) => dire(l(v, nom))).join(' ')} ${nom}`
                )
            );
            par.forEach((tous, v) =>
                details.push(
                    `=== ${geste}, ${FACONS[v]} : l'image de chaque départ : ${tous.map((r) => fin(r).toFixed(0)).join(', ')}`
                )
            );
        }
        expect(rates).toEqual([]);
        expect(mesures.length).toBeGreaterThan(15);
    } finally {
        details.push(...rates.map((x) => `RATÉ : ${x}`));
        console.log([...mesures, ...details].join('\n'));
        await ecrire(test.info().outputPath('mesures.png'), mesures);
        await ecrire(test.info().outputPath('details.png'), details);
        await closeElectronApp(app);
        serveur.fermer();
    }
});
