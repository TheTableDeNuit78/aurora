import { closeElectronApp, expect, test } from './electron-test-fixtures';
import {
    comparer,
    ecrire,
    type Geste,
    gesteDuGuide,
    GUIDE,
    pause,
    preparer,
    profil,
    type Regard,
} from './f5-mesures.support';

const CHAMP = '.guide-toolbar__input--search input';
const RESULTAT = '.epg-guide__search-result';
const FICHE = '.now-playing__close-sheet, mat-dialog-container';
const PAS_CHOISI =
    '.guide-toolbar__scope-menu [role="menuitemradio"][aria-checked="false"]';
const GESTES = [
    'TAPER UNE LETTRE',
    'VIDER LE CHAMP',
    'CHOISIR UNE CATÉGORIE',
    'CHOISIR TOUTES LES CHAÎNES',
    'OUVRIR UN RÉSULTAT (le dernier de la liste)',
];

test('@electron @aurora les gestes dans le Guide TV (la 5, une mesure)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(900_000);
    const { app, page, serveur } = await preparer(dataDir, request);
    const mesures: string[] = [];
    const details: string[] = [];
    try {
        await page.locator(GUIDE).click();
        await expect(
            page.locator('.epg-guide-row__block').first()
        ).toBeVisible();
        const menu = async () => {
            await page.locator('.guide-toolbar__display').click();
            await page.locator('.guide-toolbar__menu-scope').click();
            await expect(page.locator(PAS_CHOISI).first()).toBeVisible();
            await pause(300);
        };
        await menu();
        // Toutes les chaînes : la première de la liste.
        await page.locator(PAS_CHOISI).first().click();
        await pause(1500);
        const liste = page.locator('app-epg-guide cdk-virtual-scroll-viewport');
        const enHaut = () =>
            liste.evaluate((e) => {
                e.scrollTop = 0;
            });
        // Un mot d'une émission de la dernière chaîne : son résultat est loin
        // de l'endroit où la liste se tient.
        await liste.evaluate((e) => {
            e.scrollTop = e.scrollHeight;
        });
        await pause(2500);
        const titres = await page
            .locator('.epg-guide-row__block.is-now .epg-guide-row__title')
            .allTextContents();
        const mot =
            titres
                .reverse()
                .flatMap((t) => t.match(/[A-Za-z]{6,}/g) ?? [])
                .find(Boolean) ?? 'tion';
        await enHaut();
        await pause(800);
        mesures.push(
            `le mot cherché : ${mot} ; ${await page.locator('.epg-guide__corner').textContent()}`
        );
        const chercher = async () => {
            await enHaut();
            await page.locator(CHAMP).fill(mot);
            await expect(page.locator(RESULTAT).first()).toBeVisible();
            await pause(1200);
        };
        const fermerLaFiche = async () => {
            // Échap ne la ferme que depuis la bande : son bouton, toujours.
            const croix = page.locator('.now-playing__close-sheet');
            if (await croix.count()) await croix.click();
            else await page.keyboard.press('Escape');
            await expect(page.locator(FICHE)).toHaveCount(0);
            await pause(500);
        };
        const tout = GESTES.map((): Regard[][] => [[]]);
        for (let i = 0; i < 8; i++)
            for (const v of [0]) {
                const jouer = async (n: number, geste: Geste) => {
                    const o = await page.evaluate(gesteDuGuide, geste);
                    if (i) tout[n][v].push(o);
                    await pause(500);
                };
                await jouer(0, { sur: CHAMP, texte: 'e' });
                await jouer(1, { sur: CHAMP, texte: '' });
                await menu();
                await jouer(2, { sur: PAS_CHOISI, rang: -1 });
                await menu();
                await jouer(3, { sur: PAS_CHOISI });
                await chercher();
                await jouer(4, { sur: RESULTAT, rang: -1 });
                await fermerLaFiche();
            }
        GESTES.forEach((nom, n) => comparer(nom, tout[n], mesures, details));
        const cdp = await app.electronApp.context().newCDPSession(page);
        await chercher();
        details.push(
            ...(await profil(
                cdp,
                'ouvrir un résultat',
                400,
                () => page.evaluate(gesteDuGuide, { sur: RESULTAT, rang: -1 }),
                async () => {
                    await fermerLaFiche();
                    await chercher();
                }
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
