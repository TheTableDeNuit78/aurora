import { expect, test } from './fixtures';
import { setSwitch } from './e2e-helpers';
import { createPwaMockIdentity } from './pwa-mock-state';
import {
    interceptXtreamRequests,
    MOCK_SERVER,
    PLAY_EPISODE_TEST_TIMEOUT_MS,
    playFirstSeriesEpisode,
    playFirstSeriesEpisodeUpright,
    rewriteSeriesEpisodesToMp4,
    routeEpisodeClip,
    selectWebPlayer,
} from './xtream-series-playback.fixture';

/**
 * Xtream inline series playback in fullscreen: episode switches, the
 * fullscreen episode panel and the vendor-chrome shortcuts. Split out of
 * `xtream.e2e.ts` for size; same mock server and default scenario
 * (3 seasons × 8 episodes per series).
 *
 * Tag: @xtream
 */

test.beforeEach(async ({ page, request }) => {
    await request.post(`${MOCK_SERVER}/reset?username=user1&password=pass1`);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

// ---------------------------------------------------------------------------
// Fullscreen survives an episode switch
//
// app-web-player-view remounts the engine component for every playback
// application (next episode, channel, or alternative source). DOM fullscreen
// used to be owned by that engine's shell, so the Fullscreen API exited the
// moment the old shell left the document — every "next episode" click and
// every autoplay hand-off dropped the viewer back to the page. The owner is
// now the app-web-player-view host, which spans all applications of one mount.
// ---------------------------------------------------------------------------

test.describe('@xtream inline series player', () => {
    // No autoplay-policy flag is needed: the episode click is a user
    // activation and the fixture clip carries no audio track.
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'DOM fullscreen assertions target Chromium'
    );

    test('one episode after another — the keyboard after a mouse click, the Up next card, the pause screen, the end time, fullscreen across episodes, autoplay turned off, then the fullscreen episode panel', async ({
        page,
        request,
    }, testInfo) => {
        // The test's own account (user1's catalog and seed, `scenarios.ts`), never
        // reset by anyone else: the summary read below is the one the page reads.
        // On user1, a parallel test's reset regenerated it in between (26 Nov 2026).
        const account = createPwaMockIdentity(testInfo.parallelIndex);
        const api = `${MOCK_SERVER}/player_api.php?${new URLSearchParams({
            username: account.username,
            password: account.password,
        })}`;
        const [category] = (await (
            await request.get(`${api}&action=get_series_categories`)
        ).json()) as Array<{ category_id: string }>;
        const [series] = (await (
            await request.get(
                `${api}&action=get_series&category_id=${category.category_id}`
            )
        ).json()) as Array<{ series_id: number }>;
        const info = (await (
            await request.get(
                `${api}&action=get_series_info&series_id=${series.series_id}`
            )
        ).json()) as {
            info: { name: string };
            episodes: Record<string, Array<{ info?: { plot?: string } }>>;
        };
        const plot = (info.episodes['1']?.[0]?.info?.plot ?? '')
            .replace(/\s+/g, ' ')
            .trim();
        expect(plot.length).toBeGreaterThan(10);

        await routeEpisodeClip(page);
        await rewriteSeriesEpisodesToMp4(page);
        // The HTML5 engine, the one inline player (C318 c), chosen first.
        await selectWebPlayer(page, 'HTML5 video player');
        // An episode is opened from its first byte; its other parts are asked
        // for as it plays.
        const opened: string[] = [];
        page.on('request', (sent) => {
            if (
                sent.url().startsWith(`${MOCK_SERVER}/series/`) &&
                sent.headers()['range'] === 'bytes=0-'
            )
                opened.push(sent.url());
        });
        const { playerView, video } = await playFirstSeriesEpisode(
            page,
            request,
            account
        );
        // Under load the journey ate the default 30 s and cut the 6 s wait
        // for the screen below (3R-E2E-PAUSE-SCREEN-DEV-CHARGE-F2): the
        // journey's own budget holds, whatever the machine.
        expect(testInfo.timeout).toBe(PLAY_EPISODE_TEST_TIMEOUT_MS);
        test.setTimeout(180_000);
        await expect(playerView.locator('app-html-video-player')).toBeVisible({
            timeout: 15_000,
        });
        const seriesUrl = page.url();
        const episode = page.locator(
            'app-portal-inline-player .player-shell__episode-meta'
        );
        const paused = () =>
            video.evaluate((el) => (el as HTMLVideoElement).paused);
        const targets = page.locator('[data-testid="episode-play-target"]');
        const waitForMetadata = () =>
            expect
                .poll(() =>
                    video.evaluate((el) => (el as HTMLVideoElement).readyState)
                )
                .toBeGreaterThanOrEqual(1);
        // 5-EPISODE-LANCE-PAGE-CALCULEE-AVANT-LA-VIDEO-F4: asked for in the
        // click, then taken by the player drawn after it: opened once, or an
        // account with one place would refuse the second.
        await waitForMetadata();
        expect(opened).toHaveLength(1);
        // Each part below starts the first episode again, from its start: an
        // episode resumes where it was left, and the 30 s clip reaching its end
        // would start the next one in the middle of a part.
        const firstEpisodeAgain = async () => {
            if (await page.evaluate(() => !!document.fullscreenElement)) {
                await page.evaluate(() => document.exitFullscreen());
            }
            const before = await video.elementHandle();
            await targets.first().click();
            // The next engine mounts asynchronously: never the old one’s clip.
            await page.waitForFunction((old) => !old?.isConnected, before);
            await expect(episode).toContainText('S01E01');
            await waitForMetadata();
            await video.evaluate((el) => {
                (el as HTMLVideoElement).currentTime = 0;
            });
        };

        // 3R-EPISODE-FOCUS-CLAVIER (the 1, 8 Dec 2026, in the exe on Tulsa King
        // S1 E1): Chromium focuses a clicked button, and an episode's row sits
        // outside the player — Space then played the episode again instead of
        // pausing it, and → did not seek. The keyboard's own Enter keeps it.
        await test.step('leaves the keyboard to the player after a mouse click on an episode', async () => {
            await targets.nth(1).click();
            await expect(episode).toContainText('S01E02');
            await expect.poll(paused).toBe(false);
            await expect(targets.nth(1)).not.toBeFocused();
            await page.keyboard.press('Space');
            await expect.poll(paused).toBe(true);
            await expect(episode).toContainText('S01E02');

            // From the keyboard the row keeps its focus, so Tab goes on from it.
            await targets.nth(2).focus();
            await page.keyboard.press('Enter');
            await expect(episode).toContainText('S01E03');
            await expect(targets.nth(2)).toBeFocused();
        });

        await test.step('shows the Up next card near the end and plays the next episode from it', async () => {
            await firstEpisodeAgain();

            // The 30 s fixture clip is no longer than the card's 30 s lead, so
            // the card is up as soon as the clip plays.
            const card = playerView.locator(
                '[data-test-id="player-controls-up-next"]'
            );
            await expect(card).toBeVisible();
            await expect(card).toContainText('Up next');
            await expect(card).toHaveAttribute('aria-label', /S01E02/);

            // The settings panel takes the same corner: the card yields to it.
            await playerView.hover();
            await playerView
                .locator('[data-test-id="player-controls-settings-button"]')
                .click();
            await expect(card).toHaveCount(0);
            await page.keyboard.press('Escape');
            await expect(card).toBeVisible();

            // A click plays the next episode through the host's own path.
            await card.click();
            await expect(
                page.locator(
                    'app-portal-inline-player .player-shell__episode-meta'
                )
            ).toContainText('S01E02', { timeout: 15_000 });
            await expect(card).toHaveAttribute('aria-label', /S01E03/, {
                timeout: 15_000,
            });

            // The corner button hides the card for this episode; bringing the
            // controls back does not bring it back.
            await playerView
                .locator('[data-test-id="player-controls-up-next-close"]')
                .click();
            await expect(card).toHaveCount(0);
            await playerView.hover({ position: { x: 40, y: 40 } });
            await expect(
                playerView.locator(
                    '[data-test-id="player-controls-next-episode"]'
                )
            ).toBeVisible();
            await expect(card).toHaveCount(0);
        });

        // « Tu regardes » (idea 24, CHOISIES.md:110-113): 3 s into a pause, the
        // picture darkens and recalls the series, the episode and its summary; the
        // playback resuming takes it away.
        await test.step('recalls the series, the episode and its summary 3 s into a pause', async () => {
            await firstEpisodeAgain();

            await expect
                .poll(() =>
                    video.evaluate((el) => (el as HTMLVideoElement).currentTime)
                )
                .toBeGreaterThan(0.5);

            // The 30 s clip shows « À suivre » from its start, and the screen
            // yields to the card: closed for this episode first.
            const card = playerView.locator(
                '[data-test-id="player-controls-up-next"]'
            );
            await expect(card).toBeVisible();
            await playerView
                .locator('[data-test-id="player-controls-up-next-close"]')
                .click();
            await expect(card).toHaveCount(0);

            const screen = playerView.locator(
                '[data-test-id="player-pause-screen"]'
            );
            await video.evaluate((el) => (el as HTMLVideoElement).pause());
            await expect(screen).toHaveCount(0);
            await expect(screen).toBeVisible({ timeout: 6_000 });
            await expect(screen).toContainText("You're watching");
            await expect(screen.locator('h2')).toHaveText(
                info.info.name.trim()
            );
            await expect(screen.locator('h3')).toContainText(
                'Season 1, episode 1'
            );
            await expect(screen.locator('p')).toHaveText(plot);
            // Under the dock: a click on the picture still reaches the player.
            await expect(screen).toHaveCSS('pointer-events', 'none');
            const width = await playerView.evaluate(
                (el) => el.getBoundingClientRect().width
            );
            testInfo.annotations.push({
                type: 'player width',
                description: `${Math.round(width)} px`,
            });
            await page.screenshot({
                path: testInfo.outputPath('pause-screen.png'),
            });

            await video.evaluate((el) => (el as HTMLVideoElement).play());
            await expect(screen).toHaveCount(0);
        });

        // « fini à 21:32 » (idea 25, CHOISIES.md:114-117): beside the time left in
        // the dock, the clock time the title ends at, at the chosen speed. The
        // speed itself and the clock moving on during a pause are proven by the
        // component's specs; the 30 s clip rarely changes the minute.
        await test.step('writes when the episode ends beside the time left', async () => {
            await firstEpisodeAgain();

            // Wide enough for the dock's extras: a small player leaves it out.
            await playerView.hover();
            await playerView
                .getByRole('button', { name: 'Enter fullscreen' })
                .click();
            await expect
                .poll(() => page.evaluate(() => !!document.fullscreenElement))
                .toBe(true);
            await video.evaluate((el) => (el as HTMLVideoElement).pause());
            await playerView.hover();

            const endsAt = playerView.locator(
                '[data-test-id="player-controls-ends-at"]'
            );
            await expect(endsAt).toBeVisible();
            await expect(endsAt).toHaveText(/^ends at \d{2}:\d{2}(\s[AP]M)?$/u);
            // Now plus what is left, read in the page at the same moment.
            await expect
                .poll(async () => {
                    const text = (await endsAt.textContent())?.trim();
                    const expected = await video.evaluate((el) => {
                        const media = el as HTMLVideoElement;
                        const left =
                            (media.duration - media.currentTime) /
                            (media.playbackRate || 1);
                        return new Intl.DateTimeFormat('en', {
                            hour: '2-digit',
                            minute: '2-digit',
                        }).format(new Date(Date.now() + left * 1000));
                    });
                    return text === `ends at ${expected}`;
                })
                .toBe(true);
        });

        await test.step('stays in fullscreen across manual and automatic episode switches', async () => {
            await firstEpisodeAgain();

            const actions = page.locator(
                'app-portal-inline-player .player-shell__actions'
            );
            const close = actions.getByRole('button', {
                name: 'Close player',
                exact: true,
            });
            await expect(close).toHaveCSS('border-top-left-radius', '10px');
            await expect(close).toHaveCSS('border-top-style', 'none');
            await expect(
                actions.getByRole('button', {
                    name: 'Copy Stream URL',
                    exact: true,
                })
            ).toHaveCSS('height', '40px');

            await waitForMetadata();

            // The bar auto-hides during playback; a hover reveals it. The
            // overlay title renders only while the controls consider themselves
            // fullscreen, so it doubles as the controls-state assertion.
            // Asserted as "some element is fullscreen" rather than by owner tag,
            // so the test guards the behavior, not the wiring.
            const fullscreenOwner = () =>
                page.evaluate(
                    () => document.fullscreenElement?.tagName ?? null
                );
            const overlayTitle = playerView.locator(
                '[data-test-id="player-controls-media-title"]'
            );
            await playerView.hover();
            await playerView
                .getByRole('button', { name: 'Enter fullscreen' })
                .click();
            await expect.poll(fullscreenOwner).not.toBeNull();
            await expect(overlayTitle).toContainText('S01E01');

            // Chromium leaves the clicked button focused; the shared controls
            // release that focus so Space reaches the playback shortcut instead
            // of activating the button again (which left fullscreen while the
            // video kept playing).
            await expect.poll(paused).toBe(false);
            await page.keyboard.press('Space');
            await expect.poll(paused).toBe(true);
            expect(await fullscreenOwner()).not.toBeNull();
            await page.keyboard.press('Space');
            await expect.poll(paused).toBe(false);

            // Manual switch from the shared controls' own next-episode button.
            await playerView.hover();
            await playerView
                .locator('[data-test-id="player-controls-next-episode"]')
                .click();
            await expect(overlayTitle).toContainText('S01E02', {
                timeout: 15_000,
            });
            expect(await fullscreenOwner()).not.toBeNull();

            // Automatic switch: the clip reaching its end autoplays the next
            // episode with no user activation anywhere near it.
            await waitForMetadata();
            await video.evaluate(async (el) => {
                const media = el as HTMLVideoElement;
                media.currentTime = Math.max(0, media.duration - 0.2);
                // Headless autoplay is not guaranteed for a remounted element;
                // the document already carries user activation from the clicks.
                await media.play();
            });
            await expect(overlayTitle).toContainText('S01E03', {
                timeout: 15_000,
            });
            expect(await fullscreenOwner()).not.toBeNull();
        });

        // DEFAUT-VIDEO-DE-REFUS-PLACE-PERDUE-F6: a provider that refuses can
        // send a short clip at the episode's own address. Its « 30 s of 30 s »
        // was written over the 40 min reached, and the next episode started.
        await test.step('keeps the place of an episode whose provider sends a short clip instead, and starts no next one', async () => {
            /** The first episode's place on this device, written when given. */
            const place = (left?: { at: number; of: number }) =>
                page.evaluate((left) => {
                    const key = 'xtream-playback-positions';
                    const positions = JSON.parse(
                        localStorage.getItem(key) ?? '{}'
                    ) as Record<
                        string,
                        {
                            seasonNumber: number;
                            episodeNumber: number;
                            positionSeconds: number;
                            durationSeconds: number;
                        }[]
                    >;
                    const row = Object.values(positions)
                        .flat()
                        .find(
                            (kept) =>
                                kept.seasonNumber === 1 &&
                                kept.episodeNumber === 1
                        );
                    if (row && left) {
                        row.positionSeconds = left.at;
                        row.durationSeconds = left.of;
                        localStorage.setItem(key, JSON.stringify(positions));
                    }
                    return row && [row.positionSeconds, row.durationSeconds];
                }, left);

            // Reloaded once to leave the player, once to read the new place.
            await page.reload();
            await expect(targets.first()).toBeVisible();
            // read once: it writes the place, then says what it wrote
            expect(await place({ at: 2400, of: 2640 })).toEqual([2400, 2640]);
            await page.reload();
            await targets.first().click();
            await expect(episode).toContainText('S01E01');
            await waitForMetadata();

            // Its last 3 s played, then the pictures an autoplay would need.
            await video.evaluate(
                (el) =>
                    new Promise<void>((resolve) => {
                        const media = el as HTMLVideoElement;
                        media.addEventListener(
                            'ended',
                            () =>
                                requestAnimationFrame(() =>
                                    requestAnimationFrame(() => resolve())
                                ),
                            { once: true }
                        );
                        media.currentTime = Math.max(0, media.duration - 3);
                        void media.play();
                    })
            );
            await expect(episode).toContainText('S01E01');
            await expect(video).toHaveJSProperty('ended', true);
            // read once: the clip is over, the place must not have moved by now
            expect(await place()).toEqual([2400, 2640]);

            // The parts below play it from its start again.
            await place({ at: 0, of: 30 });
        });

        await test.step('stops at the end of an episode when series autoplay is turned off', async () => {
            await selectWebPlayer(page, 'HTML5 video player');
            const autoplay = page.getByRole('switch', {
                name: 'Automatically play the next episode',
            });
            await expect(autoplay).toBeChecked();
            await setSwitch(autoplay, false);
            const saveButton = page.getByRole('button', {
                name: 'Save changes',
            });
            await saveButton.click();
            await expect(saveButton).toBeHidden();
            await page.reload();
            await expect(autoplay).not.toBeChecked();

            await page.goto(seriesUrl);
            await targets.first().click();
            const card = playerView.locator(
                '[data-test-id="player-controls-up-next"]'
            );
            await expect(card).toBeVisible();
            await expect(card.locator('.player-up-next__eyebrow')).toHaveText(
                'Up next'
            );
            await video.evaluate(async (el) => {
                const media = el as HTMLVideoElement;
                media.currentTime = Math.max(0, media.duration - 0.2);
                await media.play();
            });
            await expect(video).toHaveJSProperty('ended', true);
            await expect(episode).toContainText('S01E01');

            await playerView.hover();
            await playerView
                .locator('[data-test-id="player-controls-next-episode"]')
                .click();
            await expect(episode).toContainText('S01E02');
        });

        await test.step('switches episodes from the fullscreen episode panel without leaving fullscreen', async () => {
            await firstEpisodeAgain();

            const fullscreenOwner = () =>
                page.evaluate(
                    () => document.fullscreenElement?.tagName ?? null
                );
            const overlayTitle = playerView.locator(
                '[data-test-id="player-controls-media-title"]'
            );
            await playerView.hover();
            await playerView
                .getByRole('button', { name: 'Enter fullscreen' })
                .click();
            await expect.poll(fullscreenOwner).not.toBeNull();
            await expect(overlayTitle).toContainText('S01E01');

            // C slides in the episode panel: season tabs instead of a search
            // field, the season's eight rows, the playing one marked.
            await page.keyboard.press('c');
            const panel = page.locator(
                '[data-test-id="fullscreen-channel-panel"]'
            );
            await expect(panel).toHaveAttribute('aria-hidden', 'false');
            await expect(panel).toHaveAttribute('data-panel-kind', 'episodes');
            await expect(
                panel.locator(
                    '[data-test-id="fullscreen-channel-panel-search"]'
                )
            ).toHaveCount(0);
            await expect(panel.locator('.season-tabs__pill')).toHaveCount(3);
            const rows = panel.locator(
                '[data-test-id="fullscreen-episode-panel-episode"]'
            );
            await expect(rows).toHaveCount(8);
            await expect(rows.first()).toHaveAttribute('aria-current', 'true');

            // Keyboard focus in the panel wears the player's ring, not the
            // theme's, though the panel wears the app's colours.
            await page.keyboard.press('Tab');
            expect(
                await page.evaluate(() => {
                    const focused = document.activeElement as HTMLElement;
                    const style = getComputedStyle(focused);
                    return {
                        control: focused.dataset['testId'],
                        ring: `${style.outlineStyle} ${style.outlineColor}`,
                    };
                })
            ).toEqual({
                control: 'fullscreen-channel-panel-close',
                ring: 'solid rgb(238, 238, 242)',
            });

            // Picking an episode plays it inline through the same path as the Up
            // Next rail: fullscreen survives the engine remount, the panel closes.
            await rows.nth(2).click();
            await expect(panel).toHaveAttribute('aria-hidden', 'true');
            await playerView.hover();
            await expect(overlayTitle).toContainText('S01E03', {
                timeout: 15_000,
            });
            expect(await fullscreenOwner()).not.toBeNull();

            // Reopened, the panel marks the new episode; another season's tab
            // lists that season, offers the way back, and plays from there too.
            await page.keyboard.press('c');
            await expect(panel).toHaveAttribute('aria-hidden', 'false');
            await expect(rows.nth(2)).toHaveAttribute('aria-current', 'true');
            await panel.locator('.season-tabs__pill').nth(1).click();
            await expect(rows).toHaveCount(8);
            await expect(panel.locator('[aria-current="true"]')).toHaveCount(0);
            await expect(
                panel.locator('[data-testid="back-to-playing"]')
            ).toBeVisible();
            await rows.first().click();
            await playerView.hover();
            await expect(overlayTitle).toContainText('S02E01', {
                timeout: 15_000,
            });
            expect(await fullscreenOwner()).not.toBeNull();
        });
    });
});

test.describe('@xtream Up next on a phone', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    // The episode is found with the phone upright (turned, the app asks to
    // stand it up again: 3R-TEL-VERTICAL-F5), then the phone lies down with
    // the playing film: wider than the compact dock's 719 px, so only its
    // touch screen tells it from a PC.
    test.use({
        viewport: { width: 412, height: 915 },
        hasTouch: true,
        isMobile: true,
    });

    test('shows a one-line Next episode button instead of the card, then the pause screen between the title and the time bar', async ({
        page,
    }, testInfo) => {
        await routeEpisodeClip(page);
        await rewriteSeriesEpisodesToMp4(page, {
            name: 'The Last Keepers of the Quiet Northern Lighthouse',
            plot: 'Every winter the sea takes a little more of the island. '.repeat(
                12
            ),
        });
        await selectWebPlayer(page, 'HTML5 video player');
        const { playerView, video } = await playFirstSeriesEpisodeUpright(page);
        await expect(playerView).toBeVisible({ timeout: 15_000 });
        await page.setViewportSize({ width: 915, height: 412 });
        expect(
            await page.evaluate(
                () => matchMedia('(hover: none) and (pointer: coarse)').matches
            )
        ).toBe(true);
        await expect
            .poll(() =>
                video.evaluate((el) => (el as HTMLVideoElement).currentTime)
            )
            .toBeGreaterThan(0.5);

        // The 30 s clip is inside the 30 s lead from its start.
        const host = playerView.locator('app-player-up-next-card');
        const button = playerView.locator(
            '[data-test-id="player-controls-up-next"]'
        );
        await expect(button).toBeVisible();
        await expect(host).toHaveClass(/player-up-next--phone/);
        await expect(button.locator('.player-up-next__phone-label')).toHaveText(
            'Next episode'
        );
        await expect(button.locator('.player-up-next__phone-count')).toHaveText(
            /^· \d+ s$/
        );
        await expect(button.locator('.player-up-next__thumb')).toHaveCount(0);
        await expect(button.locator('.player-up-next__title')).toHaveCount(0);
        await expect(
            playerView.locator('[data-test-id="player-controls-up-next-close"]')
        ).toBeVisible();
        // One line, a fraction of the card's 316 × 68 px.
        const box = await button.boundingBox();
        expect(box?.height ?? 0).toBeGreaterThan(0);
        expect(box?.height ?? 99).toBeLessThan(36);
        expect(box?.width ?? 999).toBeLessThan(220);
        await playerView.screenshot({
            path: testInfo.outputPath('up-next-phone-landscape.png'),
        });

        await button.tap();
        // 3R-TEL-LECTEUR-2-F5: on a phone the PC's header gives way to the
        // phone's top row, whose second line names the episode.
        await expect(
            page.locator(
                'app-portal-inline-player .player-shell__phone-title-secondary'
            )
        ).toContainText('S01E02', { timeout: 15_000 });

        // 3R-TEL-PAUSE-RESUME-SUR-LA-DUREE-F1 (Hugo, 22 Dec 2026): paused, the
        // summary ran over the time bar. The screen yields to the button above:
        // closed for this episode first.
        await expect
            .poll(() =>
                video.evaluate((el) => (el as HTMLVideoElement).currentTime)
            )
            .toBeGreaterThan(0.5);
        await playerView
            .locator('[data-test-id="player-controls-up-next-close"]')
            .tap();
        await expect(button).toHaveCount(0);
        await video.evaluate((el) => (el as HTMLVideoElement).pause());
        const screen = playerView.locator(
            '[data-test-id="player-pause-screen"]'
        );
        await expect(screen).toBeVisible({ timeout: 6_000 });

        // [the phone lying down, the lines of the title, the episode and the
        // summary]; the second one is small enough for the compact dock.
        for (const [width, height, lines] of [
            [915, 412, [2, 1, 4]],
            [667, 375, [2, 1, 3]],
        ] as const) {
            await page.setViewportSize({ width, height });
            await expect
                .poll(() =>
                    screen.evaluate((el) =>
                        ['title', 'line', 'overview'].map((name) => {
                            const part = el.querySelector(
                                `.player-pause-screen__${name}`
                            ) as HTMLElement;
                            const style = getComputedStyle(part);
                            const text =
                                part.getBoundingClientRect().height -
                                parseFloat(style.paddingBottom);
                            const count = text / parseFloat(style.lineHeight);
                            return Math.round(count * 100) / 100;
                        })
                    )
                )
                .toEqual(lines);
            const room = await page.evaluate(async () => {
                const box = (selector: string) =>
                    (
                        document.querySelector(selector) as HTMLElement
                    ).getBoundingClientRect();
                await Promise.all(
                    document
                        .querySelector('.player-pause-screen')
                        ?.getAnimations({ subtree: true })
                        .map(({ finished }) => finished) ?? []
                );
                const text = box('.player-pause-screen__text');
                return {
                    underTheTitle:
                        text.top - box('.player-shell__phone-top').bottom,
                    aboveTheBar:
                        box('.player-controls__timeline-bar').top - text.bottom,
                };
            });
            const size = `at ${width} × ${height}`;
            expect(room.underTheTitle, size).toBeGreaterThanOrEqual(0);
            expect(room.aboveTheBar, size).toBeGreaterThanOrEqual(0);
            await page.screenshot({
                path: testInfo.outputPath(`pause-phone-${width}.png`),
            });
        }
    });
});
