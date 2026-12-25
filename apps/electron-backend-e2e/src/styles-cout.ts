import type { APIRequestContext, Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import {
    announce,
    makeProfile,
    PROBE,
    servePortal,
    type Suite,
    withApp,
} from './ab-gestes';
import {
    resetMockServers,
    test,
    workspaceRoot,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// THROWAWAY (window 7, Dec 25): never on master. One build that keeps every
// stylesheet of the pages left; which page's stylesheets slow the same gesture
// down, turned off and on again inside one launch (styles-cout.cjs).
// ---------------------------------------------------------------------------

interface Played {
    jouerLesFacons(
        page: Page,
        options: {
            finAvant: number;
            image: string;
            machine: number;
            tours: number;
        }
    ): Promise<unknown>;
    ecrire(result: unknown): Record<string, string>;
}

/** Called from a test() of the e2e file itself: GitHub files a test under the file that declares it. */
export async function priceStylesheets(
    machine: number,
    dataDir: string,
    request: APIRequestContext
): Promise<void> {
    test.setTimeout(19 * 60_000);
    const started = Date.now();
    const seconds = () => Math.round((Date.now() - started) / 1000);
    const { ecrire, jouerLesFacons } = require(
        join(PROBE, 'styles-cout.cjs')
    ) as Played;
    // The sowings refuse any other name.
    const profile = join(dataDir, 'profil-essai');
    const suite: Suite = { compte: 'large', etapes: [], liste: true };
    let stage = 'the portal';
    const { origin, server } = await servePortal();

    try {
        stage = 'the profile';
        await resetMockServers(request, ['xtream']);
        const counts = await makeProfile(profile, suite, origin);
        const profileDone = seconds();

        stage = 'the build';
        execFileSync(
            'pnpm nx run web:build:production --excludeTaskDependencies --output-style=static',
            [],
            { cwd: workspaceRoot, shell: true, stdio: 'inherit' }
        );
        const buildDone = seconds();

        stage = 'the first launch';
        await withApp(profile, 9401, async () => undefined);

        stage = 'the gestures';
        await withApp(profile, 9402, async (page) => {
            try {
                const result = await jouerLesFacons(page, {
                    finAvant: started + 15.5 * 60_000,
                    image: test.info().outputPath('styles-cout.png'),
                    machine,
                    tours: 6,
                });
                for (const [part, text] of Object.entries(ecrire(result)))
                    announce(`STYLES ${machine} ${part}`, text);
            } catch (error) {
                await page
                    .screenshot({
                        path: test.info().outputPath('ab-panne.png'),
                    })
                    .catch(() => undefined);
                throw error;
            }
        });
        announce(
            `STYLES ${machine} machine`,
            `profil ${profileDone} s, bâtir ${buildDone - profileDone} s, tout ${seconds()} s ; ${counts}`
        );
    } catch (error) {
        announce(
            `STYLES ${machine} panne`,
            `${stage}, ${seconds()} s : ${((error as Error).stack ?? String(error)).slice(0, 2500)}`
        );
        throw error;
    } finally {
        server.closeAllConnections();
        server.close();
    }
}
