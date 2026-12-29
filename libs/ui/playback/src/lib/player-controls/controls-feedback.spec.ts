import { ControlsFeedback } from './controls-feedback';

describe('ControlsFeedback', () => {
    beforeEach(() => {
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('flashes feedback and clears the previous timeout when replaced', () => {
        const feedback = new ControlsFeedback();

        feedback.flash('volume_up', '60%', 700);
        expect(feedback.current()).toEqual({
            icon: 'volume_up',
            label: '60%',
            key: 1,
            again: false,
        });

        jest.advanceTimersByTime(500);
        feedback.flash('volume_down', '55%', 700);
        expect(feedback.current()).toEqual({
            icon: 'volume_down',
            label: '55%',
            key: 2,
            again: true,
        });

        jest.advanceTimersByTime(699);
        expect(feedback.current()?.label).toBe('55%');
        jest.advanceTimersByTime(1);
        expect(feedback.current()).toBeNull();

        feedback.flash('volume_up', '60%', 700);
        expect(feedback.current()).toMatchObject({ key: 3, again: false });
    });

    it('disposes pending feedback timers', () => {
        const feedback = new ControlsFeedback();

        feedback.flash('volume_off', 'Muted', 700);
        feedback.dispose();
        jest.advanceTimersByTime(700);

        expect(feedback.current()?.label).toBe('Muted');
    });

    // Idea 180: the time a sliding finger aims at.
    it('stays while held, changing in place, then fades like any other; cleared, it goes at once', () => {
        const feedback = new ControlsFeedback();

        feedback.flash('volume_up', '60%');
        jest.advanceTimersByTime(500);
        feedback.hold({ label: '1:00', detail: '+0:10' });
        jest.advanceTimersByTime(5000);
        feedback.hold({ label: '1:05', detail: '+0:15' });
        expect(feedback.current()).toEqual({
            label: '1:05',
            detail: '+0:15',
            key: 2,
            again: true,
            held: true,
        });

        feedback.letGo();
        feedback.clear();
        jest.advanceTimersByTime(699);
        expect(feedback.current()).toMatchObject({ key: 2, held: false });
        jest.advanceTimersByTime(1);
        expect(feedback.current()).toBeNull();

        feedback.hold({ label: '2:00' });
        expect(feedback.current()?.key).toBe(3);
        feedback.clear();
        expect(feedback.current()).toBeNull();
        feedback.letGo();
        expect(feedback.current()).toBeNull();
    });

    // C125 (Hugo, 24 Nov 2026 at 18:32: « si on peut totalement la
    // supprimer »): the player records nothing, so no feedback flashes for it.
    it('has no recording feedback left', () => {
        const feedback = new ControlsFeedback();

        expect('flashRecordingState' in feedback).toBe(false);
        expect('flashRecordingTransition' in feedback).toBe(false);
    });
});
