import type { Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import {
    addXtreamPortal,
    closeElectronAppAndConfirmExit,
    expect,
    goToDashboard,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    workspaceRoot,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// THROWAWAY (window 6, Dec 25): never on master. The nightly measure's own
// gesture on the Home (tools/aurora-speed, posed by the same patch): the arrow
// of the « En direct » row, on channels whose programme this PC knows. Played
// here once, on the fixed app and on the app without its fix, before it costs
// a night of measures.
// ---------------------------------------------------------------------------

/** Two frames of a slow machine; without the fix the fourth card waits longer. */
const AT_MOST_MS = 100;

interface Turn {
    attente: number;
    clic: number;
    cartes: number;
    erreur?: string;
}
interface Gesture extends Turn {
    descentes: Turn[];
}

function announce(title: string, lu: Gesture): void {
    const turns = (lu.descentes ?? [])
        .map((d) =>
            d.erreur
                ? d.erreur
                : `${d.cartes} cartes, attente ${d.attente}, clic ${d.clic}`
        )
        .join(' ; ');
    console.log(
        `\n::notice title=${title}::${lu.erreur ?? `attente ${lu.attente} ms, clic ${lu.clic} ms`} (${turns})`
    );
}

test('the arrow of the Home row of live favourites brings channels with their programme', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(300_000);
    await resetMockServers(request, ['xtream']);
    // The seed refuses any folder that is not named as a measure's copy.
    const profile = join(dataDir, 'profil-essai-accueil');
    mkdirSync(profile);
    const speed = join(workspaceRoot, 'tools/aurora-speed');
    const probe = createRequire(join(speed, 'pass.cjs'));

    const first = await launchElectronApp(profile);
    await addXtreamPortal(first.mainWindow);
    await waitForXtreamWorkspaceReady(first.mainWindow);
    await closeElectronAppAndConfirmExit(first);

    const { sow } = probe('./semer-programmes.cjs') as {
        sow(
            folder: string,
            now: number,
            category: string
        ): Record<string, number>;
    };
    // '' : of any category (the mock portal has no Belgian one).
    console.log('semé :', JSON.stringify(sow(profile, Date.now(), '')));

    const { tournerLesFavoris } = probe('./measure-programmes.cjs') as {
        tournerLesFavoris(page: Page): Promise<Gesture>;
    };
    const read: Gesture[] = [];
    for (const still of [false, true]) {
        const app = await launchElectronApp(profile);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1264, height: 681 });
            if (still) await page.emulateMedia({ reducedMotion: 'reduce' });
            await goToDashboard(page);
            await page.waitForTimeout(4000);
            const lu = await tournerLesFavoris(page);
            announce(still ? 'sans animations' : 'avec animations', lu);
            await page.screenshot({
                path: test
                    .info()
                    .outputPath(`accueil-${still ? 'sans' : 'avec'}.png`),
            });
            read.push(lu);
        } finally {
            await closeElectronAppAndConfirmExit(app);
        }
    }
    for (const lu of read) {
        expect(lu.erreur).toBeUndefined();
        expect(lu.attente).toBeLessThan(AT_MOST_MS);
    }
});
