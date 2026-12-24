import { Signal, computed } from '@angular/core';
import type { PlayerControlsState } from './player-controls.model';

export interface ControlsJumpsDeps {
    readonly state: Signal<PlayerControlsState>;
    readonly capabilities: Signal<{ readonly seek: boolean }>;
    /** Where the film is, under the bar. */
    readonly value: () => number;
    /** Says why it cannot jump (`ControlsResume.refuseJump`). */
    readonly refuse: () => void;
}

/**
 * Which jumps the controls make. C491 A (Hugo, 10 Dec 2026 at 21:50:
 * « 491A »; 3R-SAUT-SANS-RANGE-RETOUR-A-0-F4): on a film its server lets
 * jump nowhere (`jumpsBlocked`), where every jump landed on 0, ±10 s, the
 * arrows, the media keys and the bar leave it where it is and say why — its
 * timeline stays one, with its time left and end time.
 */
export class ControlsJumps {
    /**
     * The engine can seek and the stream has a timeline to seek in. Every
     * jump asked there goes through `refuse` first, which stops it on such a
     * film and says why.
     */
    readonly canSeek = computed(
        () => this.deps.capabilities().seek && this.deps.state().canSeek
    );
    private readonly refused = computed(
        () => this.canSeek() && this.deps.state().jumpsBlocked === true
    );

    constructor(private readonly deps: ControlsJumpsDeps) {}

    /** A jump asked: refused and said why on such a film (true), else false. */
    refuse(): boolean {
        if (!this.refused()) return false;
        this.deps.refuse();
        return true;
    }

    /** The bar moved on such a film: it goes back under the film's place. */
    refuseSlider(event: Event): boolean {
        if (!this.refuse()) return false;
        (event.target as HTMLInputElement).value = String(this.deps.value());
        return true;
    }
}
