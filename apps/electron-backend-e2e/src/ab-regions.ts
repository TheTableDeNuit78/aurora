import type { APIRequestContext, Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { announce, makeProfile, PROBE, servePortal, withApp } from './ab-gestes';
import {
    resetMockServers,
    test,
    workspaceRoot,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// THROWAWAY (window 3, Dec 25): never on master. What each box of a screen
// costs when the page is built: hidden, shown again, its styles then its
// layout timed, going down into those that weigh (regions.cjs). No gesture,
// no profile.
// ---------------------------------------------------------------------------

const LAUNCHES = 3;
const PLACE = 3800;
const NOTICES = 8;
const CARD = 'app-grid-list mat-card:not(.grid-card--tile)';
const SHEET = 'app-content-hero .details__title';

type Weighed = { chemin: string }[];
interface Regions {
    peser(asked: { racine: string; fois: number; seuil: number }): Weighed;
    dire(screen: string, launches: Weighed[]): string[];
}

/** Called from a test() of the e2e file itself: GitHub files a test under the file that declares it. */
export async function weighScreens(
    machine: number,
    dataDir: string,
    request: APIRequestContext
): Promise<void> {
    test.setTimeout(19 * 60_000);
    const started = Date.now();
    const seconds = () => Math.round((Date.now() - started) / 1000);
    const { dire, peser } = require(join(PROBE, 'regions.cjs')) as Regions;
    const profile = join(dataDir, 'profil-essai');
    const weighed = new Map<string, Weighed[]>();
    const trouble: string[] = [];
    let size = '';
    const { origin, server } = await servePortal(true);
    let stage = 'the portal';
    try {
        await resetMockServers(request, ['xtream']);
        stage = 'the profile';
        const counts = await makeProfile(
            profile,
            { compte: 'performance', etapes: [], etranger: true },
            origin
        );
        stage = 'the build';
        execFileSync(
            'pnpm nx run web:build:production --excludeTaskDependencies --output-style=static',
            [],
            { cwd: workspaceRoot, shell: true, stdio: 'inherit' }
        );
        let port = 9400;
        stage = 'the first launch';
        await withApp(profile, ++port, async () => undefined);
        for (let launch = 1; launch <= LAUNCHES; launch++) {
            stage = `launch ${launch}`;
            await withApp(profile, ++port, async (page) => {
                const screen = async (said: string, seen: string) => {
                    stage = `launch ${launch}, ${said}`;
                    await page
                        .locator(seen)
                        .first()
                        .waitFor({ state: 'visible', timeout: 20_000 });
                    await page.waitForTimeout(2500);
                    if (launch === 1)
                        await page.screenshot({
                            path: test
                                .info()
                                .outputPath(
                                    `ab-regions-${weighed.size + 1}.png`
                                ),
                        });
                    const rows = await page.evaluate(peser, {
                        fois: 9,
                        racine: 'app-workspace-shell',
                        seuil: 0.8,
                    });
                    weighed.set(said, [...(weighed.get(said) ?? []), rows]);
                };
                const tab = (key: string) =>
                    page.locator(`[data-test-id="bar-tab-${key}"]`).click();
                size = await page.evaluate(
                    () => `${innerWidth} x ${innerHeight}`
                );
                await screen('accueil', '.rails-page');
                await tab('movies');
                await screen('films', CARD);
                await openSheet(page);
                await screen('fiche de film', SHEET);
                await tab('series');
                await screen('séries', CARD);
                await openSheet(page);
                await screen('fiche de série', SHEET);
                await tab('live');
                await screen('direct', 'app-grid-list mat-card.grid-card--tile');
            }).catch((error: Error) => {
                // One launch lost is said, never hidden; the two others count.
                trouble.push(`${stage} : ${error.message.slice(0, 400)}`);
            });
        }
        if (!weighed.size) throw new Error(trouble.join(' ; '));
        const text = [
            `machine ${machine} ; fenêtre ${size} ; ${LAUNCHES} lancements, ${seconds()} s ; ${counts}`,
            `ratés : ${trouble.join(' ; ') || 'aucun'}`,
            ...[...weighed].flatMap(([said, launches]) => dire(said, launches)),
        ].join('\n');
        const packed = gzipSync(text, { level: 9 }).toString('base64');
        const parts = Math.ceil(packed.length / PLACE);
        for (let i = 0; i < Math.min(parts, NOTICES); i++)
            announce(
                `PROFIL regions ${machine} ${i + 1}/${parts}`,
                packed.slice(i * PLACE, (i + 1) * PLACE)
            );
    } catch (error) {
        announce(
            `PROFIL regions ${machine} panne`,
            `${stage}, ${seconds()} s : ${((error as Error).stack ?? String(error)).slice(0, 2500)}`
        );
        throw error;
    } finally {
        server.closeAllConnections();
        server.close();
    }
}

/** A whole card of the screen, clicked in the page as on the PC. */
async function openSheet(page: Page): Promise<void> {
    await page.evaluate((on) => {
        const card = [...document.querySelectorAll<HTMLElement>(on)].find(
            (one) => {
                const { top, bottom, width } = one.getBoundingClientRect();
                return width > 0 && top >= 0 && bottom <= innerHeight;
            }
        );
        if (!card) throw new Error('aucune carte entière à l’écran');
        card.click();
    }, CARD);
}
