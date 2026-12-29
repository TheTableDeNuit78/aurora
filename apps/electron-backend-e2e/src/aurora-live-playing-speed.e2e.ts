import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, request as forwardRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import {
    judge,
    median,
    runGesture,
    runWitness,
    timesOf,
    type MeasuredGesture,
    type Mode,
    type PlayingCeilings,
    type PlayingGesture,
} from './aurora-live-playing-speed.support';
import {
    addXtreamPortal,
    channelItemByTitle,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    workspaceRoot,
    xtreamMockServer,
} from './electron-test-fixtures';
import { fetchXtreamEpgFixture } from './portal-mock-fixtures';
import { readVisibleSidebarCategories } from './sidebar-categories.e2e-support';
import {
    configureLiveFormat,
    expectLiveFormatPlaying,
    liveChannels,
} from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// The speed locks of Direct while a channel plays (series 5, lines 74, 85, 91,
// 107, 110 and 111 of its inventory; Hugo, 23 Dec 2026 at 12:10: « N'oublie pas
// de mettre des verrous, surtout sur les chiffres. Pas mettre des verrous trop
// hauts. »): the side list scrolled and searched, the ribbon under the player
// scrolled, the mouse across the player's bar, the guide scrolled and walked
// with the arrows, the channels in full screen (open, search, choose, close),
// the previous channel, the programme from its start and the way back to the
// broadcast. Jest holds the cause of each; it cannot see the milliseconds.
//
// On the fake server, never on Hugo's account: it has one place, and each of
// these gestures starts a real playback. Two launches: the default portal (40
// channels a category), whose streams a small relay swaps for `debut`'s
// looping MPEG-TS clip — its own is a list on the network —, then `debut`,
// which keeps an archive. Each gesture is measured in three rounds, with and
// without animations; the median is judged.
// Its ceilings: tools/aurora-speed/live-playing-ceilings-f7.json, judged while
// the witness (lines drawn without the app's code) says the machine is calm.
// They are those of Hugo's PC: on GitHub, which sets GITHUB_ACTIONS itself, no
// time is judged.
//   AURORA_LISTE_VITESSE_MESURE_SEULE=1  no time judged either, as for
//                                        aurora-live-list-speed.e2e.ts
//   AURORA_MODE_JEU_CJS=<mode-jeu.cjs>   a run taken while Hugo plays is not judged
//   AURORA_E2E_SORTIE=<path>             also write <path>-direct-joue.json
// ---------------------------------------------------------------------------

const ceilingsPath = join(
    workspaceRoot,
    'tools/aurora-speed/live-playing-ceilings-f7.json'
);
const ROUNDS = 3;
const MODES: readonly Mode[] = ['normal', 'reduit'];

const VIDEO = 'app-web-player-view video';
const ROW = '[data-test-id="channel-item"]';
const SIDE = 'app-live-stream-layout .sidebar app-portal-channels-list';
const PANEL = '.fullscreen-channel-panel--open';
const GUIDE = 'app-epg-guide';
const RIBBON =
    'app-live-stream-layout app-epg-timeline .epg-timeline__ribbon:not(.epg-timeline__ribbon--skeleton)';
const BAR = 'app-web-player-view .player-controls__bar';
const control = (id: string) => `[data-test-id="player-controls-${id}"]`;

const { hugoPlays } = require('./hugo-plays.cjs') as {
    hugoPlays: (modeJeu: string) => boolean;
};
const played = (): boolean => {
    const script = process.env['AURORA_MODE_JEU_CJS'];
    return !!script && hugoPlays(script);
};

