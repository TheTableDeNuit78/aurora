import { Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { HOST_UNREACHABLE_MESSAGE } from '@iptvnator/shared/interfaces/host-unreachable';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    LaunchedElectronApp,
    openSettings,
    openSettingsSection,
    saveSettings,
    setSwitch,
    test,
} from './electron-test-fixtures';

const pausedMessage = 'skipped after repeated connection failures';
// A portal that let no connection in says so in one plain sentence, for both
// protocols and without its address (3R-BANDEAU-XTREAM-TECHNIQUE-F4 and
// 3R-BANDEAU-STALKER-AVANT-GARDE-F4, 10 Dec 2026): Xtream said
// `[object Object]`, Stalker « connect ECONNREFUSED <address> ».
const networkFailure = HOST_UNREACHABLE_MESSAGE;

async function unusedLocalOrigin(): Promise<string> {
    const server = createServer();
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const address = server.address();
    if (!address || typeof address === 'string')
        throw new Error('No test port');
    await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
    );
    return `http://127.0.0.1:${address.port}`;
}

/** Real IPC/network failure: both protocols share the same pause. */
async function requestFailure(page: Page, origin: string, stalker = false) {
    return page.evaluate(
        async ({ origin, stalker }) => {
            try {
                if (stalker) {
                    await window.electron.stalkerRequest({
                        url: `${origin}/portal.php`,
                        macAddress: '00:1A:79:00:00:01',
                        params: { type: 'stb', action: 'handshake' },
                    });
                } else {
                    await window.electron.xtreamRequest({
                        url: origin,
                        params: {
                            username: 'test',
                            password: 'test',
                            action: 'get_account_info',
                        },
                    });
                }
                return 'unexpected success';
            } catch (error) {
                return error instanceof Error ? error.message : String(error);
            }
        },
        { origin, stalker }
    );
}

/**
 * « Copier le rapport » (IDEE-199), after this test's own failures: the PC's,
 * the page's and a thread's are told, nothing personal is. The machine's
 * clipboard is never touched: the main process writes in a stand-in.
 */
async function expectErrorReport(
    { electronApp, mainWindow }: LaunchedElectronApp,
    origin: string
): Promise<void> {
    await electronApp.evaluate(({ clipboard }) => {
        let kept = '';
        clipboard.writeText = (text: string) => {
            kept = text;
        };
        clipboard.readText = () => kept;
        const { Worker } = process.getBuiltinModule('worker_threads');
        new Worker("console.error('Guide thread failed')", { eval: true });
    });
    await mainWindow.evaluate((address) => {
        console.error(
            `Page failed ${address}/movie/lui77/sesame/1.mkv`,
            { status: 502, title: 'Les Évadés' },
            new TypeError('e.sub is not a function')
        );
    }, origin);

    const row = mainWindow.locator('[data-setting-id="error-report"]');
    let report = '';
    await expect(async () => {
        await row.getByTestId('error-report-copy').click();
        await expect(row.getByTestId('error-report-said')).toHaveText(
            'Report copied: paste it in the conversation (Ctrl+V).'
        );
        report = await electronApp.evaluate(({ clipboard }) =>
            clipboard.readText()
        );
        // Each comes from its own process, in its own time.
        for (const said of [
            '[XTREAM_REQUEST] Failed',
            'Page failed [adresse .mkv] {status: 502, title: [texte]} TypeError: e.sub is not a function',
            'tâche de fond, erreur : Guide thread failed',
        ])
            expect(report).toContain(said);
    }).toPass({ timeout: 20_000 });

    expect(report).toMatch(/^Rapport d’erreurs d’Aurora, .+\nAurora \d/);
    // The restart of this test was a close, not a stop in full run.
    expect(report).toContain('Aurora se ferme');
    expect(report).not.toContain('La fois d’avant');
    for (const personal of [
        new URL(origin).host,
        'lui77',
        'sesame',
        'Les Évadés',
        '00:1A:79',
    ])
        expect(report).not.toContain(personal);
    await row.screenshot({ path: test.info().outputPath('error-report.png') });
}

/** One failure of each protocol, then neither asks the portal again. */
async function expectPause(page: Page, origin: string): Promise<void> {
    for (const stalker of [false, true]) {
        const failure = await requestFailure(page, origin, stalker);
        expect(failure).toContain(networkFailure);
        expect(failure).not.toContain(new URL(origin).host);
    }
    for (const stalker of [false, true])
        // read once: the very next request is the one the pause refuses.
        expect(await requestFailure(page, origin, stalker)).toContain(
            pausedMessage
        );
}

test('@settings @electron pauses a portal that does not answer at every start, whatever an older version saved', async ({
    dataDir,
}) => {
    const origin = await unusedLocalOrigin();
    const launch = () =>
        launchElectronApp(dataDir, {
            omitEnvKeys: ['IPTVNATOR_DISABLE_CONNECTIVITY_GUARD'],
        });
    let app = await launch();
    try {
        await expectPause(app.mainWindow, origin);
        await openSettings(app.mainWindow);
        await openSettingsSection(app.mainWindow, 'general');
        // Idea 148: only Windows says that he plays; on unless he says no.
        const games = () => app.mainWindow.getByTestId('games-setting');
        const onWindows = process.platform === 'win32';
        await expect(games()).toHaveCount(onWindows ? 1 : 0);
        if (onWindows) {
            await expect(games().getByRole('switch')).toBeChecked();
            await games().scrollIntoViewIfNeeded();
            await app.mainWindow.screenshot({
                path: test.info().outputPath('pendant-un-jeu.png'),
            });
            await setSwitch(games().getByRole('switch'), false);
            await saveSettings(app.mainWindow);
        }

        // Hugo, 30 Dec 2026 (#3332): the switch of the pause left Settings. An
        // « off » an older version saved goes at the start, and stops nothing.
        await closeElectronApp(app);
        const config = join(dataDir, 'config', 'config.json');
        const kept = async () => JSON.parse(await readFile(config, 'utf8'));
        await writeFile(
            config,
            JSON.stringify({
                ...(await kept()),
                PORTAL_CONNECTIVITY_GUARD: false,
            })
        );
        app = await launch();
        await expect(async () =>
            expect(await kept()).not.toHaveProperty('PORTAL_CONNECTIVITY_GUARD')
        ).toPass({ timeout: 10_000 });
        await openSettings(app.mainWindow);
        await openSettingsSection(app.mainWindow, 'general');
        if (onWindows)
            await expect(games().getByRole('switch')).not.toBeChecked();
        await expectPause(app.mainWindow, origin);
        // A save of anything (the cover size) leaves the pause as it is.
        await app.mainWindow.getByTestId('settings-section-appearance').click();
        await app.mainWindow.getByTestId('cover-size-large').click();
        await saveSettings(app.mainWindow);
        expect(await requestFailure(app.mainWindow, origin)).toContain(
            pausedMessage
        );
        await app.mainWindow.getByTestId('settings-section-general').click();
        await expectErrorReport(app, origin);
    } finally {
        await closeElectronApp(app);
    }
});
