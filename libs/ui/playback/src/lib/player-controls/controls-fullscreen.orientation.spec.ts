import { INLINE_PLAYER_PHONE_MEDIA } from '../portal-inline-player/inline-player-phone';
import { ControlsFullscreen } from './controls-fullscreen';
import { followPhoneOrientation, standPhoneUp } from './controls-orientation';

/**
 * 3R-TEL-GRAND-COUCHE-SEUL-F5 (Hugo, 8 Dec 2026 at 22:37: « quand je suis en
 * vertical et que je met en grand le tel se tourne automatiquement ? »; his
 * choice at 22:48, C420 « B »): in fullscreen on a phone, the screen is
 * locked lying down; leaving it, the lock is lifted. Where the lock is
 * refused, as before (3R-TEL-LECTEUR-COUCHE-SEUL-F5, « suivre le tel »):
 * Chrome's own lock is lifted, again at each turn. What it proves: the calls,
 * their order, never on the PC; nothing breaks where the API is missing or
 * refuses. That the phone then turns is proved on a real Android (Hugo's
 * case), not here.
 *
 * jsdom has neither the Fullscreen API nor `screen.orientation`: the
 * document lends a `fullscreenElement`, the screen a `ScreenOrientation`.
 */
class FakeScreenOrientation extends EventTarget implements ScreenOrientation {
    readonly angle = 0;
    type: OrientationType = 'portrait-primary';
    onchange: ((this: ScreenOrientation, ev: Event) => unknown) | null = null;
    readonly lock = jest.fn((): Promise<void> => Promise.resolve());
    readonly unlock = jest.fn((): void => undefined);

