import { INLINE_PLAYER_PHONE_MEDIA } from '../portal-inline-player/inline-player-phone';
import { ControlsFullscreen } from './controls-fullscreen';
import { followPhoneOrientation } from './controls-orientation';

/**
 * 3R-TEL-LECTEUR-COUCHE-SEUL-F5 (Hugo, 8 Dec 2026 at 14:35 and 14:47,
 * « suivre le tel »): in fullscreen on a phone, Chrome's own orientation
 * lock is lifted — held upright the player stays upright, turned it turns.
 * What it proves: the call, once on entering; never on the PC; nothing
 * breaks where the API is missing or refuses. That Chrome then lets the
 * screen go is proved on a real Android (Hugo's case), not here.
 *
 * jsdom has neither the Fullscreen API nor `screen.orientation`: the
 * document lends a `fullscreenElement`, the screen a `ScreenOrientation`.
 */
class FakeScreenOrientation extends EventTarget implements ScreenOrientation {
    readonly angle = 0;
    readonly type: OrientationType = 'portrait-primary';
    onchange: ((this: ScreenOrientation, ev: Event) => unknown) | null = null;
    readonly lock = jest.fn((): Promise<void> => Promise.resolve());
    readonly unlock = jest.fn((): void => undefined);
}

function fakeMatchMedia(onPhone: boolean): typeof window.matchMedia {
    return (query: string) =>
        ({
            matches: onPhone && query === INLINE_PLAYER_PHONE_MEDIA,
            media: query,
            onchange: null,
            addListener: () => undefined,
            removeListener: () => undefined,
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
            dispatchEvent: () => false,
        }) as MediaQueryList;
}

describe('ControlsFullscreen: the screen follows the phone', () => {
    let fullscreenElement: Element | null;
    let target: HTMLElement;
    let onChange: jest.Mock;
    let fullscreen: ControlsFullscreen;

    function setMatchMedia(value: typeof window.matchMedia | undefined) {
        Object.defineProperty(window, 'matchMedia', {
            configurable: true,
            writable: true,
            value,
        });
    }

    function setOrientation(value: ScreenOrientation | undefined): void {
        Object.defineProperty(window.screen, 'orientation', {
            configurable: true,
            value,
        });
    }

    /** The browser's `fullscreenchange`, fired on the document. */
    function goFullscreen(element: Element | null): void {
        fullscreenElement = element;
        document.dispatchEvent(new Event('fullscreenchange'));
    }

    beforeAll(() => {
        Object.defineProperty(document, 'fullscreenElement', {
            configurable: true,
            get: (): Element | null => fullscreenElement,
        });
    });

    afterAll(() => {
        delete (document as { fullscreenElement?: Element | null })
            .fullscreenElement;
    });

    beforeEach(() => {
        fullscreenElement = null;
        target = document.createElement('div');
        document.body.appendChild(target);
        onChange = jest.fn();
        fullscreen = new ControlsFullscreen(() => target, onChange);
    });

    afterEach(() => {
        fullscreen.dispose();
        target.remove();
        delete (window as unknown as { matchMedia?: unknown }).matchMedia;
        delete (window.screen as { orientation?: ScreenOrientation })
            .orientation;
    });

    it('lifts the orientation lock once on entering fullscreen on a phone', () => {
        const orientation = new FakeScreenOrientation();
        const unlock = orientation.unlock;
        setOrientation(orientation);
        setMatchMedia(fakeMatchMedia(true));

        goFullscreen(target);

        expect(fullscreen.isFullscreen()).toBe(true);
        expect(unlock).toHaveBeenCalledTimes(1);
        expect(orientation.lock).not.toHaveBeenCalled();
        expect(onChange).toHaveBeenCalledTimes(1);
    });

    it('lifts it again when the screen turns in fullscreen, never after', () => {
        const orientation = new FakeScreenOrientation();
        setOrientation(orientation);
        setMatchMedia(fakeMatchMedia(true));
        goFullscreen(target);

        orientation.dispatchEvent(new Event('change'));
        expect(orientation.unlock).toHaveBeenCalledTimes(2);

        goFullscreen(null);
        orientation.dispatchEvent(new Event('change'));

        expect(fullscreen.isFullscreen()).toBe(false);
        expect(orientation.unlock).toHaveBeenCalledTimes(2);
    });

    it('enters again: once more, one watch', () => {
        const orientation = new FakeScreenOrientation();
        setOrientation(orientation);
        setMatchMedia(fakeMatchMedia(true));

        goFullscreen(target);
        goFullscreen(null);
        goFullscreen(target);
        orientation.dispatchEvent(new Event('change'));

        expect(orientation.unlock).toHaveBeenCalledTimes(3);
    });

    it('on the PC (no phone query): nothing', () => {
        const orientation = new FakeScreenOrientation();
        setOrientation(orientation);
        setMatchMedia(fakeMatchMedia(false));

        goFullscreen(target);
        orientation.dispatchEvent(new Event('change'));

        expect(fullscreen.isFullscreen()).toBe(true);
        expect(orientation.unlock).not.toHaveBeenCalled();
    });

    it('another element fullscreen: nothing', () => {
        const orientation = new FakeScreenOrientation();
        setOrientation(orientation);
        setMatchMedia(fakeMatchMedia(true));

        goFullscreen(document.body);

        expect(orientation.unlock).not.toHaveBeenCalled();
    });

    it('without screen.orientation (old engines): no exception, fullscreen as before', () => {
        setOrientation(undefined);
        setMatchMedia(fakeMatchMedia(true));

        expect(() => goFullscreen(target)).not.toThrow();
        expect(fullscreen.isFullscreen()).toBe(true);
        expect(onChange).toHaveBeenCalledTimes(1);
    });

    it('without matchMedia: no exception, nothing lifted', () => {
        const orientation = new FakeScreenOrientation();
        setOrientation(orientation);
        setMatchMedia(undefined);

        goFullscreen(target);

        expect(fullscreen.isFullscreen()).toBe(true);
        expect(orientation.unlock).not.toHaveBeenCalled();
    });

    it('an unlock that refuses (iOS): no exception, fullscreen as before', () => {
        const orientation = new FakeScreenOrientation();
        orientation.unlock.mockImplementation(() => {
            throw new DOMException('not supported', 'NotSupportedError');
        });
        setOrientation(orientation);
        setMatchMedia(fakeMatchMedia(true));

        goFullscreen(target);

        expect(orientation.unlock).toHaveBeenCalledTimes(1);
        expect(fullscreen.isFullscreen()).toBe(true);
        // The handler ran to its end: the controls were told.
        expect(onChange).toHaveBeenCalledTimes(1);
    });

    it('disposed in fullscreen: the watch ends', () => {
        const orientation = new FakeScreenOrientation();
        setOrientation(orientation);
        setMatchMedia(fakeMatchMedia(true));
        goFullscreen(target);

        fullscreen.dispose();
        orientation.dispatchEvent(new Event('change'));

        expect(orientation.unlock).toHaveBeenCalledTimes(1);
    });
});