/** The fake server, the default portal's channels playing `debut`'s clip. */
async function startPlayablePortal() {
    const upstream = new URL(xtreamMockServer);
    const server = createServer((request, response) => {
        const forwarded = forwardRequest(
            {
                headers: { ...request.headers, host: upstream.host },
                hostname: upstream.hostname,
                method: request.method,
                path: (request.url ?? '/').replace(
                    '/user1/pass1/',
                    '/debut/debut/'
                ),
                port: upstream.port,
            },
            (answer) => {
                response.writeHead(answer.statusCode ?? 502, answer.headers);
                answer.pipe(response);
            }
        );
        forwarded.on('error', () => response.destroy());
        // A channel never ends: left, it has to be let go upstream too.
        response.on('close', () => forwarded.destroy());
        request.pipe(forwarded);
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const { port } = server.address() as AddressInfo;
    return {
        origin: `http://127.0.0.1:${port}`,
        close: () => {
            server.closeAllConnections();
            server.close();
        },
    };
}

/** Nothing has the focus: a key goes to the page, as after a click on the picture. */
const leaveFocus = (page: Page) =>
    page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

test.describe('Aurora: Direct while a channel plays, its speed locks (series 5)', () => {
    test('the side list, the guide, the channels in full screen, the previous channel and the way back to the broadcast', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(900_000);
        await resetMockServers(request, ['xtream']);
        const measured: MeasuredGesture[] = [];
        const witnesses: number[] = [];
        let duringGame = played();

        const launch = async (
            account: { username: string; password: string; serverUrl?: string },
            measure: (
                page: Page,
                rounds: (
                    round: (
                        run: (gesture: PlayingGesture) => Promise<void>
                    ) => Promise<void>
                ) => Promise<void>
            ) => Promise<void>
        ) => {
            const dir = join(dataDir, account.username);
            mkdirSync(dir, { recursive: true });
            const app = await launchElectronApp(dir);
            const page = app.mainWindow;
            try {
                await page.setViewportSize({ width: 1600, height: 900 });
                await configureLiveFormat(page, 'html5', 'ts');
                await addXtreamPortal(page, account);
                await waitForXtreamWorkspaceReady(page);
                await page.getByTestId('bar-tab-live').click();
                await measure(page, async (round) => {
                    for (let n = 1; n <= ROUNDS; n++)
                        for (const mode of MODES) {
                            await page.emulateMedia({
                                reducedMotion:
                                    mode === 'reduit'
                                        ? 'reduce'
                                        : 'no-preference',
                            });
                            witnesses.push(await page.evaluate(runWitness));
                            await round(async (gesture) => {
                                const time = await page.evaluate(
                                    runGesture,
                                    gesture
                                );
                                measured.push({ ...time, mode, round: n });
                                console.log(JSON.stringify(measured.at(-1)));
                            });
                        }
                });
            } finally {
                await closeElectronApp(app);
            }
        };

        const portal = await startPlayablePortal();
        try {
            await launch(
                {
                    username: 'user1',
                    password: 'pass1',
                    serverUrl: portal.origin,
                },
                async (page, rounds) => {
                    const categories = async () =>
                        (await readVisibleSidebarCategories(page)).filter(
                            ({ id }) => /^\d+$/u.test(id)
                        );
                    await expect
                        .poll(async () => (await categories()).length, {
                            timeout: 60_000,
                        })
                        .toBeGreaterThan(0);
                    const [first] = await categories();
                    await page
                        .locator(
                            `app-workspace-context-panel .category-item[data-category-id="${first.id}"]`
                        )
                        .click();
                    await liveChannels(page).nth(2).click();
                    await expectLiveFormatPlaying(page, 'html5');
                    const names = page.locator(`${SIDE} ${ROW} .channel-name`);
                    await expect(names.nth(5)).toBeVisible();
                    // A channel that does not play, another one each time.
                    let next = 0;
                    const another = async () => {
                        const idle = await page
                            .locator(
                                `${SIDE} ${ROW}:not(.active) .channel-name`
                            )
                            .allInnerTexts();
                        return idle[2 + (next++ % 3)].trim();
                    };
                    const field = `.sidebar [data-test-id="catalog-list-search"]`;
                    const listed = {
                        kind: 'list',
                        on: `${SIDE} ${ROW} .channel-name`,
                    } as const;

                    await rounds(async (run) => {
                        await run({
                            name: 'liste-defiler',
                            on: `${SIDE} cdk-virtual-scroll-viewport`,
                            steps: { count: 60, axis: 'y' },
                            rows: `${SIDE} app-channel-list-item`,
                        });
                        await run({
                            name: 'liste-chercher',
                            on: field,
                            text: await another(),
                            effect: listed,
                        });
                        await run({
                            name: 'liste-tout-revoir',
                            on: field,
                            text: '',
                            effect: listed,
                        });

                        await expect(
                            page
                                .locator(`${RIBBON} .epg-timeline__block`)
                                .first()
                        ).toBeVisible({ timeout: 20_000 });
                        await run({
                            name: 'guide-direct-defiler',
                            on: RIBBON,
                            steps: { count: 60, axis: 'x' },
                        });
                        // From hidden: the first move shows the bar, the others ask for nothing.
                        await page.locator(field).hover();
                        await expect(page.locator(BAR)).not.toHaveClass(
                            /player-controls__bar--visible/u,
                            { timeout: 10_000 }
                        );
                        await run({
                            name: 'souris-lecteur',
                            on: BAR,
                            steps: { count: 60, mouse: true },
                            effect: {
                                kind: 'seen',
                                on: `${BAR}.player-controls__bar--visible`,
                            },
                        });
                        // Left, or the bar would stay for the next round.
                        await page.locator(BAR).dispatchEvent('pointerleave');

                        const sought = await another();
                        await page.getByTestId('xtream-epg-guide').click();
                        await expect(
                            page
                                .locator(`${GUIDE} .epg-guide-row__block`)
                                .first()
                        ).toBeVisible({ timeout: 20_000 });
                        // Its rows' programmes are in: the scroll is measured, not their arrival.
                        await page.waitForTimeout(1_500);
                        await leaveFocus(page);
                        for (const [name, axis] of [
                            ['guide-defiler', 'y'],
                            ['guide-defiler-heures', 'x'],
                        ] as const)
                            await run({
                                name,
                                on: `${GUIDE} .epg-guide__viewport`,
                                steps: { count: 60, axis },
                                rows: `${GUIDE} app-epg-guide-row`,
                            });
                        const row = {
                            kind: 'focus',
                            on: `${GUIDE} app-epg-guide-row.is-focused`,
                        } as const;
                        await run({
                            name: 'guide-fleche-bas',
                            on: GUIDE,
                            key: 'ArrowDown',
                            effect: row,
                        });
                        await run({
                            name: 'guide-fleche-droite',
                            on: GUIDE,
                            key: 'ArrowRight',
                            effect: {
                                kind: 'focus',
                                on: `${GUIDE} .epg-guide-row__block.is-focused`,
                            },
                        });
                        await run({
                            name: 'guide-fleche-tenue',
                            on: GUIDE,
                            key: 'ArrowDown',
                            steps: { count: 30, back: 'ArrowUp' },
                            effect: row,
                        });
                        await page.keyboard.press('Escape');
                        await expect(page.locator(GUIDE)).toHaveCount(0);

                        // The browser only gives the screen to a real click.
                        await page.locator('app-web-player-view').hover();
                        await page
                            .getByRole('button', { name: 'Enter fullscreen' })
                            .click();
                        await expect
                            .poll(() =>
                                page.evaluate(
                                    () => !!document.fullscreenElement
                                )
                            )
                            .toBe(true);
                        await leaveFocus(page);
                        await run({
                            name: 'plein-ecran-ouvrir',
                            on: 'app-web-player-view',
                            key: 'c',
                            effect: { kind: 'seen', on: `${PANEL} ${ROW}` },
                        });
                        await run({
                            name: 'plein-ecran-chercher',
                            on: '[data-test-id="fullscreen-channel-panel-search"]',
                            text: sought,
                            effect: {
                                kind: 'list',
                                on: `${PANEL} ${ROW} .channel-name`,
                            },
                        });
                        await run({
                            name: 'plein-ecran-choisir',
                            on: `${PANEL} ${ROW}:not(.active)`,
                            effect: { kind: 'picture', on: VIDEO },
                        });
                        // Its class goes with the click, the panel slides away after it.
                        await run({
                            name: 'plein-chaines-fermer',
                            on: '[data-test-id="fullscreen-channel-panel-close"]',
                            effect: {
                                kind: 'gone',
                                on: '.fullscreen-channel-panel',
                            },
                        });
                        await page.evaluate(() => document.exitFullscreen());
                        await expect(page.locator(PANEL)).toHaveCount(0);
                    });
                }
            );
        } finally {
            portal.close();
        }

        const archive = { username: 'debut', password: 'debut' };
        const { categoryName } = await fetchXtreamEpgFixture(request, archive);
        await launch(archive, async (page, rounds) => {
            const picture = { kind: 'picture', on: VIDEO } as const;
            await clickCategoryByNameExact(page, categoryName);
            await channelItemByTitle(page, 'Timezone News').first().click();
            await expectLiveFormatPlaying(page, 'html5');
            await page.locator(`${SIDE} ${ROW}:not(.active)`).first().click();
            await expect(page.locator(control('previous-channel'))).toHaveCount(
                1
            );
            await expectLiveFormatPlaying(page, 'html5');

            await rounds(async (run) => {
                await run({
                    name: 'chaine-avant',
                    on: control('previous-channel'),
                    effect: picture,
                });
                await expect(page.locator(control('start-over'))).toHaveCount(
                    1,
                    { timeout: 20_000 }
                );
                await run({
                    name: 'depuis-le-debut',
                    on: control('start-over'),
                    effect: picture,
                });
                await expect(
                    page.locator(control('start-over-live'))
                ).toHaveCount(1);
                await run({
                    name: 'revenir-au-direct',
                    on: control('start-over-live'),
                    effect: picture,
                });
                // Six seconds behind, the badge becomes the way back.
                await page.locator('app-web-player-view').hover();
                await page.locator(control('play')).click();
                await expect(page.locator(control('back-to-live'))).toHaveCount(
                    1,
                    { timeout: 15_000 }
                );
                await run({
                    name: 'rattraper-le-direct',
                    on: control('back-to-live'),
                    effect: { kind: 'caught-up', on: VIDEO },
                });
                await leaveFocus(page);
                await run({
                    name: 'chaine-avant-touche',
                    on: 'app-web-player-view',
                    key: 'Backspace',
                    effect: picture,
                });
            });
        });
        duringGame ||= played();

        const ceilings = existsSync(ceilingsPath)
            ? (JSON.parse(
                  readFileSync(ceilingsPath, 'utf8')
              ) as PlayingCeilings)
            : null;
        const witness = Math.round(median(witnesses) ?? 0);
        const { verdict, fallen } = judge(
            measured,
            witness,
            ceilings,
            duringGame,
            process.env['AURORA_LISTE_VITESSE_MESURE_SEULE'] === '1' ||
                process.env['GITHUB_ACTIONS'] === 'true'
        );
        const times = Object.fromEntries(
            [...new Set(measured.map(({ name }) => name))].map((name) => [
                name,
                timesOf(measured, name),
            ])
        );
        const json = JSON.stringify(
            { verdict, temoin: witness, times, fallen, measured },
            null,
            1
        );
        console.log(
            `DIRECT-JOUE ${JSON.stringify({ verdict, witness, times, fallen })}`
        );
        await test.info().attach('direct-joue.json', {
            body: json,
            contentType: 'application/json',
        });
        const out = process.env['AURORA_E2E_SORTIE'];
        if (out) writeFileSync(`${out}-direct-joue.json`, json);

        expect(measured.filter(({ error }) => error)).toEqual([]);
        expect(fallen).toEqual([]);
    });
});
