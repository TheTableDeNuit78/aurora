import { type WritableSignal, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ControlsLiveLag } from './controls-live-lag';
import {
    DEFAULT_PLAYER_CAPABILITIES,
    createEmptyControlsState,
} from './player-controls-defaults';
import type {
    PlayerControlsCommands,
    PlayerControlsState,
    PlayerController,
} from './player-controls.model';

// Idea 10 (CHOISIES.md:43-47): the old player showed « ⏱ −1:23 · Revenir au
// direct » once live playback had fallen 6 s behind (`PlayerHost.tsx:2027-
// 2039`, `:3402-3414`). Here the delay is the wall-clock time since the
// channel started playing, minus the time its position advanced.
describe('ControlsLiveLag — how far live playback is behind (idea 10)', () => {
    let nowMs: number;
    let state: WritableSignal<PlayerControlsState>;
    let goToLive: jest.Mock | undefined;
    let lag: ControlsLiveLag;

    function setup(options: { withGoToLive?: boolean } = {}): void {
        nowMs = 1_000_000;
        state = signal({
            ...createEmptyControlsState(),
            status: 'loading',
            isLive: true,
        });
        goToLive = options.withGoToLive === false ? undefined : jest.fn();
        const commands = {
            togglePlay: jest.fn(),
            seekBy: jest.fn(),
            ...(goToLive ? { goToLive } : {}),
        } as unknown as PlayerControlsCommands;
        const controller = signal<PlayerController>({
            capabilities: signal(DEFAULT_PLAYER_CAPABILITIES),
            state,
            commands,
        });
        lag = TestBed.runInInjectionContext(
            () => new ControlsLiveLag(controller, () => nowMs)
        );
        TestBed.tick();
    }

    function update(patch: Partial<PlayerControlsState>): void {
        state.update((current) => ({ ...current, ...patch }));
        TestBed.tick();
    }

    /** The wall clock, and the 1 s tick the paused video relies on. */
    function wait(seconds: number, advancePosition = false): void {
        nowMs += seconds * 1000;
        jest.advanceTimersByTime(seconds * 1000);
        if (advancePosition) {
            update({ positionSeconds: state().positionSeconds + seconds });
        }
    }

    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
        TestBed.resetTestingModule();
        jest.useRealTimers();
    });

    it('counts nothing before the channel plays, nor while it plays on time', () => {
        setup();
        wait(30);
        expect(lag.seconds()).toBe(0);

        update({ status: 'playing', positionSeconds: 4 });
        wait(20, true);
        expect(lag.seconds()).toBe(0);
        expect(lag.text()).toBeNull();
    });

    it('turns a pause of 7 s into « 0:07 », and keeps counting while paused', () => {
        setup();
        update({ status: 'playing', positionSeconds: 10 });
        wait(5, true);
        update({ status: 'paused' });
        wait(5);
        expect(lag.seconds()).toBe(5);
        expect(lag.text()).toBeNull();

        wait(2);
        expect(lag.seconds()).toBe(7);
        expect(lag.text()).toBe('0:07');

        wait(76);
        expect(lag.text()).toBe('1:23');
    });

    it('keeps the delay once playback resumes behind the broadcast', () => {
        setup();
        update({ status: 'playing', positionSeconds: 0 });
        update({ status: 'paused' });
        wait(12);
        update({ status: 'playing' });
        wait(30, true);
        expect(lag.seconds()).toBe(12);
    });

    it('counts a stall too: the broadcast went on without the picture', () => {
        setup();
        update({ status: 'playing', positionSeconds: 0 });
        update({ status: 'loading' });
        wait(8);
        expect(lag.text()).toBe('0:08');
    });

    it('jumps ahead by the delay, then counts again from the next frame', () => {
        setup();
        update({ status: 'playing', positionSeconds: 0 });
        update({ status: 'paused' });
        wait(9);

        lag.goToLive();
        expect(goToLive).toHaveBeenCalledWith(9);
        expect(lag.seconds()).toBe(0);
        expect(lag.text()).toBeNull();

        update({ status: 'playing', positionSeconds: 9 });
        wait(10, true);
        expect(lag.seconds()).toBe(0);
    });

    it('takes a jump forward or a faster speed as the delay caught up', () => {
        setup();
        update({ status: 'playing', positionSeconds: 0 });
        update({ status: 'paused' });
        wait(20);
        update({ status: 'playing' });
        // 1.5× for 50 s caught up the 20 s, and 5 s more than the delay:
        // counting starts again from there, not 5 s in credit.
        wait(50);
        update({ positionSeconds: 75 });
        expect(lag.seconds()).toBe(0);

        update({ status: 'paused' });
        wait(7);
        expect(lag.text()).toBe('0:07');
    });

    it('starts again on a reloaded source, whose position restarts at 0', () => {
        setup();
        update({ status: 'playing', positionSeconds: 120 });
        update({ status: 'paused' });
        wait(15);
        expect(lag.text()).toBe('0:15');

        update({ status: 'loading', positionSeconds: 0 });
        expect(lag.seconds()).toBe(0);
        wait(4);
        update({ status: 'playing', positionSeconds: 0.2 });
        wait(10, true);
        expect(lag.seconds()).toBe(0);
    });

    // Idea 43: a place behind the anchor too, but one asked for.
    it('follows a jump inside what the player holds, which is no reloaded source', () => {
        const goTo = (positionSeconds: number) => {
            lag.jump(() =>
                state.update((current) => ({ ...current, positionSeconds }))
            );
            TestBed.tick();
        };
        setup();
        update({ status: 'playing', positionSeconds: 120 });
        wait(20, true);

        goTo(90);
        expect(lag.seconds()).toBe(50);
        expect(lag.text()).toBe('0:50');
        wait(10, true);
        expect(lag.seconds()).toBe(50);

        goTo(130);
        expect(lag.seconds()).toBe(20);

        update({ positionSeconds: 0 });
        expect(lag.seconds()).toBe(0);
    });

    it('counts nothing for a film, an error or an ended stream', () => {
        setup();
        update({ status: 'playing', positionSeconds: 0 });
        update({ status: 'paused' });
        wait(10);
        update({ isLive: false });
        expect(lag.seconds()).toBe(0);

        update({ isLive: true, status: 'playing' });
        update({ status: 'error' });
        wait(10);
        expect(lag.seconds()).toBe(0);
    });

    it('offers no button to an engine that cannot jump to live', () => {
        setup({ withGoToLive: false });
        update({ status: 'playing', positionSeconds: 0 });
        update({ status: 'paused' });
        wait(30);
        expect(lag.seconds()).toBe(30);
        expect(lag.text()).toBeNull();
        expect(() => lag.goToLive()).not.toThrow();
    });

    it('ticks every second while paused, when the video emits nothing', () => {
        setup();
        update({ status: 'playing', positionSeconds: 0 });
        update({ status: 'paused' });
        const seen: Array<string | null> = [];
        for (let second = 0; second < 8; second += 1) {
            wait(1);
            seen.push(lag.text());
        }
        expect(seen).toEqual([
            null,
            null,
            null,
            null,
            null,
            '0:06',
            '0:07',
            '0:08',
        ]);
    });

    it('stops ticking once nothing is counted', () => {
        setup();
        update({ status: 'playing', positionSeconds: 0 });
        expect(jest.getTimerCount()).toBe(1);
        update({ isLive: false });
        expect(jest.getTimerCount()).toBe(0);
    });
});