/**
 * `followPhoneOrientation` called straight (Stryker on L, 8 Dec 2026: the
 * fullscreen handler above swallows a throw — jsdom reports a listener's
 * error, the dispatch goes on —, so these prove it never throws itself).
 */
describe('followPhoneOrientation, straight', () => {
    /** A window as far as the function reads it: its media, its screen. */
    function view(
        onPhone: boolean,
        screen: Partial<Screen> | undefined
    ): Window {
        return {
            matchMedia: fakeMatchMedia(onPhone),
            screen,
        } as unknown as Window;
    }

    it('a phone without a screen object: no exception, a stop that does nothing', () => {
        let stop: (() => void) | undefined;

        expect(() => {
            stop = followPhoneOrientation(view(true, undefined));
        }).not.toThrow();
        expect(() => stop?.()).not.toThrow();
    });

    it('on the PC: no exception, nothing lifted, nothing watched', () => {
        const orientation = new FakeScreenOrientation();
        const watch = jest.spyOn(orientation, 'addEventListener');

        const stop = followPhoneOrientation(view(false, { orientation }));
        stop();

        expect(orientation.unlock).not.toHaveBeenCalled();
        expect(watch).not.toHaveBeenCalled();
    });

    it('no view at all: no exception', () => {
        expect(() => followPhoneOrientation(null)()).not.toThrow();
    });

    it('an orientation without events (old engines): one lift, no watch, its stop does not throw', () => {
        const unlock = jest.fn((): void => undefined);
        const orientation = { unlock } as unknown as ScreenOrientation;
        let stop: (() => void) | undefined;

        expect(() => {
            stop = followPhoneOrientation(view(true, { orientation }));
        }).not.toThrow();
        expect(() => stop?.()).not.toThrow();
        expect(unlock).toHaveBeenCalledTimes(1);
    });

    it('an orientation without unlock: nothing called, no watch', () => {
        const orientation = new FakeScreenOrientation();
        const watch = jest.spyOn(orientation, 'addEventListener');
        Object.defineProperty(orientation, 'unlock', { value: undefined });

        expect(() =>
            followPhoneOrientation(view(true, { orientation }))()
        ).not.toThrow();
        expect(watch).not.toHaveBeenCalled();
    });
});
