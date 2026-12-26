import { closeElectronApp, expect, test } from './electron-test-fixtures';
import {
    changer,
    ecrire,
    IDLE,
    milieu,
    pause,
    preparer,
    type Releve,
} from './f5-mesures.support';

// UNE MESURE JETABLE, jamais commitée (la 5, 26 déc. 2026) : changer de chaîne
// dans l'app, par la liste ou en .ts, au clavier et à la souris (C693 A).
const FACONS = [
    "la liste, l'app d'aujourd'hui",
    'le .ts',
    'le .ts sans réserve',
];
const CHAUFFE = 1;
const CHACUN = 5;
const IMAGE = "L'IMAGE EST LÀ (la mesure de l'exe)";
const AVANCE = "l'avance du lecteur, 0,7 s après l'image (ms de vidéo)";
const fin = (r: Releve) => r.marques[IMAGE] ?? 0;

test('@electron @aurora changer de chaîne par la liste ou en .ts (la 5, une mesure)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(900_000);
    const { app, page, serveur } = await preparer(dataDir, request);
    const mesures: string[] = [];
    const details: string[] = [];
    try {
        for (const appui of [0, 80]) {
            const par: Releve[][] = FACONS.map(() => []);
            // Par paquets : dans l'app, la chaîne d'avant a le même format.
            for (const ordre of [
                [0, 1, 2],
                [2, 1, 0],
            ])
                for (const v of ordre) {
                    await page.evaluate((n) => {
                        (globalThis as { __f5c?: number }).__f5c = n;
                    }, v);
                    for (let i = 0; i < CHAUFFE + CHACUN; i++) {
                        await pause(1800);
                        serveur.etat.traces = [];
                        const { origine, ...r } = await page.evaluate(changer, {
                            cible: IDLE,
                            appui,
                        });
                        for (const { quoi, a } of serveur.etat.traces)
                            if (
                                a >= origine - appui - 5 &&
                                !(quoi in r.marques)
                            )
                                r.marques[quoi] = a - origine;
                        r.marques[AVANCE] = await page.evaluate(() => {
                            const video =
                                document.querySelector<HTMLVideoElement>(
                                    'app-web-player-view video'
                                );
                            const b = video?.buffered;
                            return video && b?.length
                                ? (b.end(b.length - 1) - video.currentTime) *
                                      1000
                                : -1;
                        });
                        if (i >= CHAUFFE) par[v].push(r);
                    }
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
                .filter((nom) => FACONS.some((_, v) => l(v, nom).length > 5))
                .sort((a, b) => premier(a) - premier(b));
            const dire = (ms: number[]) =>
                (ms.length
                    ? `${milieu(ms).toFixed(0).padStart(5)} (${Math.min(...ms).toFixed(0)} à ${Math.max(...ms).toFixed(0)})`
                    : '    -'
                ).padEnd(22);
            mesures.push(
                `=== ${appui ? `À LA SOURIS, qui appuie ${appui} ms` : 'AU CLAVIER, sans appui'} (${par[0].length} chacun, ms après le clic : milieu, le plus court, le plus long ; ${FACONS.join(' | ')})`,
                ...noms.map(
                    (nom) =>
                        `${FACONS.map((_, v) => dire(l(v, nom))).join(' ')} ${nom}`
                )
            );
            par.forEach((tous, v) => {
                const m = [...tous].sort((a, b) => fin(a) - fin(b))[
                    Math.floor(tous.length / 2)
                ];
                details.push(
                    `=== appui ${appui}, ${FACONS[v]} : l'image de chaque changement : ${tous.map((r) => fin(r).toFixed(0)).join(', ')}`,
                    ...m.longues.map((x) => `  ${x}`),
                    `  images de la page au-dessus de 25 ms : ${m.images
                        .filter((x) => x > 25)
                        .map((x) => x.toFixed(0))
                        .join(', ')}`
                );
            });
        }
        expect(mesures.length).toBeGreaterThan(30);
    } finally {
        console.log([...mesures, ...details].join('\n'));
        await ecrire(test.info().outputPath('mesures.png'), mesures);
        await ecrire(test.info().outputPath('details.png'), details);
        await closeElectronApp(app);
        serveur.fermer();
    }
});
