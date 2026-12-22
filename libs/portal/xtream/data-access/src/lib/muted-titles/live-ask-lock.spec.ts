import { liveAskBusy, runLiveAsk } from './live-ask-lock';

const deferred = () => {
    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<void>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
};
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('runLiveAsk (R4: one probe at a time on an account)', () => {
    it('starts a second ask on the same account only once the first is over', async () => {
        const first = deferred();
        const events: string[] = [];
        const a = runLiveAsk('acc', async () => {
            events.push('a start');
            await first.promise;
            events.push('a end');
        });
        const b = runLiveAsk('acc', async () => {
            events.push('b start');
        });
        await flush();
        expect(events).toEqual(['a start']);
        expect(liveAskBusy('acc')).toBe(true);
        first.resolve();
        await Promise.all([a, b]);
        expect(events).toEqual(['a start', 'a end', 'b start']);
        await flush();
        expect(liveAskBusy('acc')).toBe(false);
    });

    it('lets two accounts ask at the same time', async () => {
        const first = deferred();
        const events: string[] = [];
        const a = runLiveAsk('one', async () => {
            events.push('one');
            await first.promise;
        });
        const b = runLiveAsk('two', async () => {
            events.push('two');
        });
        await b;
        expect(events).toEqual(['one', 'two']);
        first.resolve();
        await a;
    });

    it('goes on after an ask that fails, and gives its failure to its caller only', async () => {
        const failing = runLiveAsk('acc', async () => {
            throw new Error('cut');
        });
        const next = runLiveAsk('acc', async () => 'asked');
        await expect(failing).rejects.toThrow('cut');
        await expect(next).resolves.toBe('asked');
    });
});
