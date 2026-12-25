import { closeElectronApp, expect, test } from './electron-test-fixtures';
import {
    changer,
    ecrire,
    GUIDE,
    milieu,
    pause,
    preparer,
    profil,
    type Releve,
    TOURS,
} from './f5-mesures.support';
import { expectLiveFormatPlaying } from './xtream-live-format.fixture';

// UNE MESURE JETABLE, jamais commitée (la 5, 25 déc. 2026) : où passe « Revoir
// depuis le début », cliqué dans le Guide TV (145 à 168 ms dans l'exe).
const REGLAGES = [
    "l'app d'aujourd'hui",
    'demandée dès le départ',
    '+ la chaîne pas rechoisie',
];
const DEBUT = '.now-playing__actions [data-testid="start-over"]';
const DIRECT = 'app-epg-guide .epg-guide-row__channel[aria-pressed="true"]';
const IMAGE = "L'IMAGE EST LÀ (la mesure de l'exe)";
const fin = (r: Releve) => r.marques[IMAGE] ?? 0;

test('@electron @aurora où passe « Revoir depuis le début » du Guide (la 5, une mesure)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(900_000);
    const { app, page, serveur } = await preparer(dataDir, request);
    const mesures: string[] = [];
    const details: string[] = [];
    try {
        const cdp = await app.electronApp.context().newCDPSession(page);
        await page.locator(GUIDE).click();
        await expect(page.locator(DEBUT)).toBeVisible({ timeout: 30_000 });
        const regler = (v: number) =>
            page.evaluate((n) => {
                (globalThis as { __f5d?: number }).__f5d = n;
            }, v);
        const revenir = async () => {
            await page.locator(DIRECT).click();
            await expect(page.locator(DEBUT)).toBeVisible({ timeout: 30_000 });
            await expectLiveFormatPlaying(page, 'html5');
            await pause(1200);
        };
        for (const rythme of ['rien', 'vrai'] as const) {
            serveur.etat.rythme = rythme;
            const par: Releve[][] = REGLAGES.map(() => []);
            for (let i = 0; i < TOURS + 1; i++)
                for (const k of [0, 1, 2]) {
                    const v = (k + i) % 3;
                    await regler(v);
                    serveur.etat.traces = [];
                    const { origine, ...r } = await page.evaluate(
                        changer,
                        DEBUT
                    );
                    for (const { quoi, a } of serveur.etat.traces)
                        if (a >= origine && !(quoi in r.marques))
                            r.marques[quoi] = a - origine;
                    // Les premiers chauffent (l'adresse de l'archive s'essaie).
                    if (i) par[v].push(r);
                    await revenir();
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
                `=== LE FOURNISSEUR ${rythme === 'vrai' ? 'au rythme du vrai (1er octet à 55 ms)' : 'd’un coup, comme dans l’exe'} (${TOURS} chacun, ms après le clic : milieu, le plus court, le plus long ; ${REGLAGES.join(' | ')})`,
                ...noms.map(
                    (nom) =>
                        `${REGLAGES.map((_, v) => dire(l(v, nom))).join(' ')} ${nom}`
                )
            );
            par.forEach((tous, v) => {
                const m = [...tous].sort((a, b) => fin(a) - fin(b))[
                    Math.floor(tous.length / 2)
                ];
                details.push(
                    `=== ${rythme}, ${REGLAGES[v]} : ce qui occupe la page (celui du milieu)`,
                    ...m.longues.map((x) => `  ${x}`),
                    `  images au-dessus de 25 ms : ${m.images
                        .filter((x) => x > 25)
                        .map((x) => x.toFixed(0))
                        .join(', ')}`
                );
            });
        }
        serveur.etat.rythme = 'rien';
        for (const v of [0, 2]) {
            await regler(v);
            details.push(
                ...(await profil(
                    cdp,
                    `depuis le début, ${REGLAGES[v]}`,
                    200,
                    () => page.evaluate(changer, DEBUT),
                    revenir
                ))
            );
        }
        expect(mesures.length).toBeGreaterThan(15);
    } finally {
        console.log([...mesures, ...details].join('\n'));
        await ecrire(test.info().outputPath('mesures.png'), mesures);
        await ecrire(test.info().outputPath('details.png'), details);
        await closeElectronApp(app);
        serveur.fermer();
    }
});
