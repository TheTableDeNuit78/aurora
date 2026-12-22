import {
    forgetStartupResume,
    resumeDownloadsCutByRestart,
    STARTUP_RESUME_NETWORK_INTERVAL_MS,
} from './download-startup-resume';

type ResumeResult = { success: boolean; error?: string };

function deps(
    overrides: {
        isOnline?: () => boolean;
        readOrder?: jest.Mock;
        resume?: jest.Mock;
    } = {}
) {
    return {
        isOnline: overrides.isOnline ?? (() => true),
        readOrder:
            overrides.readOrder ??
            jest.fn(async (ids: readonly number[]) => [...ids]),
        resume:
            overrides.resume ??
            jest.fn(async (): Promise<ResumeResult> => ({
                success: true,
            })),
        wait: jest.fn(async () => undefined),
        log: jest.fn(),
    };
}

describe('resumeDownloadsCutByRestart (4-40)', () => {
    it('starts every cut-off download again, in the queue order read at that moment', async () => {
        const d = deps({ readOrder: jest.fn(async () => [3, 1, 2]) });

        const resumed = await resumeDownloadsCutByRestart([1, 2, 3], d);

        expect(d.readOrder).toHaveBeenCalledWith([1, 2, 3]);
        expect(d.resume.mock.calls.map(([id]) => id)).toEqual([3, 1, 2]);
        expect(resumed).toEqual([3, 1, 2]);
        expect(d.wait).not.toHaveBeenCalled();
    });

    it('starts them one after the other, never two at once', async () => {
        let running = 0;
        let most = 0;
        const d = deps({
            resume: jest.fn(async () => {
                running += 1;
                most = Math.max(most, running);
                await Promise.resolve();
                running -= 1;
                return { success: true };
            }),
        });

        await resumeDownloadsCutByRestart([1, 2, 3], d);

        expect(most).toBe(1);
    });

    it('waits for the network instead of failing each one, then starts them', async () => {
        const readings = [false, false, true];
        const d = deps({ isOnline: () => readings.shift() ?? true });

        const resumed = await resumeDownloadsCutByRestart([5, 6], d);

        expect(d.wait).toHaveBeenCalledTimes(2);
        expect(d.wait).toHaveBeenCalledWith(STARTUP_RESUME_NETWORK_INTERVAL_MS);
        expect(resumed).toEqual([5, 6]);
        // Said once, not at every look.
        expect(
            d.log.mock.calls.filter(([m]) => String(m).startsWith('no network'))
        ).toHaveLength(1);
    });

    it('counts a network reading that throws as online', async () => {
        const d = deps({
            isOnline: () => {
                throw new Error('net unavailable');
            },
        });

        expect(await resumeDownloadsCutByRestart([4], d)).toEqual([4]);
        expect(d.wait).not.toHaveBeenCalled();
    });

    it('leaves alone a download a hand touched while the network was missing', async () => {
        let looks = 0;
        const d = deps({
            isOnline: () => {
                looks += 1;
                if (looks === 1) {
                    // Paused, cancelled, resumed by hand… during the wait.
                    forgetStartupResume(8);
                    return false;
                }
                return true;
            },
        });

        const resumed = await resumeDownloadsCutByRestart([7, 8, 9], d);

        expect(d.readOrder).toHaveBeenCalledWith([7, 9]);
        expect(d.resume.mock.calls.map(([id]) => id)).toEqual([7, 9]);
        expect(resumed).toEqual([7, 9]);
    });

    it('leaves alone a download a hand touched while an earlier one was starting', async () => {
        const d = deps({
            resume: jest.fn(async (id: number) => {
                if (id === 1) forgetStartupResume(2);
                return { success: true };
            }),
        });

        expect(await resumeDownloadsCutByRestart([1, 2, 3], d)).toEqual([1, 3]);
        expect(d.resume.mock.calls.map(([id]) => id)).toEqual([1, 3]);
    });

    it('goes on after one refused or failing start, and says why', async () => {
        const d = deps({
            resume: jest.fn(async (id: number): Promise<ResumeResult> => {
                if (id === 1)
                    return {
                        success: false,
                        error: 'Can only resume paused downloads',
                    };
                if (id === 2) throw new Error('address refused');
                return { success: true };
            }),
        });

        expect(await resumeDownloadsCutByRestart([1, 2, 3], d)).toEqual([3]);
        expect(d.log).toHaveBeenCalledWith(
            'download 1 not started again: Can only resume paused downloads'
        );
        expect(d.log).toHaveBeenCalledWith(
            'download 2 not started again',
            expect.any(Error)
        );
    });

    it('keeps the restart order when the queue order cannot be read', async () => {
        const d = deps({
            readOrder: jest.fn(async () => {
                throw new Error('database busy');
            }),
        });

        expect(await resumeDownloadsCutByRestart([2, 1], d)).toEqual([2, 1]);
    });

    it('drops one the queue order no longer knows (removed meanwhile), for good', async () => {
        const first = deps({ readOrder: jest.fn(async () => [1]) });
        expect(await resumeDownloadsCutByRestart([1, 2], first)).toEqual([1]);

        // A later pass never picks the dropped one up.
        const later = deps();
        await resumeDownloadsCutByRestart([3], later);
        expect(later.readOrder).toHaveBeenCalledWith([3]);
        expect(later.resume.mock.calls.map(([id]) => id)).toEqual([3]);
    });

    it('does nothing at all when the restart cut nothing off', async () => {
        const d = deps();

        expect(await resumeDownloadsCutByRestart([], d)).toEqual([]);
        expect(d.readOrder).not.toHaveBeenCalled();
        expect(d.resume).not.toHaveBeenCalled();
        expect(d.wait).not.toHaveBeenCalled();
    });

    it('ignores a forget that is not an id', () => {
        expect(() => forgetStartupResume('7')).not.toThrow();
        expect(() => forgetStartupResume(undefined)).not.toThrow();
    });
});
