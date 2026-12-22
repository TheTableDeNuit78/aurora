import { holdQuitUntilSettled } from './quit-hold';

/** One wait of the quit, ended by hand. */
function wait() {
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<void>((done, fail) => {
        resolve = done;
        reject = fail;
    });
    return { promise, resolve, reject };
}

/** Lets the pending promise reactions run. */
const settle = () => new Promise<void>((done) => setImmediate(done));

/**
 * Like Electron: `quit()` fires 'will-quit' once every window is closed, and
 * the process ends unless the event was prevented.
 */
function harness() {
    let willQuit: (event: { preventDefault(): void }) => void = () => undefined;
    let windowCreated: () => void = () => undefined;
    const state = { ended: false };
    const beforeQuit = jest.fn<Promise<void> | null, []>(() => null);
    const tearDown = jest.fn();
    const app = {
        on: jest.fn((_event: 'will-quit', listener: typeof willQuit) => {
            willQuit = listener;
        }),
        quit: jest.fn(() => {
            let prevented = false;
            willQuit({
                preventDefault: () => {
                    prevented = true;
                },
            });
            state.ended = !prevented;
        }),
    };
    holdQuitUntilSettled(app, {
        beforeQuit,
        tearDown,
        onWindowCreated: (listener) => {
            windowCreated = listener;
        },
    });
    return {
        app,
        beforeQuit,
        tearDown,
        state,
        reopen: () => windowCreated(),
    };
}

describe('holdQuitUntilSettled', () => {
    it('ends at once when nothing is left to write', () => {
        const { app, tearDown, state } = harness();

        app.quit();

        expect(tearDown).toHaveBeenCalledTimes(1);
        expect(state.ended).toBe(true);
    });

    it.each(['succeeds', 'fails'])(
        'waits once, then quits again and ends, when the wait %s',
        async (end) => {
            const { app, beforeQuit, tearDown, state } = harness();
            const last = wait();
            beforeQuit.mockReturnValue(last.promise);

            app.quit();
            await settle();
            expect(tearDown).not.toHaveBeenCalled();
            expect(state.ended).toBe(false);

            if (end === 'succeeds') last.resolve();
            else last.reject(new Error('the last send failed'));
            await settle();

            expect(app.quit).toHaveBeenCalledTimes(2);
            expect(beforeQuit).toHaveBeenCalledTimes(1);
            expect(tearDown).toHaveBeenCalledTimes(1);
            expect(state.ended).toBe(true);
        }
    );

    it('ends at once on a second quit during the wait, Aurora not opened again', async () => {
        const { app, beforeQuit, tearDown, state } = harness();
        const last = wait();
        beforeQuit.mockReturnValue(last.promise);

        app.quit();
        // He insists.
        app.quit();

        expect(beforeQuit).toHaveBeenCalledTimes(1);
        expect(tearDown).toHaveBeenCalledTimes(1);
        expect(state.ended).toBe(true);

        // The wait of the first one, over later, quits nothing again.
        last.resolve();
        await settle();
        expect(app.quit).toHaveBeenCalledTimes(2);
        expect(tearDown).toHaveBeenCalledTimes(1);
    });

    // 3R-FERMETURE-INTERROMPUE-2E-SANS-ATTENTE-F5.
    it('leaves Aurora open when it was opened again during the wait', async () => {
        const { app, beforeQuit, tearDown, state, reopen } = harness();
        const last = wait();
        beforeQuit.mockReturnValue(last.promise);

        app.quit();
        reopen();
        last.resolve();
        await settle();

        expect(app.quit).toHaveBeenCalledTimes(1);
        expect(tearDown).not.toHaveBeenCalled();
        expect(state.ended).toBe(false);
    });

    it('waits again at the next quit of an Aurora opened again', async () => {
        const { app, beforeQuit, tearDown, state, reopen } = harness();
        const first = wait();
        const second = wait();
        beforeQuit
            .mockReturnValueOnce(first.promise)
            .mockReturnValueOnce(second.promise);

        app.quit();
        reopen();
        first.resolve();
        await settle();

        app.quit();
        await settle();
        expect(beforeQuit).toHaveBeenCalledTimes(2);
        expect(tearDown).not.toHaveBeenCalled();

        second.resolve();
        await settle();
        expect(tearDown).toHaveBeenCalledTimes(1);
        expect(state.ended).toBe(true);
    });

    it('never ends the second quit on the wait of the first', async () => {
        const { app, beforeQuit, tearDown, state, reopen } = harness();
        const first = wait();
        const second = wait();
        beforeQuit
            .mockReturnValueOnce(first.promise)
            .mockReturnValueOnce(second.promise);

        app.quit();
        reopen();
        app.quit();
        first.resolve();
        await settle();

        // The second one still has its own last second to write.
        expect(app.quit).toHaveBeenCalledTimes(2);
        expect(tearDown).not.toHaveBeenCalled();

        second.resolve();
        await settle();
        expect(state.ended).toBe(true);
    });
});
