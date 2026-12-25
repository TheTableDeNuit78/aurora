import { closeElectronApp, expect, test } from './electron-test-fixtures';
import {
    changer,
    ecrire,
    fermerLeGuide,
    gesteDuGuide,
    GUIDE,
    IDLE,
    pause,
    preparer,
} from './f5-mesures.support';
import {
    lePrix,
    lesPlaces,
    lesRaisons,
    lesSelecteurs,
    PLACES,
    RAISONS,
    relever,
    SELECTEURS,
} from './f5-selecteurs.support';

test('@electron @aurora les styles de la chaîne et du Guide TV (la 5, une mesure)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(900_000);
    const { app, page, serveur } = await preparer(dataDir, request);
    const textes: Record<string, string[]> = {};
    try {
        const cdp = await app.electronApp.context().newCDPSession(page);
        const gestes = [
            {
                nom: 'chaine',
                quoi: 'CHANGER DE CHAÎNE',
                duree: 300,
                faire: (): Promise<unknown> => page.evaluate(changer, IDLE),
                apres: () => pause(2000),
            },
            {
                nom: 'guide',
                quoi: 'OUVRIR LE GUIDE TV',
                duree: 200,
                faire: (): Promise<unknown> =>
                    page.evaluate(gesteDuGuide, { sur: GUIDE, duree: 700 }),
                apres: () => fermerLeGuide(page),
            },
        ];
        for (const { nom, quoi, duree, faire, apres } of gestes) {
            const suivre = async (familles: string[]) => {
                const tour = await relever(cdp, familles, duree, faire);
                await apres();
                return tour;
            };
            for (let i = 0; i < 2; i++) {
                await faire();
                await apres();
            }
            const tours = [];
            for (let i = 0; i < 3; i++) tours.push(await suivre(SELECTEURS));
            textes[`selecteurs-${nom}`] = lesSelecteurs(quoi, tours);
            textes[`raisons-${nom}`] = lesRaisons(quoi, await suivre(RAISONS));
            await suivre(PLACES);
            textes[`places-${nom}`] = lesPlaces(quoi, await suivre(PLACES));
        }
        textes['prix'] = await page.evaluate(lePrix, [
            'app-web-player-view',
            'app-epg-timeline',
        ]);
        await page.evaluate(gesteDuGuide, { sur: GUIDE, duree: 700 });
        textes['prix-guide'] = await page.evaluate(lePrix, [
            '.cdk-overlay-pane',
        ]);
        await fermerLeGuide(page);
        expect(textes['selecteurs-chaine'].length).toBeGreaterThan(20);
    } finally {
        for (const [nom, lignes] of Object.entries(textes)) {
            console.log(lignes.join('\n'));
            await ecrire(test.info().outputPath(`${nom}.png`), lignes);
        }
        await closeElectronApp(app);
        serveur.fermer();
    }
});
