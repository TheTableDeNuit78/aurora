import { closeElectronApp, test } from './electron-test-fixtures';
import {
    changer,
    ecrire,
    IDLE,
    milieu,
    pause,
    preparer,
    type Releve,
    TOURS,
} from './f5-mesures.support';
import { compteurs, ECARTS } from './f5-trace.support';

const REGLAGES = [
    "la liste dès l'appui",
    'et le morceau sans attendre la vidéo',
];
const fin = (r: Releve) =>
    r.marques["L'IMAGE EST LÀ (la mesure de l'exe)"] ?? 0;

test('@electron @aurora où passe un changement de chaîne (la 5, une mesure)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(900_000);
    const { app, page, serveur } = await preparer(dataDir, request);
    const mesures: string[] = [];
    const details: string[] = [];
    try {
        const cdp = await app.electronApp.context().newCDPSession(page);
        await cdp.send('Performance.enable');
        for (const appui of [80, 100, 120]) {
            const attente = 150;
            serveur.etat.liste = attente;
            const par: Releve[][] = [[], []];
            const comptes: Record<string, number>[][] = [[], []];
            for (let i = 0; i < TOURS + 1; i++)
                for (const k of [0, 1]) {
                    const v = (k + i) % 2;
                    await pause(2500);
                    await page.evaluate((n) => {
                        (globalThis as { __f5c?: number }).__f5c = n;
                    }, v);
                    serveur.etat.traces = [];
                    const avant = await compteurs(cdp);
                    const { origine, ...r } = await page.evaluate(
                        changer,
                        { cible: IDLE, appui }
                    );
                    const apres = await compteurs(cdp);
                    for (const { quoi, a } of serveur.etat.traces)
                        if (a >= origine - appui - 20 && !(quoi in r.marques))
                            r.marques[quoi] = a - origine;
                    // Les premiers chauffent.
                    if (!i) continue;
                    par[v].push(r);
                    comptes[v].push(
                        Object.fromEntries(
                            ECARTS.map((n) => [
                                n,
                                (apres[n] - avant[n]) *
                                    (n.endsWith('Duration') ? 1000 : 1),
                            ])
                        )
                    );
                }
            const l = (v: number, nom: string) =>
                par[v].flatMap(({ marques }) =>
                    nom in marques ? [marques[nom]] : []
                );
            const noms = [
                ...new Set(
                    par.flat().flatMap(({ marques }) => Object.keys(marques))
                ),
            ]
                .filter((nom) => l(0, nom).length > TOURS / 2)
                .sort((a, b) => milieu(l(0, a)) - milieu(l(0, b)));
            const dire = (ms: number[]) =>
                (ms.length
                    ? `${milieu(ms).toFixed(0).padStart(5)} (${Math.min(...ms).toFixed(0)} à ${Math.max(...ms).toFixed(0)})`
                    : '    -'
                ).padEnd(20);
            mesures.push(
                `=== LA SOURIS APPUIE ${appui} ms ; la liste en ${attente} ms, les morceaux au rythme du vrai (${TOURS} changements chacun, ms après le clic : milieu, le plus court, le plus long ; ${REGLAGES.join(' | ')})`,
                ...noms.map(
                    (nom) => `${dire(l(0, nom))} ${dire(l(1, nom))} ${nom}`
                ),
                ...ECARTS.map(
                    (n) =>
                        `${dire(comptes[0].map((c) => c[n]))} ${dire(comptes[1].map((c) => c[n]))} Chromium : ${n}, tout le geste et 700 ms après`
                )
            );
            par.forEach((tous, v) =>
                details.push(
                    `=== appui ${appui} ms, ${REGLAGES[v]} : ce qui occupe la page (le changement du milieu)`,
                    ...[...tous]
                        .sort((a, b) => fin(a) - fin(b))
                        [Math.floor(tous.length / 2)].longues.map(
                            (x) => `  ${x}`
                        ),
                    `=== appui ${appui} ms, ${REGLAGES[v]} : les images de la page au-dessus de 25 ms, chaque changement`,
                    ...tous.map(
                        ({ images }) =>
                            `  ${images
                                .filter((x) => x > 25)
                                .map((x) => x.toFixed(0))
                                .join(', ')}`
                    )
                )
            );
        }
    } finally {
        console.log([...mesures, ...details].join('\n'));
        await ecrire(test.info().outputPath('mesures.png'), mesures);
        await ecrire(test.info().outputPath('details.png'), details);
        await closeElectronApp(app);
        serveur.fermer();
    }
});
