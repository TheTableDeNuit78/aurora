import { APP_AWAY_SETTLE_MS, AppAway } from './app-away';

describe('AppAway (4b-1 b: Aurora reduced, or another window in front)', () => {
    let focused: boolean;
    let visibility: DocumentVisibilityState;
    let changes: boolean[];
    let away: AppAway | null;

    beforeEach(() => {
        jest.useFakeTimers();
        focused = true;
        visibility = 'visible';
        changes = [];
        away = null;
        jest.spyOn(document, 'hasFocus').mockImplementation(() => focused);
        jest.spyOn(document, 'visibilityState', 'get').mockImplementation(
            () => visibility
        );
    });

    afterEach(() => {
        away?.destroy();
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    const start = () => {
        away = new AppAway(document, (value) => changes.push(value));
        return away;
    };

    it('stays in front while the window keeps the focus', () => {
        start();
        jest.advanceTimersByTime(APP_AWAY_SETTLE_MS * 4);
        expect(changes).toEqual([]);
        expect(away?.away).toBe(false);
    });

    it('is away once another window has held the focus a moment', () => {
        start();
        focused = false;
        window.dispatchEvent(new Event('blur'));
        jest.advanceTimersByTime(APP_AWAY_SETTLE_MS - 1);
        expect(changes).toEqual([]);
        jest.advanceTimersByTime(1);
        expect(changes).toEqual([true]);
        expect(away?.away).toBe(true);

        // Back in front: at once.
        focused = true;
        window.dispatchEvent(new Event('focus'));
        expect(changes).toEqual([true, false]);
    });

    it('is away at once when reduced (hidden)', () => {
        start();
        focused = false;
        visibility = 'hidden';
        document.dispatchEvent(new Event('visibilitychange'));
        expect(changes).toEqual([true]);
        // Shown again, focused: back.
        visibility = 'visible';
        focused = true;
        document.dispatchEvent(new Event('visibilitychange'));
        expect(changes).toEqual([true, false]);
    });

    it('takes neither a bounce nor a focus inside one of its frames for an absence', () => {
        start();
        // A bounce: lost, then back before the moment is over.
        focused = false;
        window.dispatchEvent(new Event('blur'));
        jest.advanceTimersByTime(APP_AWAY_SETTLE_MS / 2);
        focused = true;
        window.dispatchEvent(new Event('focus'));
        jest.advanceTimersByTime(APP_AWAY_SETTLE_MS * 2);
        // A frame of the page took the focus: the document still has it.
        window.dispatchEvent(new Event('blur'));
        jest.advanceTimersByTime(APP_AWAY_SETTLE_MS * 2);
        expect(changes).toEqual([]);
    });

    it('is away from the start when the window is already behind', () => {
        focused = false;
        start();
        expect(changes).toEqual([]);
        jest.advanceTimersByTime(APP_AWAY_SETTLE_MS);
        expect(changes).toEqual([true]);
    });

    it('hears nothing more once destroyed', () => {
        start().destroy();
        focused = false;
        window.dispatchEvent(new Event('blur'));
        visibility = 'hidden';
        document.dispatchEvent(new Event('visibilitychange'));
        jest.advanceTimersByTime(APP_AWAY_SETTLE_MS * 2);
        expect(changes).toEqual([]);
        away = null;
    });
});
