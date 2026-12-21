import { WINDOW_BACK_REQUESTED } from '@iptvnator/shared/interfaces';
import { attachWindowBackGestures } from './window-back-gestures';

type CommandListener = (event: unknown, command: string) => void;

function createWindow() {
    const listeners = new Map<string, CommandListener>();
    const webContents = {
        isDestroyed: jest.fn(() => false),
        send: jest.fn(),
    };
    const win = {
        webContents,
        isDestroyed: jest.fn(() => false),
        on: jest.fn((event: string, listener: CommandListener) => {
            listeners.set(event, listener);
        }),
    };
    attachWindowBackGestures(win as unknown as Electron.BrowserWindow);

    return {
        win,
        webContents,
        listeners,
        command(value: string): void {
            const listener = listeners.get('app-command');
            expect(listener).toBeDefined();
            listener?.({}, value);
        },
    };
}

describe('attachWindowBackGestures', () => {
    it("forwards Windows' browser-backward command, and listens to nothing else", () => {
        const { command, listeners, webContents } = createWindow();

        command('browser-backward');

        expect(webContents.send).toHaveBeenCalledTimes(1);
        expect(webContents.send).toHaveBeenCalledWith(
            WINDOW_BACK_REQUESTED,
            'app-command'
        );
        expect([...listeners.keys()]).toEqual(['app-command']);
    });

    it.each(['browser-forward', 'media-play-pause'])(
        'ignores %s: there is no Forward',
        (value) => {
            const { command, webContents } = createWindow();

            command(value);

            expect(webContents.send).not.toHaveBeenCalled();
        }
    );

    it('sends nothing once the window or its contents are destroyed', () => {
        const { command, win, webContents } = createWindow();

        webContents.isDestroyed.mockReturnValue(true);
        command('browser-backward');
        webContents.isDestroyed.mockReturnValue(false);
        win.isDestroyed.mockReturnValue(true);
        command('browser-backward');

        expect(webContents.send).not.toHaveBeenCalled();
    });
});
