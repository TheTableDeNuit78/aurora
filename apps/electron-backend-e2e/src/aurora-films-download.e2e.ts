import { mkdirSync } from 'fs';
import { join } from 'path';
import type { Locator, Page } from '@playwright/test';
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
// provider holds the rest back until the test lets it come. Idea 36: so does
// the picture above the bar, for any moment of the film.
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

/** The pointer over the bar, at that share of the film. */
async function pointAt(bar: Locator, share: number): Promise<void> {
    const place = await bar.boundingBox();
    if (!place) throw new Error('the bar is not on the screen');
    await bar.hover({
        position: { x: place.width * share, y: place.height / 2 },
    });
}

/** The colours of the picture above the bar: one alone is an empty square. */
const coloursOf = (picture: Locator) =>
    picture.locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
        const pixels = canvas
            .getContext('2d')
            ?.getImageData(0, 0, canvas.width, canvas.height).data;
        const colours = new Set<string>();
        for (let i = 0; pixels && i < pixels.length; i += 4) {
            colours.add(pixels.slice(i, i + 4).join());
        }
        return colours.size;
    });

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
            await expect.poll(at, { timeout: 30_000 }).toBeGreaterThan(0);
            await expect
                .poll(() =>
                    video.evaluate((el: HTMLVideoElement) => el.currentSrc)
                )
                .toMatch(/^http:\/\/127\.0\.0\.1:\d+\/film\//);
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
            await expect
                .poll(() => vodDownloads(page))
                .toEqual([expect.objectContaining({ status: 'downloading' })]);

            // Idea 36: the film under the pointer, read from the disk too —
            // of what is there; the time alone for the rest.
            const bar = page.locator('.player-controls__timeline-bar');
            const label = page.getByTestId('player-controls-timeline-label');
            const picture = page.getByTestId(
                'player-controls-timeline-picture'
            );
            await pointAt(bar, 0.09);
            await expect(label).toContainText('0:02');
            await expect(picture).toBeVisible();
            // The very first one too, the pointer still: never a black square.
            await expect.soft.poll(() => coloursOf(picture)).toBeGreaterThan(1);
            await pointAt(bar, 0.915);
            await expect(label).toContainText('0:27');
            await expect(picture).toHaveCount(0);

            portal.release();
            await expect.poll(at, { timeout: 30_000 }).toBeGreaterThan(25);
            await expect(coming).toHaveCount(0);
            await video.evaluate((el: HTMLVideoElement) => el.pause());
            await expect
                .poll(() => vodDownloads(page), { timeout: 20_000 })
                .toEqual([expect.objectContaining({ status: 'completed' })]);
            await expect(keep).toHaveAttribute('aria-label', 'Downloaded');
            // The rest is there: so is its picture.
            await pointAt(bar, 0.09);
            await expect(label).toContainText('0:02');
            await pointAt(bar, 0.915);
            await expect(label).toContainText('0:27');
            await expect(picture).toBeVisible();
            await page.screenshot({
                path: test.info().outputPath('image-au-dessus-de-la-barre.png'),
            });
            const report = await video.evaluate(
                async (playing: HTMLVideoElement) => {
                    const lines: string[] = [];
                    for (let round = 0; round < 12; round++) {
                        const film = document.createElement('video');
                        film.muted = true;
                        film.preload = 'auto';
                        const start = performance.now();
                        const said: string[] = [];
                        const note = (what: string) => {
                            const canvas = document.createElement('canvas');
                            [canvas.width, canvas.height] = [48, 27];
                            const context = canvas.getContext('2d');
                            context?.drawImage(film, 0, 0, 48, 27);
                            const pixels =
                                context?.getImageData(0, 0, 48, 27).data ?? [];
                            const colours = new Set<string>();
                            for (let i = 0; i < pixels.length; i += 4) {
                                colours.add(pixels.slice(i, i + 4).join());
                            }
                            const at = Math.round(performance.now() - start);
                            said.push(
                                `${what} ${at}ms r${film.readyState} ${colours.size}c a${pixels[3]}`
                            );
                        };
                        await new Promise<void>((done) => {
                            setTimeout(done, 1500);
                            film.addEventListener('loadedmetadata', () => {
                                film.currentTime = 2 + round;
                            });
                            film.addEventListener('seeked', () => {
                                note('seeked');
                                requestAnimationFrame(() => note('raf'));
                                setTimeout(() => note('+300'), 300);
                            });
                            const onFrame = (
                                _now: number,
                                frame: VideoFrameCallbackMetadata
                            ) => {
                                note(`frame(${frame.mediaTime.toFixed(2)})`);
                                film.requestVideoFrameCallback(onFrame);
                            };
                            film.requestVideoFrameCallback(onFrame);
                            const source = document.createElement('source');
                            source.src = playing.currentSrc;
                            film.append(source);
                            film.load();
                        });
                        film.replaceChildren();
                        film.load();
                        lines.push(said.join(' | '));
                    }
                    return lines;
                }
            );
            // The probe's answer, read in the failure it makes.
            expect(report).toEqual(['read me']);
            expect(portal.mediaRanges).toEqual(asked);
        } finally {
            portal.release();
            await closeElectronApp(app);
            await portal.close();
        }
    });
});
