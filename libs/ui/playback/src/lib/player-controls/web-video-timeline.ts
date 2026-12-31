/** A source that keeps the film's own time (`WebVideoControlsOptions`). */
export interface WebVideoTimeline {
    /** The film's second at the element's 0. */
    readonly offsetSeconds: number;
    /** The whole film; the element only knows what it was handed. */
    readonly durationSeconds: number;
    /** Where its resume really started, when not the second asked. */
    readonly resumedSeconds?: number;
    /**
     * Moves the source to an absolute second of the film; `pointed`: a place
     * chosen on the bar, not a step from here (C658 B).
     */
    seek(seconds: number, pointed?: boolean): void;
    /** The source can start nowhere else: its jumps go (C491 A). */
    readonly jumpsBlocked?: boolean;
    /** A burst of jumps holds the element empty until its last restart (C1). */
    readonly restarting?: boolean;
    /** While restarting: whether that restart plays. */
    readonly restartPlays?: boolean;
    /** While restarting: Play/Pause goes to the restart, not the empty element (C2). */
    toggleRestartPlay?(): void;
}
