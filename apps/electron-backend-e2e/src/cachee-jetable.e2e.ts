// JETABLE (window 3, 25 Dec 2026): never on master. The gesture « aurora-rouverte » of tools/aurora-speed/measure-cachee.cjs, played whole in the app: the
// window closed by its cross, then brought back by a second program, three times. Only the hidden desktop of the PC is missing here.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import {
    buildElectronLaunchArgs,
    closeElectronAppAndConfirmExit,
    expect,
    launchElectronApp,
    test,
} from './electron-test-fixtures';

const OUTILS = '../../../tools/aurora-speed';
type Demander = (chemin: string, delai?: number) => Promise<unknown>;
interface Geste {
    fois: number;
    revenue: number;
    image: number;
    fini: number;
}
interface Etape {
    tour: number;
    contenu?: number;
    erreur?: string;
}
const { demanderA, mesurer } = require(`${OUTILS}/measure-cachee.cjs`) as {
    demanderA: (port: number) => Demander;
    mesurer: (
        page: Page,
        demander: Demander,
        options: { fois: number; cacheeMs: number }
    ) => Promise<{ gestes: Geste[]; erreur: string | null; etapes: Etape[] }>;
};
const PORT = 9399;
const FOIS = 5;

test('@electron the gesture « aurora-rouverte »: hidden by the cross, brought back by a second launch', async ({
    dataDir,
}) => {
    test.setTimeout(240_000);
    const app = await launchElectronApp(dataDir);
    const lanceur = spawn(
        process.execPath,
        [
            join(__dirname, OUTILS, 'cachee-lanceur.cjs'),
            String(PORT),
            require('electron') as unknown as string,
            ...buildElectronLaunchArgs(),
        ],
        {
            stdio: 'inherit',
            windowsHide: true,
            env: {
                ...process.env,
                ELECTRON_IS_DEV: '0',
                IPTVNATOR_E2E_DATA_DIR: dataDir,
                NODE_ENV: 'test',
            },
        }
    );
    try {
        const page = app.mainWindow;
        const demander = demanderA(PORT);
        await expect
            .poll(() => demander('/', 1000).catch(() => null))
            .toEqual({ pret: true });
        await page.waitForTimeout(2000);
        const lu = await mesurer(page, demander, {
            fois: FOIS,
            cacheeMs: 1000,
        });
        console.log(
            `\n::notice title=GESTE aurora-rouverte::${JSON.stringify(lu)}`
        );
        await page.screenshot({
            path: test.info().outputPath('cachee-revenue.png'),
        });
        expect(lu.erreur).toBeNull();
        expect(lu.gestes).toHaveLength(FOIS);
        for (const { revenue, image } of lu.gestes) {
            expect(revenue).toBeGreaterThan(0);
            expect(image).toBeGreaterThanOrEqual(revenue);
        }
        // The second program asks before it loads anything.
        const [, { contenu = Infinity }] = lu.etapes;
        expect(contenu).toBeLessThan(450);
    } finally {
        await demanderA(PORT)('/fin', 2000).catch(() => undefined);
        lanceur.kill();
        await closeElectronAppAndConfirmExit(app);
    }
});
