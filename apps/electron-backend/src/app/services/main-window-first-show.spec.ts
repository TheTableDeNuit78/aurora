import { EventEmitter } from 'events';
import {
    type FirstShowWindow,
    showMainWindowOnce,
} from './main-window-first-show';

function createWindow(): FirstShowWindow &
    EventEmitter & {
        webContents: EventEmitter;
        destroyed: boolean;
    } {
    const window = Object.assign(new EventEmitter(), {
        destroyed: false,
        webContents: new EventEmitter(),
        isDestroyed(): boolean {
            return window.destroyed;
        },
    });
    return window;
}

describe('showMainWindowOnce', () => {
    const { platform } = process;
    const on = (value: NodeJS.Platform) =>
        Object.defineProperty(process, 'platform', { value });
    beforeEach(() => on('linux'));
    afterAll(() => on(platform));

    // 5-LANCEMENT-CARTE-PREPARE-SES-PROGRAMMES-F4: shown with its page, the
    // window made the launch's longest moment without a picture 54 ms longer.
    it('shows the window at once on Windows, and never again', () => {
        on('win32');
        const window = createWindow();
        const show = jest.fn();
        showMainWindowOnce(window, show);
        expect(show).toHaveBeenCalledTimes(1);

        window.emit('ready-to-show');
        window.webContents.emit('did-finish-load');

        expect(show).toHaveBeenCalledTimes(1);
    });

    it('shows the window at ready-to-show when that comes first', () => {
        const window = createWindow();
        const show = jest.fn();
        showMainWindowOnce(window, show);
        expect(show).not.toHaveBeenCalled();

        window.emit('ready-to-show');

        expect(show).toHaveBeenCalledTimes(1);
    });

    it('shows the window at did-finish-load when ready-to-show has not fired, only once, and detaches the other listener', () => {
        const window = createWindow();
        const show = jest.fn();
        showMainWindowOnce(window, show);

        // The Linux race: the hidden window gets no frame for its first
        // paint, so ready-to-show (and the splash's animation frame) would
        // wait about a second after the document has loaded.
        window.webContents.emit('did-finish-load');
        expect(show).toHaveBeenCalledTimes(1);
        window.emit('ready-to-show');
        // A reload loads the document again; the window is already shown.
        window.webContents.emit('did-finish-load');

        expect(show).toHaveBeenCalledTimes(1);
        expect(window.listenerCount('ready-to-show')).toBe(0);
        expect(window.webContents.listenerCount('did-finish-load')).toBe(0);
    });

    it('does not show a window that was destroyed before it loaded', () => {
        const window = createWindow();
        const show = jest.fn();
        showMainWindowOnce(window, show);

        window.destroyed = true;
        window.emit('ready-to-show');

        expect(show).not.toHaveBeenCalled();
    });
});
