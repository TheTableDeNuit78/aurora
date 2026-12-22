import {
    InjectionToken,
    Signal,
    computed,
    effect,
    inject,
    untracked,
} from '@angular/core';
import { formatTime } from './controls-format.utils';
import type { PlayerControlsState } from './player-controls.model';

/** Resumed past this many seconds, the player offers to start over (the old player's 10 s). */
export const RESUME_OFFER_MIN_SECONDS = 10;
/** How long « Recommencer depuis le début » stays once it shows. */
export const RESUME_OFFER_SECONDS = 10;

/**
 * « Reprise à 1:23:45 — Recommencer depuis le début » (C143 a), held by the
 * player view rather than by the controls: the view outlives the engine
 * remount a recovery or a source switch causes, so one launch offers it once
 * and a remount neither shows it again nor restarts its 10 s (the old
 * player's D313, where a republished playback re-decided the resume).
 */
export interface PlayerResumeOffer {
    /** Where this playback resumed, while the offer stands; null otherwise. */
    readonly position: Signal<number | null>;
    /** The controls show it: its 10 s start, once. */
    shown(): void;
    /**
     * The controls hid it — the title loads again (the sound relay taking
     * over, a remount): its 10 s wait until it shows again.
     */
    hidden(): void;
    /** Started over or closed: gone for this playback. */
    dismiss(): void;
}

/** Provided by the player view; absent, the controls offer nothing. */
export const PLAYER_RESUME_OFFER = new InjectionToken<PlayerResumeOffer>(
    'PLAYER_RESUME_OFFER'
);

export interface ControlsResumeDeps {
    readonly state: Signal<PlayerControlsState>;
    readonly canSeek: Signal<boolean>;
    readonly seekTo: (seconds: number) => void;
}

/** What the player controls give their resume offer. */
export interface ResumeControls {
    readonly state: Signal<PlayerControlsState>;
    readonly canSeek: Signal<boolean>;
    controller(): { readonly commands: { seekTo(seconds: number): void } };
}

/**
 * The resume offer of the player controls, which pass themselves while their
 * fields are still being set: each member is read when it is used.
 */
export function resumeOf(controls: ResumeControls): ControlsResumeDeps {
    return {
        state: computed(() => controls.state()),
        canSeek: computed(() => controls.canSeek()),
        seekTo: (seconds) => controls.controller().commands.seekTo(seconds),
    };
}

/**
 * The bandeau shows once the engine plays (or holds, paused) the resumed
 * title — not while it still loads, so a slow stream does not spend its 10 s
 * on a black screen, which the old player did on its converted MKVs — and
 * only where a seek can take it back to 0.
 */
export class ControlsResume {
    readonly visible: Signal<boolean>;
    /** « 1:23:45 », the resumed position. */
    readonly label: Signal<string>;

    constructor(
        private readonly deps: ControlsResumeDeps,
        private readonly offer: PlayerResumeOffer | null = inject(
            PLAYER_RESUME_OFFER,
            { optional: true }
        )
    ) {
        this.visible = computed(() => {
            if ((this.offer?.position() ?? null) === null) return false;
            const { status, isLive } = this.deps.state();
            return (
                !isLive &&
                this.deps.canSeek() &&
                (status === 'playing' || status === 'paused')
            );
        });
        this.label = computed(() => formatTime(this.offer?.position() ?? 0));
        // 3R-HTML5-SAUT-EPISODE-SANS-SON (the 5th window, 4 Dec 2026): its
        // 10 s count while it shows only. A title whose sound the browser
        // drops plays 1 s or so, then goes to the sound relay, which loads
        // again (2.4 s in the e2e): the bandeau hid meanwhile and lost them.
        effect(() => {
            const visible = this.visible();
            untracked(() =>
                visible ? this.offer?.shown() : this.offer?.hidden()
            );
        });
    }

    /** « Recommencer depuis le début »: back to 0, and the bandeau goes. */
    restart(): void {
        this.deps.seekTo(0);
        this.offer?.dismiss();
    }

    /** The ×: the bandeau goes, the playback stays where it resumed. */
    close(): void {
        this.offer?.dismiss();
    }
}
