import type {
    CastQueueEntry,
    PlayerContentInfo,
} from '@iptvnator/shared/interfaces';
import type { AudioRelaySource } from '../audio-relay/audio-relay-args';

/** One film or episode sent to a TV, read from this PC's relay. */
export interface CastItem {
    readonly source: AudioRelaySource;
    readonly title: string;
    readonly subtitle?: string | null;
    readonly poster?: string | null;
    readonly startSeconds?: number;
    readonly durationSeconds?: number | null;
    readonly contentInfo?: PlayerContentInfo | null;
    /** Seen to its end before it was sent. */
    readonly seen?: boolean;
}

/** « Vu » from 90 % on, as the series page counts it (PORTAL_WATCHED_PROGRESS_PERCENT). */
export const SEEN_RATIO = 0.9;

/** Where an episode was left. */
export interface Watched {
    readonly position: number;
    readonly duration: number | null;
}

/**
 * The run sent to a TV, and where each one was left during this session —
 * for the bar's « Épisodes » list (C272 a; Hugo, 1 Dec. 2026 at 13:49:
 * « voir le nombre d'épisode et les saisons et choisir lequel je veux et voir
 * l'avancement de la serie »). Kept apart from the TV's protocol, so a Cast
 * TV and a DLNA one show the same list.
 */
export class CastRun {
    private readonly watched = new Map<number, Watched>();

    constructor(readonly items: readonly CastItem[]) {}

    /** `index` was left there (another one plays now). */
    leave(index: number, at: Watched): void {
        this.watched.set(index, at);
    }

    /**
     * Each one seen or how far, as sent, then as watched on the TV during
     * this session; `playing` is the live point of `index`, null before the
     * TV played anything.
     */
    entries(index: number, playing: Watched | null): CastQueueEntry[] {
        return this.items.map((item, i) => {
            const left = i === index && playing ? playing : this.watched.get(i);
            let progress: number | null = null;
            if (left?.duration) {
                progress = Math.min(1, Math.max(0, left.position / left.duration));
            } else if (item.startSeconds && item.durationSeconds) {
                progress = Math.min(1, item.startSeconds / item.durationSeconds);
            }
            // Seen stays seen, as on the series page: watched again in part,
            // an episode is not « unseen ».
            const seen = item.seen === true || (progress ?? 0) >= SEEN_RATIO;
            if (seen) progress = 1;
            return {
                label: item.subtitle || item.title,
                season: item.contentInfo?.seasonNumber ?? null,
                seen,
                progress: progress && progress > 0 ? progress : null,
            };
        });
    }

    /** Where `index` starts again: where it was left, unless seen. */
    resumeAt(index: number): number {
        const left = this.watched.get(index);
        if (left) {
            const ratio = left.duration ? left.position / left.duration : 0;
            return left.position > 10 && ratio < SEEN_RATIO ? left.position : 0;
        }
        return this.items[index]?.startSeconds ?? 0;
    }
}
