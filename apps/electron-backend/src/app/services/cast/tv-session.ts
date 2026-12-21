import type { CastPlaybackStatus } from '@iptvnator/shared/interfaces';
import type { CastItem } from './cast-run';

/**
 * What « Sur la télé » asks of a TV, Cast (the Freebox) or DLNA (the
 * Edenwood, C273 a): the bar, the « Épisodes » list and the saved positions
 * work the same on both.
 */
export interface TvSession {
    readonly status: CastPlaybackStatus;
    readonly current: CastItem | undefined;
    start(queue: readonly CastItem[], index?: number): Promise<void>;
    /** Opens what the TV needs while the PC still looks at the film. */
    prepare(): Promise<void>;
    /** The film cannot go after all: what `prepare` opened is closed. */
    abandon(): Promise<void>;
    pause(): void;
    play(): void;
    seekTo(seconds: number): Promise<void>;
    seekBy(deltaSeconds: number): Promise<void>;
    next(): Promise<void>;
    playEpisode(index: number): Promise<void>;
    /** Stops, the last exact position saved first (`waitMs` at most). */
    stop(waitMs?: number): Promise<void>;
}
