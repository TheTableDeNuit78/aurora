import { closeElectronApp, test } from './electron-test-fixtures';
import {
    changer,
    ecrire,
    IDLE,
    milieu,
    pause,
    preparer,
    profil,
    type Releve,
    TOURS,
} from './f5-mesures.support';

const IMAGE = "L'IMAGE EST LÀ (la mesure de l'exe)";

test('@electron @aurora où passe un changement de chaîne (la 5, une mesure)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(900_000);
    const { app, page, serveur } = await preparer(dataDir, request);
    const mesures: string[] = [];
    const details: string[] = [];
    try {
        for (const rythme of ['vrai', 'rien'] as const) {
            serveur.etat.rythme = rythme;
            const par: Releve[][] = [[], [], [], []];
            for (let i = 0; i < TOURS + 1; i++)
                for (const k of [0, 1, 2, 3]) {
                    const v = (k + i) % 4;
                    await pause(2500);
                    await page.evaluate((n) => {
                        (globalThis as { __f5c?: number }).__f5c = n;
                    }, v);
                    serveur.etat.traces = [];
                    const { origine, ...r } = await page.evaluate(
                        changer,
                        IDLE
                    );
                    for (const { quoi, a } of serveur.etat.traces)
                        if (a >= origine && !(quoi in r.marques))
                            r.marques[quoi] = a - origine;
                    // Les premiers chauffent.
                    if (i) par[v].push(r);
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
            mesures.push(
                `=== LE FOURNISSEUR : ${rythme === 'vrai' ? 'au rythme du vrai' : 'tout d’un coup'} (${TOURS} changements chacun, ms après le clic : milieu, le plus court, le plus long ; l'app d'avant | sans attendre | sans attendre + le morceau d'avance | les deux + petits paquets)`
            );
            for (const nom of noms)
                mesures.push(
                    `${[0, 1, 2, 3]
                        .map((v) => {
                            const ms = l(v, nom);
                            return ms.length
                                ? `${milieu(ms).toFixed(0).padStart(5)} (${Math.min(...ms).toFixed(0)} à ${Math.max(...ms).toFixed(0)})`.padEnd(
                                      20
                                  )
                                : '    -'.padEnd(20);
                        })
                        .join(' ')} ${nom}`
                );
            par.forEach((tous, v) => {
                const court = [...tous].sort(
                    (a, b) => a.marques[IMAGE] - b.marques[IMAGE]
                )[Math.floor(tous.length / 2)];
                details.push(
                    `=== ${rythme}, réglage ${v} : images de la page au-dessus de 25 ms (le changement du milieu) : ${court.images
                        .filter((x) => x > 25)
                        .map((x) => x.toFixed(0))
                        .join(', ')}`,
                    ...court.longues.map((x) => `  longue : ${x.slice(0, 420)}`)
                );
            });
        }
        await page.evaluate(() => {
            (globalThis as { __f5c?: number }).__f5c = 0;
        });
        serveur.etat.rythme = 'vrai';
        const cdp = await app.electronApp.context().newCDPSession(page);
        await pause(2500);
        details.push(
            ...(await profil(
                cdp,
                'changer de chaîne',
                400,
                () => page.evaluate(changer, IDLE),
                () => pause(2500)
            ))
        );
    } finally {
        console.log([...mesures, ...details].join('\n'));
        await ecrire(test.info().outputPath('mesures.png'), mesures);
        await ecrire(test.info().outputPath('details.png'), details);
        await closeElectronApp(app);
        serveur.fermer();
    }
});
