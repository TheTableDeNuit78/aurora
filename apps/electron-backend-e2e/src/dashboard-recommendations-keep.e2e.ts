import {
    closeElectronApp,
    expect,
    launchElectronApp,
    test,
} from './electron-test-fixtures';

// PROBE (window 3, 26 Dec 2026), never delivered: what the real Electron does
// of a question whose page falls before its reply (read in 43.8.7,
// ipc-main-internal-utils.ts), and what the main process hears of the fall.
test('@probe @electron a question whose page falls is never answered', async ({
    dataDir,
}) => {
    test.setTimeout(120_000);
    const app = await launchElectronApp(dataDir);
    try {
        const seen = await app.electronApp.evaluate(
            async ({ BrowserWindow }) => {
                const page = BrowserWindow.getAllWindows()[0].webContents;
                const wait = (ms: number) =>
                    new Promise((done) => setTimeout(done, ms));
                const ask = (code: string, ms: number) =>
                    Promise.race([
                        page.executeJavaScript(code).then(
                            (value) => `answered ${value}`,
                            (error) => `refused ${error}`
                        ),
                        wait(ms).then(() => 'never'),
                    ]);
                const before = await ask('1 + 1', 10_000);
                // Busy: the question waits behind, and the page falls.
                void page.executeJavaScript(
                    '(() => { const end = Date.now() + 8000; while (Date.now() < end); })()'
                );
                const asked = ask('1 + 1', 20_000);
                await wait(300);
                const heard = new Promise<{
                    reason: string;
                    crashed: boolean;
                }>((done) =>
                    page.once('render-process-gone', (_event, details) =>
                        done({
                            reason: details.reason,
                            crashed: page.isCrashed(),
                        })
                    )
                );
                page.forcefullyCrashRenderer();
                const { reason, crashed } = await heard;
                const during = await asked;
                // Aurora loaded its page again by itself (idea 200).
                const after = await ask('1 + 1', 20_000);
                return {
                    before,
                    reason,
                    crashed,
                    during,
                    after,
                    crashedAfter: page.isCrashed(),
                };
            }
        );
        expect(seen).toEqual({
            before: 'answered 2',
            reason: expect.stringMatching(/^(crashed|killed)$/),
            crashed: true,
            during: 'never',
            after: 'answered 2',
            crashedAfter: false,
        });
    } finally {
        await closeElectronApp(app);
    }
});
