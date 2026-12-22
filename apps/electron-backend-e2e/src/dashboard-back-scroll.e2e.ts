import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

/**
 * Le Retour d'une fiche remet l'Accueil là où il était (Hugo, 18 nov. 2026 à 02:13 : « quand je clique sur une fiche
 * de film et que je fais retour je retourne pas au j'y etais mais pas loin »). La page défile dans le conteneur de la
 * coque (`.workspace-content`), qui reste d'un écran à l'autre ; une rangée défile aussi en largeur.
 */

const rangee = 'dashboard-xtream-recently-added-rail';

type Position = { top: number; left: number; max: number };

test('@electron le Retour d’une fiche de film remet l’Accueil à sa place, en hauteur et dans la rangée', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(120_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    const position = (): Promise<Position> =>
        page.evaluate((id) => {
            const conteneur = document.querySelector<HTMLElement>('.workspace-content');
            const piste = document.querySelector<HTMLElement>(`[data-test-id="${id}-track"]`);
            return {
                top: Math.round(conteneur?.scrollTop ?? -1),
                left: Math.round(piste?.scrollLeft ?? -1),
                max: Math.round((conteneur?.scrollHeight ?? 0) - (conteneur?.clientHeight ?? 0)),
            };
        }, rangee);
    try {
        await addXtreamPortal(page);
        await waitForXtreamWorkspaceReady(page);
        await goToDashboard(page);
        const piste = page.getByTestId(`${rangee}-track`);
        await expect(piste.getByTestId(`${rangee}-card-link`).nth(5)).toBeVisible({ timeout: 30_000 });

        // Là où Hugo était : la page descendue jusqu'à la rangée, la rangée poussée vers la droite. La rangée revient
        // seule à son début quand ses cartes arrivent : la pousser jusqu'à ce qu'elle y reste (deux relevés pareils).
        let dernier = -1;
        await expect
            .poll(
                async () => {
                    const vue = await page.evaluate((id) => {
                        const conteneur = document.querySelector<HTMLElement>('.workspace-content');
                        const rail = document.querySelector<HTMLElement>(`[data-test-id="${id}"]`);
                        const piste = document.querySelector<HTMLElement>(`[data-test-id="${id}-track"]`);
                        if (!conteneur || !rail || !piste) throw new Error('rangée introuvable');
                        const haut = rail.getBoundingClientRect().top - conteneur.getBoundingClientRect().top - 40;
                        if (Math.abs(haut) > 2) conteneur.scrollTop += haut;
                        if (piste.scrollLeft < 100) {
                            piste.scrollLeft = Math.min(400, piste.scrollWidth - piste.clientWidth);
                            return -1;
                        }
                        return Math.round(piste.scrollLeft);
                    }, rangee);
                    const stable = vue > 100 && vue === dernier;
                    dernier = vue;
                    return stable;
                },
                { timeout: 15_000, intervals: [500] }
            )
            .toBe(true);
        const avant = await position();
        console.log(`avant la fiche : ${JSON.stringify(avant)}`);
        // La preuve n'est pas vide : la page et la rangée ont vraiment bougé.
        expect(avant.top).toBeGreaterThan(100);
        expect(avant.left).toBeGreaterThan(100);

        // La carte la plus à gauche encore entière dans la rangée : celle que l'on voit.
        const carte = await page.evaluate((id) => {
            const piste = document.querySelector<HTMLElement>(`[data-test-id="${id}-track"]`);
            const bord = piste?.getBoundingClientRect().left ?? 0;
            const liens = [...document.querySelectorAll<HTMLElement>(`[data-test-id="${id}-card-link"]`)];
            return liens.findIndex((lien) => lien.getBoundingClientRect().left >= bord - 1);
        }, rangee);
        expect(carte).toBeGreaterThan(0);
        await piste.getByTestId(`${rangee}-card-link`).nth(carte).click();
        await page.waitForURL(/\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/[^/]+$/);
        await expect(page.locator('app-content-hero')).toBeVisible();
        console.log(`sur la fiche : ${JSON.stringify(await position())}`);

        await page.goBack();
        await page.waitForURL(/\/workspace\/dashboard$/);
        // Les rangées se rechargent après la page, et la place revient image par image : attendre qu'elle ne bouge plus,
        // deux relevés pareils à 500 ms d'écart. Jamais le premier relevé seul : pris juste après le Retour, avant la 1re
        // image de la remise, il disait « top 0 » deux fois de suite à quelques ms d'écart, et l'essai tombait sur une page
        // pourtant remise à sa place 50 ms après le Retour (vu le 26 nov. 2026 à 03:15, depuis que la fiche s'ouvre finie).
        let vu: Position | undefined;
        await expect
            .poll(
                async () => {
                    const vue = await position();
                    const stable =
                        vu !== undefined && vue.top === vu.top && vue.left === vu.left && vue.max === vu.max;
                    vu = vue;
                    return stable;
                },
                { timeout: 10_000, intervals: [500] }
            )
            .toBe(true);
        // Et elle y reste une fois la remise finie (elle tient 1 s après sa dernière correction) : la rangée qui revient
        // seule à son début ne la défait pas.
        await page.waitForTimeout(1_500);
        const apres = await position();
        console.log(`après le Retour : ${JSON.stringify(apres)}`);
        expect(Math.abs(apres.top - avant.top)).toBeLessThanOrEqual(2);
        expect(Math.abs(apres.left - avant.left)).toBeLessThanOrEqual(2);
    } finally {
        await closeElectronApp(app);
    }
});
