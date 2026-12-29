import { Signal, effect, signal, untracked } from '@angular/core';
import {
    ControlsFingerSlide,
    type FingerSlideControls,
    type PictureSlide,
} from './controls-picture-slide';

/** Two touches this close make one gesture: Android's own double-tap time. */
const DOUBLE_TAP_MS = 300;

/**
 * After a jump, each touch jumps again for as long as « +10s » is on screen
 * (`ControlsFeedback.flash`).
 */
const NEXT_JUMP_MS = 700;

const JUMP_SECONDS = 10;

type TapSide = 'left' | 'middle' | 'right';

/** What two touches on the picture can do, and one that slides. */
export interface PictureTouches {
    readonly slide?: PictureSlide;
    /** A film, not a live channel: two touches on a side jump. */
    canJump(): boolean;
    /** Jumps; `total` is what the touches of this gesture add up to. */
    jump(seconds: number, total: number): void;
    isFullscreen(): boolean;
}

export interface ControlsPictureTapsHandlers {
    readonly reveal: () => void;
    readonly hideControls?: () => void;
    readonly toggleFullscreen: () => void;
    readonly touches?: PictureTouches;
}

/**
 * Idea 173 (Hugo, 22 Dec 2026: « le double tap, soit à gauche, soit à droite
 * de l'écran, à avance ou au recul du 10 secondes, mais n'enlève plus le mode
 * plein écran »): the finger on the bare picture. One touch shows or hides
 * the controls; two on the left or right third jump 10 s, and each further
 * one 10 s more; two in the middle — anywhere on a live channel — go
 * fullscreen, and nothing here ever leaves it.
 *
 * The gesture is told from the clicks themselves, not from `dblclick`, which
 * says neither the third touch nor which one was the first. Only a touch that
 * would show the controls waits for a possible second one, and only where two
 * would jump: elsewhere it answers at once.
 */
export class ControlsPictureTaps {
    private last: { at: number; side: TapSide; jumps: number } | null = null;
    private showTimer: ReturnType<typeof setTimeout> | undefined;

    constructor(private readonly handlers: ControlsPictureTapsHandlers) {}

    tap(
        event: MouseEvent,
        picture: HTMLElement | null,
        controlsWereVisible: boolean
    ): void {
        const { last, handlers } = this;
        const now = Date.now();
        const side = this.sideOf(event, picture);
        const within = last?.jumps ? NEXT_JUMP_MS : DOUBLE_TAP_MS;
        const again = last?.side === side && now - last.at <= within;
        this.forget();
        if (again && side !== 'middle') {
            const jumps = last.jumps + 1;
            const seconds = side === 'right' ? JUMP_SECONDS : -JUMP_SECONDS;
            this.last = { at: now, side, jumps };
            handlers.touches?.jump(seconds, seconds * jumps);
            return;
        }
        if (again && handlers.touches?.isFullscreen() === false) {
            handlers.toggleFullscreen();
            return;
        }
        this.last = { at: now, side, jumps: 0 };
        if (controlsWereVisible) {
            handlers.hideControls?.();
        } else if (side === 'middle') {
            handlers.reveal();
        } else {
            this.showTimer = setTimeout(handlers.reveal, DOUBLE_TAP_MS);
        }
    }

    /** The finger went elsewhere: the next touch is a first one. */
    forget(): void {
        clearTimeout(this.showTimer);
        this.last = null;
    }

    private sideOf(event: MouseEvent, picture: HTMLElement | null): TapSide {
        const box = picture?.getBoundingClientRect();
        if (!box?.width || !this.handlers.touches?.canJump()) return 'middle';
        const across = (event.clientX - box.left) / box.width;
        if (across < 1 / 3) return 'left';
        return across > 2 / 3 ? 'right' : 'middle';
    }
}

export interface FingerJumpsControls extends FingerSlideControls {
    readonly isLoading: Signal<boolean>;
    readonly isFullscreen: Signal<boolean>;
}

/**
 * The jumps of the finger: unlike the buttons' and the keys', they leave the
 * controls away — « +10s » alone tells, then the waiting round if the film
 * has to load.
 */
export class ControlsFingerJumps implements PictureTouches {
    readonly slide: PictureSlide;
    private readonly waiting = signal(false);
    /** The film loads because of such a jump: no reason to show the controls. */
    readonly quiet = this.waiting.asReadonly();

    constructor(private readonly controls: FingerJumpsControls) {
        this.slide = new ControlsFingerSlide(controls, (seconds) => {
            if (controls.jumps.to(seconds)) this.waiting.set(true);
        });
        // The load may start a little after the jump: « +10s » holds until
        // then, and the load itself after it.
        effect(() => {
            if (controls.isLoading() || controls.feedback.current()) return;
            untracked(() => this.waiting.set(false));
        });
    }

    canJump(): boolean {
        return this.controls.jumps.canSeek();
    }

    jump(seconds: number, total: number): void {
        if (this.controls.jumps.by(seconds, total)) this.waiting.set(true);
    }

    isFullscreen(): boolean {
        return this.controls.isFullscreen();
    }
}
