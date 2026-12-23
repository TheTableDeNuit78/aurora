import {
    EnvironmentInjector,
    createEnvironmentInjector,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ControlsEndTime, endTimeOf, formatEndTime } from './controls-end-time';

/** 23 nov. 2026, 21:00:00, local time. */
const NINE_PM = new Date(2026, 10, 23, 21, 0, 0).getTime();

describe('formatEndTime — « fini à » (idea 25)', () => {
    it('adds what is left to the clock, at the chosen speed', () => {
        expect(formatEndTime(NINE_PM, 600, 1, 'fr')).toBe('21:10');
        expect(formatEndTime(NINE_PM, 600, 2, 'fr')).toBe('21:05');
        expect(formatEndTime(NINE_PM, 600, 0.5, 'fr')).toBe('21:20');
    });

    it('treats a missing or broken speed as normal speed', () => {
        expect(formatEndTime(NINE_PM, 600, 0, 'fr')).toBe('21:10');
        expect(formatEndTime(NINE_PM, 600, Number.NaN, 'fr')).toBe('21:10');
    });

    it('speaks the language of the app', () => {
        expect(formatEndTime(NINE_PM, 600, 1, 'en')).toMatch(/^09:10\sPM$/u);
    });

    it('falls back to the 24-hour clock for an unknown language', () => {
        expect(formatEndTime(NINE_PM, 600, 1, 'not a language!')).toBe('21:10');
    });
});

describe('ControlsEndTime', () => {
    const injectors: EnvironmentInjector[] = [];

    beforeEach(() => jest.useFakeTimers({ now: NINE_PM }));

    afterEach(() => {
        for (const injector of injectors.splice(0)) {
            injector.destroy();
        }
        jest.useRealTimers();
    });

    function endTime(remaining: number | null = 600, speed = 1) {
        const remainingSeconds = signal<number | null>(remaining);
        const rate = signal(speed);
        const shown = signal(true);
        const injector = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
        injectors.push(injector);
        const clock = injector.runInContext(
            () =>
                new ControlsEndTime({
                    remainingSeconds,
                    speed: rate,
                    locale: () => 'fr',
                    shown,
                })
        );
        TestBed.tick();
        return { clock, remainingSeconds, rate, shown, injector };
    }

    it('moves on while paused: the clock runs, the film waits', () => {
        const { clock } = endTime(600);
        expect(clock.text()).toBe('21:10');
        jest.advanceTimersByTime(59_000);
        expect(clock.text()).toBe('21:10');
        jest.advanceTimersByTime(1_000);
        expect(clock.text()).toBe('21:11');
    });

    it('reads the time afresh as the film plays, so the minute never flickers', () => {
        // Ends at 21:10:00.2; half a second of playback before the next tick.
        const { clock, remainingSeconds } = endTime(600.2);
        expect(clock.text()).toBe('21:10');
        jest.setSystemTime(NINE_PM + 500);
        remainingSeconds.set(599.7);
        expect(clock.text()).toBe('21:10');
    });

    it('follows the speed at once', () => {
        const { clock, rate } = endTime(600);
        rate.set(2);
        expect(clock.text()).toBe('21:05');
    });

    it('says nothing, and stops its clock, without a known duration', () => {
        const { clock, remainingSeconds } = endTime(null);
        expect(clock.text()).toBeNull();
        expect(jest.getTimerCount()).toBe(0);

        remainingSeconds.set(120);
        TestBed.tick();
        expect(clock.text()).toBe('21:02');
        expect(jest.getTimerCount()).toBe(1);

        remainingSeconds.set(null);
        TestBed.tick();
        expect(jest.getTimerCount()).toBe(0);
    });

    // 4.49: nobody reads it then, and each beat costs a phone some battery.
    it('stops its clock while the buttons are hidden', () => {
        const { clock, shown } = endTime(600);
        shown.set(false);
        TestBed.tick();
        expect(jest.getTimerCount()).toBe(0);

        shown.set(true);
        TestBed.tick();
        expect(jest.getTimerCount()).toBe(1);
        jest.advanceTimersByTime(60_000);
        expect(clock.text()).toBe('21:11');
    });

    it('stops its clock with the player', () => {
        const { injector } = endTime(600);
        expect(jest.getTimerCount()).toBe(1);
        injector.destroy();
        injectors.splice(injectors.indexOf(injector), 1);
        expect(jest.getTimerCount()).toBe(0);
    });
});

describe('endTimeOf', () => {
    function controls({
        value = 900,
        duration = 1500,
        isLive = false,
        canSeek = true,
        seek = true,
        playbackSpeed = 1.5,
        visible = true,
    } = {}) {
        return endTimeOf(
            {
                timeline: {
                    value: signal(value),
                    duration: signal(duration),
                },
                state: signal({ isLive, canSeek, playbackSpeed }),
                capabilities: signal({ seek }),
                controlsAreVisible: signal(visible),
            },
            () => 'en'
        );
    }

    it('gives the time left and the speed of a seekable playback', () => {
        const deps = controls();
        expect(deps.remainingSeconds()).toBe(600);
        expect(deps.speed()).toBe(1.5);
        expect(deps.locale()).toBe('en');
        expect(deps.shown()).toBe(true);
        expect(controls({ visible: false }).shown()).toBe(false);
    });

    it('gives nothing where the time left is not shown', () => {
        expect(controls({ isLive: true }).remainingSeconds()).toBeNull();
        expect(controls({ canSeek: false }).remainingSeconds()).toBeNull();
        expect(controls({ seek: false }).remainingSeconds()).toBeNull();
        expect(controls({ duration: 0 }).remainingSeconds()).toBeNull();
        expect(controls({ value: 1500 }).remainingSeconds()).toBeNull();
    });
});