    /** The screen turns: its new type, then the browser's `change`. */
    turn(type: OrientationType): void {
        this.type = type;
        this.dispatchEvent(new Event('change'));
    }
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

/** The lock's answer, and what follows it, come in microtasks. */
async function settled(): Promise<void> {
    for (let i = 0; i < 10; i++) await Promise.resolve();
}

/** A lock that answers when the test says. */
function heldLock(orientation: FakeScreenOrientation): {
    grant: () => void;
    refuse: () => void;
} {
    let grant = (): void => undefined;
    let refuse = (): void => undefined;
    orientation.lock.mockImplementation(
        () =>
            new Promise<void>((resolve, reject) => {
                grant = () => resolve();
                refuse = () =>
                    reject(new DOMException('aborted', 'AbortError'));
            })
    );
    return { grant: () => grant(), refuse: () => refuse() };
}

/**
 * A lock as a phone's Chrome answers it (the Screen Orientation spec): a new
 * lock, or an unlock, aborts the one still pending (`AbortError`); `held` is
 * the lock in force. Two locks in a row from the same page leave none.
 */
function phoneLock(orientation: FakeScreenOrientation): {
    held: () => boolean;
} {
    let abortPending: (() => void) | null = null;
    let held = false;
    orientation.lock.mockImplementation(() => {
        abortPending?.();
        return new Promise<void>((resolve, reject) => {
            let done = false;
            const abort = (): void => {
                if (done) return;
                done = true;
                reject(new DOMException('aborted', 'AbortError'));
            };
            abortPending = abort;
            void Promise.resolve().then(() => {
                if (done) return;
                done = true;
                if (abortPending === abort) abortPending = null;
                held = true;
                resolve();
            });
        });
    });
    orientation.unlock.mockImplementation((): void => {
        abortPending?.();
        abortPending = null;
        held = false;
    });
    return { held: () => held };
}

describe('ControlsFullscreen: fullscreen on the phone lies down', () => {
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

    /** A phone whose screen is `orientation`. */
    function phone(orientation: FakeScreenOrientation): FakeScreenOrientation {
        setOrientation(orientation);
        setMatchMedia(fakeMatchMedia(true));
        return orientation;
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

    it('lies down on entering fullscreen held upright; leaving lifts the lock', async () => {
        const orientation = phone(new FakeScreenOrientation());

        goFullscreen(target);
        await settled();

        expect(fullscreen.isFullscreen()).toBe(true);
        expect(orientation.lock).toHaveBeenCalledTimes(1);
        expect(orientation.lock).toHaveBeenCalledWith('landscape');
        expect(orientation.unlock).not.toHaveBeenCalled();
        expect(onChange).toHaveBeenCalledTimes(1);

        goFullscreen(null);

        expect(fullscreen.isFullscreen()).toBe(false);
        expect(orientation.unlock).toHaveBeenCalledTimes(1);
        expect(orientation.lock).toHaveBeenCalledTimes(1);
    });

    it('from one side to the other: nothing; set upright by another lock: it lies down again; never after leaving', async () => {
        const orientation = phone(new FakeScreenOrientation());
        goFullscreen(target);
        await settled();

        orientation.turn('landscape-primary');
        orientation.turn('landscape-secondary');
        await settled();
        expect(orientation.lock).toHaveBeenCalledTimes(1);
        expect(orientation.unlock).not.toHaveBeenCalled();

        // Chrome's own lock, come after ours, set it upright.
        orientation.turn('portrait-primary');
        await settled();
        expect(orientation.lock).toHaveBeenCalledTimes(2);
        expect(orientation.lock).toHaveBeenLastCalledWith('landscape');
        expect(orientation.unlock).not.toHaveBeenCalled();

        goFullscreen(null);
        orientation.turn('portrait-secondary');
        await settled();

        expect(orientation.lock).toHaveBeenCalledTimes(2);
        expect(orientation.unlock).toHaveBeenCalledTimes(1);
    });

    it('enters again: one more lock, one watch', async () => {
        const orientation = phone(new FakeScreenOrientation());

        goFullscreen(target);
        await settled();
        goFullscreen(null);
        goFullscreen(target);
        await settled();
        expect(orientation.lock).toHaveBeenCalledTimes(2);

        orientation.turn('portrait-primary');
        await settled();

        expect(orientation.lock).toHaveBeenCalledTimes(3);
    });

    it('on the PC (no phone query): nothing', async () => {
        const orientation = new FakeScreenOrientation();
        setOrientation(orientation);
        setMatchMedia(fakeMatchMedia(false));

        goFullscreen(target);
        orientation.turn('landscape-primary');
        goFullscreen(null);
        await settled();

        expect(orientation.lock).not.toHaveBeenCalled();
        expect(orientation.unlock).not.toHaveBeenCalled();
    });

    it('another element fullscreen: nothing', async () => {
        const orientation = phone(new FakeScreenOrientation());

        goFullscreen(document.body);
        await settled();

        expect(orientation.lock).not.toHaveBeenCalled();
        expect(orientation.unlock).not.toHaveBeenCalled();
    });

    it('without screen.orientation (old engines): no exception, fullscreen as before', () => {
        setOrientation(undefined);
        setMatchMedia(fakeMatchMedia(true));

        expect(() => goFullscreen(target)).not.toThrow();
        expect(fullscreen.isFullscreen()).toBe(true);
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(() => goFullscreen(null)).not.toThrow();
    });

    it('without matchMedia: nothing locked, nothing lifted', async () => {
        const orientation = new FakeScreenOrientation();
        setOrientation(orientation);
        setMatchMedia(undefined);

        goFullscreen(target);
        await settled();
        goFullscreen(null);

        expect(fullscreen.isFullscreen()).toBe(false);
        expect(orientation.lock).not.toHaveBeenCalled();
        expect(orientation.unlock).not.toHaveBeenCalled();
    });

    it('a lock refused (iOS, a browser that keeps it): as before — lifted, again at each turn, and on leaving', async () => {
        const orientation = phone(new FakeScreenOrientation());
        orientation.lock.mockRejectedValue(
            new DOMException('not supported', 'NotSupportedError')
        );

        goFullscreen(target);
        await settled();
        expect(orientation.lock).toHaveBeenCalledTimes(1);
        expect(orientation.unlock).toHaveBeenCalledTimes(1);

        orientation.turn('landscape-primary');
        expect(orientation.unlock).toHaveBeenCalledTimes(2);
        orientation.turn('portrait-primary');
        await settled();
        // Upright, refused: it is never asked again.
        expect(orientation.lock).toHaveBeenCalledTimes(1);
        expect(orientation.unlock).toHaveBeenCalledTimes(3);

        goFullscreen(null);
        expect(orientation.unlock).toHaveBeenCalledTimes(4);
        orientation.turn('landscape-primary');
        expect(orientation.unlock).toHaveBeenCalledTimes(4);
    });

    it('a lock and an unlock that both refuse (iOS): no exception, fullscreen as before', async () => {
        const orientation = phone(new FakeScreenOrientation());
        orientation.lock.mockRejectedValue(
            new DOMException('not supported', 'NotSupportedError')
        );
        orientation.unlock.mockImplementation(() => {
            throw new DOMException('not supported', 'NotSupportedError');
        });

        goFullscreen(target);
        await settled();

        expect(orientation.unlock).toHaveBeenCalledTimes(1);
        expect(fullscreen.isFullscreen()).toBe(true);
        // The handler ran to its end: the controls were told.
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(() => goFullscreen(null)).not.toThrow();
        expect(onChange).toHaveBeenCalledTimes(2);
    });

    it('disposed in fullscreen: the lock lifted, the watch ended', async () => {
        const orientation = phone(new FakeScreenOrientation());
        goFullscreen(target);
        await settled();

        fullscreen.dispose();
        expect(orientation.unlock).toHaveBeenCalledTimes(1);
        orientation.turn('portrait-primary');
        await settled();

        expect(orientation.lock).toHaveBeenCalledTimes(1);
        expect(orientation.unlock).toHaveBeenCalledTimes(1);
    });

    it('left before the lock came: lifted at its arrival, nothing watched', async () => {
        const orientation = phone(new FakeScreenOrientation());
        const answer = heldLock(orientation);

        goFullscreen(target);
        goFullscreen(null);
        expect(orientation.unlock).toHaveBeenCalledTimes(1);

        answer.grant();
        await settled();
        expect(orientation.unlock).toHaveBeenCalledTimes(2);

        orientation.turn('portrait-primary');
        await settled();
        expect(orientation.lock).toHaveBeenCalledTimes(1);
        expect(orientation.unlock).toHaveBeenCalledTimes(2);
    });

    it('left before the lock was refused: nothing more', async () => {
        const orientation = phone(new FakeScreenOrientation());
        const answer = heldLock(orientation);

        goFullscreen(target);
        goFullscreen(null);
        expect(orientation.unlock).toHaveBeenCalledTimes(1);

        answer.refuse();
        await settled();
        orientation.turn('landscape-primary');
        await settled();

        expect(orientation.lock).toHaveBeenCalledTimes(1);
        expect(orientation.unlock).toHaveBeenCalledTimes(1);
    });

    // The web player's page has two fullscreens on the same stage: the
    // player's controls and the channel panel around them
    // (web-player-view.component.html, `app-fullscreen-channel-panel`, a film
    // included). Seen by the e2e on 9 Dec 2026 at 00:31: two locks.
    it('the player and the channel panel, both in fullscreen: one lock, held lying on a phone; leaving lifts it once', async () => {
        const orientation = phone(new FakeScreenOrientation());
        const lock = phoneLock(orientation);
        const panel = new ControlsFullscreen(() => target);
        try {
            goFullscreen(target);
            await settled();
            expect(orientation.lock).toHaveBeenCalledTimes(1);
            expect(lock.held()).toBe(true);

            goFullscreen(null);
            await settled();
            expect(lock.held()).toBe(false);
            expect(orientation.unlock).toHaveBeenCalledTimes(1);
        } finally {
            panel.dispose();
        }
    });

    it('the player remounted in fullscreen (a channel switch): the panel keeps the screen lying; leaving lifts it', async () => {
        const orientation = phone(new FakeScreenOrientation());
        const lock = phoneLock(orientation);
        const panel = new ControlsFullscreen(() => target);
        try {
            goFullscreen(target);
            await settled();
            fullscreen.dispose();
            fullscreen = new ControlsFullscreen(() => target, onChange);
            fullscreen.sync();
            await settled();
            expect(lock.held()).toBe(true);
            expect(orientation.unlock).not.toHaveBeenCalled();

            goFullscreen(null);
            await settled();
            expect(lock.held()).toBe(false);
            expect(orientation.unlock).toHaveBeenCalledTimes(1);
        } finally {
            panel.dispose();
        }
    });

    // 3R-TEL-COUCHE-SORTIE-BOUTON-F5 (Hugo, TESTS.md of 9 Dec 2026 at 02:30:
    // « quand le lecteur est couche et que je quitte le grand lecteur en
    // appuyant sur le bouton direct sur le lecteur le tel reste couche et ne
    // revient pas en vertical »). Chrome keeps the orientation of the moment
    // when the lock is lifted: the button stands the screen up, then leaves.
    describe('leaving by the player’s button', () => {
        let calls: string[];
        let exit: jest.Mock<Promise<void>, []>;

        /**
         * A phone's Chrome, noted in `calls`: a lock turns the screen and
         * tells it (`change`) before it answers; upright, as `upright` says.
         */
        function notedPhone(
            upright: 'turns' | 'never' | 'refused' = 'turns'
        ): FakeScreenOrientation {
            const orientation = phone(new FakeScreenOrientation());
            Object.defineProperty(orientation, 'lock', {
                value: jest.fn((kind: OrientationLockType): Promise<void> => {
                    calls.push(`lock:${kind}`);
                    if (kind !== 'portrait') {
                        orientation.turn('landscape-primary');
                        return Promise.resolve();
                    }
                    if (upright === 'never')
                        return new Promise<void>(() => undefined);
                    if (upright === 'refused') {
                        return Promise.reject(
                            new DOMException('aborted', 'AbortError')
                        );
                    }
                    orientation.turn('portrait-primary');
                    return Promise.resolve();
                }),
            });
            orientation.unlock.mockImplementation((): void => {
                calls.push('unlock');
            });
            return orientation;
        }

        /** In fullscreen by the button, the screen lying. */
        async function lying(
            upright?: 'turns' | 'never' | 'refused'
        ): Promise<FakeScreenOrientation> {
            const orientation = notedPhone(upright);
            await fullscreen.toggle();
            await settled();
            expect(calls).toEqual(['lock:landscape']);
            return orientation;
        }

        beforeEach(() => {
            calls = [];
            // `exitFullscreen` rejects out of fullscreen, as the browser does.
            exit = jest.fn(async (): Promise<void> => {
                calls.push('exit');
                if (fullscreenElement !== target) {
                    throw new TypeError('Not in fullscreen');
                }
                goFullscreen(null);
            });
            Object.defineProperty(document, 'exitFullscreen', {
                configurable: true,
                value: exit,
            });
            target.requestFullscreen = jest.fn(async (): Promise<void> => {
                goFullscreen(target);
            });
        });

        afterEach(() => {
            jest.useRealTimers();
            delete (document as { exitFullscreen?: unknown }).exitFullscreen;
        });

        it('lying: locked upright, then left, then the lock lifted — the turn upright is not laid down again; no timer left', async () => {
            jest.useFakeTimers();
            const orientation = await lying();

            await fullscreen.toggle();

            expect(calls).toEqual([
                'lock:landscape',
                'lock:portrait',
                'exit',
                'unlock',
            ]);
            expect(orientation.type).toBe('portrait-primary');
            expect(fullscreen.isFullscreen()).toBe(false);
            expect(jest.getTimerCount()).toBe(0);
        });

        it('an upright lock that never answers: the leave waits one second, not one ms less', async () => {
            jest.useFakeTimers();
            await lying('never');

            const leaving = fullscreen.toggle();
            await jest.advanceTimersByTimeAsync(999);
            expect(exit).not.toHaveBeenCalled();
            expect(fullscreen.isFullscreen()).toBe(true);

            await jest.advanceTimersByTimeAsync(1);
            await leaving;
            expect(calls).toEqual([
                'lock:landscape',
                'lock:portrait',
                'exit',
                'unlock',
            ]);
            expect(fullscreen.isFullscreen()).toBe(false);
        });

        it('the upright lock refused: the leave goes at once, as before', async () => {
            await lying('refused');

            await fullscreen.toggle();

            expect(calls).toEqual([
                'lock:landscape',
                'lock:portrait',
                'exit',
                'unlock',
            ]);
            expect(fullscreen.isFullscreen()).toBe(false);
        });

        it('the leave fails: the screen, upright, lies down again, and the follow goes on', async () => {
            const orientation = await lying();
            exit.mockImplementationOnce(async (): Promise<void> => {
                calls.push('exit');
                throw new TypeError('Denied');
            });

            await fullscreen.toggle();
            await settled();
            expect(calls).toEqual([
                'lock:landscape',
                'lock:portrait',
                'exit',
                'lock:landscape',
            ]);
            expect(fullscreen.isFullscreen()).toBe(true);

            orientation.turn('portrait-primary');
            await settled();
            expect(calls).toHaveLength(5);
            expect(calls[4]).toBe('lock:landscape');
        });

        it('the leave fails, the screen still lying (upright refused): nothing asked; a later turn upright lies down', async () => {
            const orientation = await lying('refused');
            exit.mockImplementationOnce(async (): Promise<void> => {
                calls.push('exit');
                throw new TypeError('Denied');
            });

            await fullscreen.toggle();
            await settled();
            expect(calls).toEqual(['lock:landscape', 'lock:portrait', 'exit']);

            orientation.turn('portrait-primary');
            await settled();
            expect(calls).toEqual([
                'lock:landscape',
                'lock:portrait',
                'exit',
                'lock:landscape',
            ]);
        });

        it('a double tap: one upright lock, one leave; the second finds nothing to undo', async () => {
            await lying();

            await Promise.all([fullscreen.toggle(), fullscreen.toggle()]);
            await settled();

            expect(calls).toEqual([
                'lock:landscape',
                'lock:portrait',
                'exit',
                'unlock',
                'exit',
            ]);
            expect(fullscreen.isFullscreen()).toBe(false);
        });

        it('a lock refused on entering (iOS): the button asks nothing upright', async () => {
            const orientation = phone(new FakeScreenOrientation());
            orientation.lock.mockRejectedValue(
                new DOMException('not supported', 'NotSupportedError')
            );
            await fullscreen.toggle();
            await settled();

            await fullscreen.toggle();

            expect(orientation.lock).toHaveBeenCalledTimes(1);
            expect(orientation.lock).toHaveBeenCalledWith('landscape');
            expect(exit).toHaveBeenCalledTimes(1);
            expect(fullscreen.isFullscreen()).toBe(false);
        });

        it('the lock not come yet when the button is pressed: no upright lock, the leave at once', async () => {
            const orientation = phone(new FakeScreenOrientation());
            const answer = heldLock(orientation);
            await fullscreen.toggle();

            await fullscreen.toggle();
            expect(exit).toHaveBeenCalledTimes(1);
            answer.grant();
            await settled();

            expect(orientation.lock).toHaveBeenCalledTimes(1);
            expect(fullscreen.isFullscreen()).toBe(false);
        });

        it('on the PC: the button leaves at once, nothing locked nor lifted', async () => {
            const orientation = new FakeScreenOrientation();
            setOrientation(orientation);
            setMatchMedia(fakeMatchMedia(false));
            await fullscreen.toggle();

            await fullscreen.toggle();

            expect(exit).toHaveBeenCalledTimes(1);
            expect(orientation.lock).not.toHaveBeenCalled();
            expect(orientation.unlock).not.toHaveBeenCalled();
        });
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

    it('on the PC: no exception, nothing locked nor lifted, nothing watched', async () => {
        const orientation = new FakeScreenOrientation();
        const watch = jest.spyOn(orientation, 'addEventListener');

        const stop = followPhoneOrientation(view(false, { orientation }));
        await settled();
        stop();

        expect(orientation.lock).not.toHaveBeenCalled();
        expect(orientation.unlock).not.toHaveBeenCalled();
        expect(watch).not.toHaveBeenCalled();
    });

    it('two holders share one follow: one lock, one watch, lifted when the last leaves; a stop called twice counts once', async () => {
        const orientation = new FakeScreenOrientation();
        const watch = jest.spyOn(orientation, 'addEventListener');
        const screen = { orientation };

        const first = followPhoneOrientation(view(true, screen));
        const second = followPhoneOrientation(view(true, screen));
        await settled();
        expect(orientation.lock).toHaveBeenCalledTimes(1);
        expect(watch).toHaveBeenCalledTimes(1);

        first();
        first();
        expect(orientation.unlock).not.toHaveBeenCalled();
        orientation.turn('portrait-primary');
        await settled();
        expect(orientation.lock).toHaveBeenCalledTimes(2);

        second();
        expect(orientation.unlock).toHaveBeenCalledTimes(1);
        orientation.turn('portrait-primary');
        await settled();
        expect(orientation.lock).toHaveBeenCalledTimes(2);

        const third = followPhoneOrientation(view(true, screen));
        await settled();
        expect(orientation.lock).toHaveBeenCalledTimes(3);
        third();
        expect(orientation.unlock).toHaveBeenCalledTimes(2);
    });

    it('no view at all: no exception', () => {
        expect(() => followPhoneOrientation(null)()).not.toThrow();
    });

    it('an orientation without lock nor events (old engines): one lift, no watch, its stop lifts and does not throw', async () => {
        const unlock = jest.fn((): void => undefined);
        const orientation = { unlock } as unknown as ScreenOrientation;
        let stop: (() => void) | undefined;

        expect(() => {
            stop = followPhoneOrientation(view(true, { orientation }));
        }).not.toThrow();
        await settled();
        expect(unlock).toHaveBeenCalledTimes(1);
        expect(() => stop?.()).not.toThrow();
        expect(unlock).toHaveBeenCalledTimes(2);
    });

    it('an orientation without unlock: nothing called, no watch', async () => {
        const orientation = new FakeScreenOrientation();
        const watch = jest.spyOn(orientation, 'addEventListener');
        Object.defineProperty(orientation, 'unlock', { value: undefined });

        expect(() =>
            followPhoneOrientation(view(true, { orientation }))()
        ).not.toThrow();
        await settled();
        expect(orientation.lock).not.toHaveBeenCalled();
        expect(watch).not.toHaveBeenCalled();
    });

    it('lying, a turn on an engine without a type: no exception, nothing asked', async () => {
        const orientation = new FakeScreenOrientation();
        const watch = jest.spyOn(orientation, 'addEventListener');
        Object.defineProperty(orientation, 'type', { value: undefined });

        const stop = followPhoneOrientation(view(true, { orientation }));
        await settled();
        const onTurn = watch.mock.calls[0]?.[1] as () => void;
        expect(typeof onTurn).toBe('function');

        expect(() => onTurn()).not.toThrow();
        await settled();
        expect(orientation.lock).toHaveBeenCalledTimes(1);
        expect(orientation.unlock).not.toHaveBeenCalled();
        stop();
    });

    it('standPhoneUp with no view, no screen, a screen nobody follows: an undo that does nothing, nothing asked', async () => {
        const orientation = new FakeScreenOrientation();

        (await standPhoneUp(null))();
        (await standPhoneUp(view(true, undefined)))();
        (await standPhoneUp(view(true, {})))();
        (await standPhoneUp(view(true, { orientation })))();

        expect(orientation.lock).not.toHaveBeenCalled();
        expect(orientation.unlock).not.toHaveBeenCalled();
    });

    it('standPhoneUp once the last holder left: nothing asked', async () => {
        const orientation = new FakeScreenOrientation();
        const screen = { orientation };
        const stop = followPhoneOrientation(view(true, screen));
        await settled();
        stop();

        (await standPhoneUp(view(true, screen)))();

        expect(orientation.lock).toHaveBeenCalledTimes(1);
        expect(orientation.lock).toHaveBeenCalledWith('landscape');
        expect(orientation.unlock).toHaveBeenCalledTimes(1);
    });

    it('standPhoneUp while held lying: upright, whatever the window it is asked from', async () => {
        const orientation = new FakeScreenOrientation();
        const screen = { orientation };
        const stop = followPhoneOrientation(view(true, screen));
        await settled();

        await standPhoneUp(view(false, screen));

        expect(orientation.lock).toHaveBeenCalledTimes(2);
        expect(orientation.lock).toHaveBeenLastCalledWith('portrait');
        stop();
    });
});
