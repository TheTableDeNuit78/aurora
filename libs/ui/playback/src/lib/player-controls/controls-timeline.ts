import { Signal, computed, signal } from '@angular/core';
import {
    findTimelineSegment,
    normalizeTimelineSegments,
    segmentFillPercent,
    type TimelineSegmentView,
} from './controls-timeline-segments';
import type {
    PlayerControlsState,
    PlayerTimelineSegment,
} from './player-controls.model';

/**
 * Owns the scrub state and timeline projections for the controls bar: the
 * current slider value (scrub position while dragging, playback position
 * otherwise), the bounded duration, and the progress percentage.
 */
export class ControlsTimeline {
    readonly scrubPosition = signal<number | null>(null);

    constructor(
        private readonly state: Signal<PlayerControlsState>,
        private readonly hostSegments: Signal<
            readonly PlayerTimelineSegment[] | null
        > = signal(null)
    ) {}

    /**
     * The length the bar spans: the engine's duration, and for a catch-up
     * the host lays out as programmes, at least up to the last one's end.
     * An archive arrives as fast as it plays (Xtream's timeshift, an M3U
     * catch-up): the engine only knows what it has loaded so far, its
     * seekable end. The bar, the time left and « fini à » counted that
     * instead of the programme: « 0:09 / −0:19 / fini à 04:58 » ten seconds
     * into a programme of 04:55-05:10 (defect (m), seen by the fifth window
     * on 23 Nov 2026 at 04:57). A seek still stops at what is loaded
     * (`normalize`, `applyVideoCurrentTime`). Before the engine knows any
     * length, nothing changes: the bar waits for the stream, as it did. Once
     * the stream has ended, the bar is what really played: an archive cut
     * short ends as an end, not as « −9:00 » left. Chapters end at the
     * engine's own duration, so they change nothing here.
     */
    readonly duration = computed(() => {
        const state = this.state();
        const duration = state.durationSeconds;
        const engine =
            typeof duration === 'number' && Number.isFinite(duration)
                ? Math.max(0, duration)
                : 0;
        return state.isLive || state.status === 'ended' || engine === 0
            ? engine
            : Math.max(engine, segmentsEnd(this.hostSegments()));
    });

    readonly value = computed(
        () =>
            this.normalize(
                this.scrubPosition() ?? this.state().positionSeconds
            ) ?? 0
    );

    readonly progress = computed(() => {
        const duration = this.duration();
        return this.state().canSeek && duration > 0
            ? (this.value() / duration) * 100
            : 0;
    });

    /** The drawn track: host segments over the duration, else one segment. */
    readonly segments = computed<TimelineSegmentView[]>(() =>
        normalizeTimelineSegments(this.hostSegments(), this.duration())
    );

    /**
     * Title of the segment holding the current (scrub or playback) value —
     * the programme or chapter the slider names in its `aria-valuetext`.
     */
    readonly segmentTitle = computed(
        () => findTimelineSegment(this.segments(), this.value())?.title ?? null
    );

    /** Played share of one segment for the current (scrub or playback) value. */
    fillPercent(segment: TimelineSegmentView): number {
        if (!this.state().canSeek) {
            return 0;
        }
        return segmentFillPercent(segment, this.value());
    }

    readEventValue(event: Event): number | null {
        return this.normalize(Number((event.target as HTMLInputElement).value));
    }

    private normalize(value: number): number | null {
        if (!Number.isFinite(value)) {
            return null;
        }

        const duration = this.state().durationSeconds;
        const upperBound =
            typeof duration === 'number' && Number.isFinite(duration)
                ? Math.max(0, duration)
                : Number.POSITIVE_INFINITY;
        return Math.min(Math.max(0, value), upperBound);
    }
}

/** Where the host's last segment ends, in seconds; 0 without one. */
function segmentsEnd(
    segments: readonly PlayerTimelineSegment[] | null | undefined
): number {
    let end = 0;
    for (const segment of segments ?? []) {
        if (Number.isFinite(segment.endSeconds) && segment.endSeconds > end) {
            end = segment.endSeconds;
        }
    }
    return end;
}
