import { expect, test } from './fixtures';
import {
    interceptXtreamRequests,
    MOCK_SERVER,
    playFirstSeriesEpisode,
    routeEpisodeClip,
    selectWebPlayer,
} from './xtream-series-playback.fixture';

const longTitle =
    'Почти настоящий детектив: необычное расследование в маленьком городе, первая серия';

// Aurora ships English and French only (Hugo, 16 nov. 2026); the long
// Cyrillic title is the playlist's content and stays.
test('@xtream inline player keeps long titles, actions and episodes separated, in English then in French', async ({
    page,
    context,
    request,
    browserName,
}, testInfo) => {
    test.setTimeout(120_000);
    test.skip(
        browserName !== 'chromium',
        'Clipboard permission targets Chromium'
    );
    await request.post(`${MOCK_SERVER}/reset?username=user1&password=pass1`);
    await page.goto('/');
    await interceptXtreamRequests(page);
    await routeEpisodeClip(page);
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const original = new URL(route.request().url());
        if (original.searchParams.get('action') !== 'get_series_info') {
            await route.fallback();
            return;
        }
        const mockUrl = new URL(`${MOCK_SERVER}/xtream`);
        mockUrl.search = original.search;
        const response = await route.fetch({ url: mockUrl.toString() });
        const body = await response.json();
        for (const episodes of Object.values(body.payload.episodes) as Array<
            Array<{ title: string; container_extension: string }>
        >) {
            for (const episode of episodes) {
                episode.title = longTitle;
                episode.container_extension = 'mp4';
            }
        }
        await route.fulfill({ response, json: body });
    });
    await selectWebPlayer(page, 'HTML5 video player');
    const { video } = await playFirstSeriesEpisode(page, request);
    const detailUrl = page.url();
    for (const language of ['en', 'fr'] as const) {
        await test.step(`the player and its episodes (${language})`, async () => {
            if (language === 'fr') {
                // The English turn ends on a phone’s width.
                await page.setViewportSize({ width: 1280, height: 720 });
                await page.goto('/workspace/settings/general');
                await page.locator('[data-test-id="select-language"]').click();
                await page.locator('mat-option[data-test-id="fr"]').click();
                await page.locator('[data-test-id="save-settings"]').click();
                await expect(
                    page.locator('[data-test-id="save-settings"]')
                ).toBeHidden();
                await page.goto(detailUrl);
                await page.locator('.episode-item').first().click();
            }
            await expect(video).toBeVisible();
            await video.evaluate((element: HTMLVideoElement) =>
                element.pause()
            );

            const shell = page.locator(
                'app-portal-inline-player .player-shell'
            );
            const heading = shell.locator('.player-shell__title');
            const episodes = page.locator(
                'app-season-container .episodes-header'
            );
            const copy = shell.getByRole('button', {
                name:
                    language === 'fr'
                        ? "Copier l'URL du flux"
                        : 'Copy Stream URL',
                exact: true,
            });
            const close = shell.getByRole('button', {
                name: language === 'fr' ? 'Fermer le lecteur' : 'Close player',
                exact: true,
            });

            for (const width of [1440, 980, 390]) {
                await page.setViewportSize({ width, height: 900 });
                await expect(async () => {
                    const panel = await shell.boundingBox();
                    const section = await episodes.boundingBox();
                    expect(panel).not.toBeNull();
                    expect(section).not.toBeNull();
                    expect(
                        section!.y - (panel!.y + panel!.height)
                    ).toBeGreaterThanOrEqual(16);
                    expect(Math.abs(section!.x - panel!.x)).toBeLessThanOrEqual(
                        1
                    );
                }).toPass({ timeout: 5_000 });
                await expect(heading).toContainText(longTitle);
                await expect(copy).toBeVisible();
                await expect(close).toBeVisible();
                // A resize can move the player between separate browser calls.
                const [panel, ...controls] = await shell.evaluate((element) => {
                    const controls = element.querySelectorAll(
                        '.player-shell__title, .player-shell__actions > button'
                    );
                    return [element, ...controls].map((item) => {
                        const { left, right } = item.getBoundingClientRect();
                        return { left, right };
                    });
                });
                expect(controls).toHaveLength(3);
                for (const box of controls) {
                    expect(box.left).toBeGreaterThanOrEqual(panel.left);
                    expect(box.right).toBeLessThanOrEqual(panel.right);
                }
                await expect(copy).toHaveCSS('width', '40px');
                await expect(shell).toHaveCSS('background-image', 'none');
                // S2-7 (Hugo, 28 Nov 2026: « je veux pas de fond derrière le
                // lecteur »): no card behind the bar and the player, in
                // Aurora (aurora-player-no-backdrop.e2e.ts in Electron).
                await expect(shell).toHaveCSS(
                    'background-color',
                    'rgba(0, 0, 0, 0)'
                );
                // Aurora's heading ink (_theme-palettes.scss, aurora():
                // --app-heading-color #eeeef2): a fixed expectation catches a
                // bar painted by another palette.
                await expect(heading).toHaveCSS('color', 'rgb(238, 238, 242)');
                await shell.screenshot({
                    path: testInfo.outputPath(
                        `player-${language}-${width}.png`
                    ),
                });
            }

            await context.grantPermissions([
                'clipboard-read',
                'clipboard-write',
            ]);
            await copy.focus();
            await page.keyboard.press('Enter');
            await expect
                .poll(() => page.evaluate(() => navigator.clipboard.readText()))
                .toContain('/series/');
            // The bar has faded and only the keyboard's focus holds it: the press
            // takes that focus away, and the bar must stay until the release or
            // the click closes nothing (3R-LECTEUR-CLIC-FERMER-PERDU-F5).
            const header = shell.locator('.player-shell__header');
            await close.hover();
            await expect(header).toHaveClass(/player-shell__header--idle/, {
                timeout: 10_000,
            });
            await expect(header).toHaveCSS('pointer-events', 'auto');
            await page.mouse.down();
            await expect(copy).not.toBeFocused();
            await expect(header).toHaveCSS('pointer-events', 'auto');
            await page.mouse.up();
            await expect(shell).toHaveCount(0);
            await expect(episodes).toBeVisible();
        });
    }
});
