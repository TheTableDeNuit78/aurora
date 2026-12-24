import { closeElectronApp, test } from './electron-test-fixtures';
import {
    comparer,
    ecrire,
    fermerLeGuide,
    gesteDuGuide,
    GUIDE,
    pause,
    preparer,
    profil,
    type Regard,
    regler,
    ROW,
    SIDE,
} from './f5-mesures.support';
import { expectLiveFormatPlaying } from './xtream-live-format.fixture';

test('@electron @aurora ouvrir le Guide TV (la 5, une mesure)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(900_000);
    const { app, page, serveur } = await preparer(dataDir, request);
    const mesures: string[] = [];
    const details: string[] = [];
    try {
        const ouvrir = async (ou: string) => {
            const par: Regard[][] = [[], [], []];
            for (let i = 0; i < 8; i++)
                for (const k of [0, 1, 2]) {
                    const v = (k + i) % 3;
                    await regler(page, v);
                    const o = await page.evaluate(gesteDuGuide, {
                        sur: GUIDE,
                        duree: 1300,
                    });
                    // La première de toutes lit les programmes : à part.
                    if (i) par[v].push(o);
                    await fermerLeGuide(page);
                }
            comparer(`OUVRIR LE GUIDE TV, ${ou}`, par, mesures, details);
        };
        await ouvrir('une chaîne du haut de la liste');
        const cote = page.locator(`${SIDE} cdk-virtual-scroll-viewport`);
        await cote.evaluate((e) => {
            e.scrollTop = e.scrollHeight;
        });
        await pause(800);
        await page.locator(`${SIDE} ${ROW}`).last().click();
        await expectLiveFormatPlaying(page, 'html5');
        await pause(2500);
        await ouvrir('la dernière chaîne de sa catégorie');
        const cdp = await app.electronApp.context().newCDPSession(page);
        details.push(
            ...(await profil(
                cdp,
                'ouvrir le Guide TV',
                400,
                () => page.evaluate(gesteDuGuide, { sur: GUIDE }),
                () => fermerLeGuide(page)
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
