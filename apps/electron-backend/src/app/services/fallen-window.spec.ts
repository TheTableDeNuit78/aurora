import { EventEmitter } from 'node:events';
import { app, dialog } from 'electron';
import { reviveFallenWindow } from './fallen-window';

jest.mock('electron', () => ({
    app: { relaunch: jest.fn(), quit: jest.fn() },
    dialog: { showMessageBox: jest.fn() },
}));

const showMessageBox = dialog.showMessageBox as unknown as jest.Mock;

class FakePage extends EventEmitter {
    readonly reload = jest.fn();
    readonly forcefullyCrashRenderer = jest.fn(() => this.fall('killed'));

    fall(reason = 'crashed'): void {
        this.emit('render-process-gone', {}, { reason, exitCode: 5 });
    }
}

class FakeWindow extends EventEmitter {
    readonly webContents = new FakePage();
    destroyed = false;
    visible = true;
    isDestroyed = () => this.destroyed;
    isVisible = () => this.visible;
}

/** The box stays open until it is answered, or closed by its signal. */
function openBox(): (response: number) => Promise<void> {
    let answer: (value: { response: number }) => void = () => undefined;
    showMessageBox.mockImplementationOnce(
        (_win: unknown, box: { signal?: AbortSignal; cancelId: number }) =>
            new Promise((resolve) => {
                answer = resolve;
                box.signal?.addEventListener('abort', () =>
                    resolve({ response: box.cancelId })
                );
            })
    );
    return async (response) => {
        answer({ response });
        await settle();
    };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

describe('the window that falls (idea 200)', () => {
    let win: FakeWindow;
    let now: number;

    beforeEach(() => {
        jest.clearAllMocks();
        showMessageBox.mockReset();
        showMessageBox.mockResolvedValue({ response: 1 });
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        now = 1_000_000;
        jest.spyOn(Date, 'now').mockImplementation(() => now);
        win = new FakeWindow();
        reviveFallenWindow(win as never);
    });
    afterEach(() => jest.restoreAllMocks());

    it('reloads a page that fell, without a question', () => {
        win.webContents.fall('oom');
        expect(win.webContents.reload).toHaveBeenCalledTimes(1);
        expect(showMessageBox).not.toHaveBeenCalled();
    });

    it('leaves alone a page that ended well, or a window already closed', () => {
        win.webContents.fall('clean-exit');
        win.destroyed = true;
        win.webContents.fall();
        expect(win.webContents.reload).not.toHaveBeenCalled();
    });

    it('stops after three reloads in a row and offers a new start', async () => {
        for (let fall = 0; fall < 3; fall++) win.webContents.fall();
        expect(win.webContents.reload).toHaveBeenCalledTimes(3);
        const answer = openBox();
        win.webContents.fall();
        expect(win.webContents.reload).toHaveBeenCalledTimes(3);
        expect(showMessageBox.mock.calls[0][1].buttons).toEqual([
            'Restart',
            'Quit',
        ]);
        expect(app.quit).not.toHaveBeenCalled();

        await answer(0);
        expect(app.relaunch).toHaveBeenCalledTimes(1);
        expect(app.quit).toHaveBeenCalledTimes(1);
    });

    it('only quits when the new start is refused', async () => {
        for (let fall = 0; fall < 4; fall++) win.webContents.fall();
        await settle();
        expect(app.relaunch).not.toHaveBeenCalled();
        expect(app.quit).toHaveBeenCalledTimes(1);
    });

    it('counts again from zero once a page stood for a minute', () => {
        for (let fall = 0; fall < 3; fall++) win.webContents.fall();
        now += 60_001;
        win.webContents.fall();
        expect(win.webContents.reload).toHaveBeenCalledTimes(4);
        expect(showMessageBox).not.toHaveBeenCalled();
    });

    it('asks when the page no longer answers; « Restart » brings it back', async () => {
        for (let fall = 0; fall < 3; fall++) win.webContents.fall();
        const answer = openBox();
        win.emit('unresponsive');
        win.emit('unresponsive');
        expect(showMessageBox).toHaveBeenCalledTimes(1);
        expect(showMessageBox.mock.calls[0][0]).toBe(win);
        expect(showMessageBox.mock.calls[0][1]).toMatchObject({
            buttons: ['Restart', 'Wait'],
            defaultId: 1,
            cancelId: 1,
        });

        await answer(0);
        expect(win.webContents.forcefullyCrashRenderer).toHaveBeenCalledTimes(
            1
        );
        // His choice starts the count again: reloaded, not the last box.
        expect(win.webContents.reload).toHaveBeenCalledTimes(4);
        expect(showMessageBox).toHaveBeenCalledTimes(1);
    });

    it('closes the question when the page answers again, and may ask later', async () => {
        openBox();
        win.emit('unresponsive');
        win.emit('responsive');
        await settle();
        expect(win.webContents.forcefullyCrashRenderer).not.toHaveBeenCalled();

        win.emit('unresponsive');
        expect(showMessageBox).toHaveBeenCalledTimes(2);
    });

    it('asks nothing of a window hidden near the clock', () => {
        win.visible = false;
        win.emit('unresponsive');
        expect(showMessageBox).not.toHaveBeenCalled();
    });
});
