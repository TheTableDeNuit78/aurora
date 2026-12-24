// JETABLE (window 4, 24 Dec 2026): never on master. The gesture « guide-revenu » of tools/aurora-speed/gestes-rouvrir.cjs, played whole in the app by the
// real probe, twice. The provider is mute while it is timed: what the guide shows then, it had already read.
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronAppAndConfirmExit,
    expect,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    holdIpcChannel,
    launchElectronWithChannelHolds,
} from './ipc-channel-hold';

const OUTILS = '../../../tools/aurora-speed';
const FOURNISSEUR = 'XTREAM_REQUEST';
interface Etape {
    va?: string;
    jusqua?: string;
    prepare?: (page: Page) => Promise<void>;
    geste?: string;
    vu?: string;
    neuf?: boolean;
}
interface Mesure {
    ecran: string;
    contenu?: number | null;
    passe?: string;
}
const { jouer } = require(`${OUTILS}/measure-gestes.cjs`) as {
    jouer: (
        page: Page,
        suite: Etape[],
        etapes: Mesure[],
        sortie: string,
        profil: string
    ) => Promise<void>;
};
const serie = require(`${OUTILS}/gestes-rouvrir.cjs`) as Etape[];

test('@electron @epg @xtream the gesture « guide-revenu »: back on Direct, the guide opens full', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(300_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronWithChannelHolds(dataDir, [FOURNISSEUR]);
    const page = app.mainWindow;
    const la = serie.findIndex(({ geste }) => geste === 'guide-revenu');
    const debut =
        serie.findIndex(({ prepare }) => prepare?.name === 'sansFlux') - 3;
    const rempli = page.locator(serie[la].vu ?? '');
    let muet: { release: () => Promise<unknown> } | null = null;

    /** « Filled » is no row waiting: with one that waits among the full ones, it is not. */
    const uneLigneAttend = async () => {
        await expect(rempli.first()).toBeVisible();
        await page
            .locator('app-epg-guide-row')
            .last()
            .evaluate((ligne) => {
                const attend = document.createElement('span');
                attend.className = 'epg-guide-row__loading';
                ligne.append(attend);
            });
        await expect(
            page.locator('.epg-guide-row__block').first()
        ).toBeVisible();
        if (await rempli.count())
            throw new Error('une ligne attend, et le Guide se dit rempli');
    };
    const seTaire = async () => {
        muet = await holdIpcChannel(app, FOURNISSEUR);
    };
    const repondre = async () => {
        await muet?.release();
        muet = null;
    };

    try {
        await page.setViewportSize({ width: 1264, height: 681 });
        await addXtreamPortal(page);
        await waitForXtreamWorkspaceReady(page);
        const mesures: Mesure[] = [];
        await jouer(
            page,
            [
                ...serie.slice(debut, debut + 7),
                { neuf: true, prepare: uneLigneAttend },
                ...serie.slice(debut + 7, la),
                { neuf: true, prepare: seTaire },
                serie[la],
                { neuf: true, prepare: repondre },
                ...serie.slice(la + 1, la + 3),
            ],
            mesures,
            test.info().outputPath('passage-1.json'),
            dataDir
        );
        await page.evaluate(
            (dit) => {
                const place = document.createElement('pre');
                place.textContent = dit;
                place.style.cssText =
                    'position:fixed;left:0;bottom:0;z-index:99999;margin:0;padding:8px;background:#fff;color:#000;font:13px monospace;pointer-events:none';
                document.body.append(place);
            },
            mesures.map((m) => JSON.stringify(m)).join('\n')
        );
        await page.screenshot({ path: test.info().outputPath('chiffres.png') });
        expect(
            mesures.map(({ ecran, contenu, passe }) => [
                ecran,
                passe ?? typeof contenu,
            ])
        ).toEqual([
            ['guide-revenu', 'number'],
            ['guide-revenu', 'number'],
        ]);
        // The film page the gestures after it start from.
        await expect(
            page.locator('app-grid-list mat-card[data-poster-flight]').first()
        ).toBeVisible();
    } finally {
        await closeElectronAppAndConfirmExit(app);
    }
});
