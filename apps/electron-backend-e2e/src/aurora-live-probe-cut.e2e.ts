import {
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    xtreamMockPort,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// 3R-T1, add (4) (the 5, 30 Nov 2026): a probe of the channels' checker is
// cut in the main process the moment its caller lets it go — a playback that
// starts never waits behind it for the account's single place. The bridge,
// the IPC and the main process, end to end: the mock's `delayed-segment.ts`
// answers only after 1.5 s; cut at 200 ms, the probe answers « cancelled »
// long before, and a probe nobody cuts still gets the server's answer.
// ---------------------------------------------------------------------------

type ProbeAnswer = { status: number; error?: string; ms: number };

const delayed = `http://127.0.0.1:${xtreamMockPort}/live/live-fallback/live-fallback/delayed-segment.ts`;

test.describe('Aurora: a channel probe cut in the main process (3R-T1, add 4)', () => {
    test('a probe its caller cuts stops at once and says nothing; one left alone answers', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(120_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            const probe = (url: string, cutAfterMs: number | null) =>
                page.evaluate(
                    async ({ url, cutAfterMs }): Promise<ProbeAnswer> => {
                        const bridge = (
                            window as unknown as {
                                electron: {
                                    probeStreamUrl: (
                                        url: string,
                                        method: 'GET',
                                        headers: undefined,
                                        options: {
                                            detectEmptyBody: true;
                                            probeId?: string;
                                        }
                                    ) => Promise<{
                                        status: number;
                                        error?: string;
                                    }>;
                                    cancelStreamProbe: (
                                        probeId: string
                                    ) => Promise<void>;
                                };
                            }
                        ).electron;
                        const probeId = `e2e-cut-${Date.now()}`;
                        const start = performance.now();
                        const answer = bridge.probeStreamUrl(
                            url,
                            'GET',
                            undefined,
                            { detectEmptyBody: true, probeId }
                        );
                        if (cutAfterMs !== null)
                            setTimeout(
                                () => void bridge.cancelStreamProbe(probeId),
                                cutAfterMs
                            );
                        const { status, error } = await answer;
                        return { status, error, ms: performance.now() - start };
                    },
                    { url, cutAfterMs }
                );

            const cut = await probe(delayed, 200);
            expect(cut.status).toBe(0);
            expect(cut.error).toBe('cancelled');
            // The request itself was aborted: without it, the answer waits
            // for the server's 1.5 s.
            expect(cut.ms).toBeLessThan(1_000);

            const alone = await probe(delayed, null);
            expect(alone.status).toBe(403);
            expect(alone.ms).toBeGreaterThanOrEqual(1_400);
        } finally {
            await closeElectronApp(app);
        }
    });
});
