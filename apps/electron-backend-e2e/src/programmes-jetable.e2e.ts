// JETABLE (window 3, 25 Dec 2026): never on master. The gesture « direct-categorie-programme » of tools/aurora-speed/measure-programmes.cjs, played whole in the
// app: a real sowing in a real profile, a provider of this machine that has no programme, three categories clicked one after the other.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronAppAndConfirmExit,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

const OUTILS = '../../../tools/aurora-speed';
interface Base {
    prepare(sql: string): { run(...values: unknown[]): unknown };
    close(): void;
}
const { DatabaseSync } = (
    process as unknown as { getBuiltinModule(id: string): unknown }
).getBuiltinModule('node:sqlite') as {
    DatabaseSync: new (path: string) => Base;
};
interface Etape {
    ecran: string;
    erreur?: string;
    liste?: number;
    tous?: number;
}
const { etapes } = require(`${OUTILS}/measure-programmes.cjs`) as {
    etapes: (
        page: Page,
        sortie: string,
        noter: (etape: Etape) => void
    ) => Promise<unknown>;
};
const { sow } = require(`${OUTILS}/semer-programmes.cjs`) as {
    sow: (profil: string) => unknown;
};
const { servir } = require(`${OUTILS}/defile-serveur.cjs`) as {
    servir: (
        port: number,
        sansProgramme: boolean
    ) => Promise<{ port: number; fermer: () => void }>;
};

test('@electron @epg @xtream the gesture « direct-categorie-programme »: the programmes of this PC are there at once', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(300_000);
    await resetMockServers(request, ['xtream']);
    const profil = join(dataDir, 'profil-essai');
    mkdirSync(profil, { recursive: true });
    const avant = await launchElectronApp(profil);
    await addXtreamPortal(avant.mainWindow, {
        username: 'user1',
        password: 'pass1',
    });
    await waitForXtreamWorkspaceReady(avant.mainWindow);
    await closeElectronAppAndConfirmExit(avant);

    const fournisseur = await servir(0, true);
    process.env['SPEED_PROVIDER_PORT'] = String(fournisseur.port);
    process.env['PROGRAMMES_CATEGORIES_SEULES'] = '1';
    try {
        const db = new DatabaseSync(join(profil, 'databases', 'iptvnator.db'));
        const base = `http://127.0.0.1:${fournisseur.port}`;
        db.prepare(
            "UPDATE playlists SET payload = replace(payload, serverUrl, ?), serverUrl = ? WHERE type = 'xtream'"
        ).run(base, base);
        db.close();
        sow(profil);

        const app = await launchElectronApp(profil);
        const page = app.mainWindow;
        const lues: Etape[] = [];
        try {
            await page.setViewportSize({ width: 1264, height: 681 });
            await expect(page.getByTestId('bar-brand')).toBeVisible();
            await expect(page.locator('.aurora-intro')).toHaveCount(0);
            await page.waitForTimeout(4000);
            await etapes(
                page,
                test.info().outputPath('programmes.json'),
                (etape) => {
                    lues.push(etape);
                    console.log(
                        `\n::notice title=GESTE ${etape.ecran}::${JSON.stringify(etape).slice(0, 3800)}`
                    );
                }
            );
            expect(lues.map(({ ecran, erreur }) => [ecran, erreur])).toEqual([
                ['reglages-page', undefined],
                ['direct-categorie-programme', undefined],
            ]);
            // Two channels at a time, 0.2 s apart: twelve tiles waited for more than one second.
            const [, { liste = 0, tous = Infinity }] = lues;
            expect(tous - liste).toBeLessThan(700);
        } finally {
            await closeElectronAppAndConfirmExit(app);
        }
    } finally {
        fournisseur.fermer();
        delete process.env['SPEED_PROVIDER_PORT'];
        delete process.env['PROGRAMMES_CATEGORIES_SEULES'];
    }
});
