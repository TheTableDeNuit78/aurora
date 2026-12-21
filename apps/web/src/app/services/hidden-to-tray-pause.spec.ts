import { Injector, runInInjectionContext } from '@angular/core';
import { pauseMediaElements, startHiddenToTrayPause } from './hidden-to-tray-pause';

function media(tag: 'video' | 'audio', playing: boolean): HTMLMediaElement {
    const element = document.createElement(tag);
    let paused = !playing;
    Object.defineProperty(element, 'paused', { get: () => paused });
    element.pause = jest.fn(() => {
        paused = true;
    });
    document.body.appendChild(element);
    return element;
}

describe('hidden-to-tray pause', () => {
    afterEach(() => {
        document.body.innerHTML = '';
        delete (window as { electron?: unknown }).electron;
    });

    it('pauses what plays, video and radio alike, and leaves the rest', () => {
        const film = media('video', true);
        const radio = media('audio', true);
        const stopped = media('video', false);

        expect(pauseMediaElements()).toBe(2);

        expect(film.pause).toHaveBeenCalledTimes(1);
        expect(radio.pause).toHaveBeenCalledTimes(1);
        expect(stopped.pause).not.toHaveBeenCalled();
        expect(film.paused).toBe(true);
    });

    it('pauses when the window goes to the notification area, until destroyed', () => {
        let hidden: (() => void) | undefined;
        const unsubscribe = jest.fn();
        (window as { electron?: unknown }).electron = {
            onWindowHiddenToTray: jest.fn((callback: () => void) => {
                hidden = callback;
                return unsubscribe;
            }),
        };
        // inject(DestroyRef) answers with the injector itself.
        const injector = Injector.create({ providers: [] }) as Injector & {
            destroy(): void;
        };
        runInInjectionContext(injector, () => startHiddenToTrayPause());
        const film = media('video', true);

        hidden?.();

        expect(film.pause).toHaveBeenCalledTimes(1);
        expect(unsubscribe).not.toHaveBeenCalled();
        injector.destroy();
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    it('does nothing outside Electron', () => {
        const injector = Injector.create({ providers: [] });
        expect(() =>
            runInInjectionContext(injector, () => startHiddenToTrayPause())
        ).not.toThrow();
    });
});
