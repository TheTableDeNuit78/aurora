import { HOSTED_MIRROR_INCOMING } from '@iptvnator/shared/interfaces';
import type { MirrorDeps, MirrorResult } from './hosted-server-mirror';
import { createMirrorRunner } from './hosted-server-mirror-runner';

const none: MirrorResult = { created: [], updated: [], removed: [], toPc: [] };

function setup(
    overrides: Partial<Parameters<typeof createMirrorRunner>[0]> = {}
) {
    const sent: { channel: string; payload: unknown }[] = [];
    const window = {
        isDestroyed: () => false,
        webContents: {
            send: (channel: string, payload: unknown) =>
                sent.push({ channel, payload }),
        },
    };
    const passes: MirrorDeps[] = [];
    let release: (() => void) | undefined;
    let hold = false;
    const mirror = jest.fn(async (deps: MirrorDeps) => {
        passes.push(deps);
        if (hold) await new Promise<void>((resolve) => (release = resolve));
        return none;
    });
    const runner = createMirrorRunner({
        session: () => ({ apiUrl: 'http://127.0.0.1:4334/api', code: 'c' }),
        window: () => window,
        playlists: async () => [],
        links: () => ({}),
        keepLinks: () => undefined,
        waitMs: 10,
        applyTimeoutMs: 50,
        mirror,
        ...overrides,
    });
    return {
        runner,
        mirror,
        passes,
        sent,
        holdPasses: () => (hold = true),
        releasePass: () => release?.(),
    };
}

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('createMirrorRunner (T3 step 2, C245 b)', () => {
    it('makes one pass of a burst of changes', async () => {
        const { runner, mirror } = setup();
        runner.schedule();
        runner.schedule();
        runner.schedule();
        await tick(30);
        await runner.idle();
        expect(mirror).toHaveBeenCalledTimes(1);
    });

    it('never runs two passes at once, and runs again after a change seen during one', async () => {
        const { runner, mirror, holdPasses, releasePass } = setup();
        holdPasses();
        runner.schedule();
        await tick(30);
        expect(mirror).toHaveBeenCalledTimes(1);
        runner.schedule();
        await tick(30);
        // Still the first pass: the change waits for it.
        expect(mirror).toHaveBeenCalledTimes(1);
        releasePass();
        await tick(30);
        expect(mirror).toHaveBeenCalledTimes(2);
        releasePass();
        await runner.idle();
    });

    it('does nothing while the server is not running', async () => {
        const { runner, mirror } = setup({ session: () => undefined });
        runner.schedule();
        await tick(30);
        await runner.idle();
        expect(mirror).not.toHaveBeenCalled();
    });

    it("hands the phone's accounts to the window and resolves with the ids it wrote", async () => {
        const { runner, passes, sent } = setup();
        runner.schedule();
        await tick(30);
        const source = { id: 'phone-1', kind: 'm3u-url' as const, title: 'T' };
        const written = passes[0].applyToPc([source]);
        expect(sent).toHaveLength(1);
        expect(sent[0].channel).toBe(HOSTED_MIRROR_INCOMING);
        const { requestId, sources } = sent[0].payload as {
            requestId: string;
            sources: unknown[];
        };
        expect(sources).toEqual([source]);
        // A forged or malformed answer is ignored.
        runner.applied('other-request', ['phone-1']);
        runner.applied(requestId, [7]);
        runner.applied(requestId, ['phone-1']);
        await expect(written).resolves.toEqual(['phone-1']);
    });

    it('writes nothing when the window does not answer, nor when it is gone', async () => {
        const gone = setup({
            window: () => ({
                isDestroyed: () => true,
                webContents: { send: () => undefined },
            }),
        });
        gone.runner.schedule();
        await tick(30);
        await expect(gone.passes[0].applyToPc([])).resolves.toEqual([]);

        const silent = setup();
        silent.runner.schedule();
        await tick(30);
        await expect(
            silent.passes[0].applyToPc([
                { id: 'phone-1', kind: 'm3u-url', title: 'T' },
            ])
        ).resolves.toEqual([]);
    });

    it('keeps going after a failed pass', async () => {
        const log = jest.fn();
        const mirror = jest
            .fn()
            .mockRejectedValueOnce(new Error('Hosted server sources: 503'))
            .mockResolvedValue(none);
        const { runner } = setup({ mirror, log });
        runner.schedule();
        await tick(30);
        await runner.idle();
        expect(log).toHaveBeenCalledWith(
            '[hosted-mirror] Hosted server sources: 503'
        );
        runner.schedule();
        await tick(30);
        await runner.idle();
        expect(mirror).toHaveBeenCalledTimes(2);
    });

    it('T3 step 3: then mirrors what was watched, in the same pass, with the server instance — even after the accounts failed', async () => {
        const order: string[] = [];
        const log = jest.fn();
        const mirror = jest
            .fn()
            .mockImplementationOnce(async () => {
                order.push('accounts');
                throw new Error('Hosted server sources: 503');
            })
            .mockImplementation(async () => {
                order.push('accounts');
                return none;
            });
        const afterAccounts = jest
            .fn()
            .mockImplementationOnce(async () => {
                order.push('watched');
            })
            .mockImplementationOnce(async () => {
                order.push('watched');
                throw new Error('Hosted server /favorites/sources/x: 409');
            });
        const { runner } = setup({
            mirror,
            log,
            afterAccounts,
            session: () => ({
                apiUrl: 'http://127.0.0.1:4334/api',
                code: 'c',
                instanceId: 'instance-1',
            }),
        });
        runner.schedule();
        await tick(30);
        await runner.idle();
        expect(order).toEqual(['accounts', 'watched']);
        expect(afterAccounts).toHaveBeenCalledWith({
            apiUrl: 'http://127.0.0.1:4334/api',
            code: 'c',
            instanceId: 'instance-1',
        });
        expect(mirror.mock.calls[0][0]).not.toHaveProperty('instanceId');

        runner.schedule();
        await tick(30);
        await runner.idle();
        expect(order).toEqual(['accounts', 'watched', 'accounts', 'watched']);
        expect(log).toHaveBeenCalledWith(
            '[hosted-mirror] activity: Hosted server /favorites/sources/x: 409'
        );
    });

    it('stops: no pass waiting, and a waiting answer resolves with nothing', async () => {
        const { runner, mirror, passes } = setup({ applyTimeoutMs: 60000 });
        runner.schedule();
        await tick(30);
        const written = passes[0].applyToPc([
            { id: 'phone-1', kind: 'm3u-url', title: 'T' },
        ]);
        runner.schedule();
        runner.stop();
        await expect(written).resolves.toEqual([]);
        await tick(30);
        expect(mirror).toHaveBeenCalledTimes(1);
    });
});
