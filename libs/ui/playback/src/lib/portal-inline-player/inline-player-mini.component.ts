import { DOCUMENT } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    ElementRef,
    computed,
    effect,
    inject,
    input,
    signal,
    untracked,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import {
    MiniPlayerBox,
    readMiniViewport,
    resizeMiniBox,
    scaleMiniBox,
} from './mini-player-box';
import { MiniPlayerService } from './mini-player.service';

/** 3 s without a touch: the buttons go (never while paused). */
export const MINI_CONTROLS_HIDE_MS = 3000;
/** Under this, a finger that moved still taps. */
const DRAG_SLOP = 6;

interface MiniGesture {
    readonly kind: 'drag' | 'resize' | 'pinch';
    readonly box: MiniPlayerBox;
    readonly x: number;
    readonly y: number;
    readonly distance: number;
    moved: boolean;
}

/**
 * T-TEL-MINI-LECTEUR — what lies over the phone's mini-player: its thin
 * progress bar, and on a touch the buttons of the mockup (in grand, ✕,
 * −10 s, pause/lecture, +10 s, the size grip). One finger moves it, the grip
 * or two fingers size it; the box is the service's, kept at the end.
 */
@Component({
    selector: 'app-inline-player-mini',
    templateUrl: './inline-player-mini.component.html',
    styleUrl: './inline-player-mini.component.scss',
    imports: [TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        class: 'inline-player-mini',
        '[class.inline-player-mini--shown]': 'shown()',
        '[class.inline-player-mini--live]': 'live()',
        '(pointerdown)': 'onPointerDown($event)',
        '(pointermove)': 'onPointerMove($event)',
        '(pointerup)': 'onPointerUp($event, true)',
        '(pointercancel)': 'onPointerUp($event, false)',
    },
})
export class InlinePlayerMiniComponent {
    readonly paused = input(false);
    /** 0 → 1. */
    readonly progress = input(0);
    /**
     * 3R-TEL-MINI-DIRECT-F5 — a channel of Direct: the « Direct » pill, and
     * neither −10 s nor +10 s, as Direct's big player (`mini-lecteur.html:151`).
     */
    readonly live = input(false);
    /**
     * 3R-TEL-MINI-ERREUR-DEBORDE-F5 — the player's error card is up (its
     * host reads it, `readPhoneChrome`): the big card does not fit the mini,
     * which says so in one short line instead; « en grand » shows the card
     * whole, and neither pause nor ±10 s is offered for a stream that failed.
     */
    readonly failed = input(false);

    private readonly service = inject(MiniPlayerService);
    private readonly document = inject(DOCUMENT);
    private readonly host: HTMLElement = inject(ElementRef).nativeElement;
    private readonly touched = signal(false);
    private readonly pointers = new Map<number, { x: number; y: number }>();
    private gesture: MiniGesture | null = null;
    private hideTimer: ReturnType<typeof setTimeout> | null = null;

    /** In pause, the buttons stay. */
    readonly shown = computed(() => this.paused() || this.touched());

    constructor() {
        let wasPaused = false;
        effect(() => {
            const paused = this.paused();
            untracked(() => {
                if (paused) {
                    this.stopTimer();
                } else if (wasPaused) {
                    this.showForAWhile();
                }
            });
            wasPaused = paused;
        });
        inject(DestroyRef).onDestroy(() => this.stopTimer());
    }

    expand(): void {
        this.service.expand();
    }

    close(): void {
        this.service.close();
    }

    seek(seconds: number): void {
        this.service.seekBy(seconds);
        this.showForAWhile();
    }

    toggle(): void {
        this.service.togglePlay();
        this.showForAWhile();
    }

    onPointerDown(event: PointerEvent): void {
        const target = event.target as Element | null;
        const onGrip = !!target?.closest?.('[data-testid="mini-resize"]');
        const box = this.service.box();
        if (!box || (!onGrip && target?.closest?.('button'))) {
            return;
        }
        this.pointers.set(event.pointerId, {
            x: event.clientX,
            y: event.clientY,
        });
        try {
            this.host.setPointerCapture?.(event.pointerId);
        } catch {
            // A pointer the browser no longer knows: the gesture goes on.
        }
        if (this.pointers.size === 2) {
            this.gesture = this.start('pinch', box, event);
            this.gesture.moved = true;
        } else if (this.pointers.size === 1) {
            this.gesture = this.start(onGrip ? 'resize' : 'drag', box, event);
        }
        if (onGrip) {
            event.preventDefault();
        }
    }

    onPointerMove(event: PointerEvent): void {
        const gesture = this.gesture;
        if (!gesture || !this.pointers.has(event.pointerId)) {
            return;
        }
        this.pointers.set(event.pointerId, {
            x: event.clientX,
            y: event.clientY,
        });
        const viewport = readMiniViewport(this.document);
        if (gesture.kind === 'pinch') {
            const distance = this.distance();
            if (gesture.distance > 0 && distance > 0) {
                this.service.moveTo(
                    scaleMiniBox(
                        gesture.box,
                        distance / gesture.distance,
                        viewport
                    )
                );
            }
            return;
        }
        const dx = event.clientX - gesture.x;
        const dy = event.clientY - gesture.y;
        if (!gesture.moved && Math.hypot(dx, dy) < DRAG_SLOP) {
            return;
        }
        gesture.moved = true;
        this.service.moveTo(
            gesture.kind === 'resize'
                ? resizeMiniBox(gesture.box, dx, dy, viewport)
                : {
                      ...gesture.box,
                      x: gesture.box.x + dx,
                      y: gesture.box.y + dy,
                  }
        );
    }

    onPointerUp(event: PointerEvent, ended: boolean): void {
        if (!this.pointers.delete(event.pointerId)) {
            return;
        }
        const gesture = this.gesture;
        if (this.pointers.size > 0 || !gesture) {
            return;
        }
        this.gesture = null;
        const box = this.service.box();
        if (gesture.moved && box) {
            this.service.moveTo(box, true);
        } else if (ended && gesture.kind === 'drag') {
            this.onTap();
        }
    }

    private onTap(): void {
        if (this.paused()) {
            return;
        }
        if (this.touched()) {
            this.stopTimer();
            this.touched.set(false);
        } else {
            this.showForAWhile();
        }
    }

    private showForAWhile(): void {
        this.touched.set(true);
        this.stopTimer();
        if (this.paused()) {
            return;
        }
        this.hideTimer = setTimeout(() => {
            this.hideTimer = null;
            this.touched.set(false);
        }, MINI_CONTROLS_HIDE_MS);
    }

    private stopTimer(): void {
        if (this.hideTimer !== null) {
            clearTimeout(this.hideTimer);
            this.hideTimer = null;
        }
    }

    private start(
        kind: MiniGesture['kind'],
        box: MiniPlayerBox,
        event: PointerEvent
    ): MiniGesture {
        return {
            kind,
            box,
            x: event.clientX,
            y: event.clientY,
            distance: this.distance(),
            moved: false,
        };
    }

    private distance(): number {
        const [a, b] = Array.from(this.pointers.values());
        return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    }
}
