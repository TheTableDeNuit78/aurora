import { closeElectronApp, test } from './electron-test-fixtures';
import {
    changer,
    ecrire,
    fermerLeGuide,
    gesteDuGuide,
    GUIDE,
    IDLE,
    pause,
    preparer,
    ROW,
    SIDE,
} from './f5-mesures.support';
import { profilDeLApp } from './f5-profil.support';
import { tracer } from './f5-trace.support';
import { expectLiveFormatPlaying } from './xtream-live-format.fixture';

test('@electron @aurora la trace de la chaîne et du Guide TV (la 5, une mesure)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(900_000);
    const { app, page, serveur } = await preparer(dataDir, request);
    const chaine: string[] = [];
    const guide: string[] = [];
    const profils: string[] = [];
    try {
        const cdp = await app.electronApp.context().newCDPSession(page);
        const regler = (v: number) =>
            page.evaluate((n) => {
                (globalThis as { __f5c?: number }).__f5c = n;
            }, v);
        const suivre = async (
            quoi: string,
            vers: string[],
            duree: number,
            geste: () => Promise<unknown>,
            apres: () => Promise<unknown>
        ) => {
            // Deux pour chauffer, puis trois ; la liste entière du deuxième.
            for (let i = 0; i < 5; i++) {
                if (i < 2) await geste();
                else {
                    const { lignes, compte } = await tracer(cdp, duree, geste);
                    vers.push(`=== ${quoi}, ${i - 1} : ${compte}`);
                    if (i === 3) vers.push(...lignes);
                }
                await apres();
            }
        };
        const zapper = () => page.evaluate(changer, IDLE);
        const reposer = () => pause(2500);
        for (const v of [0, 1]) {
            await regler(v);
            await suivre(
                `CHANGER DE CHAÎNE, ${v ? 'sans les lectures forcées' : 'le code final'}`,
                chaine,
                300,
                zapper,
                reposer
            );
        }
        profils.push(
            ...(await profilDeLApp(
                cdp,
                'changer de chaîne, sans les lectures forcées',
                260,
                zapper,
                reposer
            ))
        );
        const ouvrir = () =>
            page.evaluate(gesteDuGuide, { sur: GUIDE, duree: 700 });
        const fermer = () => fermerLeGuide(page);
        const suivreLeGuide = (ou: string) =>
            suivre(`OUVRIR LE GUIDE, ${ou}`, guide, 200, ouvrir, fermer);
        await suivreLeGuide('une chaîne du haut de la liste');
        await page
            .locator(`${SIDE} cdk-virtual-scroll-viewport`)
            .evaluate((e) => {
                e.scrollTop = e.scrollHeight;
            });
        await pause(800);
        await page.locator(`${SIDE} ${ROW}`).last().click();
        await expectLiveFormatPlaying(page, 'html5');
        await reposer();
        await suivreLeGuide('la dernière chaîne de sa catégorie');
        profils.push(
            ...(await profilDeLApp(
                cdp,
                'ouvrir le Guide TV, le code final',
                160,
                ouvrir,
                fermer
            ))
        );
    } finally {
        console.log([...chaine, ...guide, ...profils].join('\n'));
        await ecrire(test.info().outputPath('trace-chaine.png'), chaine);
        await ecrire(test.info().outputPath('trace-guide.png'), guide);
        await ecrire(test.info().outputPath('profils.png'), profils);
        await closeElectronApp(app);
        serveur.fermer();
    }
});
