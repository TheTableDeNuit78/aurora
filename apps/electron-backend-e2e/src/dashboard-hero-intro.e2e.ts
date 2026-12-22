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
 * La vitrine de l'Accueil attend la fin de l'intro, dans la vraie fenêtre d'Electron (Hugo, 18 nov. 2026 à 02:13 :
 * « il ne commence pas au premier […] il attend pas que l'intro se fini ou que j'atteris sur accueil des que je lance
 * l'app les 6sec demarre direct »). L'app démarre sous l'intro : la vitrine y tournait sans être vue. Le témoin
 * (`e2e-intro-witness.preload.cjs`, avec `IPTVNATOR_E2E_INTRO=play`) la regarde image par image, avant même que
 * l'essai tienne la fenêtre.
 */

/** Ce que le témoin a vu de la vitrine, en millisecondes de l'horloge de la page. */
type Vitrine = {
    /** Les images où la vitrine était sur la page, sous l'intro. */
    under: number;
    /** Parmi elles, celles où elle tournait. */
    running: number;
    /** Les points actifs vus sous l'intro. */
    dots: number[];
    /** La première image d'après l'intro où la vitrine est là, et son point. */
    afterAt: number | null;
    afterDot: number | null;
    /** Le premier changement de titre d'après l'intro. */
    changeAt: number | null;
    count: number;
};

test('@electron @intro la vitrine ne tourne pas sous l’intro, ouvre sur son premier titre et lui donne ses 6 s ensuite', async ({
    dataDir,
    request,
}) => {
    await resetMockServers(request, ['xtream']);
    // Un premier lancement : un portail, dont les titres récents donnent plusieurs diapositives à la vitrine.
    const premier = await launchElectronApp(dataDir);
    try {
        await addXtreamPortal(premier.mainWindow);
        await waitForXtreamWorkspaceReady(premier.mainWindow);
        await goToDashboard(premier.mainWindow);
        await expect
            .poll(() =>
                premier.mainWindow.getByTestId('dashboard-hero-dot').count()
            )
            .toBeGreaterThanOrEqual(2);
    } finally {
        await closeElectronApp(premier);
    }

    // Le lancement que Hugo voit : l'intro joue par-dessus l'Accueil.
    const app = await launchElectronApp(dataDir, {
        env: { IPTVNATOR_E2E_INTRO: 'play' },
    });
    const page = app.mainWindow;
    const lire = (): Promise<Vitrine | null> =>
        page.evaluate(() =>
            JSON.parse(sessionStorage.getItem('aurora:e2e-intro:hero') ?? 'null')
        );
    try {
        await expect
            .poll(async () => (await lire())?.changeAt ?? null, {
                timeout: 30000,
            })
            .not.toBeNull();
        const v = (await lire()) as Vitrine;
        const premierTitreMs = Number(v.changeAt) - Number(v.afterAt);
        console.log(`vitrine sous l'intro : ${JSON.stringify({ ...v, premierTitreMs })}`);

        // La vitrine était déjà là sous l'intro : la preuve n'est pas vide.
        expect(v.under).toBeGreaterThan(0);
        expect(v.running).toBe(0);
        expect(v.dots).toEqual([0]);
        expect(v.afterDot).toBe(0);
        expect(v.count).toBeGreaterThan(1);
        // Ses 6 s comptent de la fin de l'intro : ni moins, ni bien plus.
        expect(premierTitreMs).toBeGreaterThan(5500);
        expect(premierTitreMs).toBeLessThan(7000);
    } finally {
        await closeElectronApp(app);
    }
});
