import { signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    PLAYER_START_ROUND,
    showsWaitingRound,
    waitingRoundOf,
} from './controls-waiting-round';

// 3R-ROND-LECTEUR-COMMUN-F4 (C515 C — Hugo, 11 Dec 2026 at 18:26: « 515C »):
// one round while the video waits, never over the host's own.
describe('the shared waiting round (3R-ROND-LECTEUR-COMMUN-F4)', () => {
    it.each([
        // loading, the host's round up, fullscreen → the shared round
        [true, false, false, true],
        [true, false, true, true],
        [true, true, false, false],
        [true, true, true, true],
        [false, false, false, false],
        [false, false, true, false],
        [false, true, false, false],
        [false, true, true, false],
    ])(
        'loading %s, the host’s round %s, fullscreen %s → %s',
        (loading, hostShowsStart, fullscreen, turns) => {
            expect(showsWaitingRound(loading, hostShowsStart, fullscreen)).toBe(
                turns
            );
        }
    );

    function roundWith(
        host: { showsStartRound: WritableSignal<boolean> } | null
    ) {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            providers:
                host === null
                    ? []
                    : [{ provide: PLAYER_START_ROUND, useValue: host }],
        });
        const isLoading = signal(false);
        const isFullscreen = signal(false);
        const round = TestBed.runInInjectionContext(() =>
            waitingRoundOf({ isLoading, isFullscreen })
        );
        return { isLoading, isFullscreen, round };
    }

    it('follows the video in a player without a host round (a film, an episode)', () => {
        const { isLoading, isFullscreen, round } = roundWith(null);
        expect(round()).toBe(false);
        isLoading.set(true);
        expect(round()).toBe(true);
        isFullscreen.set(true);
        expect(round()).toBe(true);
        isLoading.set(false);
        expect(round()).toBe(false);
    });

    it('keeps quiet while the host shows its own, except in fullscreen where it is out of sight', () => {
        const showsStartRound = signal(true);
        const { isLoading, isFullscreen, round } = roundWith({
            showsStartRound,
        });
        isLoading.set(true);
        expect(round()).toBe(false);
        isFullscreen.set(true);
        expect(round()).toBe(true);
        isFullscreen.set(false);
        expect(round()).toBe(false);
        // The host's round gone (its first picture came), the video waits
        // again (a cut): the shared round turns.
        showsStartRound.set(false);
        expect(round()).toBe(true);
        isLoading.set(false);
        expect(round()).toBe(false);
    });
});
