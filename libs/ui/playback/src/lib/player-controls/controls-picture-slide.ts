import type { TranslateService } from '@ngx-translate/core';
import type { ControlsChannelButtons } from './controls-channel-buttons';
import type { ControlsFeedback } from './controls-feedback';
import { formatTime } from './controls-format.utils';
import type { ControlsJumps } from './controls-jumps';
import type { ControlsTimeline } from './controls-timeline';
import type { PlayerChannelZapDirection } from './player-channel-zap';

/**
 * Under this, a finger that moved still touches (px). Over Chromium's own
 * limit for a click (8 on Android, 15 elsewhere): no click ends a slide.
 */
const SLIDE_SLOP = 16;

/** What a finger sliding over the picture does. */
export interface PictureSlide {
    /** It starts to slide; false: nothing to do here. */
    start(): boolean;
    /**
     * `share`: how far, over the picture's width; to the left, below 0.
     * Pulled down, over its height; back above its start, below 0.
     */
    move(share: number): void;
    /** Lifted there: the one moment something happens. */
    end(): void;
    /** Taken by the phone, or a second finger: nothing happens. */
    cancel(): void;
}

export interface ControlsPictureSlideHandlers {
    /** Whether the finger is on the bare picture, nothing open over it. */
    readonly onPicture: (event: PointerEvent) => boolean;
    /** This finger is no touch any more: called as it slides, then lifts. */
    readonly noTouch?: () => void;
    readonly slide?: PictureSlide;
    /** Pulled down (idea 179), not slid sideways. */
    readonly down?: true;
}

/**
 * Idea 180: one finger sliding sideways over the picture; or idea 179, pulling
 * it down. The direction is told once, a few pixels in; a finger that goes
 * another way is left alone, and `touch-action`
 * (`html-video-player.component.scss`) keeps the browser from taking this one.
 */
export class ControlsPictureSlide {
    private finger: { id: number; x: number; y: number } | null = null;
    /** The picture's width, or height: read once as the finger starts. */
    private size = 0;
    private sliding = false;

    constructor(private readonly handlers: ControlsPictureSlideHandlers) {}

    attach(surface: HTMLElement): () => void {
        const down = (event: PointerEvent) => this.onDown(event);
        const move = (event: PointerEvent) => this.onMove(event, surface);
        const up = (event: PointerEvent) => this.onUp(event);
        const cancel = () => this.drop();
        surface.addEventListener('pointerdown', down);
        surface.addEventListener('pointermove', move, { passive: true });
        surface.addEventListener('pointerup', up);
        surface.addEventListener('pointercancel', cancel);
        return () => {
            this.drop();
            surface.removeEventListener('pointerdown', down);
            surface.removeEventListener('pointermove', move);
            surface.removeEventListener('pointerup', up);
            surface.removeEventListener('pointercancel', cancel);
        };
    }

    private onDown(event: PointerEvent): void {
        if (event.pointerType !== 'touch') return;
        // A second finger: two of them pinch, they do not slide.
        this.drop();
        if (!event.isPrimary || !this.handlers.onPicture(event)) return;
        this.finger = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
        };
    }

    private onMove(event: PointerEvent, surface: HTMLElement): void {
        const { finger, handlers } = this;
        if (!finger || event.pointerId !== finger.id) return;
        const { down } = handlers;
        const across = event.clientX - finger.x;
        const along = event.clientY - finger.y;
        const way = down ? along : across;
        if (!this.sliding) {
            if (Math.hypot(across, along) < SLIDE_SLOP) return;
            const { width, height } = surface.getBoundingClientRect();
            this.size = down ? height : width;
            if (
                Math.abs(way) <= Math.abs(down ? across : along) ||
                (down && way < 0) ||
                !this.size ||
                !handlers.slide?.start()
            ) {
                this.finger = null;
                return;
            }
            this.sliding = true;
            handlers.noTouch?.();
        }
        handlers.slide?.move(way / this.size);
    }

    private onUp(event: PointerEvent): void {
        if (event.pointerId !== this.finger?.id) return;
        this.finger = null;
        if (!this.sliding) return;
        this.sliding = false;
        this.handlers.noTouch?.();
        this.handlers.slide?.end();
    }

    private drop(): void {
        this.finger = null;
        if (!this.sliding) return;
        this.sliding = false;
        this.handlers.slide?.cancel();
    }
}

