/** @jest-environment jsdom */
import { takePhoneBack } from './phone-app-back';

describe('takePhoneBack', () => {
    const page = globalThis as { AuroraPhone?: unknown };
    let tell: jest.Mock;
    let stops: (() => void)[];

    const take = (close: () => void) => {
        const stop = takePhoneBack(close);
        stops.push(stop);
        return stop;
    };
    const settled = () => Promise.resolve();
    /** Android's Back as `phone.js` hands it over; true: taken by the page. */
    const back = (order = 'takeBack') =>
        !window.dispatchEvent(
            new CustomEvent('aurora:app', {
                cancelable: true,
                detail: { order, args: [] },
            })
        );
    const fullscreen = (element: Element | null) =>
        Object.defineProperty(document, 'fullscreenElement', {
            configurable: true,
            value: element,
        });

    beforeEach(() => {
        tell = jest.fn();
        page.AuroraPhone = { tell };
        stops = [];
    });

    afterEach(async () => {
        stops.forEach((stop) => stop());
        await settled();
        fullscreen(null);
        delete page.AuroraPhone;
    });

    it('tells the app before the gesture, once, and as soon as nothing asks any more', async () => {
        const first = take(jest.fn());
        const second = take(jest.fn());
        await settled();
        expect(tell.mock.calls).toEqual([['takesBack', true]]);

        first();
        await settled();
        expect(tell).toHaveBeenCalledTimes(1);

        // One sheet in the place of another: Android hears nothing of it.
        second();
        const third = take(jest.fn());
        await settled();
        expect(tell).toHaveBeenCalledTimes(1);

        third();
        third();
        await settled();
        expect(tell.mock.calls.slice(1)).toEqual([['takesBack', false]]);
    });

    it('hands Back to the last that asked, for as long as it asks', () => {
        const under = jest.fn();
        const over = jest.fn();
        take(under);
        const stop = take(over);

        expect(back()).toBe(true);
        expect(back()).toBe(true);
        expect(over).toHaveBeenCalledTimes(2);
        expect(under).not.toHaveBeenCalled();

        stop();
        expect(back()).toBe(true);
        expect(under).toHaveBeenCalledTimes(1);
    });

    it('answers over our own full screen, never over a trailer’s frame', () => {
        const close = jest.fn();
        take(close);
        fullscreen(document.createElement('div'));
        expect(back()).toBe(true);
        expect(close).toHaveBeenCalledTimes(1);

        // Nothing of ours is in sight: `phone.js` leaves the full screen.
        fullscreen(document.createElement('iframe'));
        expect(back()).toBe(false);
        expect(close).toHaveBeenCalledTimes(1);
    });

    it('is deaf to the app’s other orders, and to a Back nobody asked for', () => {
        const close = jest.fn();
        const stop = take(close);
        expect(back('back')).toBe(false);
        expect(close).not.toHaveBeenCalled();
        stop();
        expect(back()).toBe(false);
        expect(close).not.toHaveBeenCalled();
    });

    it('does nothing in a browser', async () => {
        delete page.AuroraPhone;
        const close = jest.fn();
        take(close);
        await settled();
        expect(back()).toBe(false);
        expect(close).not.toHaveBeenCalled();
        expect(tell).not.toHaveBeenCalled();
    });
});
