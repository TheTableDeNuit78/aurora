import { mkdirSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { lateIndexFilm } from './support/late-index-film.fixture';
import { createSparseVodPortal } from './support/sparse-vod-portal';
import { openDownloads } from './workspace-bar.helpers';

// ---------------------------------------------------------------------------
// The old Aurora's Films showcase had a third round after the star
// (`notes/ecrans-ancien/films.md` § 0 bis, `.heroRond`): « Mettre ce film dans
// la file de téléchargement ». Here it opens the film's page, which presses its
// own download button once. The download goes to this test's folder, chosen
// through the Downloads page as a user would — never the machine's Downloads.
//
// Idea 131: « Lecture », while the film downloads, plays it from the disk. Its
// provider holds the rest back until the test lets it come.
// ---------------------------------------------------------------------------

/** What the app asks before the index of a film (`download-film-end.ts`). */
const ASKED_BEFORE_INDEX = 64 * 1024;
/**
 * What it asks again to go on, and compares with the disk before it adds
 * anything: this provider names no version of its film (`download-overlap.ts`).
 */
const CHECKED_AGAIN = 256 * 1024;

async function vodDownloads(page: Page) {
    return page.evaluate(async () =>
        ((await window.electron?.downloadsGetList?.()) ?? [])
            .filter((row) => row.contentType === 'vod')
            .map((row) => ({ status: row.status, filePath: row.filePath }))
    );
}

test.describe("Films' showcase download round", () => {
    test('downloads the featured film once, from its own page, and only on Films; plays it while it downloads, by the one connection', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const film = lateIndexFilm();
        const portal = await createSparseVodPortal(film);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            // The default catalogue, its films real ones: the default account
            // answers a film with an HLS list, which the app refuses to keep.
            await addXtreamPortal(page, {
                serverUrl: portal.origin,
                username: 'vraisfilms',
                password: 'vraisfilms',
            });
            await waitForXtreamWorkspaceReady(page);

            // This test's folder, before anything downloads.
            const folder = join(dataDir, 'e2e-films-downloads');
            mkdirSync(folder, { recursive: true });
            await openDownloads(page);
            await page.waitForURL(/\/workspace\/downloads(?:\?.*)?$/);
            await app.electronApp.evaluate(({ dialog }, target) => {
                dialog.showOpenDialog = async () =>
                    ({ canceled: false, filePaths: [target] }) as Awaited<
                        ReturnType<typeof dialog.showOpenDialog>
                    >;
            }, folder);
            await page.getByRole('button', { name: 'Change Folder' }).click();
            await expect(page.getByTestId('downloads-folder')).toContainText(
                'e2e-films-downloads'
            );
            expect(await vodDownloads(page)).toEqual([]);

            // The home page's showcase has no such round.
            await page.getByTestId('bar-tab-home').click();
            await expect(
                page.getByTestId('dashboard-hero').first()
            ).toBeVisible({ timeout: 30_000 });
            await expect(
                page.getByTestId('dashboard-hero-download')
            ).toHaveCount(0);

            await page.getByTestId('bar-tab-movies').click();
            await expect(page).toHaveURL(/\/vod/);
            const round = page
                .getByTestId('catalog-showcase-lead')
                .getByTestId('dashboard-hero-download');
            await expect(round).toBeVisible({ timeout: 30_000 });
            await expect(round).toHaveAttribute(
                'aria-label',
                'Download this film'
            );
            await expect(round).toHaveAttribute(
                'title',
                'Add this film to the download queue'
            );
            const size = await round.boundingBox();
            expect(size?.width).toBe(46);
            expect(size?.height).toBe(46);
            // After the star, as in the old showcase.
            expect(
                await round.evaluate((el) =>
                    el.previousElementSibling?.classList.contains(
                        'hero__favorite'
                    )
                )
            ).toBe(true);

            await round.click();
            await expect(page).toHaveURL(/\/vod\/\d+/);
            await expect(
                page.locator(
                    '[data-testid="vod-download-progress"], [data-testid="vod-download-done"]'
                )
            ).toBeVisible({ timeout: 20_000 });
            // The page's buttons carry `data-testid`, not this suite's id:
            // `getByTestId` found nothing here and passed whatever showed.
            await expect(
                page.locator('[data-testid="vod-download-start"]')
            ).toHaveCount(0);
            await expect.poll(() => vodDownloads(page)).toHaveLength(1);

            // Back and Forward open the page again, and download nothing more.
            await page.goBack();
            await expect(round).toBeVisible({ timeout: 30_000 });
            await page.goForward();
            await expect(page).toHaveURL(/\/vod\/\d+/);
            await expect(
                page.locator(
                    '[data-testid="vod-download-progress"], [data-testid="vod-download-done"]'
                )
            ).toBeVisible({ timeout: 20_000 });
            const rows = await vodDownloads(page);
            expect(rows).toHaveLength(1);
            if (rows[0].filePath) {
                expect(rows[0].filePath.startsWith(folder)).toBe(true);
            }

            expect(portal.mediaRanges).toEqual(['whole']);
            await page.locator('[data-testid="vod-primary-action"]').click();
            const video = page
                .locator('app-portal-inline-player video')
                .first();
            const at = () =>
                video.evaluate((el: HTMLVideoElement) => el.currentTime);
            const parti = await expect
                .poll(at, { timeout: 30_000 })
                .toBeGreaterThan(0)
                .then(() => true)
                .catch(() => false);
            if (!parti) {
                const vu = await video.evaluate(
                    async (el: HTMLVideoElement) => {
                        const demande = async (range: string) => {
                            const depart = performance.now();
                            let octets = 0;
                            let entete = '';
                            try {
                                const r = await fetch(el.currentSrc, {
                                    headers: { Range: range },
                                    signal: AbortSignal.timeout(4000),
                                });
                                entete = [
                                    r.status,
                                    r.headers.get('content-range'),
                                ].join(' ');
                                const lecteur = r.body?.getReader();
                                for (;;) {
                                    const lu = await lecteur?.read();
                                    if (!lu || lu.done) break;
                                    octets += lu.value.length;
                                }
                                return (
                                    entete + ' : ' + octets + ' octets, fini'
                                );
                            } catch (e) {
                                const ms = Math.round(
                                    performance.now() - depart
                                );
                                return [
                                    entete,
                                    octets,
                                    'octets',
                                    ms,
                                    'ms',
                                    String(e),
                                ].join(' ');
                            }
                        };
                        return {
                            adresse: el.currentSrc,
                            pret: el.readyState,
                            reseau: el.networkState,
                            erreur: el.error
                                ? el.error.code + ' ' + el.error.message
                                : 'aucune',
                            pause: el.paused,
                            temps: el.currentTime,
                            duree: String(el.duration),
                            taille: el.videoWidth + 'x' + el.videoHeight,
                            garde:
                                Array.from(
                                    { length: el.buffered.length },
                                    (_, i) =>
                                        el.buffered.start(i) +
                                        '-' +
                                        el.buffered.end(i)
                                ).join(' ') || 'rien',
                            debut: await demande('bytes=0-1023'),
                            toutLeDebut: await demande('bytes=0-'),
                            index: await demande('bytes=530000-530100'),
                        };
                    }
                );
                expect({
                    ...vu,
                    videos: await page.locator('video').count(),
                    fichiers: readdirSync(folder)
                        .map(
                            (nom) =>
                                nom + ' ' + statSync(join(folder, nom)).size
                        )
                        .join(' ; '),
                    demandes: portal.mediaRanges.join(' ; '),
                    lignes: JSON.stringify(await vodDownloads(page)),
                    film: JSON.stringify({
                        octets: film.bytes.length,
                        index: film.indexAt,
                        retenu: film.heldFrom,
                    }),
                    page: page.url().slice(-80),
                    ecran: (await page.locator('body').innerText())
                        .split(/\s+/)
                        .join(' ')
                        .slice(0, 700),
                }).toEqual({ rien: 1 });
            }
            expect(
                await video.evaluate((el: HTMLVideoElement) => el.currentSrc)
            ).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/film\//);
            // Its index, which ends it, then the rest where it was: never a
            // second connection, never one of the player's.
            const asked = [
                'whole',
                `bytes=${film.indexAt - ASKED_BEFORE_INDEX}-`,
                `bytes=${film.heldFrom - CHECKED_AGAIN}-`,
            ];
            await expect.poll(() => portal.mediaRanges).toEqual(asked);

            // Past what is there, it waits and says what it waits for.
            await video.evaluate((el: HTMLVideoElement) => {
                el.currentTime = 25;
            });
            const coming = page.getByTestId('player-rest-coming');
            await expect(coming).toHaveText('The rest is on its way…', {
                timeout: 15_000,
            });
            // Idea 146: its bar says where the download is.
            const keep = page.getByTestId('player-controls-download');
            await expect(keep).toHaveAttribute(
                'aria-label',
                /^Downloading… \d+%$/
            );
            await page.mouse.move(800, 450);
            await expect(keep).toBeVisible();
            await page.screenshot({
                path: test.info().outputPath('film-en-cours.png'),
            });
            expect(await vodDownloads(page)).toEqual([
                expect.objectContaining({ status: 'downloading' }),
            ]);

            portal.release();
            await expect.poll(at, { timeout: 30_000 }).toBeGreaterThan(25);
            await expect(coming).toHaveCount(0);
            await expect
                .poll(() => vodDownloads(page), { timeout: 20_000 })
                .toEqual([expect.objectContaining({ status: 'completed' })]);
            await expect(keep).toHaveAttribute('aria-label', 'Downloaded');
            expect(portal.mediaRanges).toEqual(asked);
        } finally {
            portal.release();
            await closeElectronApp(app);
            await portal.close();
        }
    });
});
