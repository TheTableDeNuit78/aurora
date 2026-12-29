import { Signal, computed } from '@angular/core';
import type { ControlsFeedback } from './controls-feedback';
import type { LiveHeldView } from './controls-live-held';
import type { ControlsLiveLag } from './controls-live-lag';
import type {
    PlayerControlsCapabilities,
    PlayerControlsCommands,
    PlayerControlsState,
    PlayerController,
} from './player-controls.model';

export interface ControlsJumpsDeps {
    readonly state: Signal<PlayerControlsState>;
    readonly capabilities: Signal<
        Pick<PlayerControlsCapabilities, 'seek' | 'liveBack'>
    >;
    /** Where the film is, under the bar. */
    readonly value: () => number;
    /** Says why it cannot jump (`ControlsResume.refuseJump`). */
    readonly refuse: () => void;
    readonly commands: () => Pick<PlayerControlsCommands, 'seekBy' | 'seekTo'>;
    readonly feedback: ControlsFeedback;
    /** How far a live channel is behind the broadcast. */
    readonly liveLag: () => Pick<ControlsLiveLag, 'seconds' | 'jump'>;
    /** Told each jump of so many seconds, and the second it left (idea 16). */
    readonly jumped: (from: number, seconds: number) => void;
}

/** What the player controls give their jumps. */
export interface JumpsControls {
    readonly state: Signal<PlayerControlsState>;
    readonly capabilities: Signal<PlayerControlsCapabilities>;
    readonly controller: Signal<PlayerController>;
    readonly feedback: ControlsFeedback;
    readonly timeline: { readonly value: () => number };
    readonly resume: { refuseJump(): void };
    readonly liveLag: Pick<ControlsLiveLag, 'seconds' | 'jump'>;
    readonly helpSubtitles: { jumped(from: number, seconds: number): void };
}

/**
 * The jumps of the player controls, which pass themselves while their fields
 * are still being set: the ones set after are read when a jump is asked.
 */
export function jumpsOf(controls: JumpsControls): ControlsJumpsDeps {
    return {
        state: controls.state,
        capabilities: controls.capabilities,
        value: () => controls.timeline.value(),
        refuse: () => controls.resume.refuseJump(),
        commands: () => controls.controller().commands,
        feedback: controls.feedback,
        liveLag: () => controls.liveLag,
        jumped: (from, seconds) => controls.helpSubtitles.jumped(from, seconds),
    };
}

/** Less than that on a live channel is a stall, not a place to go to. */
export const LIVE_JUMP_MIN_SECONDS = 2;

/**
 * Which jumps the controls make. C491 A (Hugo, 10 Dec 2026 at 21:50:
 * « 491A »; 3R-SAUT-SANS-RANGE-RETOUR-A-0-F4): on a film its server lets
 * jump nowhere (`jumpsBlocked`), where every jump landed on 0, ±10 s, the
 * arrows, the media keys and the bar leave it where it is and say why — its
 * timeline stays one, with its time left and end time.
 *
 * Idea 43: a live channel has no timeline, but ±10 s, the arrows and two
 * touches on a side of the picture go back in the minutes the player still
 * holds, and forward again up to the broadcast. The bar, the finger that
 * slides and the media keys leave it alone.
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
    /** A live channel one can go back in, once enough of it has come. */
    readonly live = computed(
        () =>
            this.deps.state().isLive &&
            this.deps.capabilities().liveBack === true
    );
    /** The ±10 s buttons have their place, even when nothing is there yet. */
    readonly shown = computed(
        () => this.deps.capabilities().seek || this.live()
    );
    readonly canGoBack = computed(() => this.canSeek() || this.room(-1) > 0);
    readonly canGoForward = computed(() => this.canSeek() || this.room(1) > 0);
    /**
     * What the live bar shows. Whole seconds: the picture moves four times a
     * second, the bar once.
     */
    readonly held = computed<LiveHeldView | null>(
        () =>
            this.live()
                ? {
                      behind: Math.round(atLeast(this.lag())),
                      back: Math.floor(this.room(-1)),
                  }
                : null,
        { equal: (a, b) => a?.behind === b?.behind && a?.back === b?.back }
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

    /**
     * Jumps `seconds` and says « +10s » — or `total`, once several touches
     * add up. A live channel jumps as far as it can, and says that. Returns
     * the seconds it jumped: 0 when nothing did.
     */
    by(seconds: number, total = seconds): number {
        if (this.refuse()) return 0;
        const from = this.deps.state().positionSeconds;
        if (this.canSeek()) {
            this.deps.commands().seekBy(seconds);
            this.deps.jumped(from, seconds);
            this.say(total);
            return seconds;
        }
        const room = this.room(seconds);
        if (room === 0) return 0;
        const step = Math.sign(seconds) * Math.min(Math.abs(seconds), room);
        this.deps.liveLag().jump(() => this.deps.commands().seekBy(step));
        this.deps.jumped(from, step);
        this.say(total - seconds + step);
        return step;
    }

    /**
     * Goes to `seconds` and says nothing: the finger's slide showed it on the
     * way. False when nothing jumped.
     */
    to(seconds: number): boolean {
        if (this.refuse() || !this.canSeek()) return false;
        this.deps.commands().seekTo(seconds);
        return true;
    }

    /** The bar moved on such a film: it goes back under the film's place. */
    refuseSlider(event: Event): boolean {
        if (!this.refuse()) return false;
        (event.target as HTMLInputElement).value = String(this.deps.value());
        return true;
    }

    private say(seconds: number): void {
        this.deps.feedback.flash(
            seconds >= 0 ? 'forward_10' : 'replay_10',
            `${seconds >= 0 ? '+' : ''}${Math.round(seconds)}s`
        );
    }

    private lag(): number {
        return this.deps.liveLag().seconds();
    }

    /**
     * How far a live channel goes that way. Forward, no nearer to the
     * broadcast than it was playing: the few seconds an engine keeps ahead
     * are what its picture lives on.
     */
    private room(way: number): number {
        const held = this.live() ? this.deps.state().liveHeld : undefined;
        if (!held) return 0;
        return atLeast(
            way < 0
                ? held.behindSeconds
                : Math.min(held.aheadSeconds, this.lag())
        );
    }
}

/** `seconds`, or 0 when they are too few to count. */
function atLeast(seconds: number): number {
    return seconds < LIVE_JUMP_MIN_SECONDS ? 0 : seconds;
}
