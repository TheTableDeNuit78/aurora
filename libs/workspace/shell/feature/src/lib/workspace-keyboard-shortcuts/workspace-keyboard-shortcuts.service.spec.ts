import { TestBed } from '@angular/core/testing';
import { WorkspaceBackGesturesService } from '../workspace-back-gestures/workspace-back-gestures.service';
import { WorkspaceKeyboardShortcutsService } from './workspace-keyboard-shortcuts.service';
import {
    provideStartupIntro,
    WorkspaceModalCoverService,
    WorkspaceShellContextDrawerService,
} from '@iptvnator/workspace/shell/util';

describe('WorkspaceKeyboardShortcutsService', () => {
    let backGestures: { goBack: jest.Mock };
    let service: WorkspaceKeyboardShortcutsService;

    beforeEach(() => {
        backGestures = {
            goBack: jest.fn(() => 'back'),
        };

        TestBed.configureTestingModule({
            providers: [
                WorkspaceKeyboardShortcutsService,
                {
                    provide: WorkspaceBackGesturesService,
                    useValue: backGestures,
                },
            ],
        });

        service = TestBed.inject(WorkspaceKeyboardShortcutsService);
    });

    afterEach(() => {
        Object.defineProperty(navigator, 'userAgentData', {
            configurable: true,
            value: undefined,
        });
        TestBed.resetTestingModule();
    });

    // The keyboard list « ? » opened left the app (Hugo, 18 Dec 2026 at
    // 23:19; 3R-ENLEVER-RACCOURCIS-ET-TOUCHES-F4).
    it.each<[string, KeyboardEventInit]>([
        ['?', { key: '?' }],
        ['Shift+/', { key: '/', shiftKey: true }],
    ])('leaves %s to the page: it opens nothing any more', (_name, init) => {
        const pageListener = jest.fn();
        document.body.addEventListener('keydown', pageListener);

        const event = new KeyboardEvent('keydown', {
            bubbles: true,
            cancelable: true,
            ...init,
        });
        document.body.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(false);
        expect(pageListener).toHaveBeenCalledTimes(1);
        document.body.removeEventListener('keydown', pageListener);
    });

    describe('Back chord', () => {
        function setPlatform(platform: string): void {
            Object.defineProperty(navigator, 'userAgentData', {
                configurable: true,
                value: { platform },
            });
        }

        function press(
            init: KeyboardEventInit,
            target: EventTarget = document.body
        ): KeyboardEvent {
            const event = new KeyboardEvent('keydown', {
                bubbles: true,
                cancelable: true,
                ...init,
            });
            target.dispatchEvent(event);
            return event;
        }

        it('runs Back for Alt+ArrowLeft outside macOS and keeps the chord from the page and the browser', () => {
            setPlatform('Windows');
            const pageListener = jest.fn();
            document.body.addEventListener('keydown', pageListener);

            const event = press({ key: 'ArrowLeft', altKey: true });

            expect(backGestures.goBack).toHaveBeenCalledWith('keyboard');
            expect(event.defaultPrevented).toBe(true);
            // A focused carousel or player must not also read the arrow.
            expect(pageListener).not.toHaveBeenCalled();
            document.body.removeEventListener('keydown', pageListener);
        });

        it('runs Back for Cmd+[ on macOS only', () => {
            setPlatform('macOS');

            press({ key: 'ArrowLeft', altKey: true });
            expect(backGestures.goBack).not.toHaveBeenCalled();

            const event = press({
                key: '[',
                code: 'BracketLeft',
                metaKey: true,
            });
            expect(backGestures.goBack).toHaveBeenCalledWith('keyboard');
            expect(event.defaultPrevented).toBe(true);
        });

        it('swallows the chord without stopping it while something sits above the page', () => {
            setPlatform('Linux');
            backGestures.goBack.mockReturnValue('blocked');
            const dialogListener = jest.fn();
            document.body.addEventListener('keydown', dialogListener);

            const event = press({ key: 'ArrowLeft', altKey: true });

            expect(event.defaultPrevented).toBe(true);
            expect(dialogListener).toHaveBeenCalledTimes(1);
            document.body.removeEventListener('keydown', dialogListener);
        });

        it('leaves the chord to the page and the browser where there is no Back', () => {
            setPlatform('Linux');
            backGestures.goBack.mockReturnValue('none');
            const pageListener = jest.fn();
            document.body.addEventListener('keydown', pageListener);

            const event = press({ key: 'ArrowLeft', altKey: true });

            expect(backGestures.goBack).toHaveBeenCalledTimes(1);
            expect(event.defaultPrevented).toBe(false);
            expect(pageListener).toHaveBeenCalledTimes(1);
            document.body.removeEventListener('keydown', pageListener);
        });

        it('ignores the chord while typing', () => {
            setPlatform('Windows');
            const input = document.createElement('input');
            document.body.appendChild(input);

            const event = press({ key: 'ArrowLeft', altKey: true }, input);

            expect(backGestures.goBack).not.toHaveBeenCalled();
            expect(event.defaultPrevented).toBe(false);
            input.remove();
        });

        it('runs Back once for a held chord and swallows its repeats until keyup', () => {
            setPlatform('Windows');
            const repeat = () =>
                press({ key: 'ArrowLeft', altKey: true, repeat: true });
            const pageListener = jest.fn();
            document.body.addEventListener('keydown', pageListener);

            press({ key: 'ArrowLeft', altKey: true });
            // Back reached the first in-app page: there is no Back left, but
            // the browser must still not take a step of its own.
            backGestures.goBack.mockReturnValue('none');
            const repeats = [repeat(), repeat()];

            expect(backGestures.goBack).toHaveBeenCalledTimes(1);
            expect(repeats.map((event) => event.defaultPrevented)).toEqual([
                true,
                true,
            ]);
            expect(pageListener).not.toHaveBeenCalled();

            document.dispatchEvent(
                new KeyboardEvent('keyup', { key: 'ArrowLeft', bubbles: true })
            );
            expect(repeat().defaultPrevented).toBe(false);
            document.body.removeEventListener('keydown', pageListener);
        });

        it('leaves the repeats of a chord that had no Back to the browser', () => {
            setPlatform('Windows');
            backGestures.goBack.mockReturnValue('none');

            press({ key: 'ArrowLeft', altKey: true });
            backGestures.goBack.mockReturnValue('back');
            const repeat = press({
                key: 'ArrowLeft',
                altKey: true,
                repeat: true,
            });

            expect(backGestures.goBack).toHaveBeenCalledTimes(1);
            expect(repeat.defaultPrevented).toBe(false);
        });

        it('keeps a blocked chord blocked while it is held', () => {
            setPlatform('Windows');
            backGestures.goBack.mockReturnValue('blocked');
            const dialogListener = jest.fn();
            document.body.addEventListener('keydown', dialogListener);

            press({ key: 'ArrowLeft', altKey: true });
            const repeat = press({
                key: 'ArrowLeft',
                altKey: true,
                repeat: true,
            });

            expect(backGestures.goBack).toHaveBeenCalledTimes(1);
            expect(repeat.defaultPrevented).toBe(true);
            expect(dialogListener).toHaveBeenCalledTimes(2);
            document.body.removeEventListener('keydown', dialogListener);
        });

        it('ignores other arrows, modifiers and a chord another handler consumed', () => {
            setPlatform('Windows');

            press({ key: 'ArrowLeft' });
            press({ key: 'ArrowRight', altKey: true });
            press({ key: 'ArrowLeft', altKey: true, ctrlKey: true });
            const consumed = new KeyboardEvent('keydown', {
                key: 'ArrowLeft',
                altKey: true,
                bubbles: true,
                cancelable: true,
            });
            consumed.preventDefault();
            document.body.dispatchEvent(consumed);

            expect(backGestures.goBack).not.toHaveBeenCalled();
        });
    });

    describe('F11 window fullscreen toggle', () => {
        const testWindow = window as unknown as {
            electron?: Record<string, unknown>;
        };
        let toggleFullScreenWindow: jest.Mock;

        function pressF11(
            init: KeyboardEventInit = {},
            target: EventTarget = document
        ): KeyboardEvent {
            const event = new KeyboardEvent('keydown', {
                key: 'F11',
                bubbles: true,
                cancelable: true,
                ...init,
            });
            target.dispatchEvent(event);
            return event;
        }

        function setHtmlFullscreenElement(element: Element | null): void {
            Object.defineProperty(document, 'fullscreenElement', {
                configurable: true,
                value: element,
            });
        }

        beforeEach(() => {
            toggleFullScreenWindow = jest.fn().mockResolvedValue({
                isMaximized: false,
                isFullScreen: true,
            });
            testWindow.electron = { toggleFullScreenWindow };
            setHtmlFullscreenElement(null);
        });

        afterEach(() => {
            delete testWindow.electron;
            setHtmlFullscreenElement(null);
        });

        it('toggles window fullscreen through the bridge and swallows the key', () => {
            const event = pressF11();

            expect(toggleFullScreenWindow).toHaveBeenCalledTimes(1);
            expect(event.defaultPrevented).toBe(true);
        });

        it('works while typing in an input — it is the exit from a fullscreen launch', () => {
            const input = document.createElement('input');
            document.body.appendChild(input);

            pressF11({}, input);

            expect(toggleFullScreenWindow).toHaveBeenCalledTimes(1);
            input.remove();
        });

        it('leaves the key alone while the player owns HTML fullscreen', () => {
            setHtmlFullscreenElement(document.createElement('div'));

            const event = pressF11();

            expect(toggleFullScreenWindow).not.toHaveBeenCalled();
            expect(event.defaultPrevented).toBe(false);
        });

        it('ignores modified and auto-repeated F11 presses', () => {
            pressF11({ ctrlKey: true });
            pressF11({ metaKey: true });
            pressF11({ altKey: true });
            pressF11({ shiftKey: true });
            pressF11({ repeat: true });

            expect(toggleFullScreenWindow).not.toHaveBeenCalled();
        });

        it('leaves F11 to the browser without a bridge', () => {
            delete testWindow.electron;

            const event = pressF11();

            expect(event.defaultPrevented).toBe(false);
        });
    });

    // C60 (Hugo, 18 Nov 2026 at 12:55: « F5 pour rafraîchir la page, mais
    // pas l'intro »): IPTVnator's Windows app had no Reload, F5 did nothing.
    describe('F5 reload', () => {
        const testWindow = window as unknown as {
            electron?: Record<string, unknown>;
        };
        let reloadPage: jest.Mock;

        function pressF5(
            init: KeyboardEventInit = {},
            target: EventTarget = document
        ): KeyboardEvent {
            const event = new KeyboardEvent('keydown', {
                key: 'F5',
                bubbles: true,
                cancelable: true,
                ...init,
            });
            target.dispatchEvent(event);
            return event;
        }

        beforeEach(() => {
            testWindow.electron = {};
            reloadPage = jest.fn();
            service.reloadPage = reloadPage;
        });

        afterEach(() => {
            delete testWindow.electron;
        });

        it('reloads the page in the desktop app and swallows the key', () => {
            const event = pressF5();

            expect(reloadPage).toHaveBeenCalledTimes(1);
            expect(event.defaultPrevented).toBe(true);
        });

        it('reloads from a text field too, as browsers do', () => {
            const input = document.createElement('input');
            document.body.appendChild(input);

            pressF5({}, input);

            expect(reloadPage).toHaveBeenCalledTimes(1);
            input.remove();
        });

        it('ignores modified, repeated and already handled presses', () => {
            pressF5({ ctrlKey: true });
            pressF5({ metaKey: true });
            pressF5({ altKey: true });
            pressF5({ shiftKey: true });
            pressF5({ repeat: true });
            const handled = new KeyboardEvent('keydown', {
                key: 'F5',
                cancelable: true,
            });
            handled.preventDefault();
            document.dispatchEvent(handled);

            expect(reloadPage).not.toHaveBeenCalled();
        });

        it('leaves F5 to the browser without a bridge', () => {
            delete testWindow.electron;

            const event = pressF5();

            expect(reloadPage).not.toHaveBeenCalled();
            expect(event.defaultPrevented).toBe(false);
        });

        it('cuts nothing short while the startup intro plays', async () => {
            TestBed.resetTestingModule();
            let introGone!: () => void;
            TestBed.configureTestingModule({
                providers: [
                    WorkspaceKeyboardShortcutsService,
                    {
                        provide: WorkspaceBackGesturesService,
                        useValue: backGestures,
                    },
                    provideStartupIntro(
                        new Promise<void>((resolve) => (introGone = resolve))
                    ),
                ],
            });
            const duringIntro = TestBed.inject(
                WorkspaceKeyboardShortcutsService
            );
            const reloadDuringIntro = jest.fn();
            duringIntro.reloadPage = reloadDuringIntro;

            expect(pressF5().defaultPrevented).toBe(true);
            expect(reloadDuringIntro).not.toHaveBeenCalled();

            introGone();
            await Promise.resolve();
            pressF5();
            expect(reloadDuringIntro).toHaveBeenCalledTimes(1);
        });

        // Choice C195 b (Hugo's yes on 29 Nov 2026 at 15:40;
        // 3B-CHARGEMENT-C194C): under the loading screen F5 does nothing, as
        // under the intro — a reload there cut the loading.
        it('does nothing on F5 while the loading screen holds the page, and reloads once it is gone', () => {
            const release = TestBed.inject(WorkspaceModalCoverService).hold();

            expect(pressF5().defaultPrevented).toBe(true);
            expect(reloadPage).not.toHaveBeenCalled();

            release();
            expect(pressF5().defaultPrevented).toBe(true);
            expect(reloadPage).toHaveBeenCalledTimes(1);
        });

        it('still reloads with only the phone drawer open (it does not hold the page)', () => {
            TestBed.inject(WorkspaceShellContextDrawerService).open();

            expect(pressF5().defaultPrevented).toBe(true);
            expect(reloadPage).toHaveBeenCalledTimes(1);
        });
    });

    // The app's zoom left (3R-ENLEVER-ZOOM-APP-F4): the chords are nobody's.
    it.each(['=', '+', '-', '_', '0'])(
        'leaves Ctrl and Cmd with %s alone',
        (key) => {
            const testWindow = window as unknown as {
                electron?: Record<string, unknown>;
            };
            const bridge = { adjustZoomLevel: jest.fn(), platform: 'win32' };
            testWindow.electron = bridge;
            try {
                for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
                    const event = new KeyboardEvent('keydown', {
                        key,
                        bubbles: true,
                        cancelable: true,
                        ...modifier,
                    });
                    document.dispatchEvent(event);
                    expect(event.defaultPrevented).toBe(false);
                }
                expect(bridge.adjustZoomLevel).not.toHaveBeenCalled();
            } finally {
                delete testWindow.electron;
            }
        }
    );
});
