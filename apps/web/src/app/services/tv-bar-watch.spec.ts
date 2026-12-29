import {
    createEnvironmentInjector,
    EnvironmentInjector,
    runInInjectionContext,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TvBarGate } from '@iptvnator/services';
import {
    CONNECTION_KEY,
    prepareSourceConnection,
} from '@iptvnator/services/source-sync/connection';
import type { CastPlaybackStatus } from '@iptvnator/shared/interfaces';
import { startTvBarWatch, TV_ALREADY_PLAYING_ASK_MS } from './tv-bar-watch';

/** This page joined to a PC, as a phone that scanned its code, or to none. */
async function joinedToPc(joined: boolean): Promise<void> {
    if (joined)
        localStorage.setItem(
            CONNECTION_KEY,
            JSON.stringify({
                apiUrl: 'http://192.0.2.1:3000/api',
                instanceId: 'pc-1',
            })
        );
    else localStorage.removeItem(CONNECTION_KEY);
    await prepareSourceConnection();
}

const tv = (state: CastPlaybackStatus['state']) =>
    ({ state, deviceName: 'Salon' }) as CastPlaybackStatus;

describe("startTvBarWatch: the TV's bar comes only when the TV plays", () => {
    const host = window as { electron?: unknown };
    const idleHost = globalThis as {
        requestIdleCallback?: unknown;
        cancelIdleCallback?: unknown;
    };
    const before = host.electron;
    const beforeIdle = idleHost.requestIdleCallback;
    const beforeCancel = idleHost.cancelIdleCallback;
    let page: EnvironmentInjector;
    let gate: TvBarGate;
    let castState: jest.Mock;
    let unsubscribe: jest.Mock;
    let tell: (status: CastPlaybackStatus) => void;

    const start = () => runInInjectionContext(page, startTvBarWatch);

    beforeEach(() => {
        jest.useFakeTimers();
        castState = jest.fn().mockResolvedValue(null);
        unsubscribe = jest.fn();
        host.electron = {
            castState,
            onCastStatus: jest.fn((listener) => {
                tell = listener;
                return unsubscribe;
            }),
        };
        gate = TestBed.inject(TvBarGate);
        page = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
    });

    afterEach(async () => {
        jest.useRealTimers();
        host.electron = before;
        idleHost.requestIdleCallback = beforeIdle;
        idleHost.cancelIdleCallback = beforeCancel;
        await joinedToPc(false);
    });

    it('an app just started asks nothing in its launch, then once, and never brings the bar', async () => {
        start();

        await jest.advanceTimersByTimeAsync(TV_ALREADY_PLAYING_ASK_MS - 1);
        expect(castState).not.toHaveBeenCalled();

        await jest.advanceTimersByTimeAsync(60_000);
        expect(castState).toHaveBeenCalledTimes(1);
        expect(gate.asked()).toBe(false);
    });

    it('a page opened again while the TV plays gets its bar back', async () => {
        castState.mockResolvedValue(tv('paused'));
        start();

        await jest.advanceTimersByTimeAsync(TV_ALREADY_PLAYING_ASK_MS);

        expect(gate.asked()).toBe(true);
    });

    it('a film the phone sends through the PC brings the bar at once; a TV that stopped does not', () => {
        start();

        tell(tv('stopped'));
        expect(gate.asked()).toBe(false);

        tell(tv('connecting'));
        expect(gate.asked()).toBe(true);
    });

    it('a PC that cannot answer brings nothing and throws nothing', async () => {
        castState.mockRejectedValue(new Error('gone'));
        start();

        await jest.advanceTimersByTimeAsync(TV_ALREADY_PLAYING_ASK_MS);

        expect(gate.asked()).toBe(false);
    });

    it('the app closed: nothing is asked any more, nothing listens', async () => {
        start();
        page.destroy();

        await jest.advanceTimersByTimeAsync(TV_ALREADY_PLAYING_ASK_MS);

        expect(castState).not.toHaveBeenCalled();
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    describe('in a browser', () => {
        beforeEach(() => {
            host.electron = undefined;
        });

        it('the phone joined to the PC gets the bar once idle, as before', async () => {
            await joinedToPc(true);
            let idle: () => void = () => undefined;
            idleHost.requestIdleCallback = (run: () => void) => {
                idle = run;
                return 7;
            };
            const cancel = jest.fn();
            idleHost.cancelIdleCallback = cancel;
            start();
            expect(gate.asked()).toBe(false);

            idle();
            expect(gate.asked()).toBe(true);

            page.destroy();
            expect(cancel).toHaveBeenCalledWith(7);
        });

        it('Safari, with no idle time to wait for: on the next turn', async () => {
            await joinedToPc(true);
            delete idleHost.requestIdleCallback;
            start();
            expect(gate.asked()).toBe(false);

            jest.advanceTimersByTime(0);

            expect(gate.asked()).toBe(true);
        });

        it('a page joined to nothing never gets it', async () => {
            await joinedToPc(false);
            start();

            jest.advanceTimersByTime(60_000);

            expect(gate.asked()).toBe(false);
        });
    });
});
