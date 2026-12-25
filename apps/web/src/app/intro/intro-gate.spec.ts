import {
    INTRO_SWITCH_KEY,
    dropSplash,
    shouldPlayStartupIntro,
} from './intro-gate';

/** A window as the gate reads it: only what it touches. */
function fakeWindow({
    reducedMotion = false,
    stored = null as string | null,
    storageThrows = false,
    navigation = 'navigate',
    webdriver = false,
} = {}): Window {
    return {
        matchMedia: (query: string) => ({
            matches:
                query === '(prefers-reduced-motion: reduce)' && reducedMotion,
        }),
        get sessionStorage() {
            if (storageThrows) throw new Error('SecurityError');
            return {
                getItem: (key: string) =>
                    key === INTRO_SWITCH_KEY ? stored : null,
            };
        },
        performance: {
            getEntriesByType: (type: string) =>
                type === 'navigation' ? [{ type: navigation }] : [],
        },
        navigator: { webdriver },
    } as unknown as Window;
}

describe('shouldPlayStartupIntro', () => {
    it('plays on a plain start', () => {
        expect(shouldPlayStartupIntro(fakeWindow(), false)).toBe(true);
    });

    it('never plays under reduced motion, even when asked', () => {
        expect(
            shouldPlayStartupIntro(
                fakeWindow({ reducedMotion: true, stored: 'on' }),
                false
            )
        ).toBe(false);
    });

    it('never plays on a reload, a history return or a recovered renderer', () => {
        expect(
            shouldPlayStartupIntro(fakeWindow({ navigation: 'reload' }), false)
        ).toBe(false);
        expect(
            shouldPlayStartupIntro(
                fakeWindow({ navigation: 'back_forward' }),
                false
            )
        ).toBe(false);
        expect(shouldPlayStartupIntro(fakeWindow(), true)).toBe(false);
    });

    it('stays out of automated runs unless the switch asks for it', () => {
        expect(
            shouldPlayStartupIntro(fakeWindow({ webdriver: true }), false)
        ).toBe(false);
        expect(
            shouldPlayStartupIntro(
                fakeWindow({ webdriver: true, stored: 'on' }),
                false
            )
        ).toBe(true);
        expect(
            shouldPlayStartupIntro(
                fakeWindow({ webdriver: true, stored: 'on' }),
                true
            )
        ).toBe(true);
    });

    it('obeys the off switch', () => {
        expect(
            shouldPlayStartupIntro(fakeWindow({ stored: 'off' }), false)
        ).toBe(false);
    });

    it('decides without the switch when storage is refused', () => {
        expect(
            shouldPlayStartupIntro(fakeWindow({ storageThrows: true }), false)
        ).toBe(true);
        expect(
            shouldPlayStartupIntro(
                fakeWindow({ storageThrows: true, webdriver: true }),
                false
            )
        ).toBe(false);
    });
});

describe('dropSplash', () => {
    /** The page and its splash; `afterAFrame`: is it still there one frame later? */
    function pageWithSplash(electron: boolean) {
        document.body.innerHTML = '<div id="initial-splash"></div>';
        const there = () => document.getElementById('initial-splash') !== null;
        const frames: (() => void)[] = [];
        const win = {
            document,
            electron: electron ? {} : undefined,
            requestAnimationFrame: (frame: () => void) => frames.push(frame),
        } as unknown as Window;
        const afterAFrame = () => {
            frames.splice(0).forEach((frame) => frame());
            return there();
        };
        return { win, there, afterAFrame };
    }

    it('keeps the splash of the PC’s app until the intro covers the page, however late its code comes', async () => {
        const { win, there, afterAFrame } = pageWithSplash(true);
        let arrives: () => void = () => undefined;
        const dropped = dropSplash(
            win,
            new Promise<void>((resolve) => (arrives = resolve))
        );
        await new Promise((resolve) => setTimeout(resolve));
        expect(afterAFrame()).toBe(true);

        // Gone with the frame that shows the intro, not one later.
        document.body.insertAdjacentHTML(
            'beforeend',
            '<div class="aurora-intro"></div>'
        );
        arrives();
        await dropped;
        expect(there()).toBe(false);
    });

    it('drops it at the next frame without an intro, and never waits for one in a browser or on the phone', async () => {
        const pc = pageWithSplash(true);
        await dropSplash(pc.win, undefined);
        expect(pc.there()).toBe(true);
        expect(pc.afterAFrame()).toBe(false);

        const browser = pageWithSplash(false);
        void dropSplash(browser.win, new Promise(() => undefined));
        expect(browser.afterAFrame()).toBe(false);
    });
});
