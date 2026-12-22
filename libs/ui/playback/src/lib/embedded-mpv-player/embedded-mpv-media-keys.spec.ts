import {
    EnvironmentInjector,
    createEnvironmentInjector,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type {
    EmbeddedMpvSessionStatus,
    SystemMediaKey,
} from '@iptvnator/shared/interfaces';
import { ControlsMediaKeys } from '../player-controls/controls-media-keys';
import { EmbeddedMpvMediaKeys } from './embedded-mpv-media-keys';

// Idea 38, part B (CHOISIES.md:177-180): the old player took ⏯ ⏭ ⏮ from the
// system while mpv played (`media-keys.ts`). The embedded mpv draws outside
// the page, so its keys come through the desktop, not the media session.

class FakeBridge {
    readonly holds: boolean[] = [];
    listener: ((key: SystemMediaKey) => void) | null = null;
    subscriptions = 0;

    readonly holdMediaKeys = (held: boolean): Promise<void> => {
        this.holds.push(held);
        return Promise.resolve();
    };

    readonly onMediaKey = (callback: (key: SystemMediaKey) => void) => {
        this.listener = callback;
        this.subscriptions++;
        return () => {
            if (this.listener === callback) {
                this.listener = null;
            }
        };
    };
}

describe('EmbeddedMpvMediaKeys — ⏯ ⏭ ⏮ for the embedded mpv (idea 38, part B)', () => {
    const injectors: EnvironmentInjector[] = [];

    afterEach(() => {
        for (const injector of injectors.splice(0)) {
            try {
                injector.destroy();
            } catch {
                // Already closed by the test.
            }
        }
        jest.restoreAllMocks();
    });

    function player(
        bridge: FakeBridge | undefined,
        start: EmbeddedMpvSessionStatus | null = null
    ) {
        const status = signal<EmbeddedMpvSessionStatus | null>(start);
        const injector = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
        injectors.push(injector);
        const keys = injector.runInContext(
            () => new EmbeddedMpvMediaKeys(status, () => bridge)
        );
        TestBed.tick();
        return { status, keys, injector };
    }

    it('takes the keys while a session loads, plays or pauses, once, and gives them back when it ends', () => {
        const bridge = new FakeBridge();
        const { status, keys } = player(bridge);
        expect(bridge.holds).toEqual([]);

        status.set('loading');
        TestBed.tick();
        status.set('playing');
        TestBed.tick();
        status.set('paused');
        TestBed.tick();
        expect(keys.holding()).toBe(true);
        expect(bridge.holds).toEqual([true]);
        expect(bridge.subscriptions).toBe(1);

        status.set('ended');
        TestBed.tick();
        expect(keys.holding()).toBe(false);
        expect(bridge.holds).toEqual([true, false]);
        expect(bridge.listener).toBeNull();
    });

    it('never holds them for a session that failed or sits idle', () => {
        const bridge = new FakeBridge();
        const { status } = player(bridge, 'error');
        status.set('idle');
        TestBed.tick();

        expect(bridge.holds).toEqual([]);
    });

    it('gives them back when the player closes mid-film', () => {
        const bridge = new FakeBridge();
        const { injector } = player(bridge, 'playing');

        injector.destroy();

        expect(bridge.holds).toEqual([true, false]);
        expect(bridge.listener).toBeNull();
    });

    it('hands each press to the shared controls', () => {
        const press = jest
            .spyOn(ControlsMediaKeys, 'press')
            .mockReturnValue(true);
        const bridge = new FakeBridge();
        player(bridge, 'playing');

        bridge.listener?.('playpause');
        bridge.listener?.('nexttrack');
        bridge.listener?.('previoustrack');

        expect(press.mock.calls).toEqual([
            ['playpause'],
            ['nexttrack'],
            ['previoustrack'],
        ]);
    });

    it('does nothing outside the desktop app', () => {
        const { keys } = player(undefined, 'playing');

        expect(keys.holding()).toBe(true);
    });
});