/** A slide over the whole width: ten minutes, or a shorter film's length. */
const REACH_SECONDS = 600;

/** The very end would play the next episode: a slide stops just before. */
const BEFORE_THE_END_SECONDS = 5;

/** A slide this long (of the width) changes channel; shorter, it does not. */
const ZAP_SHARE = 0.15;

/** The more it slides, the faster it goes: a short slide aims to the second. */
export function slideSeconds(share: number, duration: number): number {
    const reach = Math.min(REACH_SECONDS, duration);
    return Math.round(Math.sign(share) * share * share * reach);
}

export interface FingerSlideControls {
    readonly jumps: ControlsJumps;
    readonly timeline: ControlsTimeline;
    readonly feedback: ControlsFeedback;
    readonly channelButtons: ControlsChannelButtons;
    readonly translate: TranslateService;
}

/**
 * Idea 180 (« tu glisses le doigt vers la droite ou la gauche, n'importe où
 * sur l'image ; l'heure visée s'affiche en grand, et le film y va quand tu
 * lâches »): a film is asked again of its provider once, as the finger
 * lifts, never on the way. On a live channel the same slide changes channel:
 * to the left, the one after in the list; to the right, the one before.
 */
export class ControlsFingerSlide implements PictureSlide {
    private from = 0;
    private target: number | null = null;
    private zap: PlayerChannelZapDirection | null = null;

    constructor(
        private readonly controls: FingerSlideControls,
        /** Goes there without showing the controls (`ControlsFingerJumps`). */
        private readonly seekTo: (seconds: number) => void
    ) {}

    start(): boolean {
        const { channelButtons, jumps, timeline } = this.controls;
        if (channelButtons.shown()) {
            channelButtons.aims(true);
            return true;
        }
        if (jumps.refuse() || !jumps.canSeek()) return false;
        this.from = timeline.value();
        return true;
    }

    move(share: number): void {
        if (this.controls.channelButtons.shown()) this.aimAtChannel(share);
        else this.aimAtTime(share);
    }

    end(): void {
        const { channelButtons, feedback } = this.controls;
        const { from, target, zap } = this;
        const seeks = target !== null && target !== from;
        if (zap || seeks) feedback.letGo();
        this.forget();
        if (zap) {
            channelButtons.zap(zap);
            return;
        }
        channelButtons.aims(false);
        if (seeks) this.seekTo(target);
    }

    cancel(): void {
        this.forget();
        this.controls.channelButtons.aims(false);
    }

    private forget(): void {
        this.target = null;
        this.zap = null;
        this.controls.timeline.scrubPosition.set(null);
        // Only what is still held: `letGo` fades by itself.
        this.controls.feedback.clear();
    }

    private aimAtTime(share: number): void {
        const { from } = this;
        const { feedback, timeline } = this.controls;
        // What can be reached: a catch-up's bar goes further than its stream.
        const end = timeline.normalize(timeline.duration()) ?? 0;
        const last = Math.max(from, end - BEFORE_THE_END_SECONDS);
        const aimed = from + slideSeconds(share, end);
        const target = Math.min(Math.max(0, aimed), last);
        if (target === this.target) return;
        this.target = target;
        timeline.scrubPosition.set(target);
        const by = Math.round(target - from);
        feedback.hold({
            label: formatTime(target),
            detail: `${by < 0 ? '−' : '+'}${formatTime(Math.abs(by))}`,
        });
    }

    private aimAtChannel(share: number): void {
        const { channelButtons, feedback, translate } = this.controls;
        const far = Math.abs(share) >= ZAP_SHARE;
        const zap = far ? (share < 0 ? 'next' : 'previous') : null;
        if (zap === this.zap) return;
        this.zap = zap;
        if (!zap) {
            feedback.clear();
            return;
        }
        const next = zap === 'next';
        // Its name and what is on there, before he lets go (C720 A).
        const aimed = channelButtons.target(zap);
        feedback.hold({
            icon: next ? 'skip_next' : 'skip_previous',
            label:
                aimed?.name ||
                translate.instant(
                    `EMBEDDED_MPV.PLAYER.CHANNEL_${next ? 'AFTER' : 'BEFORE'}`
                ),
            detail: aimed?.name ? (aimed.programme ?? '') : undefined,
        });
    }
}
